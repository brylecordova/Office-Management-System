import { useState } from 'react';
import { apiRequest } from '../api.ts';
import type { AccountType, CompanySettings, EffectivePermissions, UserPublic } from '../types.ts';
import { getServerUrl, isNativeApp } from '../utils/serverConfig.ts';
import { ServerConfigModal } from './SettingsConfigModule.tsx';
import { FieldFeedback, InlineAlert, SafeImage } from './UiPrimitives.tsx';

interface LoginResponse {
  token: string;
  user: UserPublic;
  permissions: EffectivePermissions;
  accountTypes: AccountType[];
  companySettings: CompanySettings;
  serverTime: string;
}

export function LoginView({
  companySettings,
  onLoginSuccess,
  onOpenPublicMode,
  onServerConfigChanged,
}: {
  companySettings: CompanySettings | null;
  onLoginSuccess: (data: LoginResponse) => void;
  onOpenPublicMode: (mode: 'kiosk' | 'queue-display' | 'portal') => void;
  onServerConfigChanged?: (nextUrl: string) => void;
}) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const nativeApp = isNativeApp();
  const [configOpen, setConfigOpen] = useState(false);
  const [serverUrl, setLocalServerUrl] = useState(() => getServerUrl());

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    if (!username.trim() || !password) {
      setError('Enter both your username and password to sign in.');
      return;
    }
    setLoading(true);
    try {
      const data = await apiRequest<LoginResponse>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          username: username.trim(),
          password,
          clientTimestamp: new Date().toISOString(),
        }),
      });
      onLoginSuccess(data);
    } catch (err) {
      setError((err as Error).message || 'Sign in failed.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#F4F6F9] flex flex-col">
      <header className="px-6 py-4 border-b border-slate-200 bg-white flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <SafeImage
            src="/assets/aistudio/images_310155cb.png"
            alt="Civil Service Commission Logo"
            className="w-9 h-9 rounded-md object-contain bg-white p-0.5 border border-slate-100 shrink-0"
          />
          <span className="font-semibold text-slate-900 tracking-tight truncate">
            {companySettings?.companyName || 'CivicDesk Operations Office'}
          </span>
        </div>
        <div className="flex items-center gap-4 text-xs font-medium text-slate-600 shrink-0">
          <button
            type="button"
            onClick={() => onOpenPublicMode('kiosk')}
            className="hover:text-blue-700 whitespace-nowrap"
          >
            Visitor Kiosk
          </button>
          {!nativeApp && (
            <>
              <button
                type="button"
                onClick={() => onOpenPublicMode('queue-display')}
                className="hover:text-blue-700 whitespace-nowrap"
              >
                Queue Display
              </button>
              <button
                type="button"
                onClick={() => onOpenPublicMode('portal')}
                className="hover:text-blue-700 whitespace-nowrap"
              >
                News Portal
              </button>
            </>
          )}
          {nativeApp && (
            <button
              type="button"
              onClick={() => setConfigOpen(true)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 hover:text-blue-700 whitespace-nowrap"
            >
              <i className="fa-solid fa-gear text-[11px]" aria-hidden="true" />
              <span className="hidden sm:inline">Config</span>
            </button>
          )}
        </div>
      </header>

      <main className="flex-1 grid lg:grid-cols-12 items-stretch">
        <div className="hidden lg:flex lg:col-span-7 relative overflow-hidden bg-slate-900">
          <SafeImage
            src="/src/assets/images/portal_banner_welcome_1798386244432.jpg"
            alt="Modern civic operations lobby"
            className="w-full h-full object-cover opacity-80"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-slate-950/90 via-slate-900/45 to-slate-950/20" />
          <div className="absolute inset-0 p-12 flex flex-col justify-end max-w-2xl">
            <p className="text-xs font-medium tracking-wide text-blue-200 mb-3">
              Integrated Office Operations Suite
            </p>
            <h1 className="text-3xl xl:text-4xl font-semibold text-white leading-tight [text-wrap:balance]">
              Visitor flow, queuing, supply custody, and lobby displays in one workspace.
            </h1>
            <p className="mt-4 text-sm text-slate-200 leading-relaxed max-w-xl">
              Built with encrypted password authentication, role-based module permissions, and server-verified timestamps that protect every transaction record.
            </p>
          </div>
        </div>

        <div className="lg:col-span-5 flex items-center justify-center p-6 sm:p-10">
          <div className="w-full max-w-sm bg-white border border-slate-200 rounded-xl p-6 sm:p-8 shadow-sm">
            <div className="mb-6">
              <h2 className="text-xl font-semibold text-slate-900">Staff Sign In</h2>
              <p className="text-xs text-slate-500 mt-1">
                Enter your assigned username and password to access your modules.
              </p>
            </div>

            {error && (
              <div className="mb-4">
                <InlineAlert tone="error" message={error} onDismiss={() => setError('')} />
              </div>
            )}

            <form noValidate onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label htmlFor="login-username" className="block text-xs font-medium text-slate-700 mb-1.5">
                  Username
                </label>
                <input
                  id="login-username"
                  type="text"
                  autoComplete="username"
                  value={username}
                  onChange={(e) => {
                    setUsername(e.target.value);
                    if (error) setError('');
                  }}
                  placeholder="Enter username"
                  className={`w-full min-h-[42px] px-3 py-2 text-sm border rounded-lg focus:outline-none focus:border-blue-600 focus-visible:ring-2 focus-visible:ring-blue-100 ${
                    error && !username.trim() ? 'border-red-400 bg-red-50/40' : 'border-slate-300'
                  }`}
                />
                {error && !username.trim() && (
                  <FieldFeedback tone="error" message="Username is required." />
                )}
              </div>

              <div>
                <label htmlFor="login-password" className="block text-xs font-medium text-slate-700 mb-1.5">
                  Password
                </label>
                <input
                  id="login-password"
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (error) setError('');
                  }}
                  placeholder="Enter password"
                  className={`w-full min-h-[42px] px-3 py-2 text-sm border rounded-lg focus:outline-none focus:border-blue-600 focus-visible:ring-2 focus-visible:ring-blue-100 ${
                    error && !password ? 'border-red-400 bg-red-50/40' : 'border-slate-300'
                  }`}
                />
                {error && !password && (
                  <FieldFeedback tone="error" message="Password is required." />
                )}
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full min-h-[44px] px-4 py-2.5 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors disabled:opacity-60 flex items-center justify-center gap-2"
              >
                {loading && <i className="fa-solid fa-spinner fa-spin" aria-hidden="true" />}
                <span>{loading ? 'Signing in...' : 'Sign In'}</span>
              </button>
            </form>

            <div className="mt-6 pt-5 border-t border-slate-100 text-xs text-slate-500 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span>Initial admin account</span>
                <span className="font-mono text-slate-700">admin / admin</span>
              </div>
              <div className={`grid gap-2 pt-2 lg:hidden ${nativeApp ? 'grid-cols-1' : 'grid-cols-3'}`}>
                <button
                  type="button"
                  onClick={() => onOpenPublicMode('kiosk')}
                  className="px-2 py-2 border border-slate-200 rounded-md text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                >
                  Kiosk
                </button>
                {!nativeApp && (
                  <>
                    <button
                      type="button"
                      onClick={() => onOpenPublicMode('queue-display')}
                      className="px-2 py-2 border border-slate-200 rounded-md text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                    >
                      Queue Board
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenPublicMode('portal')}
                      className="px-2 py-2 border border-slate-200 rounded-md text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                    >
                      News Portal
                    </button>
                  </>
                )}
              </div>
              {nativeApp && (
                <button
                  type="button"
                  onClick={() => setConfigOpen(true)}
                  className="w-full pt-2 mt-1 border-t border-slate-100 flex items-center justify-between gap-2 text-[11px] text-slate-500 hover:text-blue-700 transition-colors"
                >
                  <span className="inline-flex items-center gap-1.5 truncate">
                    <i className="fa-solid fa-server text-[10px]" aria-hidden="true" />
                    <span className="truncate font-mono">
                      {serverUrl || 'Not configured'}
                    </span>
                  </span>
                  <span className="font-medium text-blue-700 shrink-0">Configure</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </main>

      {nativeApp && (
        <ServerConfigModal
          open={configOpen}
          onClose={() => setConfigOpen(false)}
          onSaved={(nextUrl) => {
            setLocalServerUrl(nextUrl);
            setError('');
            onServerConfigChanged?.(nextUrl);
          }}
        />
      )}
    </div>
  );
}
