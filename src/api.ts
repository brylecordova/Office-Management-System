import { CapacitorHttp } from '@capacitor/core';
import { isNativeApp, normalizeServerUrl, resolveApiUrl, resolveWsUrl } from './utils/serverConfig.ts';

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

function getHeaderInsensitive(headers: Record<string, string>, name: string): string {
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower) return String(v ?? '');
  }
  return '';
}

function parseJsonBodyForNative(body: BodyInit | null | undefined, contentType: string): unknown {
  if (body === undefined || body === null) return undefined;
  if (typeof body === 'string') {
    if (contentType.toLowerCase().includes('application/json')) {
      try {
        return JSON.parse(body);
      } catch {
        return body;
      }
    }
    return body;
  }
  return undefined;
}

async function nativeHttpRequest(params: {
  url: string;
  method: string;
  headers: Record<string, string>;
  data?: unknown;
  connectTimeout?: number;
  readTimeout?: number;
}): Promise<{ ok: boolean; status: number; contentType: string; data: unknown }> {
  const res = await CapacitorHttp.request({
    url: params.url,
    method: params.method.toUpperCase(),
    headers: params.headers,
    data: params.data,
    connectTimeout: params.connectTimeout ?? 5000,
    readTimeout: params.readTimeout ?? 15000,
    responseType: 'text',
  });
  const responseHeaders = (res.headers || {}) as Record<string, string>;
  const contentType = getHeaderInsensitive(responseHeaders, 'content-type');
  let parsedData: unknown = res.data;
  if (typeof res.data === 'string' && contentType.toLowerCase().includes('application/json')) {
    try {
      parsedData = JSON.parse(res.data);
    } catch {
      parsedData = null;
    }
  } else if (typeof res.data === 'string' && res.data.trim().startsWith('{')) {
    try {
      parsedData = JSON.parse(res.data);
    } catch {
      // Keep original string if not JSON
    }
  }
  return {
    ok: res.status >= 200 && res.status < 300,
    status: res.status,
    contentType,
    data: parsedData,
  };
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
  const method = (options.method || 'GET').toUpperCase();
  const canUseNative =
    isNativeApp() &&
    /^https?:\/\//i.test(targetUrl) &&
    (options.body === undefined || options.body === null || typeof options.body === 'string');

  let ok: boolean;
  let status: number;
  let data: Record<string, unknown> | null;

  if (canUseNative) {
    const contentType = getHeaderInsensitive(headers, 'content-type');
    const nativeRes = await nativeHttpRequest({
      url: targetUrl,
      method,
      headers,
      data: parseJsonBodyForNative(options.body, contentType),
      connectTimeout: 5000,
      readTimeout: 15000,
    });
    ok = nativeRes.ok;
    status = nativeRes.status;
    data =
      nativeRes.data && typeof nativeRes.data === 'object'
        ? (nativeRes.data as Record<string, unknown>)
        : null;
  } else {
    const response = await fetch(targetUrl, { ...options, headers });
    const contentType = response.headers.get('content-type') || '';
    ok = response.ok;
    status = response.status;
    data = contentType.includes('application/json') ? await response.json() : null;
  }

  if (!ok) {
    const message = (typeof data?.error === 'string' && data.error) || `Request failed (${status})`;
    if (status === 423 && overrideToken === undefined) {
      onLockedHandler?.(message, typeof data?.driftSeconds === 'number' ? data.driftSeconds : undefined);
    } else if (status === 401 && overrideToken === undefined && !path.startsWith('/api/auth/login')) {
      onUnauthorizedHandler?.();
    }
    throw new ApiError(
      message,
      status,
      Boolean(data?.locked),
      typeof data?.driftSeconds === 'number' ? data.driftSeconds : undefined,
    );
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
  const baseTargetUrl = check.url ? `${check.url}/api/time` : '/api/time';
  const targetUrl = `${baseTargetUrl}?_=${Date.now()}`;
  const startedAt = performance.now();

  if (isNativeApp() && check.url) {
    try {
      const nativeRes = await nativeHttpRequest({
        url: targetUrl,
        method: 'GET',
        headers: { Accept: 'application/json' },
        connectTimeout: 5000,
        readTimeout: 10000,
      });
      const latencyMs = Math.round(performance.now() - startedAt);
      if (!nativeRes.ok) {
        return {
          ok: false,
          resolvedUrl: check.url,
          latencyMs,
          error: `Server responded with HTTP ${nativeRes.status}.`,
        };
      }
      const data =
        nativeRes.data && typeof nativeRes.data === 'object'
          ? (nativeRes.data as { serverTime?: string; databaseEngine?: string })
          : null;
      if (!data?.serverTime && !nativeRes.contentType.toLowerCase().includes('application/json')) {
        return {
          ok: false,
          resolvedUrl: check.url,
          latencyMs,
          error: 'The address responded, but did not return CivicDesk server data.',
        };
      }
      return {
        ok: true,
        resolvedUrl: check.url,
        latencyMs,
        serverTime: data?.serverTime,
        databaseEngine: data?.databaseEngine,
      };
    } catch (err) {
      const detail = (err as Error)?.message?.trim() || String(err);
      return {
        ok: false,
        resolvedUrl: check.url,
        error: `Could not reach ${baseTargetUrl} (${detail}). Confirm the host server is running on port 3000 and allows LAN connections.`,
      };
    }
  }

  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(targetUrl, {
      method: 'GET',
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
        ? `Connection timed out after 8 seconds trying to reach ${baseTargetUrl}. Confirm the latest server is running and test ${baseTargetUrl} in your phone browser.`
        : `Could not reach ${baseTargetUrl}${detail ? ` (${detail})` : ''}. Make sure the host server is updated, running, and allows mobile connections.`,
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
