import { useCallback, useEffect, useRef, useState } from 'react';
import { apiRequest, createOfficeWebSocket, readFileAsDataUrl } from '../api.ts';
import type { CompanySettings, PortalMedia, PortalMediaType } from '../types.ts';
import { SearchableSelect } from './SearchableSelect.tsx';
import { Modal, SafeImage } from './UiPrimitives.tsx';

/**
 * Fullscreen Lobby News Portal:
 * - Top bar: Company logo (left), company name (right of logo), live clock & date (far right)
 * - Middle: Fade-in / fade-out carousel supporting image, video, and PDF with blurred full-width background fill
 * - Bottom: Scrolling marquee for announcements, reminders, and news text
 */
export function NewsPortalDisplay({ onBack }: { onBack?: () => void }) {
  const [companySettings, setCompanySettings] = useState<CompanySettings | null>(null);
  const [media, setMedia] = useState<PortalMedia[]>([]);
  const [activeIdx, setActiveIdx] = useState(0);
  const serverOffsetRef = useRef(0);
  const [now, setNow] = useState(() => new Date());

  const load = useCallback(async () => {
    const res = await apiRequest<{
      serverTime: string;
      companySettings: CompanySettings;
      portalMedia: PortalMedia[];
    }>('/api/public/overview');
    setCompanySettings(res.companySettings);
    setMedia(res.portalMedia);
    serverOffsetRef.current = Date.parse(res.serverTime) - Date.now();
  }, []);

  useEffect(() => {
    void load();
    const ws = createOfficeWebSocket(null, (event) => {
      if (event === 'portal:updated') {
        void load();
      }
    });
    const clock = setInterval(() => {
      setNow(new Date(Date.now() + serverOffsetRef.current));
    }, 1000);
    return () => {
      ws.close();
      clearInterval(clock);
    };
  }, [load]);

  useEffect(() => {
    if (media.length <= 1) return;
    const current = media[activeIdx % media.length];
    const durationMs = Math.max(3, current?.durationSeconds || companySettings?.slideDurationSeconds || 9) * 1000;
    const timer = setTimeout(() => {
      setActiveIdx((prev) => (prev + 1) % media.length);
    }, durationMs);
    return () => clearTimeout(timer);
  }, [activeIdx, media, companySettings?.slideDurationSeconds]);

  const marqueeList =
    companySettings?.marqueeItems && companySettings.marqueeItems.length > 0
      ? companySettings.marqueeItems
      : ['Welcome to our office. Please check the queue board for your number.'];
  const marqueeCombined = marqueeList.join('   •   ');

  return (
    <div className="h-screen w-screen bg-slate-950 text-white flex flex-col overflow-hidden">
      {/* Top Bar: Logo left, Company Name right of logo, Clock & Date very right */}
      <header className="px-6 sm:px-8 py-4 bg-slate-950/95 border-b border-slate-800 flex items-center justify-between gap-6 shrink-0 z-20">
        <div className="flex items-center gap-4 min-w-0">
          <SafeImage
            src={
              companySettings?.portalLogoUrl ||
              companySettings?.companyLogo ||
              '/src/assets/images/office_emblem_logo_1798386252433.jpg'
            }
            alt="Company logo"
            className="w-11 h-11 sm:w-12 sm:h-12 rounded-lg object-cover bg-white shrink-0"
          />
          <h1 className="text-lg sm:text-2xl font-semibold text-white tracking-tight truncate">
            {companySettings?.companyName || 'CivicDesk Operations Office'}
          </h1>
        </div>
        <div className="flex items-center gap-5 shrink-0">
          <div className="text-right font-mono tabular-nums">
            <div className="text-lg sm:text-2xl font-semibold text-white leading-none">
              {now.toLocaleTimeString(undefined, {
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
              })}
            </div>
            <div className="text-xs text-slate-400 mt-1">
              {now.toLocaleDateString(undefined, {
                weekday: 'long',
                year: 'numeric',
                month: 'long',
                day: 'numeric',
              })}
            </div>
          </div>
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className="px-3 py-1.5 text-xs font-medium text-slate-300 border border-slate-700 hover:bg-slate-800 rounded-md"
            >
              Exit
            </button>
          )}
        </div>
      </header>

      {/* Center Fade Carousel Stage with Blurred Background Copy */}
      <main className="relative flex-1 overflow-hidden bg-slate-900">
        {media.length === 0 ? (
          <div className="w-full h-full flex items-center justify-center text-slate-400 text-sm">
            No active announcements scheduled.
          </div>
        ) : (
          media.map((slide, idx) => {
            const isActive = idx === activeIdx % media.length;
            return (
              <div
                key={slide.id}
                aria-hidden={!isActive}
                className={`absolute inset-0 transition-opacity duration-1000 ease-in-out ${
                  isActive ? 'opacity-100 z-10' : 'opacity-0 z-0 pointer-events-none'
                }`}
              >
                {/* Blurred full-width copy of foreground media filling empty side/top space */}
                {slide.type === 'image' && (
                  <img
                    src={slide.url}
                    alt=""
                    aria-hidden="true"
                    className="absolute inset-0 w-full h-full object-cover scale-110 blur-2xl opacity-55 brightness-75"
                  />
                )}
                {slide.type === 'video' && (
                  <video
                    src={slide.url}
                    muted
                    loop
                    autoPlay
                    playsInline
                    aria-hidden="true"
                    className="absolute inset-0 w-full h-full object-cover scale-110 blur-2xl opacity-50 brightness-75"
                  />
                )}
                {slide.type === 'pdf' && (
                  <div className="absolute inset-0 bg-gradient-to-br from-slate-800 via-slate-900 to-blue-950 opacity-95" />
                )}

                {/* Subtle scrim for readability */}
                <div className="absolute inset-0 bg-black/20" />

                {/* Sharp Foreground Media */}
                <div className="relative w-full h-full flex items-center justify-center">
                  {slide.type === 'image' && (
                    <img
                      src={slide.url}
                      alt={slide.title}
                      className="max-w-full max-h-full w-auto h-full object-contain shadow-2xl"
                    />
                  )}
                  {slide.type === 'video' && (
                    <video
                      src={slide.url}
                      muted
                      loop
                      autoPlay
                      playsInline
                      className="max-w-full max-h-full w-auto h-full object-contain shadow-2xl"
                    />
                  )}
                  {slide.type === 'pdf' && (
                    <iframe
                      title={slide.title}
                      src={slide.url}
                      className="w-[92%] h-[92%] bg-white rounded-lg shadow-2xl border border-slate-700"
                    />
                  )}
                </div>

                {/* Measured caption scrim */}
                {(slide.title || slide.caption) && slide.type !== 'pdf' && (
                  <div className="absolute bottom-0 left-0 right-0 bg-gradient-to-t from-slate-950/90 via-slate-950/50 to-transparent px-8 py-6">
                    <div className="max-w-4xl">
                      <h2 className="text-lg sm:text-xl font-semibold text-white">{slide.title}</h2>
                      {slide.caption && (
                        <p className="text-xs sm:text-sm text-slate-200 mt-1">{slide.caption}</p>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}

        {/* Slide switcher dots */}
        {media.length > 1 && (
          <div className="absolute top-4 right-6 z-20 flex items-center gap-2">
            {media.map((m, idx) => (
              <button
                key={m.id}
                type="button"
                aria-label={`Show slide ${idx + 1}: ${m.title}`}
                onClick={() => setActiveIdx(idx)}
                className={`h-1.5 rounded-full transition-all ${
                  idx === activeIdx % media.length ? 'w-8 bg-white' : 'w-2 bg-white/40 hover:bg-white/70'
                }`}
              />
            ))}
          </div>
        )}
      </main>

      {/* Bottom Scrolling Marquee */}
      <footer className="bg-blue-800 text-white py-3 overflow-hidden shrink-0 border-t border-blue-700 z-20">
        <div className="animate-portal-marquee text-sm sm:text-base font-medium tracking-wide">
          <span className="px-10">{marqueeCombined}</span>
          <span className="px-10" aria-hidden="true">
            {marqueeCombined}
          </span>
        </div>
      </footer>
    </div>
  );
}

export function NewsPortalAdminModule({
  onNotifyToast,
  onSettingsUpdated,
}: {
  onNotifyToast: (tone: 'success' | 'error' | 'info', message: string) => void;
  onSettingsUpdated: (settings: CompanySettings) => void;
}) {
  const [media, setMedia] = useState<PortalMedia[]>([]);
  const [settings, setSettings] = useState<CompanySettings | null>(null);
  const [marqueeDraft, setMarqueeDraft] = useState('');
  const [uploadOpen, setUploadOpen] = useState(false);

  const [mTitle, setMTitle] = useState('');
  const [mCaption, setMCaption] = useState('');
  const [mType, setMType] = useState<PortalMediaType>('image');
  const [mDuration, setMDuration] = useState('9');
  const [mUrl, setMUrl] = useState('');
  const [mFile, setMFile] = useState<File | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await apiRequest<{ media: PortalMedia[]; companySettings: CompanySettings }>(
        '/api/portal/media',
      );
      setMedia(res.media);
      setSettings(res.companySettings);
      setMarqueeDraft(res.companySettings.marqueeItems.join('\n'));
    } catch (err) {
      onNotifyToast('error', (err as Error).message);
    }
  }, [onNotifyToast]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    if (!settings) return;
    try {
      const items = marqueeDraft
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean);
      const res = await apiRequest<{ companySettings: CompanySettings }>('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({
          companyName: settings.companyName,
          slideDurationSeconds: settings.slideDurationSeconds,
          marqueeItems: items,
        }),
      });
      setSettings(res.companySettings);
      onSettingsUpdated(res.companySettings);
      onNotifyToast('success', 'Portal branding and marquee updated.');
    } catch (err) {
      onNotifyToast('error', (err as Error).message);
    }
  }

  async function handlePortalLogoUpload(file: File | null) {
    if (!file || !settings) return;
    try {
      const dataUrl = await readFileAsDataUrl(file);
      const res = await apiRequest<{ companySettings: CompanySettings }>('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({
          portalLogoDataUrl: dataUrl,
        }),
      });
      setSettings(res.companySettings);
      onSettingsUpdated(res.companySettings);
      onNotifyToast('success', 'Custom News Portal logo uploaded.');
    } catch (err) {
      onNotifyToast('error', (err as Error).message);
    }
  }

  async function handleUseDefaultCompanyLogo() {
    if (!settings) return;
    try {
      const res = await apiRequest<{ companySettings: CompanySettings }>('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({ portalLogoUrl: '' }),
      });
      setSettings(res.companySettings);
      onSettingsUpdated(res.companySettings);
      onNotifyToast('success', 'News Portal now uses the default Company Logo.');
    } catch (err) {
      onNotifyToast('error', (err as Error).message);
    }
  }

  async function handleAddMedia(e: React.FormEvent) {
    e.preventDefault();
    try {
      const body: Record<string, unknown> = {
        title: mTitle,
        caption: mCaption,
        type: mType,
        durationSeconds: Number(mDuration) || 9,
      };
      if (mFile) {
        body.dataUrl = await readFileAsDataUrl(mFile);
      } else {
        body.url = mUrl;
      }
      await apiRequest('/api/portal/media', { method: 'POST', body: JSON.stringify(body) });
      setUploadOpen(false);
      setMTitle('');
      setMCaption('');
      setMUrl('');
      setMFile(null);
      onNotifyToast('success', 'Media slide added to Client News Portal.');
      await load();
    } catch (err) {
      onNotifyToast('error', (err as Error).message);
    }
  }

  async function toggleActive(item: PortalMedia) {
    await apiRequest(`/api/portal/media/${item.id}`, {
      method: 'PUT',
      body: JSON.stringify({ active: !item.active }),
    });
    await load();
  }

  async function removeMedia(id: string) {
    await apiRequest(`/api/portal/media/${id}`, { method: 'DELETE' });
    onNotifyToast('success', 'Slide removed.');
    await load();
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900 tracking-tight">
            Client News Portal
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Manage lobby screen slides (images, videos, PDFs), company branding, and bottom marquee announcements.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <a
            href="/?mode=portal"
            target="_blank"
            rel="noreferrer"
            className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg whitespace-nowrap"
          >
            <i className="fa-solid fa-up-right-from-square mr-1.5" aria-hidden="true" />
            Launch Fullscreen Display
          </a>
          <button
            type="button"
            onClick={() => setUploadOpen(true)}
            className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg whitespace-nowrap"
          >
            <i className="fa-solid fa-upload mr-1.5" aria-hidden="true" />
            Add Media Slide
          </button>
        </div>
      </div>

      <div className="grid xl:grid-cols-12 gap-6 items-start">
        <div className="xl:col-span-7 space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200">
              <h2 className="text-sm font-semibold text-slate-900">Rotating Media Playlist</h2>
            </div>
            <div className="divide-y divide-slate-100">
              {media.map((item) => (
                <div key={item.id} className="p-4 flex flex-wrap sm:flex-nowrap items-center gap-4">
                  <div className="w-28 h-16 rounded-lg overflow-hidden bg-slate-900 shrink-0 relative border border-slate-200">
                    {item.type === 'image' ? (
                      <img src={item.url} alt={item.title} className="w-full h-full object-cover" />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-slate-300 text-xs uppercase font-mono">
                        <i
                          className={`fa-solid ${item.type === 'video' ? 'fa-film' : 'fa-file-pdf'} mr-1.5`}
                          aria-hidden="true"
                        />
                        {item.type}
                      </div>
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-semibold text-slate-900 truncate">{item.title}</div>
                    <div className="text-xs text-slate-500 mt-0.5 truncate">
                      {item.type.toUpperCase()} · {item.durationSeconds}s duration ·{' '}
                      {item.active ? 'Active' : 'Paused'}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => toggleActive(item)}
                      className="px-2.5 py-1.5 text-xs font-medium border border-slate-300 rounded-md hover:bg-slate-50"
                    >
                      {item.active ? 'Pause' : 'Enable'}
                    </button>
                    <button
                      type="button"
                      onClick={() => removeMedia(item.id)}
                      aria-label={`Delete ${item.title}`}
                      className="px-2.5 py-1.5 text-xs text-red-600 border border-slate-200 rounded-md hover:bg-red-50"
                    >
                      <i className="fa-solid fa-trash-can" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              ))}
              {media.length === 0 && (
                <div className="p-8 text-center text-xs text-slate-500">No media slides uploaded yet.</div>
              )}
            </div>
          </div>
        </div>

        {settings && (
          <form
            noValidate
            onSubmit={handleSaveSettings}
            className="xl:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-4"
          >
            <h2 className="text-sm font-semibold text-slate-900">Header Branding & Marquee Text</h2>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Company Name</label>
              <input
                type="text"
                value={settings.companyName}
                onChange={(e) => setSettings({ ...settings, companyName: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <div className="flex items-center justify-between gap-2 mb-1">
                <label className="block text-xs font-medium text-slate-700">
                  News Portal Logo (Optional Override)
                </label>
                {settings.portalLogoUrl && (
                  <button
                    type="button"
                    onClick={handleUseDefaultCompanyLogo}
                    className="text-[11px] font-medium text-blue-700 hover:underline whitespace-nowrap"
                  >
                    Use Default Company Logo
                  </button>
                )}
              </div>
              <div className="flex items-center gap-3 p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                <SafeImage
                  src={
                    settings.portalLogoUrl ||
                    settings.companyLogo ||
                    '/src/assets/images/office_emblem_logo_1798386252433.jpg'
                  }
                  alt="Active News Portal Logo"
                  className="w-11 h-11 rounded object-cover bg-white border border-slate-200 shrink-0"
                />
                <div className="min-w-0 flex-1 space-y-1">
                  <input
                    type="file"
                    accept="image/*"
                    aria-label="Upload custom News Portal logo"
                    onChange={(e) => handlePortalLogoUpload(e.target.files?.[0] || null)}
                    className="w-full text-xs text-slate-600 file:mr-2 file:py-1 file:px-2.5 file:rounded-md file:border-0 file:bg-slate-200 file:text-slate-800 hover:file:bg-slate-300"
                  />
                  <div className="text-[11px] text-slate-500">
                    {settings.portalLogoUrl
                      ? 'Showing custom News Portal logo.'
                      : 'Inheriting default Company Logo from Admin Panel.'}
                  </div>
                </div>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Default Slide Duration (seconds)
              </label>
              <input
                type="number"
                min={3}
                max={60}
                value={settings.slideDurationSeconds}
                onChange={(e) =>
                  setSettings({ ...settings, slideDurationSeconds: Number(e.target.value) || 9 })
                }
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Marquee Announcements (one per line)
              </label>
              <textarea
                rows={5}
                value={marqueeDraft}
                onChange={(e) => setMarqueeDraft(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>

            <button
              type="submit"
              className="w-full py-2.5 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
            >
              Save Branding & Marquee
            </button>
          </form>
        )}
      </div>

      <Modal
        open={uploadOpen}
        onClose={() => setUploadOpen(false)}
        title="Add News Portal Media"
        subtitle="Upload an image, video, or PDF (max 12 MB) or provide an HTTPS URL."
      >
        <form noValidate onSubmit={handleAddMedia} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Title *</label>
            <input
              type="text"
              required
              value={mTitle}
              onChange={(e) => setMTitle(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Caption</label>
            <input
              type="text"
              value={mCaption}
              onChange={(e) => setMCaption(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div className="grid sm:grid-cols-2 gap-3">
            <SearchableSelect
              label="Media Type"
              value={mType}
              onChange={(v) => setMType(v as PortalMediaType)}
              options={[
                { value: 'image', label: 'Image (PNG / JPG / WebP)' },
                { value: 'video', label: 'Video (MP4 / WebM)' },
                { value: 'pdf', label: 'PDF Document' },
              ]}
            />
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Duration (sec)</label>
              <input
                type="number"
                min={3}
                max={120}
                value={mDuration}
                onChange={(e) => setMDuration(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Upload File (image, video, or PDF)
            </label>
            <input
              type="file"
              accept="image/*,video/*,application/pdf"
              onChange={(e) => setMFile(e.target.files?.[0] || null)}
              className="w-full text-xs text-slate-600 file:mr-3 file:py-2 file:px-3 file:rounded-md file:border-0 file:bg-slate-100 file:text-slate-700"
            />
          </div>
          {!mFile && (
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Or Media URL (https://)
              </label>
              <input
                type="url"
                value={mUrl}
                onChange={(e) => setMUrl(e.target.value)}
                placeholder="https://..."
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
          )}
          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
            <button
              type="button"
              onClick={() => setUploadOpen(false)}
              className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
            >
              Add Slide
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
