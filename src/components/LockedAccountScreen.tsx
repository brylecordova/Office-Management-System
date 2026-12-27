export function LockedAccountScreen({
  message,
  driftSeconds,
  onBackToLogin,
}: {
  message: string;
  driftSeconds?: number;
  onBackToLogin: () => void;
}) {
  return (
    <div className="min-h-screen bg-slate-950 text-white flex items-center justify-center p-6">
      <div className="max-w-md w-full bg-slate-900 border border-slate-800 rounded-xl p-8 text-center">
        <div className="w-12 h-12 rounded-full bg-red-500/15 text-red-400 border border-red-500/30 mx-auto flex items-center justify-center mb-5">
          <i className="fa-solid fa-shield-halved text-xl" aria-hidden="true" />
        </div>
        <h1 className="text-xl font-semibold text-white">Account Locked for Verification</h1>
        <p className="text-sm text-slate-300 mt-3 leading-relaxed">
          {message ||
            'A discrepancy was detected between your computer date/time and the authoritative server clock. For log integrity, your session has been terminated.'}
        </p>
        {typeof driftSeconds === 'number' && Math.abs(driftSeconds) > 0 && (
          <div className="mt-4 px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 font-mono text-xs text-red-300 tabular-nums">
            Detected clock offset: {driftSeconds > 0 ? `+${driftSeconds}` : driftSeconds} seconds
          </div>
        )}
        <div className="mt-6 pt-5 border-t border-slate-800 text-xs text-slate-400 leading-relaxed">
          Please contact <span className="text-white font-medium">IT Support</span> to verify your workstation clock and manually unlock your account.
        </div>
        <button
          type="button"
          onClick={onBackToLogin}
          className="mt-6 w-full min-h-[42px] px-4 py-2 text-sm font-medium bg-white text-slate-900 hover:bg-slate-100 rounded-lg transition-colors"
        >
          Return to Sign In
        </button>
      </div>
    </div>
  );
}
