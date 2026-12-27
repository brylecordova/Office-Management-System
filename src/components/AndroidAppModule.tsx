import { useCallback, useEffect, useRef, useState } from 'react';
import { apiRequest, getAuthToken } from '../api.ts';
import type { AndroidAppRelease, EffectivePermissions } from '../types.ts';
import { formatServerDateTime } from '../utils/officeLogic.ts';
import { resolveApiUrl } from '../utils/serverConfig.ts';
import { FieldFeedback, InlineAlert, Tooltip } from './UiPrimitives.tsx';

const DEFAULT_MOBILE_APP_ICON = '/assets/aistudio/images_310155cb.png';

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function AndroidAppModule({
  permissions,
  refreshSignal,
  onNotifyToast,
}: {
  permissions: EffectivePermissions;
  refreshSignal: number;
  onNotifyToast: (tone: 'success' | 'error' | 'info', message: string) => void;
}) {
  const isSuperAdmin = permissions.isSuperAdmin;
  const [releases, setReleases] = useState<AndroidAppRelease[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [version, setVersion] = useState('');
  const [releaseNotes, setReleaseNotes] = useState('');
  const [formError, setFormError] = useState('');
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const hasLoadedRef = useRef(false);

  const loadReleases = useCallback(async (silent = false) => {
    if (!silent && !hasLoadedRef.current) setLoading(true);
    try {
      const res = await apiRequest<{ releases: AndroidAppRelease[] }>('/api/android-app/releases');
      setReleases(res.releases || []);
      hasLoadedRef.current = true;
    } catch (err) {
      if (!silent) onNotifyToast('error', (err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [onNotifyToast]);

  useEffect(() => {
    void loadReleases(hasLoadedRef.current);
  }, [loadReleases, refreshSignal]);

  function acceptApkFile(file: File | null) {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.apk')) {
      setFormError('Invalid file type. Please choose an Android .apk installer file.');
      onNotifyToast('error', 'Please select a valid .apk Android installer file.');
      return;
    }
    setFormError('');
    setSelectedFile(file);
    if (!version) {
      const match = file.name.match(/(\d+\.\d+(?:\.\d+)?)/);
      setVersion(match ? match[1] : '1.0.0');
    }
  }

  function handleDrop(e: React.DragEvent) {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files?.[0] || null;
    acceptApkFile(file);
  }

  async function handleUpload(e: React.FormEvent) {
    e.preventDefault();
    setFormError('');
    if (!selectedFile) {
      setFormError('Drop or select an .apk file before publishing.');
      onNotifyToast('error', 'Drop or choose an .apk file first.');
      return;
    }
    if (!version.trim()) {
      setFormError('Enter a version number (for example, 1.0.0) before publishing.');
      return;
    }
    const token = getAuthToken();
    if (!token) {
      setFormError('Your session expired. Sign in again to upload an APK.');
      onNotifyToast('error', 'You must be signed in to upload an APK.');
      return;
    }
    setUploading(true);
    try {
      const response = await fetch(resolveApiUrl('/api/android-app/upload'), {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'X-Client-Time': new Date().toISOString(),
          'Content-Type': 'application/octet-stream',
          'X-File-Name': selectedFile.name,
          'X-App-Version': version.trim() || '1.0.0',
          'X-Release-Notes': releaseNotes.trim() || 'Latest office mobile app build.',
        },
        body: selectedFile,
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(data?.error || `Upload failed (${response.status})`);
      }
      const uploaded = data?.release as AndroidAppRelease | undefined;
      if (uploaded) {
        setReleases((prev) => [uploaded, ...prev.filter((r) => r.id !== uploaded.id)]);
      } else {
        await loadReleases(true);
      }
      setSelectedFile(null);
      setVersion('');
      setReleaseNotes('');
      if (fileInputRef.current) fileInputRef.current.value = '';
      onNotifyToast('success', 'New Android APK build published for employees.');
    } catch (err) {
      onNotifyToast('error', (err as Error).message);
    } finally {
      setUploading(false);
    }
  }

  async function handleDelete(release: AndroidAppRelease) {
    setDeletingId(release.id);
    try {
      await apiRequest(`/api/android-app/releases/${release.id}`, { method: 'DELETE' });
      setReleases((prev) => prev.filter((r) => r.id !== release.id));
      onNotifyToast('success', `Removed build v${release.version}.`);
    } catch (err) {
      onNotifyToast('error', (err as Error).message);
    } finally {
      setDeletingId(null);
    }
  }

  const latest = releases[0] || null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900 tracking-tight">
            Android Mobile App
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Download the latest CivicDesk Android APK for instant push alerts, walk-in notifications, and mobile chat.
          </p>
        </div>
      </div>

      {loading ? (
        <div className="h-44 bg-white border border-slate-200 rounded-xl animate-pulse" />
      ) : latest ? (
        <div className="bg-slate-950 text-white rounded-2xl p-6 sm:p-8 flex flex-col lg:flex-row lg:items-center justify-between gap-6 border border-slate-800">
          <div className="flex items-start sm:items-center gap-5 min-w-0">
            <img
              src={DEFAULT_MOBILE_APP_ICON}
              alt="CivicDesk default mobile app icon"
              className="w-20 h-20 rounded-2xl bg-white p-1.5 object-contain border border-white/20 shadow-lg shrink-0"
            />
            <div className="space-y-2.5 min-w-0">
              <div className="flex flex-wrap items-center gap-3 text-xs">
                <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-300">
                  <i className="fa-brands fa-android text-sm" aria-hidden="true" />
                  Latest Release
                </span>
                <span className="text-slate-600" aria-hidden="true">·</span>
                <span className="font-mono text-white font-semibold">v{latest.version}</span>
                <span className="text-slate-600" aria-hidden="true">·</span>
                <span className="font-mono text-slate-300 tabular-nums">{formatBytes(latest.sizeBytes)}</span>
              </div>
              <div>
                <h2 className="text-xl sm:text-2xl font-semibold text-white truncate">
                  {latest.originalName}
                </h2>
                <p className="text-sm text-slate-300 mt-1 max-w-2xl">
                  {latest.releaseNotes}
                </p>
              </div>
              <div className="text-xs text-slate-400 font-mono tabular-nums">
                Uploaded by {latest.uploadedByName} · {formatServerDateTime(latest.uploadedAt)}
              </div>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 shrink-0">
            <a
              href={resolveApiUrl(latest.downloadUrl)}
              download={latest.originalName}
              className="min-h-[46px] px-6 py-3 bg-blue-600 hover:bg-blue-500 text-white text-sm font-semibold rounded-xl inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
            >
              <i className="fa-solid fa-download" aria-hidden="true" />
              Download APK (v{latest.version})
            </a>
          </div>
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-3">
          <img
            src={DEFAULT_MOBILE_APP_ICON}
            alt="CivicDesk default mobile app icon"
            className="w-20 h-20 mx-auto rounded-2xl bg-white p-1.5 object-contain border border-slate-200 shadow-sm"
          />
          <h2 className="text-base font-semibold text-slate-900">No Android APK uploaded yet</h2>
          <p className="text-sm text-slate-500 max-w-md mx-auto">
            {isSuperAdmin
              ? 'Drop the compiled .apk installer below to publish it for all office staff. The Civil Service Commission icon above is bundled as the default mobile app icon.'
              : 'Your system administrator has not published an Android APK build yet.'}
          </p>
        </div>
      )}

      <div className={`grid gap-6 items-start ${isSuperAdmin ? 'xl:grid-cols-12' : 'grid-cols-1'}`}>
        {isSuperAdmin && (
          <form
            noValidate
            onSubmit={handleUpload}
            className="xl:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-slate-900">Upload Updated APK</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Administrator only. Supports drag-and-drop for .apk builds up to 120 MB.
                </p>
              </div>
              <Tooltip content="Default icon bundled for Android & iOS builds" position="left">
                <img
                  src={DEFAULT_MOBILE_APP_ICON}
                  alt="Default app icon"
                  className="w-10 h-10 rounded-xl bg-white p-0.5 object-contain border border-slate-200 shrink-0"
                />
              </Tooltip>
            </div>
            {formError && (
              <InlineAlert tone="error" message={formError} onDismiss={() => setFormError('')} />
            )}

            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={handleDrop}
              onClick={() => fileInputRef.current?.click()}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  fileInputRef.current?.click();
                }
              }}
              className={`border-2 border-dashed rounded-xl p-6 text-center cursor-pointer transition-colors ${
                dragging
                  ? 'border-blue-600 bg-blue-50/70'
                  : selectedFile
                    ? 'border-emerald-500 bg-emerald-50/50'
                    : 'border-slate-300 bg-slate-50/60 hover:border-blue-500 hover:bg-blue-50/30'
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".apk,application/vnd.android.package-archive"
                className="sr-only"
                onChange={(e) => acceptApkFile(e.target.files?.[0] || null)}
              />
              {selectedFile ? (
                <div className="space-y-1">
                  <i className="fa-solid fa-file-circle-check text-2xl text-emerald-600" aria-hidden="true" />
                  <div className="text-sm font-semibold text-slate-900 truncate px-2">
                    {selectedFile.name}
                  </div>
                  <div className="text-xs text-slate-500 font-mono tabular-nums">
                    {formatBytes(selectedFile.size)} · Click or drop to replace
                  </div>
                </div>
              ) : (
                <div className="space-y-1.5">
                  <i className="fa-solid fa-cloud-arrow-up text-2xl text-slate-400" aria-hidden="true" />
                  <div className="text-sm font-medium text-slate-800">
                    Drop your .apk file here
                  </div>
                  <div className="text-xs text-slate-500">or click to browse from your computer</div>
                </div>
              )}
            </div>

            <div>
              <label htmlFor="apk-version" className="block text-xs font-medium text-slate-700 mb-1">
                Version Number *
              </label>
              <input
                id="apk-version"
                type="text"
                value={version}
                onChange={(e) => {
                  setVersion(e.target.value);
                  if (formError) setFormError('');
                }}
                placeholder="e.g. 2.1.0"
                className={`w-full px-3 py-2 text-sm font-mono border rounded-lg ${
                  formError && !version.trim() ? 'border-red-400 bg-red-50/40' : 'border-slate-300'
                }`}
              />
              {formError && !version.trim() && (
                <FieldFeedback tone="error" message="Version number is required." />
              )}
            </div>

            <div>
              <label htmlFor="apk-notes" className="block text-xs font-medium text-slate-700 mb-1">
                Release Notes
              </label>
              <textarea
                id="apk-notes"
                rows={3}
                value={releaseNotes}
                onChange={(e) => setReleaseNotes(e.target.value)}
                placeholder="Summarize fixes, push notification updates, or new features..."
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>

            <button
              type="submit"
              disabled={uploading || !selectedFile}
              className="w-full min-h-[42px] px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-50 inline-flex items-center justify-center gap-2"
            >
              <i
                className={`fa-solid ${uploading ? 'fa-spinner fa-spin' : 'fa-upload'}`}
                aria-hidden="true"
              />
              <span>{uploading ? 'Uploading APK...' : 'Publish Android Build'}</span>
            </button>
          </form>
        )}

        <div className={`${isSuperAdmin ? 'xl:col-span-7' : ''} bg-white border border-slate-200 rounded-xl overflow-hidden`}>
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-900">Release History</h2>
            <span className="text-xs text-slate-500 font-mono tabular-nums">
              {releases.length} {releases.length === 1 ? 'build' : 'builds'}
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium text-slate-600">
                  <th className="px-4 py-3">Build</th>
                  <th className="px-4 py-3">Notes</th>
                  <th className="px-4 py-3 text-right">Size</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {releases.map((rel, idx) => (
                  <tr key={rel.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-semibold text-slate-900">v{rel.version}</span>
                        {idx === 0 && (
                          <span className="text-[11px] font-semibold text-emerald-700">Latest</span>
                        )}
                      </div>
                      <div className="text-xs text-slate-500 font-mono truncate max-w-[200px]">
                        {rel.originalName}
                      </div>
                      <div className="text-[11px] text-slate-400 font-mono tabular-nums mt-0.5">
                        {formatServerDateTime(rel.uploadedAt)}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600 max-w-xs">
                      <div className="line-clamp-2">{rel.releaseNotes}</div>
                      <div className="text-[11px] text-slate-400 mt-0.5">by {rel.uploadedByName}</div>
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-xs text-slate-700 tabular-nums whitespace-nowrap">
                      {formatBytes(rel.sizeBytes)}
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap space-x-2">
                      <a
                        href={resolveApiUrl(rel.downloadUrl)}
                        download={rel.originalName}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-md"
                      >
                        <i className="fa-solid fa-download text-[11px]" aria-hidden="true" />
                        Download
                      </a>
                      {isSuperAdmin && (
                        <button
                          type="button"
                          disabled={deletingId === rel.id}
                          onClick={() => handleDelete(rel)}
                          aria-label={`Delete version ${rel.version}`}
                          className="px-2.5 py-1.5 text-xs text-slate-500 hover:text-red-700 border border-slate-200 hover:border-red-200 rounded-md disabled:opacity-50"
                        >
                          <i className="fa-solid fa-trash-can" aria-hidden="true" />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
                {releases.length === 0 && (
                  <tr>
                    <td colSpan={4} className="px-4 py-10 text-center text-xs text-slate-500">
                      No previous releases recorded.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-5 grid sm:grid-cols-3 gap-4 text-xs text-slate-600">
        <div className="space-y-1">
          <div className="font-semibold text-slate-900">1. Download on Android</div>
          <p>Tap Download APK above using Chrome on your office Android phone or tablet.</p>
        </div>
        <div className="space-y-1">
          <div className="font-semibold text-slate-900">2. Allow Install</div>
          <p>Open the downloaded file and approve installing from your browser when prompted.</p>
        </div>
        <div className="space-y-1">
          <div className="font-semibold text-slate-900">3. Sign In</div>
          <p>Use your staff username and password to receive walk-in alerts and office chat messages.</p>
        </div>
      </div>
    </div>
  );
}
