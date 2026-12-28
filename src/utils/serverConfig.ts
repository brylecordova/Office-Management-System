const SERVER_URL_STORAGE_KEY = 'civicdesk_server_url';

export type ServerUrlValidation =
  | { ok: true; url: string }
  | { ok: false; error: string };

/**
 * Validates and normalizes a user-configured CivicDesk backend address.
 * Accepts inputs like:
 *   - "" (empty string => use same origin)
 *   - "192.168.1.50:3000"
 *   - "http://192.168.1.50:3000"
 *   - "computername.local:3000"
 *   - "https://office.example.com"
 */
export function normalizeServerUrl(raw: string): ServerUrlValidation {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: true, url: '' };
  }

  // Reject non-http(s) URL schemes while allowing host:port inputs like office-pc.local:3000
  if (
    (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed) && !/^https?:\/\//i.test(trimmed)) ||
    /^(javascript|data|vbscript|file|blob|about):/i.test(trimmed)
  ) {
    return { ok: false, error: 'Only http:// or https:// server addresses are allowed.' };
  }

  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;

  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    return {
      ok: false,
      error: 'Enter a valid host and port (for example, 192.168.1.50:3000 or office-pc.local:3000).',
    };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, error: 'Only http:// or https:// server addresses are allowed.' };
  }

  if (!parsed.hostname) {
    return { ok: false, error: 'Server hostname or IP address is required.' };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, error: 'Do not include usernames or passwords inside the server address.' };
  }

  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  const normalized = `${parsed.protocol}//${parsed.host}${cleanPath}`;
  return { ok: true, url: normalized };
}

export function getServerUrl(): string {
  if (typeof window === 'undefined' || !isNativeApp()) return '';
  try {
    const saved = window.localStorage.getItem(SERVER_URL_STORAGE_KEY) || '';
    const check = normalizeServerUrl(saved);
    return check.ok ? check.url : '';
  } catch {
    return '';
  }
}

export function setServerUrl(raw: string): ServerUrlValidation {
  if (!isNativeApp()) {
    return { ok: false, error: 'Server connection configuration is only available in the mobile app.' };
  }
  const check = normalizeServerUrl(raw);
  if (!check.ok) return check;
  if (typeof window !== 'undefined') {
    try {
      if (check.url) {
        window.localStorage.setItem(SERVER_URL_STORAGE_KEY, check.url);
      } else {
        window.localStorage.removeItem(SERVER_URL_STORAGE_KEY);
      }
      window.dispatchEvent(new CustomEvent('civicdesk:server-url-changed', { detail: check.url }));
    } catch {
      // Ignore storage quota or restricted context errors
    }
  }
  return check;
}

export function resolveApiUrl(path: string): string {
  if (!path) return path;
  if (/^https?:\/\//i.test(path) || path.startsWith('data:') || path.startsWith('blob:')) {
    return path;
  }
  const base = getServerUrl();
  if (!base) return path;
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return `${base}${normalizedPath}`;
}

export function resolveWsUrl(token: string | null): string {
  const query = token ? `?token=${encodeURIComponent(token)}` : '';
  const base = getServerUrl();
  if (base) {
    try {
      const parsed = new URL(base);
      const wsProto = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
      const cleanPath = parsed.pathname.replace(/\/+$/, '');
      return `${wsProto}//${parsed.host}${cleanPath}/ws${query}`;
    } catch {
      // Fallback below
    }
  }
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/ws${query}`;
}

export function getActiveConnectionDisplay(): {
  mode: 'custom' | 'same-origin';
  serverUrl: string;
  apiBase: string;
  wsBase: string;
} {
  const serverUrl = getServerUrl();
  if (serverUrl) {
    const parsed = new URL(serverUrl);
    const wsProto = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
    const cleanPath = parsed.pathname.replace(/\/+$/, '');
    return {
      mode: 'custom',
      serverUrl,
      apiBase: serverUrl,
      wsBase: `${wsProto}//${parsed.host}${cleanPath}/ws`,
    };
  }
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const wsProto =
    typeof window !== 'undefined' && window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const host = typeof window !== 'undefined' ? window.location.host : '';
  return {
    mode: 'same-origin',
    serverUrl: '',
    apiBase: origin || '(Current Origin)',
    wsBase: host ? `${wsProto}//${host}/ws` : '/ws',
  };
}

export function isNativeApp(): boolean {
  if (typeof window === 'undefined') return false;
  const cap = (window as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  try {
    return Boolean(cap?.isNativePlatform?.());
  } catch {
    return false;
  }
}

export function getNativePlatform(): 'android' | 'ios' | 'web' {
  if (typeof window === 'undefined') return 'web';
  const cap = (window as { Capacitor?: { getPlatform?: () => string; isNativePlatform?: () => boolean } }).Capacitor;
  try {
    if (!cap?.isNativePlatform?.()) return 'web';
    const platform = cap.getPlatform?.();
    if (platform === 'android') return 'android';
    if (platform === 'ios') return 'ios';
    return 'web';
  } catch {
    return 'web';
  }
}
