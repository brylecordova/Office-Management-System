import { normalizeServerUrl, resolveApiUrl, resolveWsUrl } from './utils/serverConfig.ts';

let activeBearerToken: string | null = null;
let onLockedHandler: ((message: string, driftSeconds?: number) => void) | null = null;
let onUnauthorizedHandler: (() => void) | null = null;

export function setAuthToken(token: string | null): void {
  activeBearerToken = token;
}

export function getAuthToken(): string | null {
  return activeBearerToken;
}

export function setSecurityHandlers(handlers: {
  onLocked: (message: string, driftSeconds?: number) => void;
  onUnauthorized: () => void;
}): void {
  onLockedHandler = handlers.onLocked;
  onUnauthorizedHandler = handlers.onUnauthorized;
}

export class ApiError extends Error {
  status: number;
  locked?: boolean;
  driftSeconds?: number;

  constructor(message: string, status: number, locked?: boolean, driftSeconds?: number) {
    super(message);
    this.status = status;
    this.locked = locked;
    this.driftSeconds = driftSeconds;
  }
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {},
  overrideToken?: string | null,
): Promise<T> {
  const token = overrideToken !== undefined ? overrideToken : activeBearerToken;
  const headers: Record<string, string> = {
    'X-Client-Time': new Date().toISOString(),
    ...((options.headers as Record<string, string>) || {}),
  };
  if (options.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const targetUrl = resolveApiUrl(path);
  const response = await fetch(targetUrl, { ...options, headers });
  const contentType = response.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await response.json() : null;

  if (!response.ok) {
    const message = data?.error || `Request failed (${response.status})`;
    if (response.status === 423 && overrideToken === undefined) {
      onLockedHandler?.(message, data?.driftSeconds);
    } else if (response.status === 401 && overrideToken === undefined && !path.startsWith('/api/auth/login')) {
      onUnauthorizedHandler?.();
    }
    throw new ApiError(message, response.status, Boolean(data?.locked), data?.driftSeconds);
  }

  return data as T;
}

export async function testServerConnection(rawUrl: string): Promise<{
  ok: boolean;
  resolvedUrl: string;
  latencyMs?: number;
  serverTime?: string;
  databaseEngine?: string;
  error?: string;
}> {
  const check = normalizeServerUrl(rawUrl);
  if (!check.ok) {
    return { ok: false, resolvedUrl: '', error: check.error };
  }
  const targetUrl = check.url ? `${check.url}/api/time` : '/api/time';
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 6000);
  const startedAt = performance.now();
  try {
    const response = await fetch(targetUrl, {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    const latencyMs = Math.round(performance.now() - startedAt);
    if (!response.ok) {
      return {
        ok: false,
        resolvedUrl: check.url || window.location.origin,
        latencyMs,
        error: `Server responded with HTTP ${response.status}.`,
      };
    }
    const contentType = response.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      return {
        ok: false,
        resolvedUrl: check.url || window.location.origin,
        latencyMs,
        error: 'The address responded, but did not return CivicDesk server data.',
      };
    }
    const data = (await response.json()) as {
      serverTime?: string;
      databaseEngine?: string;
    };
    return {
      ok: true,
      resolvedUrl: check.url || window.location.origin,
      latencyMs,
      serverTime: data.serverTime,
      databaseEngine: data.databaseEngine,
    };
  } catch (err) {
    const isAbort = (err as Error)?.name === 'AbortError';
    const detail = (err as Error)?.message?.trim();
    return {
      ok: false,
      resolvedUrl: check.url || window.location.origin,
      error: isAbort
        ? `Connection timed out after 6 seconds trying to reach ${targetUrl}. Check Windows Firewall (allow TCP port 3000 on Private Wi-Fi), confirm the phone and PC are on the same non-isolated Wi-Fi, and test ${targetUrl} in your phone browser.`
        : `Could not reach ${targetUrl}${detail ? ` (${detail})` : ''}. Make sure the host server is updated, running, and allows mobile connections.`,
    };
  } finally {
    window.clearTimeout(timeout);
  }
}

export function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not read file.'));
    reader.readAsDataURL(file);
  });
}

export function createOfficeWebSocket(
  token: string | null,
  onEvent: (event: string, payload: unknown, serverTime?: string) => void,
): WebSocket {
  const ws = new WebSocket(resolveWsUrl(token));
  ws.onmessage = (msg) => {
    try {
      const parsed = JSON.parse(String(msg.data));
      if (parsed?.event) {
        onEvent(parsed.event, parsed.payload, parsed.serverTime);
      }
    } catch {
      // Ignore malformed frame
    }
  };
  return ws;
}
