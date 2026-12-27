import { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../api.ts';
import type { SecurityIncident, UserPublic } from '../types.ts';
import { formatServerDateTime } from '../utils/officeLogic.ts';
import { StatusText } from './UiPrimitives.tsx';

/**
 * Secret IT Support Account Unlock Panel.
 * Accessed via /it-unlock-911-4DN or Ctrl+Shift+U (Cmd+Shift+U).
 * Requires IT_SUPPORT_PASSCODE (or first-run passcode setup if unset).
 */
export function ItSupportUnlockPanel({ onClose }: { onClose: () => void }) {
  const [itToken, setItToken] = useState<string | null>(null);
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [passcode, setPasscode] = useState('');
  const [confirmPasscode, setConfirmPasscode] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [overview, setOverview] = useState<{
    serverTime: string;
    clockDriftThresholdSeconds: number;
    databaseEngine: string;
    lockedUsers: UserPublic[];
    allUsers: UserPublic[];
    incidents: SecurityIncident[];
  } | null>(null);
  const [resetTarget, setResetTarget] = useState<{ id: string; username: string } | null>(null);
  const [newPassword, setNewPassword] = useState('');

  const loadStatus = useCallback(async () => {
    try {
      const res = await apiRequest<{ configured: boolean }>('/api/it-support/status', {}, null);
      setConfigured(res.configured);
    } catch (err) {
      setError((err as Error).message);
    }
  }, []);

  const loadOverview = useCallback(async (token: string) => {
    try {
      const res = await apiRequest<NonNullable<typeof overview>>('/api/it-support/overview', {}, token);
      setOverview(res);
    } catch (err) {
      setError((err as Error).message);
      setItToken(null);
    }
  }, []);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  async function handleSetup(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    if (passcode.length < 6) {
      setError('Passcode must be at least 6 characters.');
      return;
    }
    if (passcode !== confirmPasscode) {
      setError('Passcodes do not match.');
      return;
    }
    try {
      const res = await apiRequest<{ token: string }>(
        '/api/it-support/setup',
        { method: 'POST', body: JSON.stringify({ passcode }) },
        null,
      );
      setConfigured(true);
      setItToken(res.token);
      setPasscode('');
      setConfirmPasscode('');
      await loadOverview(res.token);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function handleAuth(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    try {
      const res = await apiRequest<{ token: string }>(
        '/api/it-support/auth',
        { method: 'POST', body: JSON.stringify({ passcode }) },
        null,
      );
      setItToken(res.token);
      setPasscode('');
      await loadOverview(res.token);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function handleUnlock(userId: string, username: string) {
    if (!itToken) return;
    await apiRequest(
      `/api/it-support/users/${userId}/unlock`,
      { method: 'POST', body: JSON.stringify({ note: 'Manually unlocked via IT Support Panel' }) },
      itToken,
    );
    setNotice(`Account "${username}" has been unlocked.`);
    await loadOverview(itToken);
  }

  async function handleLock(userId: string, username: string) {
    if (!itToken) return;
    await apiRequest(
      `/api/it-support/users/${userId}/lock`,
      { method: 'POST', body: JSON.stringify({ reason: 'Locked manually by IT Support.' }) },
      itToken,
    );
    setNotice(`Account "${username}" has been locked.`);
    await loadOverview(itToken);
  }

  async function handleResetPassword(e: React.FormEvent) {
    e.preventDefault();
    if (!itToken || !resetTarget) return;
    await apiRequest(
      `/api/it-support/users/${resetTarget.id}/reset-password`,
      { method: 'POST', body: JSON.stringify({ newPassword }) },
      itToken,
    );
    setNotice(`Password updated for "${resetTarget.username}".`);
    setResetTarget(null);
    setNewPassword('');
    await loadOverview(itToken);
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 p-6 sm:p-10">
      <div className="max-w-5xl mx-auto space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-4 pb-5 border-b border-slate-800">
          <div>
            <div className="text-xs font-mono uppercase tracking-widest text-amber-400">
              Restricted Recovery Console
            </div>
            <h1 className="text-2xl font-semibold text-white mt-1">
              IT Support Account Unlock Panel
            </h1>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium text-slate-200 border border-slate-700 hover:bg-slate-800 rounded-lg"
          >
            Exit Console
          </button>
        </header>

        {!itToken ? (
          <div className="max-w-md mx-auto bg-slate-900 border border-slate-800 rounded-xl p-7 mt-10">
            {configured === null ? (
              <div className="text-sm text-slate-400 text-center py-6">Checking console state...</div>
            ) : !configured ? (
              <form noValidate onSubmit={handleSetup} className="space-y-4">
                <div>
                  <h2 className="text-lg font-semibold text-white">Claim IT Support Passcode</h2>
                  <p className="text-xs text-slate-400 mt-1">
                    No <span className="font-mono">IT_SUPPORT_PASSCODE</span> environment variable is set yet. Create your private master passcode (encrypted with scrypt) to protect this unlock console.
                  </p>
                </div>
                {error && <div className="p-3 rounded-lg bg-red-950/60 border border-red-800 text-xs text-red-200">{error}</div>}
                <div>
                  <label className="block text-xs text-slate-300 mb-1">New Master Passcode</label>
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={passcode}
                    onChange={(e) => setPasscode(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-slate-950 border border-slate-700 rounded-lg text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-300 mb-1">Confirm Passcode</label>
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={confirmPasscode}
                    onChange={(e) => setConfirmPasscode(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-slate-950 border border-slate-700 rounded-lg text-white"
                  />
                </div>
                <button
                  type="submit"
                  className="w-full py-2.5 text-sm font-medium bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-lg"
                >
                  Save Passcode & Enter Console
                </button>
              </form>
            ) : (
              <form noValidate onSubmit={handleAuth} className="space-y-4">
                <div>
                  <h2 className="text-lg font-semibold text-white">IT Support Verification</h2>
                  <p className="text-xs text-slate-400 mt-1">
                    Enter your master IT Support passcode to inspect clock-drift incidents and unlock accounts.
                  </p>
                </div>
                {error && <div className="p-3 rounded-lg bg-red-950/60 border border-red-800 text-xs text-red-200">{error}</div>}
                <div>
                  <label className="block text-xs text-slate-300 mb-1">Master Passcode</label>
                  <input
                    type="password"
                    required
                    value={passcode}
                    onChange={(e) => setPasscode(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-slate-950 border border-slate-700 rounded-lg text-white"
                  />
                </div>
                <button
                  type="submit"
                  className="w-full py-2.5 text-sm font-medium bg-white hover:bg-slate-200 text-slate-950 rounded-lg"
                >
                  Unlock IT Console
                </button>
              </form>
            )}
          </div>
        ) : overview ? (
          <div className="space-y-6">
            {notice && (
              <div className="p-3 rounded-lg bg-emerald-950/50 border border-emerald-800 text-xs text-emerald-200 flex items-center justify-between">
                <span>{notice}</span>
                <button type="button" onClick={() => setNotice('')} className="text-emerald-300">
                  Dismiss
                </button>
              </div>
            )}

            <div className="grid sm:grid-cols-3 gap-4">
              <div className="p-4 rounded-xl bg-slate-900 border border-slate-800">
                <div className="text-xs text-slate-400">Locked Accounts</div>
                <div className="text-3xl font-mono font-bold text-red-400 mt-1 tabular-nums">
                  {overview.lockedUsers.length}
                </div>
              </div>
              <div className="p-4 rounded-xl bg-slate-900 border border-slate-800">
                <div className="text-xs text-slate-400">Clock Drift Tolerance</div>
                <div className="text-3xl font-mono font-bold text-white mt-1 tabular-nums">
                  ±{overview.clockDriftThresholdSeconds}s
                </div>
              </div>
              <div className="p-4 rounded-xl bg-slate-900 border border-slate-800">
                <div className="text-xs text-slate-400">Database Storage</div>
                <div className="text-xl font-mono font-semibold text-blue-300 mt-2">
                  {overview.databaseEngine === 'mongodb' ? 'MongoDB' : 'Local JSON (Mongo-Ready)'}
                </div>
              </div>
            </div>

            <section className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
                <h2 className="text-sm font-semibold text-white">Account Lock Management</h2>
                <span className="font-mono text-xs text-slate-400 tabular-nums">
                  Server Time: {formatServerDateTime(overview.serverTime)}
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-slate-800 text-left text-xs text-slate-400">
                      <th className="px-4 py-3">Account</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3">Lock Reason / Drift</th>
                      <th className="px-4 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/80">
                    {overview.allUsers.map((user) => (
                      <tr key={user.id}>
                        <td className="px-4 py-3">
                          <div className="font-medium text-white">{user.fullName}</div>
                          <div className="text-xs font-mono text-slate-400">
                            {user.username} · {user.position}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <StatusText
                            tone={user.isLocked ? 'danger' : 'success'}
                            label={user.isLocked ? 'Locked' : 'Unlocked'}
                          />
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-300 max-w-xs">
                          {user.isLocked ? (
                            <div>
                              <div>{user.lockedReason}</div>
                              {typeof user.driftSeconds === 'number' && (
                                <div className="font-mono text-red-400 mt-0.5 tabular-nums">
                                  Drift: {user.driftSeconds}s
                                </div>
                              )}
                            </div>
                          ) : (
                            <span className="text-slate-500">—</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap space-x-2">
                          {user.isLocked ? (
                            <button
                              type="button"
                              onClick={() => handleUnlock(user.id, user.username)}
                              className="px-3 py-1.5 text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white rounded-md"
                            >
                              Unlock Account
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => handleLock(user.id, user.username)}
                              className="px-3 py-1.5 text-xs font-medium border border-slate-700 text-slate-300 hover:bg-slate-800 rounded-md"
                            >
                              Lock
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setResetTarget({ id: user.id, username: user.username })}
                            className="px-3 py-1.5 text-xs font-medium border border-slate-700 text-slate-300 hover:bg-slate-800 rounded-md"
                          >
                            Reset Password
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            {resetTarget && (
              <form
                noValidate
                onSubmit={handleResetPassword}
                className="p-5 rounded-xl bg-slate-900 border border-amber-500/40 flex flex-wrap items-end gap-3"
              >
                <div className="flex-1 min-w-[200px]">
                  <label className="block text-xs text-slate-300 mb-1">
                    New password for <span className="font-mono text-white">{resetTarget.username}</span>
                  </label>
                  <input
                    type="password"
                    required
                    minLength={4}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-slate-950 border border-slate-700 rounded-lg text-white"
                  />
                </div>
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-medium bg-amber-500 text-slate-950 rounded-lg"
                >
                  Save Password
                </button>
                <button
                  type="button"
                  onClick={() => setResetTarget(null)}
                  className="px-4 py-2 text-xs text-slate-300 border border-slate-700 rounded-lg"
                >
                  Cancel
                </button>
              </form>
            )}

            <section className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-800">
                <h2 className="text-sm font-semibold text-white">Security & Clock-Tampering Audit Log</h2>
              </div>
              <div className="divide-y divide-slate-800/80 max-h-80 overflow-y-auto">
                {overview.incidents.length === 0 ? (
                  <div className="px-5 py-8 text-center text-xs text-slate-500">
                    No security or clock-drift incidents recorded.
                  </div>
                ) : (
                  overview.incidents.map((inc) => (
                    <div key={inc.id} className="px-5 py-3 text-xs flex flex-wrap justify-between gap-2">
                      <div>
                        <span className="font-medium text-white">{inc.fullName}</span>{' '}
                        <span className="text-slate-500 font-mono">({inc.eventType})</span>
                        <div className="text-slate-400 mt-0.5">{inc.detail}</div>
                      </div>
                      <div className="font-mono text-slate-400 tabular-nums whitespace-nowrap">
                        {formatServerDateTime(inc.serverTime)}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </section>
          </div>
        ) : null}
      </div>
    </div>
  );
}
