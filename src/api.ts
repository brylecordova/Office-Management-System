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

  const response = await fetch(path, { ...options, headers });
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
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const query = token ? `?token=${encodeURIComponent(token)}` : '';
  const ws = new WebSocket(`${protocol}//${window.location.host}/ws${query}`);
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
