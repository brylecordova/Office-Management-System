import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import { PushNotifications } from '@capacitor/push-notifications';
import { apiRequest } from '../api.ts';
import { getNativePlatform } from './serverConfig.ts';

const PUSH_ALERTS_ENABLED_KEY = 'civicdesk_push_alerts_enabled';
const CHANNEL_ID = 'civicdesk-alerts';

export type NotificationPermissionState = 'granted' | 'denied' | 'prompt' | 'unsupported';

export interface NotificationTapPayload {
  targetModule?: string | null;
  relatedId?: string | null;
  channelId?: string | null;
}

let channelReady = false;
let fcmTokenCache: string | null = null;
let listenersInitialized = false;
let tapHandler: ((payload: NotificationTapPayload) => void) | null = null;
let nextNotificationId = Math.floor(Date.now() % 1_000_000);

function allocateId(): number {
  nextNotificationId = (nextNotificationId + 1) % 2_000_000_000;
  return Math.max(1, nextNotificationId);
}

export function isPushAlertsEnabled(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const val = window.localStorage.getItem(PUSH_ALERTS_ENABLED_KEY);
    return val === null ? true : val === 'true';
  } catch {
    return true;
  }
}

export function setPushAlertsEnabled(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(PUSH_ALERTS_ENABLED_KEY, enabled ? 'true' : 'false');
  } catch {
    // Ignore storage failures
  }
}

export function getRegisteredFcmToken(): string | null {
  return fcmTokenCache;
}

export function setNotificationTapHandler(
  handler: ((payload: NotificationTapPayload) => void) | null,
): void {
  tapHandler = handler;
}

async function ensureAndroidChannel(): Promise<void> {
  if (channelReady || !Capacitor.isNativePlatform()) return;
  try {
    await LocalNotifications.createChannel({
      id: CHANNEL_ID,
      name: 'CivicDesk Office Alerts',
      description: 'Walk-in alerts, queue updates, inventory warnings, and chat notifications.',
      importance: 5,
      visibility: 1,
      sound: 'default',
      vibration: true,
      lights: true,
    });
    channelReady = true;
  } catch {
    // Ignore on platforms that do not support channels
  }
}

export async function getNotificationPermissionState(): Promise<NotificationPermissionState> {
  if (typeof window === 'undefined') return 'unsupported';
  if (Capacitor.isNativePlatform()) {
    try {
      const status = await LocalNotifications.checkPermissions();
      if (status.display === 'granted') return 'granted';
      if (status.display === 'denied') return 'denied';
      return 'prompt';
    } catch {
      return 'unsupported';
    }
  }
  if (!('Notification' in window)) return 'unsupported';
  if (Notification.permission === 'granted') return 'granted';
  if (Notification.permission === 'denied') return 'denied';
  return 'prompt';
}

export async function requestNotificationPermission(): Promise<NotificationPermissionState> {
  if (typeof window === 'undefined') return 'unsupported';
  if (Capacitor.isNativePlatform()) {
    try {
      await ensureAndroidChannel();
      const localRes = await LocalNotifications.requestPermissions();
      try {
        await PushNotifications.requestPermissions();
      } catch {
        // Optional when FCM isn't configured
      }
      if (localRes.display === 'granted') return 'granted';
      if (localRes.display === 'denied') return 'denied';
      return 'prompt';
    } catch {
      return 'unsupported';
    }
  }
  if (!('Notification' in window)) return 'unsupported';
  try {
    const result = await Notification.requestPermission();
    if (result === 'granted') return 'granted';
    if (result === 'denied') return 'denied';
    return 'prompt';
  } catch {
    return 'unsupported';
  }
}

/**
 * Registers notification tap listeners once and attempts FCM token registration
 * when running inside the native Android app with Firebase configured.
 */
export async function initializeMobileNotifications(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  await ensureAndroidChannel();

  if (!listenersInitialized) {
    listenersInitialized = true;

    try {
      await LocalNotifications.addListener('localNotificationActionPerformed', (event) => {
        const extra = (event.notification?.extra || {}) as NotificationTapPayload;
        tapHandler?.(extra);
      });
    } catch {
      // Ignore listener setup error
    }

    try {
      await PushNotifications.addListener('registration', (token) => {
        fcmTokenCache = token.value;
        void syncPushTokenWithServer(token.value);
      });

      await PushNotifications.addListener('registrationError', () => {
        // FCM is optional for LAN/localhost deployments; WebSocket local alerts remain active.
      });

      await PushNotifications.addListener('pushNotificationReceived', (notification) => {
        if (!isPushAlertsEnabled()) return;
        const data = (notification.data || {}) as NotificationTapPayload;
        void showSystemNotification({
          title: notification.title || 'CivicDesk Alert',
          body: notification.body || '',
          extra: data,
        });
      });

      await PushNotifications.addListener('pushNotificationActionPerformed', (event) => {
        const data = (event.notification?.data || {}) as NotificationTapPayload;
        tapHandler?.(data);
      });
    } catch {
      // Ignore if PushNotifications plugin isn't configured on this device
    }
  }

  try {
    const status = await LocalNotifications.checkPermissions();
    if (status.display === 'granted') {
      await PushNotifications.register().catch(() => {});
    }
  } catch {
    // Graceful fallback to live WebSocket local notifications
  }
}

export async function syncPushTokenWithServer(tokenOverride?: string): Promise<boolean> {
  const token = tokenOverride || fcmTokenCache;
  if (!token) return false;
  try {
    const platform = getNativePlatform();
    await apiRequest('/api/push/register', {
      method: 'POST',
      body: JSON.stringify({
        token,
        platform,
        deviceName: platform === 'android' ? 'CivicDesk Android App' : 'CivicDesk Device',
      }),
    });
    return true;
  } catch {
    return false;
  }
}

export async function showSystemNotification(params: {
  title: string;
  body: string;
  extra?: NotificationTapPayload;
  force?: boolean;
}): Promise<boolean> {
  if (!params.force && !isPushAlertsEnabled()) return false;
  if (typeof window === 'undefined') return false;

  if (Capacitor.isNativePlatform()) {
    try {
      await ensureAndroidChannel();
      const status = await LocalNotifications.checkPermissions();
      if (status.display !== 'granted') return false;
      await LocalNotifications.schedule({
        notifications: [
          {
            id: allocateId(),
            title: params.title,
            body: params.body,
            channelId: CHANNEL_ID,
            sound: 'default',
            extra: params.extra || {},
            schedule: { at: new Date(Date.now() + 50) },
          },
        ],
      });
      return true;
    } catch {
      return false;
    }
  }

  // Web browser fallback
  if ('Notification' in window && Notification.permission === 'granted') {
    try {
      const note = new Notification(params.title, {
        body: params.body,
        icon: '/assets/aistudio/images_310155cb.png',
      });
      note.onclick = () => {
        window.focus();
        tapHandler?.(params.extra || {});
        note.close();
      };
      return true;
    } catch {
      return false;
    }
  }

  return false;
}
