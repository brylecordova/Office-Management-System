import { useCallback, useEffect, useRef, useState } from 'react';
import { apiRequest, createOfficeWebSocket, setAuthToken, setSecurityHandlers } from './api.ts';
import { AccountPanel } from './components/AccountPanel.tsx';
import { AdminModule } from './components/AdminModule.tsx';
import { AndroidAppModule } from './components/AndroidAppModule.tsx';
import { ChatModule } from './components/ChatModule.tsx';
import { DashboardHome } from './components/DashboardHome.tsx';
import { FloatingChatWidgets } from './components/FloatingChatWidgets.tsx';
import { InternalRequestsModule } from './components/InternalRequestsModule.tsx';
import { InventoryModule } from './components/InventoryModule.tsx';
import { ItSupportUnlockPanel } from './components/ItSupportUnlockPanel.tsx';
import { LockedAccountScreen } from './components/LockedAccountScreen.tsx';
import { LoginView } from './components/LoginView.tsx';
import { NewsPortalAdminModule, NewsPortalDisplay } from './components/NewsPortalModule.tsx';
import { QueueDisplayBoard, QueueTicketView, QueuingModule } from './components/QueuingModule.tsx';
import { SafeImage, speakVoicePhrase, ToastBanner, Tooltip, UserAvatar } from './components/UiPrimitives.tsx';
import { SettingsConfigModule } from './components/SettingsConfigModule.tsx';
import { VisitorKiosk } from './components/VisitorKiosk.tsx';
import { WalkInModule } from './components/WalkInModule.tsx';
import type {
  AccountType,
  AppNotification,
  ChatMessage,
  ChatUnreadSummary,
  CompanySettings,
  EffectivePermissions,
  NavigationFocus,
  UserPublic,
} from './types.ts';
import {
  initializeMobileNotifications,
  setNotificationTapHandler,
  showSystemNotification,
  syncPushTokenWithServer,
} from './utils/mobileNotifications.ts';
import { formatServerDateTime } from './utils/officeLogic.ts';
import { isNativeApp } from './utils/serverConfig.ts';

type PublicMode = 'none' | 'kiosk' | 'queue-display' | 'queue-ticket' | 'portal' | 'it-unlock';
type NavTab =
  | 'dashboard'
  | 'walkIn'
  | 'queuing'
  | 'newsPortal'
  | 'inventory'
  | 'requests'
  | 'chat'
  | 'androidApp'
  | 'account'
  | 'settings'
  | 'admin';

function detectInitialMode(): { mode: PublicMode; stationId: string } {
  if (typeof window === 'undefined') return { mode: 'none', stationId: '' };
  if (
    window.location.pathname === '/it-unlock-911-4DN' ||
    window.location.pathname === '/it-unlock-911-4DN/'
  ) {
    return { mode: 'it-unlock', stationId: '' };
  }
  const params = new URLSearchParams(window.location.search);
  const mode = params.get('mode');
  if (mode === 'kiosk') return { mode: 'kiosk', stationId: '' };
  if (mode === 'queue-display') return { mode: 'queue-display', stationId: '' };
  if (mode === 'portal') return { mode: 'portal', stationId: '' };
  if (mode === 'queue-ticket') {
    return { mode: 'queue-ticket', stationId: params.get('station') || '' };
  }
  return { mode: 'none', stationId: '' };
}

export default function App() {
  const initial = detectInitialMode();
  const [publicMode, setPublicMode] = useState<PublicMode>(initial.mode);
  const [ticketStationId, setTicketStationId] = useState<string>(initial.stationId);

  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<UserPublic | null>(null);
  const [permissions, setPermissions] = useState<EffectivePermissions | null>(null);
  const [_accountTypes, setAccountTypes] = useState<AccountType[]>([]);
  const [companySettings, setCompanySettings] = useState<CompanySettings | null>(null);
  const [allUsers, setAllUsers] = useState<UserPublic[]>([]);
  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [lockedState, setLockedState] = useState<{ message: string; driftSeconds?: number } | null>(
    null,
  );
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [notifOpen, setNotifOpen] = useState(false);
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [incomingChat, setIncomingChat] = useState<ChatMessage | null>(null);
  const [chatUnread, setChatUnread] = useState<ChatUnreadSummary>({
    unreadByChannel: {},
    lastReadByChannel: {},
    latestByChannel: {},
    totalUnread: 0,
  });
  const [refreshSignal, setRefreshSignal] = useState(0);
  const [serverConfigNonce, setServerConfigNonce] = useState(0);
  const [navFocus, setNavFocus] = useState<NavigationFocus | null>(null);
  const notifContainerRef = useRef<HTMLDivElement>(null);
  const permissionsRef = useRef<EffectivePermissions | null>(null);
  permissionsRef.current = permissions;
  const [toast, setToast] = useState<{
    id: number;
    tone: 'success' | 'error' | 'warning' | 'info';
    message: string;
    onClick?: () => void;
  } | null>(null);

  const notifyToast = useCallback(
    (tone: 'success' | 'error' | 'warning' | 'info', message: string, onClick?: () => void) => {
      setToast({ id: Date.now() + Math.random(), tone, message, onClick });
    },
    [],
  );

  const canAccessTab = useCallback((tab: NavTab, perms: EffectivePermissions | null): boolean => {
    if (!perms) return false;
    if (tab === 'settings') return isNativeApp();
    if (perms.isSuperAdmin) return true;
    if (tab === 'walkIn') return perms.modules.walkIn.access;
    if (tab === 'queuing') return perms.modules.queuing.access;
    if (tab === 'newsPortal') return perms.modules.newsPortal.access;
    if (tab === 'inventory') return perms.modules.inventory.access;
    if (tab === 'admin') return false;
    return true;
  }, []);

  const navigateToTarget = useCallback(
    (
      module: NavTab,
      options?: { id?: string | null; subTab?: string | null; filter?: string | null },
    ) => {
      if (!canAccessTab(module, permissionsRef.current)) {
        notifyToast('warning', 'You do not have permission to access that module.');
        return;
      }
      setActiveTab(module);
      setMobileMenuOpen(false);
      setNotifOpen(false);
      if (options?.id || options?.subTab || options?.filter) {
        setNavFocus({
          module,
          id: options.id ?? null,
          subTab: options.subTab ?? null,
          filter: options.filter ?? null,
          nonce: Date.now() + Math.random(),
        });
      } else {
        setNavFocus(null);
      }
    },
    [canAccessTab, notifyToast],
  );

  const clearNavFocus = useCallback((nonce: number) => {
    setNavFocus((curr) => (curr && curr.nonce === nonce ? null : curr));
  }, []);

  // Close notifications dropdown on outside click or Escape key
  useEffect(() => {
    if (!notifOpen) return;
    const onMouseDown = (e: MouseEvent) => {
      if (notifContainerRef.current && !notifContainerRef.current.contains(e.target as Node)) {
        setNotifOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setNotifOpen(false);
    };
    window.addEventListener('mousedown', onMouseDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [notifOpen]);

  // Global secret shortcut: Ctrl+Shift+U / Cmd+Shift+U opens IT Support Unlock Panel
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'u') {
        e.preventDefault();
        setPublicMode('it-unlock');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  // Initialize native Android / push notification listeners & tap routing
  useEffect(() => {
    setNotificationTapHandler((payload) => {
      if (payload.channelId) {
        navigateToTarget('chat', { id: payload.channelId });
      } else if (payload.targetModule) {
        navigateToTarget(payload.targetModule as NavTab, {
          id: payload.relatedId ?? null,
          subTab:
            payload.targetModule === 'inventory'
              ? 'stock'
              : payload.targetModule === 'walkIn'
                ? 'desk'
                : null,
        });
      }
    });
    void initializeMobileNotifications();
    return () => setNotificationTapHandler(null);
  }, [navigateToTarget]);

  // Load public branding for login header (refetches when server config changes)
  useEffect(() => {
    void apiRequest<{ companySettings: CompanySettings }>('/api/public/overview', {}, null)
      .then((res) => setCompanySettings(res.companySettings))
      .catch(() => {});
  }, [serverConfigNonce]);

  // Wire global lockout & unauthorized handlers
  useEffect(() => {
    setSecurityHandlers({
      onLocked: (message, driftSeconds) => {
        setAuthToken(null);
        setToken(null);
        setUser(null);
        setLockedState({ message, driftSeconds });
      },
      onUnauthorized: () => {
        setAuthToken(null);
        setToken(null);
        setUser(null);
      },
    });
  }, []);

  const loadDirectoryAndNotifications = useCallback(async () => {
    if (!token) return;
    try {
      const [dir, ntf, unreadSummary] = await Promise.all([
        apiRequest<{ users: UserPublic[]; accountTypes: AccountType[] }>('/api/users/directory'),
        apiRequest<{ notifications: AppNotification[] }>('/api/notifications'),
        apiRequest<ChatUnreadSummary>('/api/chat/unread'),
      ]);
      setAllUsers(dir.users);
      setAccountTypes(dir.accountTypes);
      setNotifications(ntf.notifications);
      if (unreadSummary) setChatUnread(unreadSummary);
    } catch {
      // Handled globally by apiRequest
    }
  }, [token]);

  const markChatChannelRead = useCallback(
    (channelId: string) => {
      if (!token) return;
      setChatUnread((prev) => {
        const channelCount = prev.unreadByChannel[channelId] || 0;
        if (channelCount === 0) return prev;
        const nextByChannel = { ...prev.unreadByChannel };
        delete nextByChannel[channelId];
        return {
          ...prev,
          unreadByChannel: nextByChannel,
          totalUnread: Math.max(0, prev.totalUnread - channelCount),
        };
      });
      void apiRequest<ChatUnreadSummary>('/api/chat/read', {
        method: 'POST',
        body: JSON.stringify({ channelId }),
      })
        .then((res) => {
          setChatUnread({
            unreadByChannel: res.unreadByChannel || {},
            lastReadByChannel: res.lastReadByChannel || {},
            latestByChannel: res.latestByChannel || {},
            totalUnread: res.totalUnread || 0,
          });
        })
        .catch(() => {});
    },
    [token],
  );

  useEffect(() => {
    if (!token || !user) return;
    void loadDirectoryAndNotifications();
    void syncPushTokenWithServer();

    const ws = createOfficeWebSocket(token, (event, payload) => {
      if (event === 'notification:new') {
        const note = payload as AppNotification;
        setNotifications((prev) => [note, ...prev].slice(0, 60));
        if (note.voicePhrase && voiceEnabled) {
          speakVoicePhrase(note.voicePhrase);
        }
        void showSystemNotification({
          title: note.title,
          body: note.body,
          extra: {
            targetModule: note.targetModule,
            relatedId: note.relatedId,
          },
        });
        notifyToast('info', note.title, () => {
          if (note.targetModule) {
            navigateToTarget(note.targetModule as NavTab, {
              id: note.relatedId,
              subTab:
                note.targetModule === 'inventory'
                  ? 'stock'
                  : note.targetModule === 'walkIn'
                    ? 'desk'
                    : null,
            });
          }
        });
      } else if (event === 'chat:message') {
        const msg = payload as ChatMessage;
        setIncomingChat(msg);
        if (msg.senderId !== user.id) {
          void showSystemNotification({
            title: `Message from ${msg.senderName}`,
            body: msg.content || 'Sent an attachment',
            extra: {
              targetModule: 'chat',
              channelId: msg.channelId,
            },
          });
        }
        setChatUnread((prev) => {
          const isIncoming = msg.senderId !== user.id;
          const nextByChannel = { ...prev.unreadByChannel };
          if (isIncoming) {
            nextByChannel[msg.channelId] = (nextByChannel[msg.channelId] || 0) + 1;
          }
          return {
            ...prev,
            unreadByChannel: nextByChannel,
            latestByChannel: {
              ...prev.latestByChannel,
              [msg.channelId]: {
                content: msg.content,
                senderId: msg.senderId,
                senderName: msg.senderName,
                createdAt: msg.createdAt,
              },
            },
            totalUnread: isIncoming ? prev.totalUnread + 1 : prev.totalUnread,
          };
        });
      } else if (event === 'chat:read') {
        void apiRequest<ChatUnreadSummary>('/api/chat/unread')
          .then((res) => {
            if (res) setChatUnread(res);
          })
          .catch(() => {});
      } else if (
        event === 'walkin:created' ||
        event === 'walkin:updated' ||
        event === 'queue:updated' ||
        event === 'inventory:updated' ||
        event === 'android:updated' ||
        event === 'request:updated' ||
        event === 'agencies:updated' ||
        event === 'certificate:updated'
      ) {
        setRefreshSignal((s) => s + 1);
      } else if (event === 'user:updated') {
        const p = payload as { user?: UserPublic };
        if (p?.user) {
          setAllUsers((prev) => prev.map((u) => (u.id === p.user!.id ? p.user! : u)));
          setUser((curr) => (curr && curr.id === p.user!.id ? p.user! : curr));
        }
      } else if (event === 'portal:updated') {
        const p = payload as { companySettings?: CompanySettings };
        if (p?.companySettings) setCompanySettings(p.companySettings);
      } else if (event === 'user:locked') {
        const p = payload as { reason?: string; driftSeconds?: number };
        setAuthToken(null);
        setToken(null);
        setUser(null);
        setLockedState({
          message: p?.reason || 'Account locked. Please contact IT Support to unlock.',
          driftSeconds: p?.driftSeconds,
        });
      }
    });

    // Periodic authoritative clock check every 60 seconds
    const heartbeat = setInterval(() => {
      void apiRequest('/api/auth/heartbeat', { method: 'POST' }).catch(() => {});
    }, 60_000);

    return () => {
      ws.close();
      clearInterval(heartbeat);
    };
  }, [token, user, voiceEnabled, serverConfigNonce, loadDirectoryAndNotifications, notifyToast, navigateToTarget]);

  async function handleLogout() {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch {
      // Ignore logout network error
    }
    setAuthToken(null);
    setToken(null);
    setUser(null);
    setPermissions(null);
    setActiveTab('dashboard');
    setNavFocus(null);
  }

  async function handleNotificationClick(note: AppNotification) {
    if (!note.read) {
      await apiRequest(`/api/notifications/${note.id}/read`, { method: 'POST' }).catch(() => {});
      setNotifications((prev) => prev.map((n) => (n.id === note.id ? { ...n, read: true } : n)));
    }
    if (note.targetModule) {
      navigateToTarget(note.targetModule as NavTab, {
        id: note.relatedId,
        subTab:
          note.targetModule === 'inventory'
            ? 'stock'
            : note.targetModule === 'walkIn'
              ? 'desk'
              : null,
      });
    } else {
      setNotifOpen(false);
    }
  }

  async function handleMarkAllRead() {
    await apiRequest('/api/notifications/read-all', { method: 'POST' }).catch(() => {});
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
  }

  function exitPublicMode() {
    if (
      window.location.pathname === '/it-unlock-911-4DN' ||
      window.location.pathname === '/it-unlock-911-4DN/'
    ) {
      window.history.replaceState(null, '', '/');
    } else if (window.location.search) {
      window.history.replaceState(null, '', window.location.pathname);
    }
    setPublicMode('none');
    setTicketStationId('');
  }

  // Dedicated standalone modes
  if (publicMode === 'it-unlock') {
    return <ItSupportUnlockPanel onClose={exitPublicMode} />;
  }
  if (publicMode === 'kiosk') {
    return <VisitorKiosk onBack={exitPublicMode} />;
  }
  if (publicMode === 'queue-display' && !isNativeApp()) {
    return <QueueDisplayBoard onBack={exitPublicMode} />;
  }
  if (publicMode === 'queue-ticket' && ticketStationId) {
    return <QueueTicketView stationId={ticketStationId} onBack={exitPublicMode} />;
  }
  if (publicMode === 'portal' && !isNativeApp()) {
    return <NewsPortalDisplay />;
  }

  if (lockedState) {
    return (
      <LockedAccountScreen
        message={lockedState.message}
        driftSeconds={lockedState.driftSeconds}
        onBackToLogin={() => setLockedState(null)}
      />
    );
  }

  if (!token || !user || !permissions) {
    return (
      <LoginView
        companySettings={companySettings}
        onOpenPublicMode={(m) => setPublicMode(m)}
        onServerConfigChanged={() => setServerConfigNonce((n) => n + 1)}
        onLoginSuccess={(data) => {
          setAuthToken(data.token);
          setToken(data.token);
          setUser(data.user);
          setPermissions(data.permissions);
          setAccountTypes(data.accountTypes);
          setCompanySettings(data.companySettings);
          setActiveTab('dashboard');
        }}
      />
    );
  }

  const navItems: Array<{
    id: NavTab;
    label: string;
    icon: string;
    visible: boolean;
    group?: string;
  }> = [
    { id: 'dashboard', label: 'Overview', icon: 'fa-chart-simple', visible: true },
    {
      id: 'walkIn',
      label: 'Walk-In Clients',
      icon: 'fa-person-walking-arrow-right',
      visible: permissions.isSuperAdmin || permissions.modules.walkIn.access,
      group: 'Client Management',
    },
    {
      id: 'queuing',
      label: 'Number Queuing',
      icon: 'fa-ticket',
      visible: permissions.isSuperAdmin || permissions.modules.queuing.access,
      group: 'Client Management',
    },
    {
      id: 'newsPortal',
      label: 'News Portal',
      icon: 'fa-tv',
      visible: permissions.isSuperAdmin || permissions.modules.newsPortal.access,
      group: 'Client Management',
    },
    {
      id: 'inventory',
      label: 'Supply Inventory',
      icon: 'fa-boxes-stacked',
      visible: permissions.isSuperAdmin || permissions.modules.inventory.access,
      group: 'Internal Management',
    },
    {
      id: 'requests',
      label: 'Internal Requests',
      icon: 'fa-paper-plane',
      visible: true,
      group: 'Internal Management',
    },
    {
      id: 'chat',
      label: 'Chat & Notices',
      icon: 'fa-comments',
      visible: true,
      group: 'Internal Management',
    },
    {
      id: 'androidApp',
      label: 'Android App',
      icon: 'fa-mobile-screen-button',
      visible: true,
      group: 'Account Management',
    },
    {
      id: 'account',
      label: 'My Account',
      icon: 'fa-circle-user',
      visible: true,
      group: 'Account Management',
    },
    {
      id: 'settings',
      label: 'Settings',
      icon: 'fa-gear',
      visible: isNativeApp(),
      group: 'Account Management',
    },
    {
      id: 'admin',
      label: 'Admin Panel',
      icon: 'fa-user-shield',
      visible: permissions.isSuperAdmin,
      group: 'Account Management',
    },
  ];

  const nativeApp = isNativeApp();
  const navGroups = ['Client Management', 'Internal Management', 'Account Management'];
  const overviewItem = navItems.find((i) => i.id === 'dashboard');
  const unreadCount = notifications.filter((n) => !n.read).length;
  const bottomNavItems: Array<{
    id: NavTab | 'more';
    label: string;
    icon: string;
    badge?: number;
  }> = [
    { id: 'dashboard', label: 'Home', icon: 'fa-house' },
    permissions.isSuperAdmin || permissions.modules.walkIn.access
      ? { id: 'walkIn', label: 'Walk-Ins', icon: 'fa-person-walking-arrow-right' }
      : permissions.modules.queuing.access
        ? { id: 'queuing', label: 'Queue', icon: 'fa-ticket' }
        : { id: 'inventory', label: 'Stock', icon: 'fa-boxes-stacked' },
    { id: 'chat', label: 'Chat', icon: 'fa-comments', badge: chatUnread.totalUnread },
    { id: 'requests', label: 'Requests', icon: 'fa-paper-plane' },
    { id: 'more', label: 'Menu', icon: 'fa-bars' },
  ];

  return (
    <div className="min-h-screen bg-[#F4F6F9] flex">
      {/* Mobile Sidebar Backdrop */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-950/50 lg:hidden no-print"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Sidebar */}
      <aside
        className={`fixed lg:sticky top-0 left-0 z-50 h-screen w-64 bg-slate-950 text-slate-300 flex flex-col border-r border-slate-800 transition-transform duration-200 no-print ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        }`}
      >
        <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <SafeImage
              src="/assets/aistudio/images_310155cb.png"
              alt="Civil Service Commission logo"
              className="w-9 h-9 rounded-md bg-white p-0.5 object-contain shrink-0"
            />
            <span className="font-semibold text-white text-[13px] leading-tight truncate">
              {companySettings?.companyName || 'CivicDesk'}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            aria-label="Close navigation menu"
            className="lg:hidden text-slate-400 hover:text-white"
          >
            <i className="fa-solid fa-xmark" aria-hidden="true" />
          </button>
        </div>

        <nav className="flex-1 p-3 space-y-4 overflow-y-auto" aria-label="Main modules">
          {overviewItem && overviewItem.visible && (
            <div className="space-y-1">
              <button
                type="button"
                onClick={() => {
                  navigateToTarget(overviewItem.id);
                }}
                className={`w-full min-h-[40px] px-3.5 py-2 rounded-lg text-sm font-medium flex items-center gap-3 transition-colors whitespace-nowrap ${
                  activeTab === overviewItem.id
                    ? 'bg-blue-700 text-white'
                    : 'text-slate-300 hover:bg-slate-800/80 hover:text-white'
                }`}
              >
                <i className={`fa-solid ${overviewItem.icon} w-4 text-center text-xs`} aria-hidden="true" />
                <span>{overviewItem.label}</span>
              </button>
            </div>
          )}

          {navGroups.map((groupName) => {
            const items = navItems.filter(
              (item) => 'group' in item && item.group === groupName && item.visible,
            );
            if (items.length === 0) return null;
            return (
              <div key={groupName} className="space-y-1">
                <div className="px-3.5 pb-1 text-[10px] font-semibold uppercase tracking-widest text-slate-500">
                  {groupName}
                </div>
                {items.map((item) => {
                  const isChatUnread = item.id === 'chat' && chatUnread.totalUnread > 0;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        navigateToTarget(item.id);
                      }}
                      className={`w-full min-h-[40px] px-3.5 py-2 rounded-lg text-sm font-medium flex items-center gap-3 transition-colors whitespace-nowrap ${
                        activeTab === item.id
                          ? 'bg-blue-700 text-white'
                          : isChatUnread
                            ? 'bg-blue-950/70 text-white ring-1 ring-blue-500/50 hover:bg-blue-900/70'
                            : 'text-slate-300 hover:bg-slate-800/80 hover:text-white'
                      }`}
                    >
                      <i className={`fa-solid ${item.icon} w-4 text-center text-xs`} aria-hidden="true" />
                      <span className="flex-1 text-left truncate">{item.label}</span>
                      {isChatUnread && (
                        <span
                          aria-label={`${chatUnread.totalUnread} unread messages`}
                          className="min-w-[20px] h-5 px-1.5 rounded-full bg-red-600 text-white text-[10px] font-mono font-bold tabular-nums inline-flex items-center justify-center shrink-0"
                        >
                          {chatUnread.totalUnread > 99 ? '99+' : chatUnread.totalUnread}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            );
          })}
        </nav>

        <div className="p-3.5 border-t border-slate-800 flex flex-col gap-3 shrink-0 bg-slate-950">
          <button
            type="button"
            onClick={() => {
              navigateToTarget('account');
            }}
            className="w-full flex items-center gap-3 text-left rounded-lg p-2 hover:bg-slate-800/80 transition-colors"
          >
            <UserAvatar
              name={user.fullName}
              avatarUrl={user.avatarUrl}
              sizeClass="w-9 h-9 text-xs"
              bgClass="bg-blue-700 text-white"
            />
            <div className="text-xs min-w-0 flex-1">
              <div className="font-medium text-white truncate leading-snug">{user.fullName}</div>
              <div className="text-slate-400 truncate leading-snug mt-0.5">{user.position}</div>
            </div>
          </button>
          <button
            type="button"
            onClick={handleLogout}
            className="w-full min-h-[38px] px-3 py-2 text-xs font-medium text-slate-200 bg-slate-900 border border-slate-700 hover:bg-slate-800 rounded-lg flex items-center justify-center gap-2"
          >
            <i className="fa-solid fa-right-from-bracket" aria-hidden="true" />
            <span>Sign Out</span>
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 h-14 px-4 sm:px-6 bg-white border-b border-slate-200 flex items-center justify-between gap-4 no-print">
          <div className="flex items-center gap-3 min-w-0">
            {nativeApp ? (
              <SafeImage
                src="/assets/aistudio/images_310155cb.png"
                alt="CSC Logo"
                className="w-8 h-8 rounded-md bg-white p-0.5 object-contain border border-slate-100 shrink-0"
              />
            ) : (
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                aria-label="Open navigation menu"
                className="lg:hidden w-9 h-9 rounded-lg border border-slate-200 text-slate-700 flex items-center justify-center"
              >
                <i className="fa-solid fa-bars" aria-hidden="true" />
              </button>
            )}
            <div className="text-sm font-medium text-slate-800 truncate">
              {navItems.find((n) => n.id === activeTab)?.label || 'Workspace'}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <Tooltip
              content={voiceEnabled ? 'Voice alerts enabled (click to mute)' : 'Voice alerts muted (click to enable)'}
              position="bottom"
            >
              <button
                type="button"
                onClick={() => setVoiceEnabled((v) => !v)}
                aria-label={voiceEnabled ? 'Mute voice alerts' : 'Enable voice alerts'}
                className={`h-9 px-3 rounded-lg border text-xs font-medium flex items-center gap-1.5 whitespace-nowrap ${
                  voiceEnabled
                    ? 'border-slate-200 text-slate-700 hover:bg-slate-50'
                    : 'border-amber-300 bg-amber-50 text-amber-800'
                }`}
              >
                <i
                  className={`fa-solid ${voiceEnabled ? 'fa-volume-high' : 'fa-volume-xmark'}`}
                  aria-hidden="true"
                />
                <span className="hidden sm:inline">{voiceEnabled ? 'Voice On' : 'Muted'}</span>
              </button>
            </Tooltip>

            <div ref={notifContainerRef} className="relative">
              <button
                type="button"
                onClick={() => setNotifOpen((v) => !v)}
                aria-label={`Notifications (${unreadCount} unread)`}
                className="h-9 px-3 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap"
              >
                <i className="fa-solid fa-bell" aria-hidden="true" />
                {unreadCount > 0 && (
                  <span className="font-mono font-semibold text-blue-700 tabular-nums">
                    {unreadCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="fixed sm:absolute right-4 sm:right-0 top-14 sm:top-11 w-[calc(100vw-2rem)] sm:w-96 bg-white border border-slate-200 rounded-xl shadow-xl z-50 overflow-hidden anim-panel-enter">
                  <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-900">Notifications</span>
                    {unreadCount > 0 && (
                      <button
                        type="button"
                        onClick={handleMarkAllRead}
                        className="text-xs text-blue-700 hover:underline"
                      >
                        Mark all read
                      </button>
                    )}
                  </div>
                  <div className="max-h-80 overflow-y-auto divide-y divide-slate-100">
                    {notifications.length === 0 ? (
                      <div className="px-4 py-8 text-center text-xs text-slate-500">
                        You are all caught up.
                      </div>
                    ) : (
                      notifications.map((note) => (
                        <button
                          key={note.id}
                          type="button"
                          onClick={() => handleNotificationClick(note)}
                          className={`w-full px-4 py-3 text-left hover:bg-slate-50 transition-colors ${
                            note.read ? 'bg-white' : 'bg-blue-50/50'
                          }`}
                        >
                          <div className="text-xs font-semibold text-slate-900">{note.title}</div>
                          <div className="text-xs text-slate-600 mt-0.5 line-clamp-2">{note.body}</div>
                          <div className="text-[11px] font-mono text-slate-400 mt-1 tabular-nums">
                            {formatServerDateTime(note.createdAt)}
                          </div>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        <main
          className={`flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto ${
            nativeApp ? 'pb-24' : 'pb-20'
          }`}
        >
          <div key={activeTab} className="anim-view-enter">
          {activeTab === 'dashboard' && (
            <DashboardHome
              userName={user.firstName}
              permissions={permissions}
              onNavigate={(tab, options) => navigateToTarget(tab as NavTab, options)}
              refreshSignal={refreshSignal}
            />
          )}
          {activeTab === 'walkIn' && (
            <WalkInModule
              currentUser={user}
              permissions={permissions}
              allUsers={allUsers}
              refreshSignal={refreshSignal}
              focusTarget={navFocus?.module === 'walkIn' ? navFocus : null}
              onFocusConsumed={clearNavFocus}
              onNotifyToast={notifyToast}
            />
          )}
          {activeTab === 'queuing' && (
            <QueuingModule
              currentUser={user}
              allUsers={allUsers}
              permissions={permissions}
              refreshSignal={refreshSignal}
              focusTarget={navFocus?.module === 'queuing' ? navFocus : null}
              onFocusConsumed={clearNavFocus}
              onNotifyToast={notifyToast}
            />
          )}
          {activeTab === 'newsPortal' && (
            <NewsPortalAdminModule
              onNotifyToast={notifyToast}
              onSettingsUpdated={(s) => setCompanySettings(s)}
            />
          )}
          {activeTab === 'inventory' && (
            <InventoryModule
              currentUser={user}
              permissions={permissions}
              refreshSignal={refreshSignal}
              focusTarget={navFocus?.module === 'inventory' ? navFocus : null}
              onFocusConsumed={clearNavFocus}
              onNotifyToast={notifyToast}
            />
          )}
          {activeTab === 'requests' && (
            <InternalRequestsModule
              currentUser={user}
              permissions={permissions}
              allUsers={allUsers}
              refreshSignal={refreshSignal}
              focusTarget={navFocus?.module === 'requests' ? navFocus : null}
              onFocusConsumed={clearNavFocus}
              onNotifyToast={notifyToast}
            />
          )}
          {activeTab === 'chat' && (
            <ChatModule
              currentUser={user}
              allUsers={allUsers}
              incomingMessage={incomingChat}
              chatUnread={chatUnread}
              refreshSignal={refreshSignal}
              focusTarget={navFocus?.module === 'chat' ? navFocus : null}
              onFocusConsumed={clearNavFocus}
              onMarkChannelRead={markChatChannelRead}
              onOpenRequest={(reqId) => navigateToTarget('requests', { id: reqId })}
              onNotifyToast={notifyToast}
            />
          )}
          {activeTab === 'androidApp' && (
            <AndroidAppModule
              permissions={permissions}
              refreshSignal={refreshSignal}
              onNotifyToast={notifyToast}
            />
          )}
          {activeTab === 'account' && (
            <AccountPanel
              user={user}
              permissions={permissions}
              refreshSignal={refreshSignal}
              onNavigate={(tab, options) => navigateToTarget(tab as NavTab, options)}
              onUserUpdated={(next) => {
                setUser(next);
                setAllUsers((prev) => prev.map((u) => (u.id === next.id ? next : u)));
              }}
              onNotifyToast={notifyToast}
            />
          )}
          {activeTab === 'settings' && isNativeApp() && (
            <SettingsConfigModule
              voiceEnabled={voiceEnabled}
              onToggleVoice={(next) => setVoiceEnabled(next)}
              onServerUrlChanged={(_nextUrl, changed) => {
                setServerConfigNonce((n) => n + 1);
                if (changed) {
                  notifyToast(
                    'info',
                    'Server address updated. Reconnecting live workspace; sign in again if switching to a different server.',
                  );
                }
              }}
              onNotifyToast={notifyToast}
            />
          )}
          {activeTab === 'admin' && permissions.isSuperAdmin && (
            <AdminModule
              focusTarget={navFocus?.module === 'admin' ? navFocus : null}
              onFocusConsumed={clearNavFocus}
              onDirectoryChanged={() => void loadDirectoryAndNotifications()}
              onSettingsUpdated={(s) => setCompanySettings(s)}
              onNotifyToast={notifyToast}
            />
          )}
          </div>
        </main>
      </div>

      {activeTab !== 'chat' && (
        <FloatingChatWidgets
          currentUser={user}
          allUsers={allUsers}
          incomingMessage={incomingChat}
          chatUnread={chatUnread}
          refreshSignal={refreshSignal}
          onMarkChannelRead={markChatChannelRead}
          onOpenRequest={(reqId) => navigateToTarget('requests', { id: reqId })}
          onNotifyToast={notifyToast}
        />
      )}

      {nativeApp && (
        <nav
          aria-label="Mobile bottom navigation"
          className="fixed bottom-0 inset-x-0 z-40 bg-white border-t border-slate-200 shadow-[0_-2px_10px_rgba(15,23,42,0.06)] pb-[env(safe-area-inset-bottom)] no-print"
        >
          <div className="grid grid-cols-5 h-16">
            {bottomNavItems.map((item) => {
              const isMore = item.id === 'more';
              const isActive = isMore ? mobileMenuOpen : !mobileMenuOpen && activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    if (item.id === 'more') {
                      setMobileMenuOpen((v) => !v);
                    } else {
                      navigateToTarget(item.id);
                    }
                  }}
                  className={`relative flex flex-col items-center justify-center gap-1 text-[11px] font-medium transition-colors ${
                    isActive ? 'text-blue-700' : 'text-slate-500 active:text-slate-800'
                  }`}
                >
                  {isActive && (
                    <span
                      aria-hidden="true"
                      className="absolute top-0 inset-x-4 h-0.5 rounded-b bg-blue-700"
                    />
                  )}
                  <span className="relative inline-flex items-center justify-center">
                    <i className={`fa-solid ${item.icon} text-base`} aria-hidden="true" />
                    {item.badge && item.badge > 0 ? (
                      <span
                        aria-label={`${item.badge} unread`}
                        className="absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full bg-red-600 text-white text-[9px] font-mono font-bold tabular-nums inline-flex items-center justify-center"
                      >
                        {item.badge > 99 ? '99+' : item.badge}
                      </span>
                    ) : null}
                  </span>
                  <span className="truncate max-w-full px-1">{item.label}</span>
                </button>
              );
            })}
          </div>
        </nav>
      )}

      <ToastBanner toast={toast} onDismiss={() => setToast(null)} />
    </div>
  );
}
