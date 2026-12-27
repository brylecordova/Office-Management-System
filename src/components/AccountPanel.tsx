import { useCallback, useEffect, useRef, useState } from 'react';
import { apiRequest, readFileAsDataUrl } from '../api.ts';
import type { AccountProfileStats, EffectivePermissions, UserPublic } from '../types.ts';
import { formatDurationSeconds, formatServerDateTime } from '../utils/officeLogic.ts';
import { FieldFeedback, InlineAlert, SafeImage } from './UiPrimitives.tsx';

export function AccountPanel({
  user,
  permissions,
  refreshSignal,
  onUserUpdated,
  onNavigate,
  onNotifyToast,
}: {
  user: UserPublic;
  permissions?: EffectivePermissions;
  refreshSignal: number;
  onUserUpdated: (next: UserPublic) => void;
  onNavigate?: (
    tab: string,
    options?: { id?: string | null; subTab?: string | null; filter?: string | null },
  ) => void;
  onNotifyToast: (tone: 'success' | 'error' | 'info', message: string) => void;
}) {
  const [stats, setStats] = useState<AccountProfileStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordError, setPasswordError] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const hasLoadedRef = useRef(false);

  const loadStats = useCallback(async (silent = false) => {
    if (!silent && !hasLoadedRef.current) setLoading(true);
    try {
      const res = await apiRequest<AccountProfileStats>('/api/account/profile-stats');
      setStats(res);
      hasLoadedRef.current = true;
    } catch (err) {
      if (!silent) onNotifyToast('error', (err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [onNotifyToast]);

  useEffect(() => {
    void loadStats(hasLoadedRef.current);
  }, [loadStats, refreshSignal]);

  async function handleAvatarChange(file: File | null) {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      onNotifyToast('error', 'Please choose a valid image file (PNG, JPG, WebP, or GIF).');
      return;
    }
    setUploadingAvatar(true);
    try {
      const dataUrl = await readFileAsDataUrl(file);
      const res = await apiRequest<{ user: UserPublic }>('/api/account/avatar', {
        method: 'PUT',
        body: JSON.stringify({ avatarDataUrl: dataUrl }),
      });
      onUserUpdated(res.user);
      onNotifyToast('success', 'Profile picture updated.');
    } catch (err) {
      onNotifyToast('error', (err as Error).message);
    } finally {
      setUploadingAvatar(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }

  async function handleRemoveAvatar() {
    setUploadingAvatar(true);
    try {
      const res = await apiRequest<{ user: UserPublic }>('/api/account/avatar', {
        method: 'PUT',
        body: JSON.stringify({ avatarUrl: '' }),
      });
      onUserUpdated(res.user);
      onNotifyToast('success', 'Profile picture removed.');
    } catch (err) {
      onNotifyToast('error', (err as Error).message);
    } finally {
      setUploadingAvatar(false);
    }
  }

  async function handleChangePassword(e: React.FormEvent) {
    e.preventDefault();
    setPasswordError('');
    if (!currentPassword) {
      setPasswordError('Enter your current password to continue.');
      return;
    }
    if (newPassword.length < 4) {
      setPasswordError('New password must be at least 4 characters long.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError('New password and confirmation do not match.');
      return;
    }
    setSavingPassword(true);
    try {
      await apiRequest('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setPasswordError('');
      onNotifyToast('success', 'Password changed successfully.');
    } catch (err) {
      const msg = (err as Error).message;
      setPasswordError(msg);
      onNotifyToast('error', msg);
    } finally {
      setSavingPassword(false);
    }
  }

  const initials = `${user.firstName?.slice(0, 1) || ''}${user.lastName?.slice(0, 1) || ''}`.toUpperCase() || 'U';

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900 tracking-tight">My Account</h1>
        <p className="text-sm text-slate-500 mt-1">
          Manage your profile picture, review your personal activity statistics, and update your password.
        </p>
      </div>

      {/* Profile Header Card */}
      <section className="bg-white border border-slate-200 rounded-2xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-6">
        <div className="flex flex-col sm:flex-row sm:items-center gap-5 min-w-0">
          <div className="relative shrink-0 w-24 h-24">
            {user.avatarUrl ? (
              <SafeImage
                src={user.avatarUrl}
                alt={user.fullName}
                className="w-24 h-24 rounded-2xl object-cover border border-slate-200 bg-slate-100"
              />
            ) : (
              <div className="w-24 h-24 rounded-2xl bg-slate-900 text-white text-2xl font-semibold flex items-center justify-center border border-slate-800">
                {initials}
              </div>
            )}
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={uploadingAvatar}
              aria-label="Upload profile picture"
              className="absolute -bottom-2 -right-2 w-9 h-9 rounded-full bg-blue-700 hover:bg-blue-800 text-white border-2 border-white shadow-md flex items-center justify-center text-xs disabled:opacity-60"
            >
              <i
                className={`fa-solid ${uploadingAvatar ? 'fa-spinner fa-spin' : 'fa-camera'}`}
                aria-hidden="true"
              />
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              aria-label="Profile picture file"
              className="sr-only"
              onChange={(e) => void handleAvatarChange(e.target.files?.[0] || null)}
            />
          </div>

          <div className="min-w-0 space-y-1">
            <h2 className="text-xl font-semibold text-slate-900 truncate">{user.fullName}</h2>
            <p className="text-sm text-slate-600">{user.position}</p>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 pt-1">
              <span className="font-mono text-slate-700">@{user.username}</span>
              <span aria-hidden="true">·</span>
              <span>{user.email}</span>
              {stats?.memberSince && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">
                    Joined {formatServerDateTime(stats.memberSince)}
                  </span>
                </>
              )}
            </div>
            {stats?.accountTypes && stats.accountTypes.length > 0 && (
              <div className="text-xs text-blue-700 font-medium pt-1">
                {stats.accountTypes.join(' · ')}
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={uploadingAvatar}
            onClick={() => fileInputRef.current?.click()}
            className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-60 whitespace-nowrap"
          >
            <i className="fa-solid fa-upload mr-1.5" aria-hidden="true" />
            Change Picture
          </button>
          {user.avatarUrl && (
            <button
              type="button"
              disabled={uploadingAvatar}
              onClick={() => void handleRemoveAvatar()}
              className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg disabled:opacity-60 whitespace-nowrap"
            >
              Remove
            </button>
          )}
        </div>
      </section>

      {/* Statistics Grid */}
      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-slate-900">Account Activity Statistics</h2>
        {loading && !stats ? (
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="h-24 bg-white border border-slate-200 rounded-xl animate-pulse" />
            ))}
          </div>
        ) : stats ? (
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {(() => {
              const canWalkIn = !permissions || permissions.isSuperAdmin || permissions.modules.walkIn.access;
              const canQueue = !permissions || permissions.isSuperAdmin || permissions.modules.queuing.access;
              const canInv = !permissions || permissions.isSuperAdmin || permissions.modules.inventory.access;
              const baseCard = 'text-left bg-white border border-slate-200 rounded-xl p-5';
              const linkCard = `${baseCard} transition-all hover:border-blue-400 hover:shadow-sm cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 group`;
              const makeCard = (
                enabled: boolean,
                tab: string,
                options: { subTab?: string; filter?: string } | undefined,
                title: string,
                body: React.ReactNode,
              ) =>
                enabled && onNavigate ? (
                  <button
                    type="button"
                    onClick={() => onNavigate(tab, options)}
                    className={linkCard}
                  >
                    <div className="flex items-center justify-between gap-2 text-xs font-medium text-slate-500 group-hover:text-blue-700">
                      <span>{title}</span>
                      <i className="fa-solid fa-arrow-right text-[10px] opacity-0 group-hover:opacity-100 transition-opacity" aria-hidden="true" />
                    </div>
                    {body}
                  </button>
                ) : (
                  <div className={baseCard}>
                    <div className="text-xs font-medium text-slate-500">{title}</div>
                    {body}
                  </div>
                );

              return (
                <>
                  {makeCard(
                    canWalkIn,
                    'walkIn',
                    { subTab: 'desk' },
                    'Walk-In Clients Handled',
                    <div className="mt-2 flex items-baseline gap-2">
                      <span className="text-3xl font-semibold text-slate-900 font-mono tabular-nums">
                        {stats.walkInsHandled}
                      </span>
                      <span className="text-xs text-slate-500 tabular-nums">
                        {stats.walkInsCompleted} done · {stats.walkInsActive} active
                      </span>
                    </div>,
                  )}
                  {makeCard(
                    canWalkIn,
                    'walkIn',
                    { subTab: 'logs' },
                    'Avg. Walk-In Duration',
                    <div className="mt-2 flex items-baseline gap-2">
                      <span className="text-3xl font-semibold text-slate-900 font-mono tabular-nums">
                        {stats.avgHandlingSeconds > 0 ? formatDurationSeconds(stats.avgHandlingSeconds) : '—'}
                      </span>
                      <span className="text-xs text-slate-500">per completed</span>
                    </div>,
                  )}
                  {makeCard(
                    true,
                    'requests',
                    { subTab: 'inbox' },
                    'Internal Requests Inbox',
                    <div className="mt-2 flex items-baseline gap-2">
                      <span className="text-3xl font-semibold text-slate-900 font-mono tabular-nums">
                        {stats.requestsReceived}
                      </span>
                      <span className="text-xs text-slate-500 tabular-nums">
                        {stats.requestsPending} open · {stats.requestsCompleted} done
                      </span>
                    </div>,
                  )}
                  {makeCard(
                    true,
                    'requests',
                    { subTab: 'sent' },
                    'Requests Sent by You',
                    <div className="mt-2 flex items-baseline gap-2">
                      <span className="text-3xl font-semibold text-slate-900 font-mono tabular-nums">
                        {stats.requestsSent}
                      </span>
                      <span className="text-xs text-slate-500">office tasks</span>
                    </div>,
                  )}
                  {makeCard(
                    canQueue,
                    'queuing',
                    undefined,
                    'Queue Stations Assigned',
                    <div className="mt-2 text-3xl font-semibold text-slate-900 font-mono tabular-nums">
                      {stats.queueStationsAssigned}
                    </div>,
                  )}
                  {makeCard(
                    canInv,
                    'inventory',
                    { subTab: 'logs' },
                    'Inventory Actions Logged',
                    <div className="mt-2 text-3xl font-semibold text-slate-900 font-mono tabular-nums">
                      {stats.inventoryActions}
                    </div>,
                  )}
                  {makeCard(
                    canInv,
                    'inventory',
                    { subTab: 'stock' },
                    'Supplies Assigned to You',
                    <div className="mt-2 text-3xl font-semibold text-slate-900 font-mono tabular-nums">
                      {stats.inventoryAssignedItems}
                    </div>,
                  )}
                  {makeCard(
                    true,
                    'chat',
                    undefined,
                    'Chat Messages Sent',
                    <div className="mt-2 text-3xl font-semibold text-slate-900 font-mono tabular-nums">
                      {stats.chatMessagesSent}
                    </div>,
                  )}
                </>
              );
            })()}
          </div>
        ) : null}
      </section>

      {/* Password Update Form */}
      <form
        noValidate
        onSubmit={handleChangePassword}
        className="max-w-xl bg-white border border-slate-200 rounded-xl p-6 space-y-4"
      >
        <div>
          <h2 className="text-base font-semibold text-slate-900">Change Password</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Passwords are encrypted with scrypt and unique per-user salts.
          </p>
        </div>
        {passwordError && (
          <InlineAlert tone="error" message={passwordError} onDismiss={() => setPasswordError('')} />
        )}
        <div>
          <label htmlFor="acct-curr-pw" className="block text-xs font-medium text-slate-700 mb-1">
            Current Password *
          </label>
          <input
            id="acct-curr-pw"
            type="password"
            value={currentPassword}
            onChange={(e) => {
              setCurrentPassword(e.target.value);
              if (passwordError) setPasswordError('');
            }}
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
          />
        </div>
        <div className="grid sm:grid-cols-2 gap-3">
          <div>
            <label htmlFor="acct-new-pw" className="block text-xs font-medium text-slate-700 mb-1">
              New Password *
            </label>
            <input
              id="acct-new-pw"
              type="password"
              value={newPassword}
              onChange={(e) => {
                setNewPassword(e.target.value);
                if (passwordError) setPasswordError('');
              }}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
            {newPassword.length > 0 && newPassword.length < 4 && (
              <FieldFeedback tone="warning" message="Use at least 4 characters." />
            )}
          </div>
          <div>
            <label htmlFor="acct-confirm-pw" className="block text-xs font-medium text-slate-700 mb-1">
              Confirm New Password *
            </label>
            <input
              id="acct-confirm-pw"
              type="password"
              value={confirmPassword}
              onChange={(e) => {
                setConfirmPassword(e.target.value);
                if (passwordError) setPasswordError('');
              }}
              className={`w-full px-3 py-2 text-sm border rounded-lg ${
                confirmPassword.length > 0 && confirmPassword !== newPassword
                  ? 'border-amber-500 bg-amber-50/40'
                  : 'border-slate-300'
              }`}
            />
            {confirmPassword.length > 0 && confirmPassword !== newPassword && (
              <FieldFeedback tone="warning" message="Passwords do not match." />
            )}
          </div>
        </div>
        <button
          type="submit"
          disabled={savingPassword}
          className="px-5 py-2.5 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-60"
        >
          {savingPassword ? 'Updating...' : 'Update Password'}
        </button>
      </form>
    </div>
  );
}
