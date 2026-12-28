import 'dotenv/config';
import express from 'express';
import http from 'node:http';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { WebSocketServer, WebSocket } from 'ws';
import QRCode from 'qrcode';
import {
  addSecurityIncident,
  getDb,
  initDatabase,
  isMongoActive,
  nextWalkInRefCode,
  persistDb,
  toPublicUser,
  UPLOADS_DIR,
} from './server/db.ts';
import {
  asSafeNumber,
  asSafeString,
  generateId,
  generateSessionToken,
  hashPassword,
  sanitizeStringArray,
  verifyPassword,
} from './server/security.ts';
import {
  buildDmChannelId,
  buildSafeUrl,
  classifyStockStatus,
  computeEffectivePermissions,
  computeOverallWalkInStatus,
  DEFAULT_CLOCK_DRIFT_THRESHOLD_SECONDS,
  deriveStationPrefix,
  ensureAllCertificateFields,
  evaluateClockDrift,
  formatFullName,
  formatQueueCode,
  formatRequestRefCode,
  MODULE_KEYS,
  paginateSlice,
} from './src/utils/officeLogic.ts';
import type {
  AccountType,
  AppNotification,
  ChatMessage,
  ChatReplyRef,
  EffectivePermissions,
  InternalRequest,
  InternalRequestCategory,
  InternalRequestPriority,
  InternalRequestStatus,
  InventoryItem,
  InventoryLog,
  ModuleKey,
  PortalMedia,
  QueueStation,
  TaggedRequestRef,
  WalkInPurposeEntry,
  WalkInTransaction,
} from './src/types.ts';

interface SessionRecord {
  token: string;
  userId: string;
  createdAt: number;
}

interface ItSupportSession {
  token: string;
  createdAt: number;
}

const PORT = Number(process.env.PORT || 3000);
const CLOCK_DRIFT_THRESHOLD = Math.max(
  60,
  Number(process.env.CLOCK_DRIFT_THRESHOLD_SECONDS || DEFAULT_CLOCK_DRIFT_THRESHOLD_SECONDS),
);

const userSessions = new Map<string, SessionRecord>();
const itSessions = new Map<string, ItSupportSession>();
const wsClients = new Map<WebSocket, { userId: string | null; channel: 'app' | 'public' }>();

function getPermissionsForUser(userId: string): EffectivePermissions {
  const db = getDb();
  const user = db.users.find((u) => u.id === userId);
  if (!user) {
    return computeEffectivePermissions([], db.accountTypes);
  }
  return computeEffectivePermissions(user.accountTypeIds, db.accountTypes);
}

function revokeAllUserSessions(userId: string): void {
  for (const [token, sess] of userSessions.entries()) {
    if (sess.userId === userId) {
      userSessions.delete(token);
    }
  }
}

function broadcastEvent(event: string, payload: unknown, targetUserId?: string): void {
  const data = JSON.stringify({ event, payload, serverTime: new Date().toISOString() });
  for (const [socket, meta] of wsClients.entries()) {
    if (socket.readyState !== WebSocket.OPEN) continue;
    if (targetUserId && meta.userId !== targetUserId) continue;
    socket.send(data);
  }
}

function pushNotification(params: {
  userId: string;
  type: AppNotification['type'];
  title: string;
  body: string;
  voicePhrase?: string | null;
  targetModule?: string | null;
  relatedId?: string | null;
}): AppNotification {
  const db = getDb();
  const note: AppNotification = {
    id: generateId('ntf'),
    userId: params.userId,
    type: params.type,
    title: params.title,
    body: params.body,
    voicePhrase: params.voicePhrase ?? null,
    targetModule: params.targetModule ?? null,
    relatedId: params.relatedId ?? null,
    read: false,
    createdAt: new Date().toISOString(),
  };
  db.notifications.unshift(note);
  if (db.notifications.length > 600) {
    db.notifications = db.notifications.slice(0, 600);
  }
  persistDb();
  broadcastEvent('notification:new', note, params.userId);
  // Real mobile push dispatch hook when FCM_SERVER_KEY is configured in production
  const fcmKey = process.env.FCM_SERVER_KEY?.trim();
  const targetUser = db.users.find((u) => u.id === params.userId);
  if (fcmKey && targetUser && targetUser.pushTokens.length > 0) {
    // Dispatched server-side via environment secret without blocking UI response
    void dispatchMobilePush(fcmKey, targetUser.pushTokens.map((t) => t.token), note);
  }
  return note;
}

async function dispatchMobilePush(
  fcmServerKey: string,
  tokens: string[],
  note: AppNotification,
): Promise<void> {
  try {
    await fetch('https://fcm.googleapis.com/fcm/send', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `key=${fcmServerKey}`,
      },
      body: JSON.stringify({
        registration_ids: tokens,
        notification: { title: note.title, body: note.body },
        data: {
          type: note.type,
          targetModule: note.targetModule ?? '',
          relatedId: note.relatedId ?? '',
          voicePhrase: note.voicePhrase ?? '',
        },
      }),
    });
  } catch (err) {
    console.warn('Mobile push dispatch skipped:', (err as Error).message);
  }
}

function lockUserForClockTampering(userId: string, clientIso: string | null, driftSeconds: number): void {
  const db = getDb();
  const user = db.users.find((u) => u.id === userId);
  if (!user) return;
  const serverNowIso = new Date().toISOString();
  user.isLocked = true;
  user.lockedReason = 'System date/time mismatch detected. Please contact IT Support to unlock your account.';
  user.lockedAt = serverNowIso;
  user.detectedClientTime = clientIso;
  user.serverTimeAtLock = serverNowIso;
  user.driftSeconds = driftSeconds;

  addSecurityIncident({
    userId: user.id,
    username: user.username,
    fullName: user.fullName,
    eventType: 'clock_drift',
    clientTime: clientIso,
    driftSeconds,
    detail: `Account automatically locked due to ${Math.abs(driftSeconds)}s clock drift (threshold: ${CLOCK_DRIFT_THRESHOLD}s).`,
  });

  revokeAllUserSessions(user.id);
  persistDb();
  broadcastEvent(
    'user:locked',
    {
      userId: user.id,
      reason: user.lockedReason,
      driftSeconds,
      serverTime: serverNowIso,
    },
    user.id,
  );
}

function getBearerToken(req: express.Request): string {
  const auth = req.headers.authorization;
  if (typeof auth === 'string' && auth.startsWith('Bearer ')) {
    return auth.slice(7).trim();
  }
  return '';
}

function requireAuth(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction,
): void {
  const token = getBearerToken(req);
  const sess = userSessions.get(token);
  if (!sess) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  const db = getDb();
  const user = db.users.find((u) => u.id === sess.userId);
  if (!user || !user.isActive) {
    userSessions.delete(token);
    res.status(401).json({ error: 'Account inactive or not found.' });
    return;
  }
  if (user.isLocked) {
    revokeAllUserSessions(user.id);
    res.status(423).json({
      error: user.lockedReason || 'Account locked. Please contact IT Support to unlock.',
      locked: true,
    });
    return;
  }

  // Server-authoritative clock-tampering detection on every authenticated request
  const clientTimeHeader =
    (req.headers['x-client-time'] as string | undefined) ||
    (typeof req.body?.clientTimestamp === 'string' ? req.body.clientTimestamp : undefined);
  const check = evaluateClockDrift(clientTimeHeader, Date.now(), CLOCK_DRIFT_THRESHOLD);
  if (check.tampered) {
    lockUserForClockTampering(user.id, check.clientIso, check.driftSeconds);
    res.status(423).json({
      error:
        'Your device clock differs significantly from the server clock. For audit integrity, your account has been locked. Please contact IT Support to unlock.',
      locked: true,
      driftSeconds: check.driftSeconds,
      serverTime: new Date().toISOString(),
    });
    return;
  }

  (req as express.Request & { authUserId?: string; authPermissions?: EffectivePermissions }).authUserId =
    user.id;
  (req as express.Request & { authUserId?: string; authPermissions?: EffectivePermissions }).authPermissions =
    getPermissionsForUser(user.id);
  next();
}

function getAuth(req: express.Request): { userId: string; permissions: EffectivePermissions } {
  const r = req as express.Request & { authUserId?: string; authPermissions?: EffectivePermissions };
  return {
    userId: r.authUserId || '',
    permissions: r.authPermissions || {
      isSuperAdmin: false,
      modules: {
        walkIn: { access: false, isAdmin: false },
        inventory: { access: false, isAdmin: false },
        queuing: { access: false, isAdmin: false },
        newsPortal: { access: false, isAdmin: false },
      },
    },
  };
}

function requireModuleAccess(moduleKey: ModuleKey, adminOnly = false) {
  return (req: express.Request, res: express.Response, next: express.NextFunction): void => {
    const { permissions } = getAuth(req);
    if (permissions.isSuperAdmin) {
      next();
      return;
    }
    const perm = permissions.modules[moduleKey];
    if (!perm?.access) {
      res.status(403).json({ error: `You do not have access to the ${moduleKey} module.` });
      return;
    }
    if (adminOnly && !perm.isAdmin) {
      res.status(403).json({ error: `Administrator rights for the ${moduleKey} module are required.` });
      return;
    }
    next();
  };
}

function requireSuperAdmin(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction,
): void {
  const { permissions } = getAuth(req);
  if (!permissions.isSuperAdmin) {
    res.status(403).json({ error: 'System Administrator privileges required.' });
    return;
  }
  next();
}

function requireItSupportAuth(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction,
): void {
  const token = getBearerToken(req);
  const sess = itSessions.get(token);
  if (!sess) {
    res.status(401).json({ error: 'IT Support authentication required.' });
    return;
  }
  // 2-hour TTL for IT Support unlock panel sessions
  if (Date.now() - sess.createdAt > 2 * 60 * 60 * 1000) {
    itSessions.delete(token);
    res.status(401).json({ error: 'IT Support session expired.' });
    return;
  }
  next();
}

function getTargetableWalkInUsers() {
  const db = getDb();
  return db.users
    .filter((u) => {
      if (!u.isActive) return false;
      const perms = computeEffectivePermissions(u.accountTypeIds, db.accountTypes);
      return perms.isSuperAdmin || perms.modules.walkIn.access;
    })
    .map(toPublicUser);
}

function saveBase64Upload(
  dataUrl: string,
  allowedMimePrefixes: string[],
  prefix: string,
): { url: string; mime: string } | null {
  const match = /^data:([a-zA-Z0-9+/.-]+);base64,(.+)$/.exec(dataUrl);
  if (!match) return null;
  const mime = match[1].toLowerCase();
  const base64Body = match[2];
  if (!allowedMimePrefixes.some((p) => mime.startsWith(p))) {
    return null;
  }
  const buffer = Buffer.from(base64Body, 'base64');
  // Limit uploaded files to 12 MB
  if (buffer.length > 12 * 1024 * 1024) {
    return null;
  }
  const extMap: Record<string, string> = {
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/jpg': 'jpg',
    'image/webp': 'webp',
    'image/gif': 'gif',
    'image/svg+xml': 'svg',
    'application/pdf': 'pdf',
    'video/mp4': 'mp4',
    'video/webm': 'webm',
  };
  const ext = extMap[mime] || 'bin';
  const fileName = `${prefix}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}.${ext}`;
  const resolved = path.resolve(UPLOADS_DIR, fileName);
  if (!resolved.startsWith(UPLOADS_DIR + path.sep)) {
    return null;
  }
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  fs.writeFileSync(resolved, buffer);
  return { url: `/api/uploads/${fileName}`, mime };
}

async function startServer(): Promise<void> {
  const dbInfo = await initDatabase();

  const app = express();
  app.set('trust proxy', true);

  // Allow mobile WebView origins (Capacitor Android/iOS), localhost with any port, and explicit configured origins
  const configuredOrigins = (process.env.CORS_ALLOWED_ORIGINS || '')
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  const allowedMobileOrigins = new Set([
    'http://localhost',
    'https://localhost',
    'http://127.0.0.1',
    'https://127.0.0.1',
    'capacitor://localhost',
    'ionic://localhost',
    ...configuredOrigins,
  ]);
  const isAllowedOrigin = (origin: string): boolean => {
    const normalized = origin.replace(/\/+$/, '');
    if (allowedMobileOrigins.has(normalized)) return true;
    try {
      const parsed = new URL(normalized);
      if (parsed.protocol === 'capacitor:' || parsed.protocol === 'ionic:') return true;
      if (
        (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
        (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
      ) {
        return true;
      }
    } catch {
      return false;
    }
    return false;
  };
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && isAllowedOrigin(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Accept,Authorization,Cache-Control,Content-Type,Pragma,X-Client-Time,X-File-Name,X-App-Version,X-Release-Notes',
      );
      if (req.headers['access-control-request-private-network'] === 'true') {
        res.setHeader('Access-Control-Allow-Private-Network', 'true');
      }
      if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
      }
    }
    next();
  });

  app.use(express.json({ limit: '18mb' }));

  // Serve uploaded files safely with path traversal prevention
  app.get('/api/uploads/:filename', (req, res) => {
    const rawName = asSafeString(req.params.filename, 140);
    const baseName = path.basename(rawName);
    const resolved = path.resolve(UPLOADS_DIR, baseName);
    if (!resolved.startsWith(UPLOADS_DIR + path.sep) || !fs.existsSync(resolved)) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }
    res.sendFile(resolved);
  });

  // Authoritative server time endpoint
  app.get('/api/time', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      serverTime: new Date().toISOString(),
      serverEpochMs: Date.now(),
      thresholdSeconds: CLOCK_DRIFT_THRESHOLD,
      databaseEngine: dbInfo.engine,
      mongoConnected: isMongoActive(),
    });
  });

  // Lightweight health check endpoint for mobile connection tests
  app.get('/api/health', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      serverTime: new Date().toISOString(),
      databaseEngine: dbInfo.engine,
      mongoConnected: isMongoActive(),
    });
  });

  // Public bootstrap data (company branding, kiosk target list, portal slides, queue board)
  app.get('/api/public/overview', (_req, res) => {
    const db = getDb();
    res.json({
      serverTime: new Date().toISOString(),
      companySettings: db.companySettings,
      portalMedia: db.portalMedia.filter((m) => m.active).sort((a, b) => a.order - b.order),
      stations: db.queueStations.map((s) => ({
        id: s.id,
        name: s.name,
        prefix: s.prefix,
        description: s.description,
        currentNumber: s.currentNumber,
        currentTicketCode: s.currentTicketCode,
        waitingCount: s.tickets.filter((t) => t.status === 'waiting').length,
        waitingTickets: s.tickets.filter((t) => t.status === 'waiting').slice(0, 6),
        updatedAt: s.updatedAt,
      })),
      walkInTargetUsers: getTargetableWalkInUsers().map((u) => ({
        id: u.id,
        fullName: u.fullName,
        position: u.position,
      })),
      agencies: [...db.agencies].sort((a, b) => a.name.localeCompare(b.name)),
    });
  });

  // ---- AGENCIES / ORGANIZATIONS ----
  app.get('/api/public/agencies', (_req, res) => {
    const db = getDb();
    res.json({ agencies: [...db.agencies].sort((a, b) => a.name.localeCompare(b.name)) });
  });

  app.get('/api/agencies', requireAuth, (_req, res) => {
    const db = getDb();
    res.json({ agencies: [...db.agencies].sort((a, b) => a.name.localeCompare(b.name)) });
  });

  app.post('/api/agencies', requireAuth, (req, res) => {
    const { permissions } = getAuth(req);
    if (!permissions.isSuperAdmin && !permissions.modules.walkIn.isAdmin) {
      res.status(403).json({ error: 'Only administrators can encode agencies or organizations.' });
      return;
    }
    const name = asSafeString(req.body?.name, 160);
    const acronym = asSafeString(req.body?.acronym, 32);
    const description = asSafeString(req.body?.description, 300);
    if (!name) {
      res.status(400).json({ error: 'Agency or organization name is required.' });
      return;
    }
    const db = getDb();
    if (db.agencies.some((a) => a.name.toLowerCase() === name.toLowerCase())) {
      res.status(409).json({ error: 'An agency with this name already exists.' });
      return;
    }
    const nowIso = new Date().toISOString();
    const record = {
      id: generateId('ag'),
      name,
      acronym,
      description,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    db.agencies.push(record);
    persistDb();
    broadcastEvent('agencies:updated', { agency: record });
    res.status(201).json({ agency: record });
  });

  app.put('/api/agencies/:id', requireAuth, (req, res) => {
    const { permissions } = getAuth(req);
    if (!permissions.isSuperAdmin && !permissions.modules.walkIn.isAdmin) {
      res.status(403).json({ error: 'Only administrators can update agencies or organizations.' });
      return;
    }
    const db = getDb();
    const record = db.agencies.find((a) => a.id === req.params.id);
    if (!record) {
      res.status(404).json({ error: 'Agency not found.' });
      return;
    }
    const name = asSafeString(req.body?.name, 160);
    if (!name) {
      res.status(400).json({ error: 'Agency or organization name is required.' });
      return;
    }
    if (db.agencies.some((a) => a.id !== record.id && a.name.toLowerCase() === name.toLowerCase())) {
      res.status(409).json({ error: 'Another agency with this name already exists.' });
      return;
    }
    record.name = name;
    record.acronym = asSafeString(req.body?.acronym, 32);
    record.description = asSafeString(req.body?.description, 300);
    record.updatedAt = new Date().toISOString();
    persistDb();
    broadcastEvent('agencies:updated', { agency: record });
    res.json({ agency: record });
  });

  app.delete('/api/agencies/:id', requireAuth, (req, res) => {
    const { permissions } = getAuth(req);
    if (!permissions.isSuperAdmin && !permissions.modules.walkIn.isAdmin) {
      res.status(403).json({ error: 'Only administrators can delete agencies or organizations.' });
      return;
    }
    const db = getDb();
    const idx = db.agencies.findIndex((a) => a.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Agency not found.' });
      return;
    }
    const [removed] = db.agencies.splice(idx, 1);
    persistDb();
    broadcastEvent('agencies:updated', { deletedId: removed.id });
    res.json({ ok: true });
  });

  // ---- AUTH ----
  app.post('/api/auth/login', (req, res) => {
    const username = asSafeString(req.body?.username, 80).toLowerCase();
    const password = asSafeString(req.body?.password, 200);
    const clientTime = req.body?.clientTimestamp ?? req.headers['x-client-time'];
    if (!username || !password) {
      res.status(400).json({ error: 'Username and password are required.' });
      return;
    }

    const db = getDb();
    const user = db.users.find((u) => u.username.toLowerCase() === username);
    if (!user || !verifyPassword(password, user.passwordHash)) {
      res.status(401).json({ error: 'Invalid username or password.' });
      return;
    }
    if (!user.isActive) {
      res.status(403).json({ error: 'This account has been deactivated by an administrator.' });
      return;
    }
    if (user.isLocked) {
      res.status(423).json({
        error: user.lockedReason || 'Account locked. Please contact IT Support to unlock.',
        locked: true,
      });
      return;
    }

    const check = evaluateClockDrift(clientTime as string | undefined, Date.now(), CLOCK_DRIFT_THRESHOLD);
    if (check.tampered) {
      lockUserForClockTampering(user.id, check.clientIso, check.driftSeconds);
      res.status(423).json({
        error:
          'Clock tampering detected: your device date/time does not match the office server. Your account has been locked. Please contact IT Support to unlock.',
        locked: true,
        driftSeconds: check.driftSeconds,
      });
      return;
    }

    const token = generateSessionToken();
    userSessions.set(token, { token, userId: user.id, createdAt: Date.now() });

    const permissions = getPermissionsForUser(user.id);
    res.json({
      token,
      user: toPublicUser(user),
      permissions,
      accountTypes: db.accountTypes,
      companySettings: db.companySettings,
      serverTime: new Date().toISOString(),
    });
  });

  app.post('/api/auth/logout', requireAuth, (req, res) => {
    const token = getBearerToken(req);
    userSessions.delete(token);
    res.json({ ok: true });
  });

  app.get('/api/auth/me', requireAuth, (req, res) => {
    const { userId, permissions } = getAuth(req);
    const db = getDb();
    const user = db.users.find((u) => u.id === userId);
    if (!user) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    res.json({
      user: toPublicUser(user),
      permissions,
      accountTypes: db.accountTypes,
      companySettings: db.companySettings,
      serverTime: new Date().toISOString(),
    });
  });

  // Periodic clock-integrity heartbeat
  app.post('/api/auth/heartbeat', requireAuth, (_req, res) => {
    res.json({ ok: true, serverTime: new Date().toISOString() });
  });

  app.post('/api/auth/change-password', requireAuth, (req, res) => {
    const { userId } = getAuth(req);
    const currentPassword = asSafeString(req.body?.currentPassword, 200);
    const newPassword = asSafeString(req.body?.newPassword, 200);
    if (newPassword.length < 4) {
      res.status(400).json({ error: 'New password must be at least 4 characters.' });
      return;
    }
    const db = getDb();
    const user = db.users.find((u) => u.id === userId);
    if (!user || !verifyPassword(currentPassword, user.passwordHash)) {
      res.status(400).json({ error: 'Current password is incorrect.' });
      return;
    }
    user.passwordHash = hashPassword(newPassword);
    persistDb();
    res.json({ ok: true });
  });

  // ---- ACCOUNT PANEL: PROFILE AVATAR & STATISTICS ----
  app.put('/api/account/avatar', requireAuth, (req, res) => {
    const { userId } = getAuth(req);
    const db = getDb();
    const user = db.users.find((u) => u.id === userId);
    if (!user) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }

    if (typeof req.body?.avatarDataUrl === 'string' && req.body.avatarDataUrl.startsWith('data:')) {
      const saved = saveBase64Upload(req.body.avatarDataUrl, ['image/'], 'avatar');
      if (!saved) {
        res.status(400).json({ error: 'Invalid image file. Use PNG, JPG, GIF, or WebP.' });
        return;
      }
      user.avatarUrl = saved.url;
    } else if (typeof req.body?.avatarUrl === 'string') {
      if (req.body.avatarUrl.trim() === '') {
        user.avatarUrl = null;
      } else {
        const safe = buildSafeUrl(req.body.avatarUrl);
        if (!safe) {
          res.status(400).json({ error: 'Invalid avatar URL.' });
          return;
        }
        user.avatarUrl = safe;
      }
    } else {
      res.status(400).json({ error: 'No avatar image provided.' });
      return;
    }

    persistDb();
    const pub = toPublicUser(user);
    broadcastEvent('user:updated', { user: pub });
    res.json({ user: pub });
  });

  app.get('/api/account/profile-stats', requireAuth, (req, res) => {
    const { userId } = getAuth(req);
    const db = getDb();
    const user = db.users.find((u) => u.id === userId);
    if (!user) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }

    const handledEntries = db.walkIns.flatMap((w) =>
      w.entries.filter((e) => e.targetUserId === userId),
    );
    const completedEntries = handledEntries.filter((e) => e.status === 'completed');
    const activeEntries = handledEntries.filter(
      (e) => e.status === 'pending' || e.status === 'notified' || e.status === 'accepted' || e.status === 'in_progress',
    );
    const totalDuration = completedEntries.reduce((sum, e) => sum + (e.durationSeconds || 0), 0);
    const avgHandlingSeconds =
      completedEntries.length > 0 ? Math.round(totalDuration / completedEntries.length) : 0;

    const queueStationsAssigned = db.queueStations.filter((s) =>
      s.assignedUserIds.includes(userId),
    ).length;

    const inventoryActions = db.inventoryLogs.filter((l) => l.actorUserId === userId).length;
    const inventoryAssignedItems = db.inventoryItems.filter(
      (i) => i.stockScope === 'assigned' && i.assignedUserId === userId && i.quantity > 0,
    ).length;

    const chatMessagesSent = db.chatMessages.filter((m) => m.senderId === userId).length;

    const allRequests = Array.isArray(db.internalRequests) ? db.internalRequests : [];
    const requestsSent = allRequests.filter((r) => r.requesterId === userId).length;
    const received = allRequests.filter((r) => r.targetUserId === userId);
    const requestsReceived = received.length;
    const requestsPending = received.filter(
      (r) => r.status === 'open' || r.status === 'in_progress',
    ).length;
    const requestsCompleted = received.filter((r) => r.status === 'completed').length;

    const accountTypes = user.accountTypeIds
      .map((id) => db.accountTypes.find((t) => t.id === id)?.name)
      .filter((n): n is string => Boolean(n));

    res.json({
      serverTime: new Date().toISOString(),
      memberSince: user.createdAt,
      accountTypes,
      walkInsHandled: handledEntries.length,
      walkInsCompleted: completedEntries.length,
      walkInsActive: activeEntries.length,
      avgHandlingSeconds,
      queueStationsAssigned,
      inventoryActions,
      inventoryAssignedItems,
      chatMessagesSent,
      requestsSent,
      requestsReceived,
      requestsPending,
      requestsCompleted,
    });
  });

  // ---- PUSH TOKEN REGISTRATION (for mobile companion app) ----
  app.post('/api/push/register', requireAuth, (req, res) => {
    const { userId } = getAuth(req);
    const token = asSafeString(req.body?.token, 400);
    const platform = asSafeString(req.body?.platform, 20) || 'web';
    const deviceName = asSafeString(req.body?.deviceName, 120) || 'Office Device';
    if (!token) {
      res.status(400).json({ error: 'Push token is required.' });
      return;
    }
    const db = getDb();
    const user = db.users.find((u) => u.id === userId);
    if (!user) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    if (!user.pushTokens.some((t) => t.token === token)) {
      user.pushTokens.push({ token, platform, deviceName, registeredAt: new Date().toISOString() });
      persistDb();
    }
    res.json({ ok: true });
  });

  // ---- DASHBOARD SUMMARY ----
  app.get('/api/dashboard/summary', requireAuth, (req, res) => {
    const { userId } = getAuth(req);
    const db = getDb();
    const todayPrefix = new Date().toISOString().slice(0, 10);
    const todayWalkIns = db.walkIns.filter((w) => w.createdAt.startsWith(todayPrefix));
    const activeWalkIns = db.walkIns.filter((w) => w.overallStatus !== 'completed');
    const waitingTicketsTotal = db.queueStations.reduce(
      (sum, s) => sum + s.tickets.filter((t) => t.status === 'waiting').length,
      0,
    );
    const criticalItems = db.inventoryItems.filter(
      (i) => classifyStockStatus(i.quantity, i.restockAmount, i.criticalAmount) === 'critical',
    );
    const restockItems = db.inventoryItems.filter(
      (i) => classifyStockStatus(i.quantity, i.restockAmount, i.criticalAmount) === 'restock',
    );
    const unreadNotifications = db.notifications.filter((n) => n.userId === userId && !n.read).length;

    res.json({
      serverTime: new Date().toISOString(),
      stats: {
        todayWalkIns: todayWalkIns.length,
        totalWalkIns: db.walkIns.length,
        activeWalkIns: activeWalkIns.length,
        stationCount: db.queueStations.length,
        waitingTicketsTotal,
        criticalStockCount: criticalItems.length,
        restockStockCount: restockItems.length,
        totalInventoryItems: db.inventoryItems.length,
        activeUsers: db.users.filter((u) => u.isActive && !u.isLocked).length,
        lockedUsers: db.users.filter((u) => u.isLocked).length,
        unreadNotifications,
      },
      recentWalkIns: db.walkIns.slice(0, 5),
      lowStockItems: [...criticalItems, ...restockItems].slice(0, 6),
      stations: db.queueStations.map((s) => ({
        id: s.id,
        name: s.name,
        prefix: s.prefix,
        currentTicketCode: s.currentTicketCode,
        waitingCount: s.tickets.filter((t) => t.status === 'waiting').length,
      })),
    });
  });

  // ---- DIRECTORY & SETTINGS ----
  app.get('/api/users/directory', requireAuth, (_req, res) => {
    const db = getDb();
    res.json({
      users: db.users.map(toPublicUser),
      walkInTargets: getTargetableWalkInUsers(),
      accountTypes: db.accountTypes,
    });
  });

  app.get('/api/settings', requireAuth, (_req, res) => {
    res.json({ companySettings: getDb().companySettings });
  });

  app.put('/api/settings', requireAuth, (req, res) => {
    const { permissions } = getAuth(req);
    const canEditBranding =
      permissions.isSuperAdmin ||
      permissions.modules.newsPortal.isAdmin ||
      permissions.modules.newsPortal.access ||
      permissions.modules.walkIn.isAdmin;
    if (!canEditBranding) {
      res.status(403).json({ error: 'Only Administrators, Walk-In Admins, or News Portal staff can edit branding settings.' });
      return;
    }
    const db = getDb();
    const companyName = asSafeString(req.body?.companyName, 140);
    if (companyName) db.companySettings.companyName = companyName;

    if (typeof req.body?.companyLogoDataUrl === 'string' && req.body.companyLogoDataUrl.startsWith('data:')) {
      const saved = saveBase64Upload(req.body.companyLogoDataUrl, ['image/'], 'logo');
      if (saved) db.companySettings.companyLogo = saved.url;
    } else if (typeof req.body?.companyLogo === 'string') {
      const safe = buildSafeUrl(req.body.companyLogo);
      if (safe) db.companySettings.companyLogo = safe;
    }

    if (typeof req.body?.kioskBackgroundDataUrl === 'string' && req.body.kioskBackgroundDataUrl.startsWith('data:')) {
      const savedBg = saveBase64Upload(req.body.kioskBackgroundDataUrl, ['image/'], 'kiosk_bg');
      if (savedBg) db.companySettings.kioskBackgroundUrl = savedBg.url;
    } else if (typeof req.body?.kioskBackgroundUrl === 'string') {
      const safeBg = buildSafeUrl(req.body.kioskBackgroundUrl);
      if (safeBg || req.body.kioskBackgroundUrl.trim() === '') {
        db.companySettings.kioskBackgroundUrl = safeBg;
      }
    }

    if (typeof req.body?.portalLogoDataUrl === 'string' && req.body.portalLogoDataUrl.startsWith('data:')) {
      const savedPortalLogo = saveBase64Upload(req.body.portalLogoDataUrl, ['image/'], 'portal_logo');
      if (savedPortalLogo) db.companySettings.portalLogoUrl = savedPortalLogo.url;
    } else if (typeof req.body?.portalLogoUrl === 'string') {
      if (req.body.portalLogoUrl.trim() === '') {
        db.companySettings.portalLogoUrl = '';
      } else {
        const safePLogo = buildSafeUrl(req.body.portalLogoUrl);
        if (safePLogo) db.companySettings.portalLogoUrl = safePLogo;
      }
    }

    if (Array.isArray(req.body?.marqueeItems)) {
      db.companySettings.marqueeItems = sanitizeStringArray(req.body.marqueeItems, 20);
    }
    if (req.body?.slideDurationSeconds !== undefined) {
      db.companySettings.slideDurationSeconds = asSafeNumber(req.body.slideDurationSeconds, 9, 3, 60);
    }
    if (typeof req.body?.voicePhraseTemplate === 'string' && req.body.voicePhraseTemplate.trim()) {
      db.companySettings.voicePhraseTemplate = asSafeString(req.body.voicePhraseTemplate, 220);
    }
    db.companySettings.updatedAt = new Date().toISOString();
    persistDb();
    broadcastEvent('portal:updated', { companySettings: db.companySettings });
    res.json({ companySettings: db.companySettings });
  });

  // ---- ADMIN: ACCOUNT TYPES & USERS ----
  app.get('/api/admin/account-types', requireAuth, requireSuperAdmin, (_req, res) => {
    res.json({ accountTypes: getDb().accountTypes });
  });

  app.post('/api/admin/account-types', requireAuth, requireSuperAdmin, (req, res) => {
    const name = asSafeString(req.body?.name, 80);
    if (!name) {
      res.status(400).json({ error: 'Account type name is required.' });
      return;
    }
    const db = getDb();
    const rawPerms = req.body?.permissions || {};
    const permissions = {} as AccountType['permissions'];
    for (const key of MODULE_KEYS) {
      const p = rawPerms[key] || {};
      const isAdmin = Boolean(p.isAdmin);
      permissions[key] = { access: isAdmin || Boolean(p.access), isAdmin };
    }
    const newType: AccountType = {
      id: generateId('type'),
      name,
      description: asSafeString(req.body?.description, 260),
      isSuperAdmin: Boolean(req.body?.isSuperAdmin),
      permissions,
      createdAt: new Date().toISOString(),
    };
    db.accountTypes.push(newType);
    persistDb();
    broadcastEvent('rbac:updated', { accountTypes: db.accountTypes });
    res.status(201).json({ accountType: newType });
  });

  app.put('/api/admin/account-types/:id', requireAuth, requireSuperAdmin, (req, res) => {
    const db = getDb();
    const type = db.accountTypes.find((t) => t.id === req.params.id);
    if (!type) {
      res.status(404).json({ error: 'Account type not found.' });
      return;
    }
    const name = asSafeString(req.body?.name, 80);
    if (name) type.name = name;
    if (req.body?.description !== undefined) {
      type.description = asSafeString(req.body.description, 260);
    }
    if (type.id !== 'type_super_admin' && req.body?.isSuperAdmin !== undefined) {
      type.isSuperAdmin = Boolean(req.body.isSuperAdmin);
    }
    if (req.body?.permissions) {
      for (const key of MODULE_KEYS) {
        const p = req.body.permissions[key];
        if (p !== undefined) {
          const isAdmin = type.id === 'type_super_admin' ? true : Boolean(p.isAdmin);
          type.permissions[key] = {
            access: type.id === 'type_super_admin' ? true : isAdmin || Boolean(p.access),
            isAdmin,
          };
        }
      }
    }
    persistDb();
    broadcastEvent('rbac:updated', { accountTypes: db.accountTypes });
    res.json({ accountType: type });
  });

  app.delete('/api/admin/account-types/:id', requireAuth, requireSuperAdmin, (req, res) => {
    const db = getDb();
    if (req.params.id === 'type_super_admin') {
      res.status(400).json({ error: 'The default System Administrator account type cannot be deleted.' });
      return;
    }
    const idx = db.accountTypes.findIndex((t) => t.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Account type not found.' });
      return;
    }
    const inUse = db.users.some((u) => u.accountTypeIds.includes(req.params.id));
    if (inUse) {
      res.status(400).json({ error: 'Cannot delete an account type currently assigned to users.' });
      return;
    }
    db.accountTypes.splice(idx, 1);
    persistDb();
    res.json({ ok: true });
  });

  app.get('/api/admin/users', requireAuth, requireSuperAdmin, (_req, res) => {
    res.json({ users: getDb().users.map(toPublicUser) });
  });

  app.post('/api/admin/users', requireAuth, requireSuperAdmin, (req, res) => {
    const firstName = asSafeString(req.body?.firstName, 80);
    const middleName = asSafeString(req.body?.middleName, 80);
    const lastName = asSafeString(req.body?.lastName, 80);
    const suffix = asSafeString(req.body?.suffix, 20);
    const username = asSafeString(req.body?.username, 60).toLowerCase();
    const password = asSafeString(req.body?.password, 200);
    const email = asSafeString(req.body?.email, 120);
    const position = asSafeString(req.body?.position, 100);
    const accountTypeIds = sanitizeStringArray(req.body?.accountTypeIds, 20);

    if (!firstName || !lastName || !username || !password || !email || !position) {
      res.status(400).json({ error: 'First name, last name, username, password, email, and position are required.' });
      return;
    }
    if (accountTypeIds.length === 0) {
      res.status(400).json({ error: 'Assign at least one account type.' });
      return;
    }

    const db = getDb();
    if (db.users.some((u) => u.username.toLowerCase() === username)) {
      res.status(409).json({ error: 'Username is already taken.' });
      return;
    }
    const validTypeIds = accountTypeIds.filter((id) => db.accountTypes.some((t) => t.id === id));
    if (validTypeIds.length === 0) {
      res.status(400).json({ error: 'Selected account types are invalid.' });
      return;
    }

    const newUser = {
      id: generateId('usr'),
      firstName,
      middleName,
      lastName,
      suffix,
      fullName: formatFullName({ firstName, middleName, lastName, suffix }),
      accountTypeIds: validTypeIds,
      username,
      passwordHash: hashPassword(password),
      email,
      position,
      isActive: true,
      isLocked: false,
      lockedReason: null,
      lockedAt: null,
      detectedClientTime: null,
      serverTimeAtLock: null,
      driftSeconds: null,
      pushTokens: [],
      createdAt: new Date().toISOString(),
    };
    db.users.push(newUser);
    persistDb();
    res.status(201).json({ user: toPublicUser(newUser) });
  });

  app.put('/api/admin/users/:id', requireAuth, requireSuperAdmin, (req, res) => {
    const db = getDb();
    const user = db.users.find((u) => u.id === req.params.id);
    if (!user) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    if (req.body?.firstName !== undefined) user.firstName = asSafeString(req.body.firstName, 80) || user.firstName;
    if (req.body?.middleName !== undefined) user.middleName = asSafeString(req.body.middleName, 80);
    if (req.body?.lastName !== undefined) user.lastName = asSafeString(req.body.lastName, 80) || user.lastName;
    if (req.body?.suffix !== undefined) user.suffix = asSafeString(req.body.suffix, 20);
    user.fullName = formatFullName({
      firstName: user.firstName,
      middleName: user.middleName,
      lastName: user.lastName,
      suffix: user.suffix,
    });
    if (req.body?.email !== undefined) user.email = asSafeString(req.body.email, 120) || user.email;
    if (req.body?.position !== undefined) user.position = asSafeString(req.body.position, 100) || user.position;
    if (Array.isArray(req.body?.accountTypeIds)) {
      const valid = sanitizeStringArray(req.body.accountTypeIds, 20).filter((id) =>
        db.accountTypes.some((t) => t.id === id),
      );
      if (valid.length > 0) user.accountTypeIds = valid;
    }
    if (req.body?.isActive !== undefined && user.id !== 'usr_admin') {
      user.isActive = Boolean(req.body.isActive);
      if (!user.isActive) revokeAllUserSessions(user.id);
    }
    if (typeof req.body?.newPassword === 'string' && req.body.newPassword.trim().length >= 4) {
      user.passwordHash = hashPassword(req.body.newPassword.trim());
    }
    persistDb();
    res.json({ user: toPublicUser(user) });
  });

  // ---- WALK-IN CLIENT MANAGEMENT ----
  function createWalkInRecord(body: Record<string, unknown>, actorId: string | null, actorName: string, source: 'front_desk' | 'kiosk') {
    const db = getDb();
    const firstName = asSafeString(body?.firstName, 80);
    const middleName = asSafeString(body?.middleName, 80);
    const lastName = asSafeString(body?.lastName, 80);
    const suffix = asSafeString(body?.suffix, 20);
    const agency = asSafeString(body?.agency, 140);
    const rawEntries = Array.isArray(body?.entries) ? body.entries : [];

    if (!firstName || !lastName || !agency) {
      return { error: 'First name, last name, and agency/organization are required.', status: 400 };
    }
    if (rawEntries.length === 0) {
      return { error: 'Add at least one purpose and target person.', status: 400 };
    }

    const allowedTargets = getTargetableWalkInUsers();
    const entries: WalkInPurposeEntry[] = [];
    for (const raw of rawEntries) {
      const purpose = asSafeString((raw as { purpose?: unknown })?.purpose, 260);
      const targetUserId = asSafeString((raw as { targetUserId?: unknown })?.targetUserId, 80);
      const target = allowedTargets.find((u) => u.id === targetUserId);
      if (!purpose || !target) {
        return { error: 'Every transaction row requires a purpose and an authorized target person.', status: 400 };
      }
      entries.push({
        id: generateId('wke'),
        purpose,
        targetUserId: target.id,
        targetUserName: target.fullName,
        status: 'pending',
        notifiedAt: null,
        acceptedAt: null,
        timeStart: null,
        timeEnd: null,
        durationSeconds: null,
      });
    }

    const nowIso = new Date().toISOString();
    const record: WalkInTransaction = {
      id: generateId('wk'),
      referenceCode: nextWalkInRefCode(),
      firstName,
      middleName,
      lastName,
      suffix,
      fullName: formatFullName({ firstName, middleName, lastName, suffix }),
      agency,
      entries,
      overallStatus: 'pending',
      registeredByUserId: actorId,
      registeredByName: actorName,
      source,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    db.walkIns.unshift(record);
    persistDb();
    broadcastEvent('walkin:created', record);

    // Notify target officers immediately when registered from kiosk
    if (source === 'kiosk') {
      for (const entry of record.entries) {
        entry.status = 'notified';
        entry.notifiedAt = nowIso;
        pushNotification({
          userId: entry.targetUserId,
          type: 'walkin',
          title: `Client Waiting: ${record.fullName}`,
          body: `${entry.purpose} (${record.agency})`,
          voicePhrase: db.companySettings.voicePhraseTemplate,
          targetModule: 'walkIn',
          relatedId: record.id,
        });
      }
      record.overallStatus = computeOverallWalkInStatus(record.entries);
      persistDb();
      broadcastEvent('walkin:updated', record);
    }

    return { record };
  }

  // Public self-service kiosk submission
  app.post('/api/public/kiosk/walk-in', (req, res) => {
    const result = createWalkInRecord(req.body || {}, null, 'Visitor Kiosk', 'kiosk');
    if ('error' in result) {
      res.status(result.status || 400).json({ error: result.error });
      return;
    }
    res.status(201).json({ transaction: result.record });
  });

  app.get('/api/walk-in/targets', requireAuth, requireModuleAccess('walkIn'), (_req, res) => {
    res.json({ targets: getTargetableWalkInUsers() });
  });

  // Paginated, filtered Walk-In Transaction Logs
  app.get('/api/walk-in/transactions', requireAuth, requireModuleAccess('walkIn'), (req, res) => {
    const db = getDb();
    const search = asSafeString(req.query.search, 120).toLowerCase();
    const status = asSafeString(req.query.status, 30);
    const targetUserId = asSafeString(req.query.targetUserId, 80);
    const dateFrom = asSafeString(req.query.dateFrom, 20);
    const dateTo = asSafeString(req.query.dateTo, 20);
    const mineOnly = req.query.mineOnly === 'true';
    const { userId } = getAuth(req);
    const page = asSafeNumber(req.query.page, 1, 1, 10000);
    const limit = asSafeNumber(req.query.limit, 15, 5, 100);

    let filtered = db.walkIns.slice();
    if (search) {
      filtered = filtered.filter(
        (w) =>
          w.fullName.toLowerCase().includes(search) ||
          w.agency.toLowerCase().includes(search) ||
          w.referenceCode.toLowerCase().includes(search) ||
          w.entries.some(
            (e) =>
              e.purpose.toLowerCase().includes(search) ||
              e.targetUserName.toLowerCase().includes(search),
          ),
      );
    }
    if (status && status !== 'all') {
      filtered = filtered.filter((w) => w.overallStatus === status);
    }
    if (targetUserId && targetUserId !== 'all') {
      filtered = filtered.filter((w) => w.entries.some((e) => e.targetUserId === targetUserId));
    }
    if (mineOnly) {
      filtered = filtered.filter((w) => w.entries.some((e) => e.targetUserId === userId));
    }
    if (dateFrom) {
      filtered = filtered.filter((w) => w.createdAt.slice(0, 10) >= dateFrom);
    }
    if (dateTo) {
      filtered = filtered.filter((w) => w.createdAt.slice(0, 10) <= dateTo);
    }

    const focusId = asSafeString(req.query.focusId, 120);
    let effectivePage = page;
    let focusFound = false;
    if (focusId) {
      const idx = filtered.findIndex((w) => w.id === focusId);
      if (idx !== -1) {
        effectivePage = Math.floor(idx / limit) + 1;
        focusFound = true;
      }
    }

    res.json({ ...paginateSlice(filtered, effectivePage, limit), focusFound });
  });

  app.post('/api/walk-in/transactions', requireAuth, requireModuleAccess('walkIn'), (req, res) => {
    const { userId } = getAuth(req);
    const db = getDb();
    const actor = db.users.find((u) => u.id === userId);
    const result = createWalkInRecord(req.body || {}, userId, actor?.fullName || 'Front Desk', 'front_desk');
    if ('error' in result) {
      res.status(result.status || 400).json({ error: result.error });
      return;
    }
    res.status(201).json({ transaction: result.record });
  });

  app.post('/api/walk-in/transactions/:id/entries/:entryId/action', requireAuth, requireModuleAccess('walkIn'), (req, res) => {
    const action = asSafeString(req.body?.action, 30);
    const { userId } = getAuth(req);
    const db = getDb();
    const actor = db.users.find((u) => u.id === userId);
    const record = db.walkIns.find((w) => w.id === req.params.id);
    if (!record) {
      res.status(404).json({ error: 'Walk-in record not found.' });
      return;
    }
    const entry = record.entries.find((e) => e.id === req.params.entryId);
    if (!entry) {
      res.status(404).json({ error: 'Purpose transaction entry not found.' });
      return;
    }

    const nowIso = new Date().toISOString();
    if (action === 'notify') {
      entry.status = 'notified';
      entry.notifiedAt = nowIso;
      pushNotification({
        userId: entry.targetUserId,
        type: 'walkin',
        title: `Client Waiting: ${record.fullName}`,
        body: `${entry.purpose} (${record.agency})`,
        voicePhrase: db.companySettings.voicePhraseTemplate,
        targetModule: 'walkIn',
        relatedId: record.id,
      });
    } else if (action === 'accept') {
      entry.status = 'accepted';
      entry.acceptedAt = nowIso;
      // Notify front desk registrant and all front desk admins
      const notifyIds = new Set<string>();
      if (record.registeredByUserId && record.registeredByUserId !== userId) {
        notifyIds.add(record.registeredByUserId);
      }
      for (const u of db.users) {
        if (u.id === userId) continue;
        const p = computeEffectivePermissions(u.accountTypeIds, db.accountTypes);
        if (p.isSuperAdmin || p.modules.walkIn.isAdmin) notifyIds.add(u.id);
      }
      for (const targetId of notifyIds) {
        pushNotification({
          userId: targetId,
          type: 'walkin_accepted',
          title: `${entry.targetUserName} is Ready`,
          body: `Accepted walk-in client ${record.fullName} for "${entry.purpose}".`,
          voicePhrase: null,
          targetModule: 'walkIn',
          relatedId: record.id,
        });
      }
    } else if (action === 'start') {
      entry.status = 'in_progress';
      if (!entry.timeStart) entry.timeStart = nowIso;
      if (!entry.acceptedAt) entry.acceptedAt = nowIso;
    } else if (action === 'finish') {
      entry.status = 'completed';
      if (!entry.timeStart) entry.timeStart = nowIso;
      entry.timeEnd = nowIso;
      entry.durationSeconds = Math.max(
        1,
        Math.round((Date.parse(entry.timeEnd) - Date.parse(entry.timeStart)) / 1000),
      );
    } else {
      res.status(400).json({ error: 'Unknown action.' });
      return;
    }

    record.overallStatus = computeOverallWalkInStatus(record.entries);
    record.updatedAt = nowIso;
    persistDb();
    broadcastEvent('walkin:updated', { ...record, lastActionBy: actor?.fullName || 'Staff' });
    res.json({ transaction: record });
  });

  // Certificate of Appearance Builder
  app.get('/api/walk-in/certificate-template', requireAuth, requireModuleAccess('walkIn'), (_req, res) => {
    const tpl = getDb().certificateTemplate;
    res.json({ template: { ...tpl, fields: ensureAllCertificateFields(tpl.fields) } });
  });

  // Staff-allowed endpoint: pick certifying staff signatory only (cannot edit layout/text/logo)
  app.put('/api/walk-in/certificate-template/signatory', requireAuth, requireModuleAccess('walkIn'), (req, res) => {
    const db = getDb();
    const signatoryUserId = asSafeString(req.body?.signatoryUserId, 80);
    if (!signatoryUserId) {
      res.status(400).json({ error: 'Please select a certifying staff member.' });
      return;
    }
    const sigUser = db.users.find((u) => u.id === signatoryUserId && u.isActive);
    if (!sigUser) {
      res.status(404).json({ error: 'Selected staff member was not found or is inactive.' });
      return;
    }
    const tpl = db.certificateTemplate;
    tpl.signatoryUserId = sigUser.id;
    tpl.signatoryName = sigUser.fullName;
    tpl.signatoryTitle = sigUser.position;
    tpl.updatedAt = new Date().toISOString();
    persistDb();
    const normalized = { ...tpl, fields: ensureAllCertificateFields(tpl.fields) };
    broadcastEvent('certificate:updated', { template: normalized });
    res.json({ template: normalized });
  });

  app.put('/api/walk-in/certificate-template', requireAuth, requireModuleAccess('walkIn', true), (req, res) => {
    const db = getDb();
    const tpl = db.certificateTemplate;

    if (typeof req.body?.logoDataUrl === 'string' && req.body.logoDataUrl.startsWith('data:')) {
      const saved = saveBase64Upload(req.body.logoDataUrl, ['image/'], 'cert_logo');
      if (saved) tpl.logoUrl = saved.url;
    } else if (typeof req.body?.logoUrl === 'string') {
      const safe = buildSafeUrl(req.body.logoUrl);
      if (safe) tpl.logoUrl = safe;
    }

    if (req.body?.agencyHeaderLine1 !== undefined) tpl.agencyHeaderLine1 = asSafeString(req.body.agencyHeaderLine1, 140);
    if (req.body?.agencyHeaderLine2 !== undefined) tpl.agencyHeaderLine2 = asSafeString(req.body.agencyHeaderLine2, 140);
    if (req.body?.title !== undefined) tpl.title = asSafeString(req.body.title, 100);
    if (req.body?.subtitle !== undefined) tpl.subtitle = asSafeString(req.body.subtitle, 140);
    if (req.body?.bodyText !== undefined) tpl.bodyText = asSafeString(req.body.bodyText, 800);
    if (req.body?.officialName !== undefined) tpl.officialName = asSafeString(req.body.officialName, 120);
    if (req.body?.officialTitle !== undefined) tpl.officialTitle = asSafeString(req.body.officialTitle, 120);
    if (req.body?.footerNote !== undefined) tpl.footerNote = asSafeString(req.body.footerNote, 320);

    if (req.body?.signatoryUserId !== undefined) {
      const sigUser = db.users.find((u) => u.id === req.body.signatoryUserId);
      if (sigUser) {
        tpl.signatoryUserId = sigUser.id;
        tpl.signatoryName = sigUser.fullName;
        tpl.signatoryTitle = sigUser.position;
      }
    }
    if (Array.isArray(req.body?.fields)) {
      const sanitized = req.body.fields.slice(0, 24).map((f: Record<string, unknown>) => ({
        id: asSafeString(f.id, 40),
        label: asSafeString(f.label, 60),
        xPercent: asSafeNumber(f.xPercent, 50, 4, 96),
        yPercent: asSafeNumber(f.yPercent, 50, 4, 96),
        fontSize: asSafeNumber(f.fontSize, 13, 8, 48),
        visible: Boolean(f.visible),
        bold: Boolean(f.bold),
        align: f.align === 'left' || f.align === 'right' ? f.align : 'center',
      }));
      tpl.fields = ensureAllCertificateFields(sanitized);
    }
    tpl.updatedAt = new Date().toISOString();
    persistDb();
    const normalized = { ...tpl, fields: ensureAllCertificateFields(tpl.fields) };
    broadcastEvent('certificate:updated', { template: normalized });
    res.json({ template: normalized });
  });

  // ---- CLIENT QUEUING MANAGEMENT ----
  app.get('/api/queuing/stations', requireAuth, requireModuleAccess('queuing'), (_req, res) => {
    res.json({ stations: getDb().queueStations });
  });

  app.get('/api/queuing/stations/:id/qr', requireAuth, requireModuleAccess('queuing'), async (req, res) => {
    const db = getDb();
    const station = db.queueStations.find((s) => s.id === req.params.id);
    if (!station) {
      res.status(404).json({ error: 'Station not found.' });
      return;
    }
    const baseUrl = (process.env.APP_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
    const ticketUrl = `${baseUrl}/?mode=queue-ticket&station=${encodeURIComponent(station.id)}`;
    const qrDataUrl = await QRCode.toDataURL(ticketUrl, {
      margin: 2,
      width: 320,
      color: { dark: '#0F172A', light: '#FFFFFF' },
    });
    res.json({ stationId: station.id, stationName: station.name, prefix: station.prefix, ticketUrl, qrDataUrl });
  });

  app.post('/api/queuing/stations', requireAuth, requireModuleAccess('queuing', true), (req, res) => {
    const name = asSafeString(req.body?.name, 80);
    if (!name) {
      res.status(400).json({ error: 'Station name is required.' });
      return;
    }
    const prefix = deriveStationPrefix(name, asSafeString(req.body?.prefix, 4));
    const db = getDb();
    const station: QueueStation = {
      id: generateId('stn'),
      name,
      prefix,
      description: asSafeString(req.body?.description, 200),
      assignedUserIds: sanitizeStringArray(req.body?.assignedUserIds, 20),
      lastIssuedNumber: 0,
      currentNumber: 0,
      currentTicketCode: null,
      tickets: [],
      updatedAt: new Date().toISOString(),
    };
    db.queueStations.push(station);
    persistDb();
    broadcastEvent('queue:updated', { stations: db.queueStations });
    res.status(201).json({ station });
  });

  app.put('/api/queuing/stations/:id', requireAuth, requireModuleAccess('queuing'), (req, res) => {
    const { userId, permissions } = getAuth(req);
    const db = getDb();
    const station = db.queueStations.find((s) => s.id === req.params.id);
    if (!station) {
      res.status(404).json({ error: 'Station not found.' });
      return;
    }
    const isAdmin = permissions.isSuperAdmin || permissions.modules.queuing.isAdmin;
    const isAssigned = station.assignedUserIds.includes(userId);
    if (!isAdmin && !isAssigned) {
      res.status(403).json({
        error: 'Only queue administrators or staff assigned to this station can edit it.',
      });
      return;
    }
    if (req.body?.prefix !== undefined) {
      station.prefix = deriveStationPrefix(station.name, asSafeString(req.body.prefix, 4));
    }
    if (isAdmin) {
      if (req.body?.name !== undefined) {
        const name = asSafeString(req.body.name, 80);
        if (name) station.name = name;
      }
      if (req.body?.description !== undefined) station.description = asSafeString(req.body.description, 200);
      if (Array.isArray(req.body?.assignedUserIds)) {
        station.assignedUserIds = sanitizeStringArray(req.body.assignedUserIds, 20);
      }
    }
    station.updatedAt = new Date().toISOString();
    persistDb();
    broadcastEvent('queue:updated', { stations: db.queueStations });
    res.json({ station });
  });

  app.delete('/api/queuing/stations/:id', requireAuth, requireModuleAccess('queuing', true), (req, res) => {
    const db = getDb();
    const idx = db.queueStations.findIndex((s) => s.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Station not found.' });
      return;
    }
    db.queueStations.splice(idx, 1);
    persistDb();
    broadcastEvent('queue:updated', { stations: db.queueStations });
    res.json({ ok: true });
  });

  app.post('/api/queuing/stations/:id/call-next', requireAuth, requireModuleAccess('queuing'), (req, res) => {
    const { userId } = getAuth(req);
    const db = getDb();
    const station = db.queueStations.find((s) => s.id === req.params.id);
    if (!station) {
      res.status(404).json({ error: 'Station not found.' });
      return;
    }
    if (!station.assignedUserIds.includes(userId)) {
      res.status(403).json({
        error: 'Only staff assigned to this station can control its queuing number.',
      });
      return;
    }
    const nowIso = new Date().toISOString();
    const serving = station.tickets.find((t) => t.status === 'serving');
    if (serving) {
      serving.status = 'completed';
      serving.completedAt = nowIso;
    }
    const nextTicket = station.tickets.find((t) => t.status === 'waiting');
    if (nextTicket) {
      nextTicket.status = 'serving';
      nextTicket.calledAt = nowIso;
      station.currentNumber = nextTicket.number;
      station.currentTicketCode = nextTicket.code;
    } else {
      station.currentTicketCode = null;
    }
    station.updatedAt = nowIso;
    persistDb();
    broadcastEvent('queue:updated', {
      stations: db.queueStations,
      calledTicket: nextTicket || null,
      calledStationId: station.id,
      calledStationName: station.name,
    });
    res.json({ station, calledTicket: nextTicket || null });
  });

  app.post('/api/queuing/stations/:id/reset', requireAuth, requireModuleAccess('queuing', true), (req, res) => {
    const db = getDb();
    const station = db.queueStations.find((s) => s.id === req.params.id);
    if (!station) {
      res.status(404).json({ error: 'Station not found.' });
      return;
    }
    station.lastIssuedNumber = 0;
    station.currentNumber = 0;
    station.currentTicketCode = null;
    station.tickets = [];
    station.updatedAt = new Date().toISOString();
    persistDb();
    broadcastEvent('queue:updated', { stations: db.queueStations });
    res.json({ station });
  });

  // Public QR ticket issuance / lookup bound to client's localStorage ticket id
  app.post('/api/public/queue/:stationId/ticket', (req, res) => {
    const db = getDb();
    const station = db.queueStations.find((s) => s.id === req.params.stationId);
    if (!station) {
      res.status(404).json({ error: 'Queue station not found.' });
      return;
    }
    const existingTicketCode = asSafeString(req.body?.existingTicketCode, 20);
    if (existingTicketCode) {
      const existing = station.tickets.find((t) => t.code === existingTicketCode);
      if (existing) {
        res.json({
          station: {
            id: station.id,
            name: station.name,
            prefix: station.prefix,
            currentTicketCode: station.currentTicketCode,
            waitingCount: station.tickets.filter((t) => t.status === 'waiting').length,
          },
          ticket: existing,
          reused: true,
        });
        return;
      }
    }

    station.lastIssuedNumber += 1;
    const code = formatQueueCode(station.prefix, station.lastIssuedNumber);
    const ticket = {
      id: generateId('tkt'),
      code,
      number: station.lastIssuedNumber,
      issuedAt: new Date().toISOString(),
      calledAt: null,
      completedAt: null,
      status: 'waiting' as const,
    };
    station.tickets.push(ticket);
    station.updatedAt = ticket.issuedAt;
    persistDb();
    broadcastEvent('queue:updated', { stations: db.queueStations });
    res.status(201).json({
      station: {
        id: station.id,
        name: station.name,
        prefix: station.prefix,
        currentTicketCode: station.currentTicketCode,
        waitingCount: station.tickets.filter((t) => t.status === 'waiting').length,
      },
      ticket,
      reused: false,
    });
  });

  // ---- CLIENT NEWS PORTAL ----
  app.get('/api/portal/media', requireAuth, requireModuleAccess('newsPortal'), (_req, res) => {
    const db = getDb();
    res.json({
      media: db.portalMedia.slice().sort((a, b) => a.order - b.order),
      companySettings: db.companySettings,
    });
  });

  app.post('/api/portal/media', requireAuth, requireModuleAccess('newsPortal'), (req, res) => {
    const { userId } = getAuth(req);
    const db = getDb();
    const actor = db.users.find((u) => u.id === userId);
    const title = asSafeString(req.body?.title, 140);
    const caption = asSafeString(req.body?.caption, 320);
    const durationSeconds = asSafeNumber(req.body?.durationSeconds, 9, 3, 120);
    const rawType = asSafeString(req.body?.type, 10);
    const type: PortalMedia['type'] = rawType === 'video' || rawType === 'pdf' ? rawType : 'image';

    let finalUrl = '';
    if (typeof req.body?.dataUrl === 'string' && req.body.dataUrl.startsWith('data:')) {
      const saved = saveBase64Upload(
        req.body.dataUrl,
        ['image/', 'video/', 'application/pdf'],
        'portal',
      );
      if (!saved) {
        res.status(400).json({ error: 'Unsupported file type or file exceeds 12 MB limit.' });
        return;
      }
      finalUrl = saved.url;
    } else if (typeof req.body?.url === 'string') {
      finalUrl = buildSafeUrl(req.body.url);
    }

    if (!title || !finalUrl) {
      res.status(400).json({ error: 'Title and valid media file or URL are required.' });
      return;
    }

    const media: PortalMedia = {
      id: generateId('med'),
      title,
      caption,
      type,
      url: finalUrl,
      durationSeconds,
      order: db.portalMedia.length + 1,
      active: true,
      uploadedByName: actor?.fullName || 'Staff',
      createdAt: new Date().toISOString(),
    };
    db.portalMedia.push(media);
    persistDb();
    broadcastEvent('portal:updated', { media: db.portalMedia });
    res.status(201).json({ media });
  });

  app.put('/api/portal/media/:id', requireAuth, requireModuleAccess('newsPortal'), (req, res) => {
    const db = getDb();
    const item = db.portalMedia.find((m) => m.id === req.params.id);
    if (!item) {
      res.status(404).json({ error: 'Media item not found.' });
      return;
    }
    if (req.body?.title !== undefined) item.title = asSafeString(req.body.title, 140) || item.title;
    if (req.body?.caption !== undefined) item.caption = asSafeString(req.body.caption, 320);
    if (req.body?.durationSeconds !== undefined) {
      item.durationSeconds = asSafeNumber(req.body.durationSeconds, item.durationSeconds, 3, 120);
    }
    if (req.body?.active !== undefined) item.active = Boolean(req.body.active);
    if (req.body?.order !== undefined) item.order = asSafeNumber(req.body.order, item.order, 1, 999);
    persistDb();
    broadcastEvent('portal:updated', { media: db.portalMedia });
    res.json({ media: item });
  });

  app.delete('/api/portal/media/:id', requireAuth, requireModuleAccess('newsPortal'), (req, res) => {
    const db = getDb();
    const idx = db.portalMedia.findIndex((m) => m.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Media item not found.' });
      return;
    }
    db.portalMedia.splice(idx, 1);
    persistDb();
    broadcastEvent('portal:updated', { media: db.portalMedia });
    res.json({ ok: true });
  });

  // ---- SUPPLY & INVENTORY MANAGEMENT ----
  app.get('/api/inventory/overview', requireAuth, requireModuleAccess('inventory'), (_req, res) => {
    const db = getDb();
    res.json({
      itemTypes: db.inventoryTypes,
      items: db.inventoryItems,
      users: db.users.filter((u) => u.isActive).map((u) => ({ id: u.id, fullName: u.fullName, position: u.position })),
    });
  });

  app.post('/api/inventory/types', requireAuth, requireModuleAccess('inventory', true), (req, res) => {
    const name = asSafeString(req.body?.name, 80);
    if (!name) {
      res.status(400).json({ error: 'Item type name is required.' });
      return;
    }
    const db = getDb();
    const itemType = {
      id: generateId('itype'),
      name,
      description: asSafeString(req.body?.description, 220),
      createdAt: new Date().toISOString(),
    };
    db.inventoryTypes.push(itemType);
    persistDb();
    res.status(201).json({ itemType });
  });

  app.post('/api/inventory/items', requireAuth, requireModuleAccess('inventory', true), (req, res) => {
    const { userId } = getAuth(req);
    const db = getDb();
    const actor = db.users.find((u) => u.id === userId);
    const name = asSafeString(req.body?.name, 140);
    const code = asSafeString(req.body?.code, 50);
    const itemTypeId = asSafeString(req.body?.itemTypeId, 80);
    const unit = asSafeString(req.body?.unit, 40);
    const quantity = asSafeNumber(req.body?.quantity, 0, 0, 1_000_000);
    const restockAmount = asSafeNumber(req.body?.restockAmount, 10, 0, 1_000_000);
    const criticalAmount = asSafeNumber(req.body?.criticalAmount, 5, 0, 1_000_000);
    const stockScope = req.body?.stockScope === 'assigned' ? 'assigned' : 'general';
    const assignedUserId = stockScope === 'assigned' ? asSafeString(req.body?.assignedUserId, 80) : null;

    const itemType = db.inventoryTypes.find((t) => t.id === itemTypeId);
    if (!name || !itemType || !unit) {
      res.status(400).json({ error: 'Item name, item type, and unit are required.' });
      return;
    }
    const assignedUser = assignedUserId ? db.users.find((u) => u.id === assignedUserId) : null;
    if (stockScope === 'assigned' && !assignedUser) {
      res.status(400).json({ error: 'Please select an employee for assigned stock.' });
      return;
    }

    const nowIso = new Date().toISOString();
    const item: InventoryItem = {
      id: generateId('inv'),
      name,
      code,
      itemTypeId: itemType.id,
      itemTypeName: itemType.name,
      quantity,
      unit,
      restockAmount,
      criticalAmount,
      stockScope,
      assignedUserId: assignedUser?.id ?? null,
      assignedUserName: assignedUser?.fullName ?? null,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    db.inventoryItems.unshift(item);

    const log: InventoryLog = {
      id: generateId('ilog'),
      action: stockScope === 'assigned' ? 'assign' : 'encode',
      itemId: item.id,
      itemName: item.name,
      itemCode: item.code,
      quantityChange: quantity,
      previousQuantity: 0,
      newQuantity: quantity,
      unit,
      actorUserId: userId,
      actorName: actor?.fullName || 'Administrator',
      targetUserId: assignedUser?.id ?? null,
      targetUserName: assignedUser?.fullName ?? null,
      note: asSafeString(req.body?.note, 220) || 'Initial encoding',
      serverTimestamp: nowIso,
    };
    db.inventoryLogs.unshift(log);
    persistDb();
    broadcastEvent('inventory:updated', { item, log });
    res.status(201).json({ item, log });
  });

  app.post('/api/inventory/items/:id/restock', requireAuth, requireModuleAccess('inventory', true), (req, res) => {
    const { userId } = getAuth(req);
    const db = getDb();
    const actor = db.users.find((u) => u.id === userId);
    const item = db.inventoryItems.find((i) => i.id === req.params.id);
    if (!item) {
      res.status(404).json({ error: 'Inventory item not found.' });
      return;
    }
    const amount = asSafeNumber(req.body?.amount, 0, 1, 1_000_000);
    if (amount <= 0) {
      res.status(400).json({ error: 'Restock quantity must be greater than zero.' });
      return;
    }
    const previousQuantity = item.quantity;
    item.quantity += amount;
    const nowIso = new Date().toISOString();
    item.updatedAt = nowIso;

    const log: InventoryLog = {
      id: generateId('ilog'),
      action: 'restock',
      itemId: item.id,
      itemName: item.name,
      itemCode: item.code,
      quantityChange: amount,
      previousQuantity,
      newQuantity: item.quantity,
      unit: item.unit,
      actorUserId: userId,
      actorName: actor?.fullName || 'Administrator',
      targetUserId: item.assignedUserId,
      targetUserName: item.assignedUserName,
      note: asSafeString(req.body?.note, 220) || 'Stock replenishment',
      serverTimestamp: nowIso,
    };
    db.inventoryLogs.unshift(log);
    persistDb();
    broadcastEvent('inventory:updated', { item, log });
    res.json({ item, log });
  });

  app.post('/api/inventory/items/:id/assign', requireAuth, requireModuleAccess('inventory', true), (req, res) => {
    const { userId } = getAuth(req);
    const db = getDb();
    const actor = db.users.find((u) => u.id === userId);
    const item = db.inventoryItems.find((i) => i.id === req.params.id);
    const targetUserId = asSafeString(req.body?.targetUserId, 80);
    const targetUser = db.users.find((u) => u.id === targetUserId);
    if (!item || !targetUser) {
      res.status(404).json({ error: 'Item or employee not found.' });
      return;
    }
    const rawAmount = req.body?.amount;
    const amount = rawAmount === undefined ? item.quantity : asSafeNumber(rawAmount, 0, 1, 1_000_000);
    if (amount <= 0) {
      res.status(400).json({ error: 'Assigned quantity must be at least 1.' });
      return;
    }
    if (amount > item.quantity) {
      res.status(400).json({ error: `Cannot assign ${amount} ${item.unit}. Only ${item.quantity} available.` });
      return;
    }

    const nowIso = new Date().toISOString();
    const previousSourceQty = item.quantity;
    let assignedRecord: InventoryItem;

    if (amount < item.quantity) {
      // Partial transfer: decrement source item and add/increment employee's assigned stock
      item.quantity -= amount;
      item.updatedAt = nowIso;

      const existingAssigned = db.inventoryItems.find(
        (candidate) =>
          candidate.id !== item.id &&
          candidate.stockScope === 'assigned' &&
          candidate.assignedUserId === targetUser.id &&
          candidate.name.toLowerCase() === item.name.toLowerCase() &&
          candidate.unit.toLowerCase() === item.unit.toLowerCase(),
      );

      if (existingAssigned) {
        existingAssigned.quantity += amount;
        existingAssigned.updatedAt = nowIso;
        assignedRecord = existingAssigned;
      } else {
        assignedRecord = {
          id: generateId('inv'),
          name: item.name,
          code: item.code,
          itemTypeId: item.itemTypeId,
          itemTypeName: item.itemTypeName,
          quantity: amount,
          unit: item.unit,
          restockAmount: item.restockAmount,
          criticalAmount: item.criticalAmount,
          stockScope: 'assigned',
          assignedUserId: targetUser.id,
          assignedUserName: targetUser.fullName,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        db.inventoryItems.unshift(assignedRecord);
      }
    } else {
      // Full transfer of remaining quantity to the selected employee
      item.stockScope = 'assigned';
      item.assignedUserId = targetUser.id;
      item.assignedUserName = targetUser.fullName;
      item.updatedAt = nowIso;
      assignedRecord = item;
    }

    const log: InventoryLog = {
      id: generateId('ilog'),
      action: 'assign',
      itemId: item.id,
      itemName: item.name,
      itemCode: item.code,
      quantityChange: -amount,
      previousQuantity: previousSourceQty,
      newQuantity: amount < previousSourceQty ? item.quantity : 0,
      unit: item.unit,
      actorUserId: userId,
      actorName: actor?.fullName || 'Administrator',
      targetUserId: targetUser.id,
      targetUserName: targetUser.fullName,
      note:
        asSafeString(req.body?.note, 220) ||
        `Assigned ${amount} ${item.unit} to ${targetUser.fullName}`,
      serverTimestamp: nowIso,
    };
    db.inventoryLogs.unshift(log);
    persistDb();
    broadcastEvent('inventory:updated', { item, assignedRecord, log });
    res.json({ item, assignedRecord, log });
  });

  app.post('/api/inventory/items/:id/takeout', requireAuth, requireModuleAccess('inventory'), (req, res) => {
    const { userId, permissions } = getAuth(req);
    const db = getDb();
    const actor = db.users.find((u) => u.id === userId);
    const item = db.inventoryItems.find((i) => i.id === req.params.id);
    if (!item) {
      res.status(404).json({ error: 'Inventory item not found.' });
      return;
    }
    if (
      item.stockScope === 'assigned' &&
      item.assignedUserId !== userId &&
      !permissions.isSuperAdmin &&
      !permissions.modules.inventory.isAdmin
    ) {
      res.status(403).json({ error: 'You can only withdraw items from general stock or items assigned to you.' });
      return;
    }
    const amount = asSafeNumber(req.body?.amount, 0, 1, 1_000_000);
    if (amount <= 0) {
      res.status(400).json({ error: 'Withdrawal quantity must be greater than zero.' });
      return;
    }
    if (amount > item.quantity) {
      res.status(400).json({ error: `Only ${item.quantity} ${item.unit} available.` });
      return;
    }

    const previousQuantity = item.quantity;
    item.quantity -= amount;
    const nowIso = new Date().toISOString();
    item.updatedAt = nowIso;

    const log: InventoryLog = {
      id: generateId('ilog'),
      action: 'takeout',
      itemId: item.id,
      itemName: item.name,
      itemCode: item.code,
      quantityChange: -amount,
      previousQuantity,
      newQuantity: item.quantity,
      unit: item.unit,
      actorUserId: userId,
      actorName: actor?.fullName || 'Staff',
      targetUserId: item.assignedUserId,
      targetUserName: item.assignedUserName,
      note: asSafeString(req.body?.note, 220) || 'Supply withdrawal',
      serverTimestamp: nowIso,
    };
    db.inventoryLogs.unshift(log);

    const status = classifyStockStatus(item.quantity, item.restockAmount, item.criticalAmount);
    if (status === 'critical' || status === 'restock') {
      for (const u of db.users) {
        const p = computeEffectivePermissions(u.accountTypeIds, db.accountTypes);
        if (p.isSuperAdmin || p.modules.inventory.isAdmin) {
          pushNotification({
            userId: u.id,
            type: 'inventory',
            title: status === 'critical' ? `Critical Stock: ${item.name}` : `Restock Warning: ${item.name}`,
            body: `${item.quantity} ${item.unit} remaining (threshold: ${
              status === 'critical' ? item.criticalAmount : item.restockAmount
            }).`,
            targetModule: 'inventory',
            relatedId: item.id,
          });
        }
      }
    }

    persistDb();
    broadcastEvent('inventory:updated', { item, log });
    res.json({ item, log });
  });

  app.get('/api/inventory/logs', requireAuth, requireModuleAccess('inventory'), (req, res) => {
    const db = getDb();
    const search = asSafeString(req.query.search, 120).toLowerCase();
    const action = asSafeString(req.query.action, 20);
    const page = asSafeNumber(req.query.page, 1, 1, 10000);
    const limit = asSafeNumber(req.query.limit, 15, 5, 100);

    let filtered = db.inventoryLogs.slice();
    if (search) {
      filtered = filtered.filter(
        (l) =>
          l.itemName.toLowerCase().includes(search) ||
          l.actorName.toLowerCase().includes(search) ||
          l.note.toLowerCase().includes(search) ||
          (l.itemCode || '').toLowerCase().includes(search),
      );
    }
    if (action && action !== 'all') {
      filtered = filtered.filter((l) => l.action === action);
    }
    res.json(paginateSlice(filtered, page, limit));
  });

  // ---- CHAT & NOTIFICATIONS (Accessible to everyone!) ----
  function buildChatUnreadSummary(userId: string) {
    const db = getDb();
    const cursors = db.chatReadCursors?.[userId] || {};
    const unreadByChannel: Record<string, number> = {};
    const latestByChannel: Record<
      string,
      { content: string; senderId: string; senderName: string; createdAt: string }
    > = {};
    let totalUnread = 0;

    for (const msg of db.chatMessages) {
      const ch = msg.channelId;
      const accessible = ch === 'general' || (ch.startsWith('dm:') && ch.split(':').includes(userId));
      if (!accessible) continue;

      const existingLatest = latestByChannel[ch];
      if (!existingLatest || msg.createdAt >= existingLatest.createdAt) {
        latestByChannel[ch] = {
          content: msg.content,
          senderId: msg.senderId,
          senderName: msg.senderName,
          createdAt: msg.createdAt,
        };
      }

      if (msg.senderId === userId) continue;
      const lastReadAt = cursors[ch];
      if (!lastReadAt || msg.createdAt > lastReadAt) {
        unreadByChannel[ch] = (unreadByChannel[ch] || 0) + 1;
        totalUnread += 1;
      }
    }

    return {
      unreadByChannel,
      lastReadByChannel: cursors,
      latestByChannel,
      totalUnread,
    };
  }

  app.get('/api/chat/unread', requireAuth, (req, res) => {
    const { userId } = getAuth(req);
    res.json(buildChatUnreadSummary(userId));
  });

  app.post('/api/chat/read', requireAuth, (req, res) => {
    const { userId } = getAuth(req);
    const db = getDb();
    const channelId = asSafeString(req.body?.channelId, 120) || 'general';
    if (channelId !== 'general' && (!channelId.startsWith('dm:') || !channelId.split(':').includes(userId))) {
      res.status(403).json({ error: 'Access to this direct message channel is restricted.' });
      return;
    }
    if (!db.chatReadCursors) db.chatReadCursors = {};
    if (!db.chatReadCursors[userId]) db.chatReadCursors[userId] = {};

    const channelMsgs = db.chatMessages.filter((m) => m.channelId === channelId);
    const latestMsgIso = channelMsgs.length > 0 ? channelMsgs[channelMsgs.length - 1].createdAt : null;
    const nowIso = new Date().toISOString();
    const nextCursor = latestMsgIso && latestMsgIso > nowIso ? latestMsgIso : nowIso;
    db.chatReadCursors[userId][channelId] = nextCursor;
    persistDb();

    const summary = buildChatUnreadSummary(userId);
    broadcastEvent('chat:read', { channelId, readAt: nextCursor, totalUnread: summary.totalUnread }, userId);
    res.json({ ok: true, channelId, readAt: nextCursor, ...summary });
  });

  app.get('/api/chat/messages', requireAuth, (req, res) => {
    const { userId } = getAuth(req);
    const db = getDb();
    const channelId = asSafeString(req.query.channelId, 120) || 'general';
    if (channelId !== 'general' && (!channelId.startsWith('dm:') || !channelId.split(':').includes(userId))) {
      res.status(403).json({ error: 'Access to this direct message channel is restricted.' });
      return;
    }
    const messages = db.chatMessages.filter((m) => m.channelId === channelId).slice(-120);
    const lastReadAt = db.chatReadCursors?.[userId]?.[channelId] || null;
    res.json({ messages, lastReadAt });
  });

  app.post('/api/chat/messages', requireAuth, (req, res) => {
    const { userId } = getAuth(req);
    const db = getDb();
    const sender = db.users.find((u) => u.id === userId);
    const rawContent = asSafeString(req.body?.content, 1500);
    const recipientId = asSafeString(req.body?.recipientId, 80);
    const taggedRequestId = asSafeString(req.body?.taggedRequestId, 80);
    const replyToMessageId = asSafeString(req.body?.replyToMessageId, 80);

    let taggedRequest: TaggedRequestRef | null = null;
    if (taggedRequestId) {
      const reqList = Array.isArray(db.internalRequests) ? db.internalRequests : [];
      const found = reqList.find((r) => r.id === taggedRequestId);
      if (found) {
        taggedRequest = {
          id: found.id,
          referenceCode: found.referenceCode,
          title: found.title,
          category: found.category,
          priority: found.priority,
          status: found.status,
          imageCount: Array.isArray(found.imageUrls) ? found.imageUrls.length : 0,
        };
      }
    }

    const content = rawContent || (taggedRequest ? `Tagged request ${taggedRequest.referenceCode}` : '');
    if (!sender || !content) {
      res.status(400).json({ error: 'Message content or tagged request is required.' });
      return;
    }

    const channelId = recipientId ? buildDmChannelId(userId, recipientId) : 'general';

    let replyTo: ChatReplyRef | null = null;
    if (replyToMessageId) {
      const refMsg = db.chatMessages.find(
        (m) => m.id === replyToMessageId && m.channelId === channelId,
      );
      if (refMsg) {
        replyTo = {
          id: refMsg.id,
          senderId: refMsg.senderId,
          senderName: refMsg.senderName,
          content: refMsg.content.slice(0, 180),
        };
      }
    }

    const createdAt = new Date().toISOString();
    const message: ChatMessage = {
      id: generateId('msg'),
      channelId,
      senderId: sender.id,
      senderName: sender.fullName,
      senderPosition: sender.position,
      content,
      taggedRequest,
      replyTo,
      createdAt,
    };
    db.chatMessages.push(message);
    if (db.chatMessages.length > 2000) {
      db.chatMessages = db.chatMessages.slice(-2000);
    }
    if (!db.chatReadCursors) db.chatReadCursors = {};
    if (!db.chatReadCursors[userId]) db.chatReadCursors[userId] = {};
    db.chatReadCursors[userId][channelId] = createdAt;
    persistDb();

    if (recipientId && recipientId !== userId) {
      broadcastEvent('chat:message', message, recipientId);
      broadcastEvent('chat:message', message, userId);
      pushNotification({
        userId: recipientId,
        type: 'chat',
        title: `Message from ${sender.fullName}`,
        body: taggedRequest
          ? `[${taggedRequest.referenceCode}] ${content.slice(0, 100)}`
          : content.slice(0, 120),
        targetModule: 'chat',
        relatedId: channelId,
      });
    } else {
      broadcastEvent('chat:message', message);
    }
    res.status(201).json({ message });
  });

  // ---- INTERNAL OFFICE REQUESTS (Accessible to everyone!) ----
  app.get('/api/requests/options', requireAuth, (_req, res) => {
    const db = getDb();
    const list = Array.isArray(db.internalRequests) ? db.internalRequests : [];
    const options: TaggedRequestRef[] = list.slice(0, 60).map((r) => ({
      id: r.id,
      referenceCode: r.referenceCode,
      title: r.title,
      category: r.category,
      priority: r.priority,
      status: r.status,
      imageCount: Array.isArray(r.imageUrls) ? r.imageUrls.length : 0,
    }));
    res.json({ requests: options });
  });

  app.get('/api/requests', requireAuth, (req, res) => {
    const { userId } = getAuth(req);
    const db = getDb();
    const box = asSafeString(req.query.box, 20) || 'all';
    const status = asSafeString(req.query.status, 30);
    const category = asSafeString(req.query.category, 30);
    const search = asSafeString(req.query.search, 120).toLowerCase();
    const page = asSafeNumber(req.query.page, 1, 1, 10000);
    const limit = asSafeNumber(req.query.limit, 15, 5, 100);

    let list = Array.isArray(db.internalRequests) ? db.internalRequests.slice() : [];
    if (box === 'inbox') {
      list = list.filter((r) => r.targetUserId === userId);
    } else if (box === 'sent') {
      list = list.filter((r) => r.requesterId === userId);
    }
    if (status && status !== 'all') {
      list = list.filter((r) => r.status === status);
    }
    if (category && category !== 'all') {
      list = list.filter((r) => r.category === category);
    }
    if (search) {
      list = list.filter(
        (r) =>
          r.title.toLowerCase().includes(search) ||
          r.description.toLowerCase().includes(search) ||
          r.referenceCode.toLowerCase().includes(search) ||
          r.requesterName.toLowerCase().includes(search) ||
          r.targetUserName.toLowerCase().includes(search),
      );
    }

    const focusId = asSafeString(req.query.focusId, 120);
    let effectivePage = page;
    let focusFound = false;
    if (focusId) {
      const idx = list.findIndex((r) => r.id === focusId);
      if (idx !== -1) {
        effectivePage = Math.floor(idx / limit) + 1;
        focusFound = true;
      }
    }

    res.json({ ...paginateSlice(list, effectivePage, limit), focusFound });
  });

  app.post('/api/requests', requireAuth, (req, res) => {
    const { userId } = getAuth(req);
    const db = getDb();
    const requester = db.users.find((u) => u.id === userId);
    const targetUserId = asSafeString(req.body?.targetUserId, 80);
    const target = db.users.find((u) => u.id === targetUserId && u.isActive);
    const title = asSafeString(req.body?.title, 160);
    const description = asSafeString(req.body?.description, 1500);
    const validCategories: InternalRequestCategory[] = [
      'documents',
      'records',
      'ict_support',
      'supplies',
      'maintenance',
      'other',
    ];
    const validPriorities: InternalRequestPriority[] = ['normal', 'urgent', 'critical'];
    const rawCat = asSafeString(req.body?.category, 30) as InternalRequestCategory;
    const rawPrio = asSafeString(req.body?.priority, 20) as InternalRequestPriority;
    const category: InternalRequestCategory = validCategories.includes(rawCat) ? rawCat : 'other';
    const priority: InternalRequestPriority = validPriorities.includes(rawPrio) ? rawPrio : 'normal';
    const tagInChat = Boolean(req.body?.tagInChat);
    const chatChannel = asSafeString(req.body?.chatChannel, 20) === 'general' ? 'general' : 'dm';

    if (!requester) {
      res.status(401).json({ error: 'Account not found.' });
      return;
    }
    if (!title || !target) {
      res.status(400).json({ error: 'Request title and target colleague are required.' });
      return;
    }

    const rawImages = Array.isArray(req.body?.images) ? req.body.images.slice(0, 5) : [];
    const imageUrls: string[] = [];
    for (const img of rawImages) {
      if (typeof img !== 'string' || !img.trim()) continue;
      const saved = saveBase64Upload(img, ['image/'], 'req');
      if (!saved) {
        res.status(400).json({ error: 'Invalid image attachment. Only PNG, JPG, WEBP, or GIF images are allowed.' });
        return;
      }
      imageUrls.push(saved.url);
    }

    const nowIso = new Date().toISOString();
    if (!Array.isArray(db.internalRequests)) db.internalRequests = [];
    db.meta.requestSequence = (db.meta.requestSequence || db.internalRequests.length) + 1;
    const referenceCode = formatRequestRefCode(db.meta.requestSequence);

    const record: InternalRequest = {
      id: generateId('req'),
      referenceCode,
      title,
      description,
      category,
      priority,
      status: 'open',
      requesterId: requester.id,
      requesterName: requester.fullName,
      requesterPosition: requester.position,
      targetUserId: target.id,
      targetUserName: target.fullName,
      targetUserPosition: target.position,
      resolutionNote: '',
      imageUrls,
      createdAt: nowIso,
      updatedAt: nowIso,
      completedAt: null,
    };
    db.internalRequests.unshift(record);

    pushNotification({
      userId: target.id,
      type: 'request',
      title: `New Request: ${record.referenceCode}`,
      body: `${requester.fullName} — ${title}${imageUrls.length > 0 ? ` (${imageUrls.length} image${imageUrls.length > 1 ? 's' : ''})` : ''}`,
      voicePhrase: null,
      targetModule: 'requests',
      relatedId: record.id,
    });

    let chatMessage: ChatMessage | null = null;
    if (tagInChat) {
      const channelId =
        chatChannel === 'general' ? 'general' : buildDmChannelId(requester.id, target.id);
      chatMessage = {
        id: generateId('msg'),
        channelId,
        senderId: requester.id,
        senderName: requester.fullName,
        senderPosition: requester.position,
        content: description ? `${title} — ${description.slice(0, 200)}` : title,
        taggedRequest: {
          id: record.id,
          referenceCode: record.referenceCode,
          title: record.title,
          category: record.category,
          priority: record.priority,
          status: record.status,
          imageCount: imageUrls.length,
        },
        createdAt: nowIso,
      };
      db.chatMessages.push(chatMessage);
      if (chatChannel === 'general') {
        broadcastEvent('chat:message', chatMessage);
      } else {
        broadcastEvent('chat:message', chatMessage, target.id);
        broadcastEvent('chat:message', chatMessage, requester.id);
      }
    }

    persistDb();
    broadcastEvent('request:updated', { request: record });
    res.status(201).json({ request: record, chatMessage });
  });

  app.post('/api/requests/:id/status', requireAuth, (req, res) => {
    const { userId, permissions } = getAuth(req);
    const db = getDb();
    const actor = db.users.find((u) => u.id === userId);
    const list = Array.isArray(db.internalRequests) ? db.internalRequests : [];
    const record = list.find((r) => r.id === req.params.id);
    if (!record) {
      res.status(404).json({ error: 'Request not found.' });
      return;
    }
    if (
      !permissions.isSuperAdmin &&
      record.requesterId !== userId &&
      record.targetUserId !== userId
    ) {
      res.status(403).json({ error: 'Only the requester, assignee, or an administrator can update this request.' });
      return;
    }

    const validStatuses: InternalRequestStatus[] = ['open', 'in_progress', 'completed', 'cancelled'];
    const nextStatus = asSafeString(req.body?.status, 30) as InternalRequestStatus;
    if (!validStatuses.includes(nextStatus)) {
      res.status(400).json({ error: 'Invalid request status.' });
      return;
    }

    const note = req.body?.resolutionNote !== undefined ? asSafeString(req.body.resolutionNote, 800) : undefined;
    const nowIso = new Date().toISOString();
    record.status = nextStatus;
    record.updatedAt = nowIso;
    if (note !== undefined) record.resolutionNote = note;
    record.completedAt = nextStatus === 'completed' ? nowIso : null;

    // Keep any tagged chat snapshots in sync with latest status
    for (const msg of db.chatMessages) {
      if (msg.taggedRequest?.id === record.id) {
        msg.taggedRequest = { ...msg.taggedRequest, status: record.status };
      }
    }

    const otherUserId = record.requesterId === userId ? record.targetUserId : record.requesterId;
    if (otherUserId && otherUserId !== userId) {
      pushNotification({
        userId: otherUserId,
        type: 'request',
        title: `${record.referenceCode} ${nextStatus.replace('_', ' ')}`,
        body: `${actor?.fullName || 'Staff'} updated "${record.title}".`,
        voicePhrase: null,
        targetModule: 'requests',
        relatedId: record.id,
      });
    }

    persistDb();
    broadcastEvent('request:updated', { request: record });
    res.json({ request: record });
  });

  app.get('/api/notifications', requireAuth, (req, res) => {
    const { userId } = getAuth(req);
    const db = getDb();
    const list = db.notifications.filter((n) => n.userId === userId).slice(0, 60);
    res.json({ notifications: list, unreadCount: list.filter((n) => !n.read).length });
  });

  app.post('/api/notifications/:id/read', requireAuth, (req, res) => {
    const { userId } = getAuth(req);
    const db = getDb();
    const note = db.notifications.find((n) => n.id === req.params.id && n.userId === userId);
    if (note) {
      note.read = true;
      persistDb();
    }
    res.json({ ok: true });
  });

  app.post('/api/notifications/read-all', requireAuth, (req, res) => {
    const { userId } = getAuth(req);
    const db = getDb();
    for (const note of db.notifications) {
      if (note.userId === userId) note.read = true;
    }
    persistDb();
    res.json({ ok: true });
  });

  // ---- ANDROID APP APK REPOSITORY ----
  app.get('/api/android-app/releases', requireAuth, (_req, res) => {
    const db = getDb();
    const releases = Array.isArray(db.androidReleases) ? db.androidReleases : [];
    res.json({ releases });
  });

  app.post(
    '/api/android-app/upload',
    requireAuth,
    requireSuperAdmin,
    express.raw({ type: ['application/vnd.android.package-archive', 'application/octet-stream'], limit: '120mb' }),
    (req, res) => {
      const { userId } = getAuth(req);
      const db = getDb();
      const actor = db.users.find((u) => u.id === userId);
      const buffer = req.body as Buffer;
      if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
        res.status(400).json({ error: 'APK file body is empty.' });
        return;
      }

      const rawOriginal = asSafeString(req.headers['x-file-name'], 140) || 'civicdesk.apk';
      const safeOriginal = path.basename(rawOriginal).replace(/[^a-zA-Z0-9._-]/g, '_');
      if (!safeOriginal.toLowerCase().endsWith('.apk')) {
        res.status(400).json({ error: 'Only .apk Android package files are allowed.' });
        return;
      }

      const version = asSafeString(req.headers['x-app-version'], 40) || '1.0.0';
      const releaseNotes = asSafeString(req.headers['x-release-notes'], 500) || 'Latest office mobile app build.';
      const storedName = `apk_${Date.now()}_${crypto.randomBytes(4).toString('hex')}.apk`;
      const resolved = path.resolve(UPLOADS_DIR, storedName);
      if (!resolved.startsWith(UPLOADS_DIR + path.sep)) {
        res.status(400).json({ error: 'Invalid upload destination.' });
        return;
      }
      fs.mkdirSync(UPLOADS_DIR, { recursive: true });
      fs.writeFileSync(resolved, buffer);

      const release = {
        id: generateId('apk'),
        fileName: storedName,
        originalName: safeOriginal,
        version,
        releaseNotes,
        sizeBytes: buffer.length,
        downloadUrl: `/api/android-app/download/${storedName}`,
        uploadedByName: actor?.fullName || 'Administrator',
        uploadedAt: new Date().toISOString(),
      };
      if (!Array.isArray(db.androidReleases)) db.androidReleases = [];
      db.androidReleases.unshift(release);
      persistDb();
      broadcastEvent('android:updated', { release });
      res.status(201).json({ release });
    },
  );

  app.get('/api/android-app/download/:filename', (req, res) => {
    const db = getDb();
    const rawName = path.basename(asSafeString(req.params.filename, 140));
    const release = (db.androidReleases || []).find((r) => r.fileName === rawName);
    const resolved = path.resolve(UPLOADS_DIR, rawName);
    if (!release || !resolved.startsWith(UPLOADS_DIR + path.sep) || !fs.existsSync(resolved)) {
      res.status(404).json({ error: 'APK file not found.' });
      return;
    }
    res.setHeader('Content-Type', 'application/vnd.android.package-archive');
    res.setHeader('Content-Disposition', `attachment; filename="${release.originalName}"`);
    res.sendFile(resolved);
  });

  app.delete('/api/android-app/releases/:id', requireAuth, requireSuperAdmin, (req, res) => {
    const db = getDb();
    const list = db.androidReleases || [];
    const idx = list.findIndex((r) => r.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Release not found.' });
      return;
    }
    const [removed] = list.splice(idx, 1);
    const resolved = path.resolve(UPLOADS_DIR, path.basename(removed.fileName));
    if (resolved.startsWith(UPLOADS_DIR + path.sep) && fs.existsSync(resolved)) {
      try {
        fs.unlinkSync(resolved);
      } catch {
        // Ignore cleanup failure
      }
    }
    persistDb();
    broadcastEvent('android:updated', { deletedId: removed.id });
    res.json({ ok: true });
  });

  // ---- SECRET IT SUPPORT UNLOCK PANEL ----
  function hasConfiguredItPasscode(): boolean {
    const envPass = process.env.IT_SUPPORT_PASSCODE?.trim();
    return Boolean(envPass || getDb().meta.itSupportPasscodeHash);
  }

  function verifyItPasscode(candidate: string): boolean {
    const envPass = process.env.IT_SUPPORT_PASSCODE?.trim();
    if (envPass) {
      const a = Buffer.from(candidate);
      const b = Buffer.from(envPass);
      return a.length === b.length && crypto.timingSafeEqual(a, b);
    }
    const storedHash = getDb().meta.itSupportPasscodeHash;
    if (!storedHash) return false;
    return verifyPassword(candidate, storedHash);
  }

  app.get('/api/it-support/status', (_req, res) => {
    res.json({
      configured: hasConfiguredItPasscode(),
      managedByEnv: Boolean(process.env.IT_SUPPORT_PASSCODE?.trim()),
      clockDriftThresholdSeconds: CLOCK_DRIFT_THRESHOLD,
      serverTime: new Date().toISOString(),
    });
  });

  app.post('/api/it-support/setup', (req, res) => {
    if (hasConfiguredItPasscode()) {
      res.status(409).json({ error: 'IT Support passcode is already configured.' });
      return;
    }
    const passcode = asSafeString(req.body?.passcode, 120);
    if (passcode.length < 6) {
      res.status(400).json({ error: 'Passcode must be at least 6 characters.' });
      return;
    }
    const db = getDb();
    db.meta.itSupportPasscodeHash = hashPassword(passcode);
    addSecurityIncident({
      userId: null,
      username: 'IT_SUPPORT',
      fullName: 'IT Support Console',
      eventType: 'it_panel_login',
      clientTime: null,
      driftSeconds: null,
      detail: 'Initial IT Support master passcode claimed and encrypted.',
    });
    persistDb();
    const token = generateSessionToken();
    itSessions.set(token, { token, createdAt: Date.now() });
    res.json({ token, configured: true });
  });

  app.post('/api/it-support/auth', (req, res) => {
    const passcode = asSafeString(req.body?.passcode, 120);
    if (!passcode || !verifyItPasscode(passcode)) {
      res.status(401).json({ error: 'Invalid IT Support master passcode.' });
      return;
    }
    addSecurityIncident({
      userId: null,
      username: 'IT_SUPPORT',
      fullName: 'IT Support Console',
      eventType: 'it_panel_login',
      clientTime: null,
      driftSeconds: null,
      detail: 'Authenticated access to secret IT Support unlock panel.',
    });
    persistDb();
    const token = generateSessionToken();
    itSessions.set(token, { token, createdAt: Date.now() });
    res.json({ token });
  });

  app.get('/api/it-support/overview', requireItSupportAuth, (_req, res) => {
    const db = getDb();
    res.json({
      serverTime: new Date().toISOString(),
      clockDriftThresholdSeconds: CLOCK_DRIFT_THRESHOLD,
      databaseEngine: isMongoActive() ? 'mongodb' : 'local-json',
      lockedUsers: db.users.filter((u) => u.isLocked).map(toPublicUser),
      allUsers: db.users.map(toPublicUser),
      incidents: db.securityIncidents.slice(0, 100),
    });
  });

  app.post('/api/it-support/users/:id/unlock', requireItSupportAuth, (req, res) => {
    const db = getDb();
    const user = db.users.find((u) => u.id === req.params.id);
    if (!user) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    user.isLocked = false;
    user.lockedReason = null;
    user.lockedAt = null;
    user.detectedClientTime = null;
    user.serverTimeAtLock = null;
    user.driftSeconds = null;
    addSecurityIncident({
      userId: user.id,
      username: user.username,
      fullName: user.fullName,
      eventType: 'account_unlocked',
      clientTime: null,
      driftSeconds: null,
      detail: asSafeString(req.body?.note, 200) || 'Account manually unlocked by IT Support.',
    });
    persistDb();
    res.json({ user: toPublicUser(user) });
  });

  app.post('/api/it-support/users/:id/lock', requireItSupportAuth, (req, res) => {
    const db = getDb();
    const user = db.users.find((u) => u.id === req.params.id);
    if (!user) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    const nowIso = new Date().toISOString();
    user.isLocked = true;
    user.lockedReason =
      asSafeString(req.body?.reason, 220) || 'Account locked by IT Support pending verification.';
    user.lockedAt = nowIso;
    user.serverTimeAtLock = nowIso;
    revokeAllUserSessions(user.id);
    addSecurityIncident({
      userId: user.id,
      username: user.username,
      fullName: user.fullName,
      eventType: 'account_locked_manual',
      clientTime: null,
      driftSeconds: null,
      detail: user.lockedReason,
    });
    persistDb();
    broadcastEvent('user:locked', { userId: user.id, reason: user.lockedReason }, user.id);
    res.json({ user: toPublicUser(user) });
  });

  app.post('/api/it-support/users/:id/reset-password', requireItSupportAuth, (req, res) => {
    const newPassword = asSafeString(req.body?.newPassword, 200);
    if (newPassword.length < 4) {
      res.status(400).json({ error: 'New password must be at least 4 characters.' });
      return;
    }
    const db = getDb();
    const user = db.users.find((u) => u.id === req.params.id);
    if (!user) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    user.passwordHash = hashPassword(newPassword);
    addSecurityIncident({
      userId: user.id,
      username: user.username,
      fullName: user.fullName,
      eventType: 'password_reset',
      clientTime: null,
      driftSeconds: null,
      detail: 'Password reset by IT Support.',
    });
    persistDb();
    res.json({ ok: true });
  });

  // Graceful fallback middleware if an external MongoDB connection drops at runtime
  app.use((err: Error, req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (
      err.name === 'MongooseError' ||
      err.name === 'MongoNetworkError' ||
      err.message.includes('buffering timed out')
    ) {
      console.warn('[CivicDesk] Database offline — returning fallback response:', err.message);
      if (req.method === 'GET') {
        res.json(req.path.endsWith('s') || req.path.endsWith('s/') ? [] : {});
        return;
      }
      res.status(503).json({ error: 'Service temporarily unavailable (database offline)' });
      return;
    }
    next(err);
  });

  // ---- HTTP + WEBSOCKET SERVER ----
  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (socket, req) => {
    const urlObj = new URL(req.url || '/', `http://localhost:${PORT}`);
    const token = urlObj.searchParams.get('token') || '';
    const sess = token ? userSessions.get(token) : undefined;
    wsClients.set(socket, {
      userId: sess?.userId ?? null,
      channel: sess ? 'app' : 'public',
    });

    socket.send(
      JSON.stringify({
        event: 'ws:connected',
        payload: { authenticated: Boolean(sess) },
        serverTime: new Date().toISOString(),
      }),
    );

    socket.on('close', () => {
      wsClients.delete(socket);
    });
  });

  // Mount Vite middleware in dev or serve built SPA in production
  const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(path.resolve(process.cwd(), 'dist'));
  if (isProd) {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get(/^(?!\/api|\/ws).*/, (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, allowedHosts: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`CivicDesk server listening on http://localhost:${PORT} (DB: ${dbInfo.engine})`);
    const nets = os.networkInterfaces();
    for (const [name, addrs] of Object.entries(nets)) {
      for (const addr of addrs || []) {
        if (addr.family === 'IPv4' && !addr.internal) {
          console.log(`  LAN (${name}): http://${addr.address}:${PORT}`);
        }
      }
    }
  });
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
