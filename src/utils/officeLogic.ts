import type {
  AccountType,
  CertificateFieldPlacement,
  EffectivePermissions,
  InternalRequestCategory,
  InternalRequestPriority,
  ModuleKey,
  WalkInPurposeEntry,
  WalkInStepStatus,
} from '../types.ts';

export const DEFAULT_CERTIFICATE_FIELDS: CertificateFieldPlacement[] = [
  { id: 'logo', label: 'Office Logo', xPercent: 50, yPercent: 14, fontSize: 14, visible: true, bold: false, align: 'center' },
  { id: 'headerLine1', label: 'Header Line 1', xPercent: 50, yPercent: 23, fontSize: 10, visible: true, bold: false, align: 'center' },
  { id: 'headerLine2', label: 'Header Line 2', xPercent: 50, yPercent: 27, fontSize: 12, visible: true, bold: true, align: 'center' },
  { id: 'title', label: 'Document Title', xPercent: 50, yPercent: 33, fontSize: 20, visible: true, bold: true, align: 'center' },
  { id: 'subtitle', label: 'Subtitle', xPercent: 50, yPercent: 38, fontSize: 11, visible: true, bold: false, align: 'center' },
  { id: 'clientName', label: 'Client Name', xPercent: 50, yPercent: 45, fontSize: 20, visible: true, bold: true, align: 'center' },
  { id: 'agency', label: 'Agency / Organization', xPercent: 50, yPercent: 50, fontSize: 12, visible: true, bold: false, align: 'center' },
  { id: 'bodyText', label: 'Body Statement', xPercent: 50, yPercent: 59, fontSize: 11, visible: true, bold: false, align: 'center' },
  { id: 'date', label: 'Date of Appearance', xPercent: 12, yPercent: 70, fontSize: 11, visible: true, bold: true, align: 'left' },
  { id: 'timeIn', label: 'Time In', xPercent: 50, yPercent: 70, fontSize: 11, visible: true, bold: true, align: 'center' },
  { id: 'timeOut', label: 'Time Out', xPercent: 88, yPercent: 70, fontSize: 11, visible: true, bold: true, align: 'right' },
  { id: 'higherOfficial', label: 'Higher Official', xPercent: 27, yPercent: 82, fontSize: 12, visible: true, bold: true, align: 'center' },
  { id: 'signatory', label: 'Certifying Staff', xPercent: 73, yPercent: 82, fontSize: 12, visible: true, bold: true, align: 'center' },
  { id: 'footerNote', label: 'Footer Note', xPercent: 50, yPercent: 92, fontSize: 9, visible: true, bold: false, align: 'center' },
];

export function ensureAllCertificateFields(
  fields?: CertificateFieldPlacement[] | null,
): CertificateFieldPlacement[] {
  const existingMap = new Map<string, CertificateFieldPlacement>();
  if (Array.isArray(fields)) {
    for (const f of fields) {
      if (f && f.id) existingMap.set(f.id, f);
    }
  }
  const merged = DEFAULT_CERTIFICATE_FIELDS.map((def) => {
    const found = existingMap.get(def.id);
    if (!found) return { ...def };
    return {
      ...def,
      ...found,
      label: found.label || def.label,
    };
  });
  return merged;
}

export const MODULE_KEYS: ModuleKey[] = ['walkIn', 'inventory', 'queuing', 'newsPortal'];

export const REQUEST_CATEGORIES: Array<{ value: InternalRequestCategory; label: string; icon: string }> = [
  { value: 'documents', label: 'Documents & Copies', icon: 'fa-file-lines' },
  { value: 'records', label: 'Records Pull-Out', icon: 'fa-folder-open' },
  { value: 'ict_support', label: 'ICT Equipment Repair', icon: 'fa-laptop-code' },
  { value: 'supplies', label: 'Office Supplies', icon: 'fa-box-open' },
  { value: 'maintenance', label: 'Facilities & Maintenance', icon: 'fa-screwdriver-wrench' },
  { value: 'other', label: 'General Office Request', icon: 'fa-paper-plane' },
];

export const REQUEST_PRIORITIES: Array<{ value: InternalRequestPriority; label: string }> = [
  { value: 'normal', label: 'Normal' },
  { value: 'urgent', label: 'Urgent' },
  { value: 'critical', label: 'Critical' },
];

export function getRequestCategoryLabel(cat: InternalRequestCategory): string {
  return REQUEST_CATEGORIES.find((c) => c.value === cat)?.label || 'General Office Request';
}

export function formatRequestRefCode(sequence: number, year = new Date().getUTCFullYear()): string {
  const safeSeq = Math.max(1, Math.floor(sequence));
  return `REQ-${year}-${String(safeSeq).padStart(4, '0')}`;
}

export const DEFAULT_CLOCK_DRIFT_THRESHOLD_SECONDS = 300; // 5 minutes

export const INVENTORY_UNITS: string[] = [
  'Piece',
  'Box',
  'Ream',
  'Pack',
  'Bottle',
  'Roll',
  'Pad',
  'Set',
  'Kit',
  'Dozen',
  'Pair',
  'Gallon',
  'Liter',
  'Milliliter',
  'Meter',
  'Centimeter',
  'Kilogram',
  'Gram',
  'Carton',
  'Bundle',
  'Sachet',
  'Tube',
  'Can',
  'Jar',
  'Folder',
  'Envelope',
  'Sheet',
  'Book',
  'Cartridge',
  'Tray',
  'Spool',
  'Sheet Pack',
];

export const NAME_SUFFIXES: string[] = ['Jr.', 'Sr.', 'II', 'III', 'IV', 'V', 'PhD', 'MD', 'Esq.'];

export function formatFullName(parts: {
  firstName: string;
  middleName?: string;
  lastName: string;
  suffix?: string;
}): string {
  const middle = parts.middleName?.trim();
  const suffix = parts.suffix?.trim();
  return [parts.firstName.trim(), middle, parts.lastName.trim(), suffix].filter(Boolean).join(' ');
}

export function deriveStationPrefix(stationName: string, overridePrefix?: string): string {
  const cleanedOverride = (overridePrefix ?? '').replace(/[^a-zA-Z]/g, '').toUpperCase();
  if (cleanedOverride.length >= 2) {
    return cleanedOverride.slice(0, 2);
  }
  const lettersOnly = stationName.replace(/[^a-zA-Z]/g, '').toUpperCase();
  if (lettersOnly.length >= 2) {
    return lettersOnly.slice(0, 2);
  }
  if (lettersOnly.length === 1) {
    return `${lettersOnly}Q`;
  }
  return 'ST';
}

export function formatQueueCode(prefix: string, num: number): string {
  const safePrefix = deriveStationPrefix(prefix);
  const safeNum = Math.max(1, Math.floor(num));
  return `${safePrefix}${safeNum}`;
}

export function formatQueueSpeechPhrase(code: string, stationName: string): string {
  const cleaned = code.trim().toUpperCase();
  const match = /^([A-Z]+)(\d+)$/.exec(cleaned);
  const spokenCode = match
    ? `${match[1].split('').join(' ')} ${match[2]}`
    : cleaned.split('').join(' ');
  const target = stationName.trim() || 'the counter';
  return `Now serving number ${spokenCode}. Please proceed to ${target}.`;
}

export type StockStatus = 'critical' | 'restock' | 'normal';

export function classifyStockStatus(
  quantity: number,
  restockAmount: number,
  criticalAmount: number,
): StockStatus {
  if (quantity <= criticalAmount) {
    return 'critical';
  }
  if (quantity <= restockAmount) {
    return 'restock';
  }
  return 'normal';
}

export function computeEffectivePermissions(
  accountTypeIds: string[],
  allTypes: AccountType[],
): EffectivePermissions {
  const modules: EffectivePermissions['modules'] = {
    walkIn: { access: false, isAdmin: false },
    inventory: { access: false, isAdmin: false },
    queuing: { access: false, isAdmin: false },
    newsPortal: { access: false, isAdmin: false },
  };
  let isSuperAdmin = false;

  const assigned = allTypes.filter((t) => accountTypeIds.includes(t.id));
  for (const type of assigned) {
    if (type.isSuperAdmin) {
      isSuperAdmin = true;
      for (const key of MODULE_KEYS) {
        modules[key] = { access: true, isAdmin: true };
      }
    } else {
      for (const key of MODULE_KEYS) {
        const perm = type.permissions[key];
        if (perm?.access) {
          modules[key].access = true;
        }
        if (perm?.isAdmin) {
          modules[key].access = true;
          modules[key].isAdmin = true;
        }
      }
    }
  }

  return { isSuperAdmin, modules };
}

export function evaluateClockDrift(
  clientTimeInput: string | number | null | undefined,
  serverTimeMs: number,
  thresholdSeconds = DEFAULT_CLOCK_DRIFT_THRESHOLD_SECONDS,
): { tampered: boolean; driftSeconds: number; clientIso: string | null } {
  if (clientTimeInput === null || clientTimeInput === undefined || clientTimeInput === '') {
    return { tampered: false, driftSeconds: 0, clientIso: null };
  }
  const clientMs =
    typeof clientTimeInput === 'number' ? clientTimeInput : Date.parse(String(clientTimeInput));
  if (!Number.isFinite(clientMs)) {
    return { tampered: false, driftSeconds: 0, clientIso: null };
  }
  const driftSeconds = Math.round((clientMs - serverTimeMs) / 1000);
  const tampered = Math.abs(driftSeconds) > thresholdSeconds;
  return {
    tampered,
    driftSeconds,
    clientIso: new Date(clientMs).toISOString(),
  };
}

export function formatDurationSeconds(totalSeconds: number | null | undefined): string {
  if (totalSeconds === null || totalSeconds === undefined || !Number.isFinite(totalSeconds)) {
    return '--:--';
  }
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(clamped / 3600);
  const mins = Math.floor((clamped % 3600) / 60);
  const secs = clamped % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function computeOverallWalkInStatus(entries: WalkInPurposeEntry[]): WalkInStepStatus {
  if (entries.length === 0) return 'pending';
  if (entries.every((e) => e.status === 'completed')) return 'completed';
  if (entries.some((e) => e.status === 'in_progress')) return 'in_progress';
  if (entries.some((e) => e.status === 'accepted')) return 'accepted';
  if (entries.some((e) => e.status === 'notified')) return 'notified';
  return 'pending';
}

export function buildDmChannelId(userA: string, userB: string): string {
  return `dm:${[userA, userB].sort().join(':')}`;
}

export function paginateSlice<T>(
  items: T[],
  pageInput: number,
  limitInput: number,
): { items: T[]; total: number; page: number; limit: number; totalPages: number } {
  const limit = Math.max(1, Math.min(100, Math.floor(limitInput || 15)));
  const total = items.length;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const page = Math.max(1, Math.min(totalPages, Math.floor(pageInput || 1)));
  const start = (page - 1) * limit;
  return {
    items: items.slice(start, start + limit),
    total,
    page,
    limit,
    totalPages,
  };
}

export function buildSafeUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('/')) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return trimmed;
    }
  } catch {
    return '';
  }
  return '';
}

export function formatServerDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function formatServerTimeOnly(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}
