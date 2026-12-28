import { useCallback, useEffect, useState } from 'react';
import { testServerConnection } from '../api.ts';
import {
  getNotificationPermissionState,
  getRegisteredFcmToken,
  isPushAlertsEnabled,
  requestNotificationPermission,
  setPushAlertsEnabled,
  showSystemNotification,
  type NotificationPermissionState,
} from '../utils/mobileNotifications.ts';
import {
  getActiveConnectionDisplay,
  getNativePlatform,
  getServerUrl,
  isNativeApp,
  normalizeServerUrl,
  setServerUrl,
} from '../utils/serverConfig.ts';
import { FieldFeedback, InlineAlert, Modal } from './UiPrimitives.tsx';

interface ProbeResult {
  ok: boolean;
  resolvedUrl: string;
  latencyMs?: number;
  serverTime?: string;
  databaseEngine?: string;
  error?: string;
}

function ServerConnectionForm({
  onSaved,
  onNotifyToast,
  compact = false,
}: {
  onSaved?: (nextUrl: string, changed: boolean) => void;
  onNotifyToast?: (tone: 'success' | 'error' | 'warning' | 'info', message: string) => void;
  compact?: boolean;
}) {
  const [inputUrl, setInputUrl] = useState<string>(() => getServerUrl());
  const [activeInfo, setActiveInfo] = useState(() => getActiveConnectionDisplay());
  const [testing, setTesting] = useState(false);
  const [validationError, setValidationError] = useState('');
  const [probe, setProbe] = useState<ProbeResult | null>(null);
  const native = isNativeApp();
  const platform = getNativePlatform();

  useEffect(() => {
    const sync = () => setActiveInfo(getActiveConnectionDisplay());
    window.addEventListener('civicdesk:server-url-changed', sync);
    return () => window.removeEventListener('civicdesk:server-url-changed', sync);
  }, []);

  async function handleTest(targetOverride?: string) {
    const candidate = targetOverride !== undefined ? targetOverride : inputUrl;
    setValidationError('');
    setProbe(null);
    const check = normalizeServerUrl(candidate);
    if (!check.ok) {
      setValidationError(check.error);
      return;
    }
    setTesting(true);
    try {
      const result = await testServerConnection(check.url);
      setProbe(result);
    } finally {
      setTesting(false);
    }
  }

  function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setValidationError('');
    const previous = getServerUrl();
    const res = setServerUrl(inputUrl);
    if (!res.ok) {
      setValidationError(res.error);
      return;
    }
    setInputUrl(res.url);
    setActiveInfo(getActiveConnectionDisplay());
    const changed = previous !== res.url;
    const label = res.url || 'Default (Same Origin)';
    onNotifyToast?.('success', `Server connection saved: ${label}`);
    onSaved?.(res.url, changed);
  }

  function handleReset() {
    setValidationError('');
    setProbe(null);
    const previous = getServerUrl();
    setServerUrl('');
    setInputUrl('');
    setActiveInfo(getActiveConnectionDisplay());
    onNotifyToast?.('info', 'Server connection reset to default.');
    onSaved?.('', previous !== '');
  }

  return (
    <form noValidate onSubmit={handleSave} className="space-y-4">
      {native && !activeInfo.serverUrl && (
        <InlineAlert
          tone="warning"
          message="Mobile app needs your office server address (for example, 192.168.1.50:3000 or office-pc.local:3000) to connect."
        />
      )}

      <div>
        <label
          htmlFor={compact ? 'modal-server-url' : 'config-server-url'}
          className="block text-xs font-medium text-slate-700 mb-1.5"
        >
          Server Host / Localhost Address
        </label>
        <input
          id={compact ? 'modal-server-url' : 'config-server-url'}
          type="text"
          inputMode="url"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          value={inputUrl}
          onChange={(e) => {
            setInputUrl(e.target.value);
            if (validationError) setValidationError('');
            if (probe) setProbe(null);
          }}
          placeholder="e.g. 192.168.1.50:3000 or computername.local:3000"
          className={`w-full min-h-[42px] px-3 py-2 text-sm font-mono border rounded-lg focus:outline-none focus:border-blue-600 focus-visible:ring-2 focus-visible:ring-blue-100 ${
            validationError ? 'border-red-400 bg-red-50/40' : 'border-slate-300 bg-white'
          }`}
        />
        {validationError ? (
          <FieldFeedback tone="error" message={validationError} />
        ) : (
          <p className="text-[11px] text-slate-500 mt-1.5">
            Enter an <span className="font-mono text-slate-700">ip:port</span>,{' '}
            <span className="font-mono text-slate-700">computername.local:port</span>, or full{' '}
            <span className="font-mono text-slate-700">http://</span> /{' '}
            <span className="font-mono text-slate-700">https://</span> URL. Leave blank on the web to use this site.
          </p>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2 text-[11px]">
        <span className="text-slate-500 mr-1">Examples:</span>
        <button
          type="button"
          onClick={() => {
            setInputUrl('http://192.168.1.100:3000');
            setValidationError('');
            setProbe(null);
          }}
          className="px-2.5 py-1 rounded-md border border-slate-200 bg-slate-50 hover:bg-slate-100 font-mono text-slate-700"
        >
          192.168.1.100:3000
        </button>
        <button
          type="button"
          onClick={() => {
            setInputUrl('http://office-pc.local:3000');
            setValidationError('');
            setProbe(null);
          }}
          className="px-2.5 py-1 rounded-md border border-slate-200 bg-slate-50 hover:bg-slate-100 font-mono text-slate-700"
        >
          office-pc.local:3000
        </button>
        {!native && (
          <button
            type="button"
            onClick={() => {
              setInputUrl('');
              setValidationError('');
              setProbe(null);
            }}
            className="px-2.5 py-1 rounded-md border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700"
          >
            Same Origin
          </button>
        )}
      </div>

      {probe && (
        <div
          className={`rounded-lg border px-3.5 py-3 text-xs space-y-1 ${
            probe.ok
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-red-200 bg-red-50 text-red-900'
          }`}
        >
          <div className="flex items-center justify-between gap-2 font-semibold">
            <span className="inline-flex items-center gap-1.5">
              <i
                className={`fa-solid ${probe.ok ? 'fa-circle-check text-emerald-600' : 'fa-circle-xmark text-red-600'}`}
                aria-hidden="true"
              />
              {probe.ok ? 'Connection successful' : 'Connection failed'}
            </span>
            {typeof probe.latencyMs === 'number' && (
              <span className="font-mono tabular-nums text-[11px]">{probe.latencyMs} ms</span>
            )}
          </div>
          {probe.ok ? (
            <div className="text-[11px] text-emerald-800 font-mono break-all">
              {probe.resolvedUrl}
              {probe.databaseEngine ? ` · DB: ${probe.databaseEngine}` : ''}
            </div>
          ) : (
            <div className="text-[11px] text-red-800">{probe.error}</div>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 pt-1">
        <button
          type="submit"
          className="min-h-[40px] px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg inline-flex items-center gap-2"
        >
          <i className="fa-solid fa-floppy-disk" aria-hidden="true" />
          Save &amp; Connect
        </button>
        <button
          type="button"
          disabled={testing}
          onClick={() => void handleTest()}
          className="min-h-[40px] px-4 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg disabled:opacity-60 inline-flex items-center gap-2"
        >
          <i
            className={`fa-solid ${testing ? 'fa-spinner fa-spin' : 'fa-plug-circle-check'}`}
            aria-hidden="true"
          />
          {testing ? 'Testing...' : 'Test Connection'}
        </button>
        {(inputUrl || activeInfo.serverUrl) && (
          <button
            type="button"
            onClick={handleReset}
            className="min-h-[40px] px-3 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 rounded-lg"
          >
            Reset Default
          </button>
        )}
      </div>

      <div className="rounded-lg bg-slate-50 border border-slate-200 p-3.5 text-[11px] space-y-1.5">
        <div className="flex items-center justify-between gap-2 text-slate-500">
          <span>Runtime Environment</span>
          <span className="font-mono font-semibold text-slate-800 uppercase">
            {native ? `${platform} app` : 'web browser'}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2 text-slate-500">
          <span>Active API URL</span>
          <span className="font-mono text-slate-800 truncate max-w-[65%]">{activeInfo.apiBase}</span>
        </div>
        <div className="flex items-center justify-between gap-2 text-slate-500">
          <span>Live WebSocket</span>
          <span className="font-mono text-slate-800 truncate max-w-[65%]">{activeInfo.wsBase}</span>
        </div>
      </div>
    </form>
  );
}

export function ServerConfigModal({
  open,
  onClose,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  onSaved?: (nextUrl: string) => void;
}) {
  if (!isNativeApp()) return null;
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Server Connection Config"
      subtitle="Point this app to your office localhost server using its LAN IP:port or computername.local:port."
      maxWidthClass="max-w-lg"
    >
      <ServerConnectionForm
        compact
        onSaved={(nextUrl) => {
          onSaved?.(nextUrl);
          onClose();
        }}
      />
    </Modal>
  );
}

export function SettingsConfigModule({
  voiceEnabled,
  onToggleVoice,
  onServerUrlChanged,
  onNotifyToast,
}: {
  voiceEnabled: boolean;
  onToggleVoice: (next: boolean) => void;
  onServerUrlChanged: (nextUrl: string, changed: boolean) => void;
  onNotifyToast: (tone: 'success' | 'error' | 'warning' | 'info', message: string) => void;
}) {
  const native = isNativeApp();
  const [subTab, setSubTab] = useState<'config' | 'notifications'>(() =>
    native ? 'config' : 'notifications',
  );
  const [pushEnabled, setPushEnabled] = useState<boolean>(() => isPushAlertsEnabled());
  const [permState, setPermState] = useState<NotificationPermissionState>('prompt');
  const [requesting, setRequesting] = useState(false);
  const [sendingTest, setSendingTest] = useState(false);
  const fcmToken = getRegisteredFcmToken();

  const refreshPermission = useCallback(async () => {
    setPermState(await getNotificationPermissionState());
  }, []);

  useEffect(() => {
    void refreshPermission();
  }, [refreshPermission]);

  async function handleEnablePermission() {
    setRequesting(true);
    try {
      const next = await requestNotificationPermission();
      setPermState(next);
      if (next === 'granted') {
        setPushAlertsEnabled(true);
        setPushEnabled(true);
        onNotifyToast('success', 'Push and system notifications enabled.');
      } else if (next === 'denied') {
        onNotifyToast(
          'warning',
          'Notifications are blocked. Enable them in your device or browser settings.',
        );
      } else {
        onNotifyToast('info', 'Notifications are not supported in this environment.');
      }
    } finally {
      setRequesting(false);
    }
  }

  async function handleSendTest() {
    setSendingTest(true);
    try {
      const sent = await showSystemNotification({
        title: 'CivicDesk Test Notification',
        body: 'Alerts are configured and working on this device.',
        force: true,
      });
      if (sent) {
        onNotifyToast('success', 'Test notification sent.');
      } else {
        onNotifyToast('warning', 'Allow notifications first to receive device alerts.');
      }
    } finally {
      setSendingTest(false);
    }
  }

  if (!native) return null;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900 tracking-tight">Settings</h1>
        <p className="text-sm text-slate-500 mt-1">
          {native
            ? 'Configure your server connection address and device notification preferences.'
            : 'Manage your notification and voice alert preferences.'}
        </p>
      </div>

      <div className="flex items-center gap-1 border-b border-slate-200">
        {native && (
          <button
            type="button"
            onClick={() => setSubTab('config')}
            className={`px-4 py-2.5 text-sm font-medium border-b-2 transition-colors inline-flex items-center gap-2 ${
              subTab === 'config'
                ? 'border-blue-700 text-blue-700'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            <i className="fa-solid fa-sliders text-xs" aria-hidden="true" />
            Config
          </button>
        )}
        <button
          type="button"
          onClick={() => setSubTab('notifications')}
          className={`px-4 py-2.5 text-sm font-medium border-b-2 transition-colors inline-flex items-center gap-2 ${
            !native || subTab === 'notifications'
              ? 'border-blue-700 text-blue-700'
              : 'border-transparent text-slate-600 hover:text-slate-900'
          }`}
        >
          <i className="fa-solid fa-bell text-xs" aria-hidden="true" />
          Notifications
        </button>
      </div>

      {native && subTab === 'config' ? (
        <div className="grid gap-6 xl:grid-cols-12 items-start">
          <section className="xl:col-span-7 bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Server Connection</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Specify the host computer running CivicDesk on your local network so both the mobile app and desktop stay synced.
              </p>
            </div>
            <ServerConnectionForm
              onSaved={(nextUrl, changed) => onServerUrlChanged(nextUrl, changed)}
              onNotifyToast={onNotifyToast}
            />
          </section>

          <aside className="xl:col-span-5 bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4 text-xs text-slate-600">
            <h2 className="text-sm font-semibold text-slate-900">Connecting from Android</h2>
            <ol className="space-y-3 list-decimal list-inside">
              <li>
                Make sure your phone and the host computer are on the <strong className="text-slate-800">same Wi-Fi / LAN</strong>.
              </li>
              <li>
                Find the host computer&apos;s IP address (e.g. <span className="font-mono text-slate-800">192.168.1.50</span>) or hostname (<span className="font-mono text-slate-800">office-pc.local</span>).
              </li>
              <li>
                Include the CivicDesk port (default <span className="font-mono text-slate-800">3000</span>), tap{' '}
                <strong className="text-slate-800">Test Connection</strong>, then{' '}
                <strong className="text-slate-800">Save &amp; Connect</strong>.
              </li>
              <li>
                Allow port <span className="font-mono text-slate-800">3000</span> through Windows Firewall / macOS Firewall on the host machine if connection times out.
              </li>
            </ol>
          </aside>
        </div>
      ) : (
        <section className="max-w-2xl bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-5">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Push &amp; Alert Notifications</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Receive real-time alerts for walk-ins, queue calls, low stock warnings, internal requests, and staff chat.
            </p>
          </div>

          <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg overflow-hidden">
            <div className="p-4 flex items-center justify-between gap-4">
              <div>
                <div className="text-sm font-medium text-slate-900">Device Push Alerts</div>
                <div className="text-xs text-slate-500 mt-0.5">
                  Show native notification banners when new office alerts or chat messages arrive.
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={pushEnabled}
                onClick={() => {
                  const next = !pushEnabled;
                  setPushAlertsEnabled(next);
                  setPushEnabled(next);
                  onNotifyToast('info', next ? 'Device push alerts enabled.' : 'Device push alerts paused.');
                }}
                className={`relative w-11 h-6 rounded-full transition-colors shrink-0 ${
                  pushEnabled ? 'bg-blue-700' : 'bg-slate-300'
                }`}
              >
                <span
                  className={`block w-4 h-4 bg-white rounded-full shadow transition-transform transform ${
                    pushEnabled ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>

            <div className="p-4 flex items-center justify-between gap-4">
              <div>
                <div className="text-sm font-medium text-slate-900">Voice Announcements</div>
                <div className="text-xs text-slate-500 mt-0.5">
                  Read walk-in and queue announcements aloud when the app is open.
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={voiceEnabled}
                onClick={() => onToggleVoice(!voiceEnabled)}
                className={`relative w-11 h-6 rounded-full transition-colors shrink-0 ${
                  voiceEnabled ? 'bg-blue-700' : 'bg-slate-300'
                }`}
              >
                <span
                  className={`block w-4 h-4 bg-white rounded-full shadow transition-transform transform ${
                    voiceEnabled ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>

            <div className="p-4 flex flex-wrap items-center justify-between gap-3 bg-slate-50/70">
              <div className="text-xs space-y-0.5">
                <div className="font-medium text-slate-800">
                  Permission Status:{' '}
                  <span
                    className={`font-mono font-semibold ${
                      permState === 'granted'
                        ? 'text-emerald-700'
                        : permState === 'denied'
                          ? 'text-red-700'
                          : 'text-amber-700'
                    }`}
                  >
                    {permState}
                  </span>
                </div>
                <div className="text-slate-500">
                  {native
                    ? fcmToken
                      ? 'FCM cloud push token registered + live local alerts active.'
                      : 'Live local Android alerts active (add google-services.json for background FCM push).'
                    : 'Uses browser notifications when permission is granted.'}
                </div>
              </div>
              <div className="flex items-center gap-2">
                {permState !== 'granted' && permState !== 'unsupported' && (
                  <button
                    type="button"
                    disabled={requesting}
                    onClick={() => void handleEnablePermission()}
                    className="px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-60"
                  >
                    {requesting ? 'Requesting...' : 'Allow Notifications'}
                  </button>
                )}
                <button
                  type="button"
                  disabled={sendingTest || permState !== 'granted'}
                  onClick={() => void handleSendTest()}
                  className="px-3.5 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg disabled:opacity-50"
                >
                  {sendingTest ? 'Sending...' : 'Send Test Alert'}
                </button>
              </div>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
