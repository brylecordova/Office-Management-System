export interface PushRegistrationPayload {
  token: string;
  platform: 'android' | 'ios' | 'web';
  deviceName?: string;
}

export interface OfficePushEvent {
  id: string;
  type: 'walkin' | 'chat' | 'queue' | 'inventory' | 'security';
  title: string;
  body: string;
  voicePhrase?: string;
  targetModule?: string;
  createdAt: string;
}

/**
 * Sends a device push token to the CivicDesk Node.js backend so the server
 * can dispatch mobile push alerts alongside real-time WebSocket & voice notices.
 */
export async function registerDevicePushToken(
  apiBaseUrl: string,
  bearerToken: string,
  payload: PushRegistrationPayload,
): Promise<boolean> {
  const response = await fetch(`${apiBaseUrl.replace(/\/$/, '')}/api/push/register`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${bearerToken}`,
      'X-Client-Time': new Date().toISOString(),
    },
    body: JSON.stringify(payload),
  });
  return response.ok;
}
