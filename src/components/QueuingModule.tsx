import { useCallback, useEffect, useRef, useState } from 'react';
import { apiRequest, createOfficeWebSocket } from '../api.ts';
import type {
  CompanySettings,
  EffectivePermissions,
  NavigationFocus,
  QueueStation,
  QueueTicket,
  UserPublic,
} from '../types.ts';
import { formatQueueSpeechPhrase } from '../utils/officeLogic.ts';
import { isNativeApp } from '../utils/serverConfig.ts';
import { SearchableSelect } from './SearchableSelect.tsx';
import {
  FieldFeedback,
  InlineAlert,
  Modal,
  SafeImage,
  speakVoicePhrase,
  StatusText,
  Tooltip,
  triggerPulseElement,
} from './UiPrimitives.tsx';

export function QueuingModule({
  currentUser,
  allUsers,
  permissions,
  refreshSignal,
  focusTarget,
  onFocusConsumed,
  onNotifyToast,
}: {
  currentUser: UserPublic;
  allUsers: UserPublic[];
  permissions: EffectivePermissions;
  refreshSignal: number;
  focusTarget?: NavigationFocus | null;
  onFocusConsumed?: (nonce: number) => void;
  onNotifyToast: (tone: 'success' | 'error' | 'info', message: string) => void;
}) {
  const isQueueAdmin = permissions.isSuperAdmin || permissions.modules.queuing.isAdmin;
  const [stations, setStations] = useState<QueueStation[]>([]);
  const [loading, setLoading] = useState(true);

  const [createOpen, setCreateOpen] = useState(false);
  const [editingStation, setEditingStation] = useState<QueueStation | null>(null);
  const [formName, setFormName] = useState('');
  const [formPrefix, setFormPrefix] = useState('');
  const [formDesc, setFormDesc] = useState('');
  const [formUserIds, setFormUserIds] = useState<string[]>([]);
  const [formError, setFormError] = useState('');

  const [qrModal, setQrModal] = useState<{
    stationId: string;
    stationName: string;
    prefix: string;
    ticketUrl: string;
    qrDataUrl: string;
  } | null>(null);

  const [pendingFocus, setPendingFocus] = useState<{ id: string; nonce: number } | null>(null);
  const hasLoadedRef = useRef(false);
  const lastHandledNonceRef = useRef<number | null>(null);
  const onFocusConsumedRef = useRef(onFocusConsumed);
  onFocusConsumedRef.current = onFocusConsumed;

  const loadStations = useCallback(async (silent = false) => {
    if (!silent && !hasLoadedRef.current) setLoading(true);
    try {
      const res = await apiRequest<{ stations: QueueStation[] }>('/api/queuing/stations');
      setStations(res.stations);
      hasLoadedRef.current = true;
    } catch (err) {
      if (!silent) onNotifyToast('error', (err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [onNotifyToast]);

  useEffect(() => {
    void loadStations(hasLoadedRef.current);
  }, [loadStations, refreshSignal]);

  useEffect(() => {
    if (!focusTarget || focusTarget.nonce === lastHandledNonceRef.current) return;
    lastHandledNonceRef.current = focusTarget.nonce;
    if (focusTarget.id) {
      setPendingFocus({ id: focusTarget.id, nonce: focusTarget.nonce });
    } else {
      onFocusConsumedRef.current?.(focusTarget.nonce);
    }
  }, [focusTarget]);

  useEffect(() => {
    if (!pendingFocus || loading || !hasLoadedRef.current) return;
    const frame = requestAnimationFrame(() => {
      const el = document.querySelector(`[data-focus-id="${CSS.escape(pendingFocus.id)}"]`);
      if (el) {
        triggerPulseElement(el, 'card');
      } else {
        onNotifyToast('info', 'That queue station is no longer available.');
      }
      onFocusConsumedRef.current?.(pendingFocus.nonce);
      setPendingFocus(null);
    });
    return () => cancelAnimationFrame(frame);
  }, [pendingFocus, loading, stations, onNotifyToast]);

  function openCreate() {
    setEditingStation(null);
    setFormName('');
    setFormPrefix('');
    setFormDesc('');
    setFormUserIds([]);
    setFormError('');
    setCreateOpen(true);
  }

  function openEdit(station: QueueStation) {
    setEditingStation(station);
    setFormName(station.name);
    setFormPrefix(station.prefix);
    setFormDesc(station.description);
    setFormUserIds(station.assignedUserIds);
    setFormError('');
    setCreateOpen(true);
  }

  async function handleSaveStation(e: React.FormEvent) {
    e.preventDefault();
    setFormError('');
    if (!formName.trim()) {
      setFormError('Please enter a station name before saving.');
      return;
    }
    try {
      if (editingStation) {
        await apiRequest(`/api/queuing/stations/${editingStation.id}`, {
          method: 'PUT',
          body: JSON.stringify({
            name: formName,
            prefix: formPrefix,
            description: formDesc,
            assignedUserIds: formUserIds,
          }),
        });
        onNotifyToast('success', 'Station updated.');
      } else {
        await apiRequest('/api/queuing/stations', {
          method: 'POST',
          body: JSON.stringify({
            name: formName,
            prefix: formPrefix,
            description: formDesc,
            assignedUserIds: formUserIds,
          }),
        });
        onNotifyToast('success', 'Queue station created.');
      }
      setCreateOpen(false);
      await loadStations(true);
    } catch (err) {
      const msg = (err as Error).message;
      setFormError(msg);
      onNotifyToast('error', msg);
    }
  }

  async function handleCallNext(stationId: string) {
    try {
      const res = await apiRequest<{ station: QueueStation; calledTicket: QueueTicket | null }>(
        `/api/queuing/stations/${stationId}/call-next`,
        { method: 'POST' },
      );
      if (res.station) {
        setStations((prev) => prev.map((s) => (s.id === res.station.id ? res.station : s)));
      }
      if (res.calledTicket) {
        const phrase = formatQueueSpeechPhrase(res.calledTicket.code, res.station.name);
        speakVoicePhrase(phrase);
        onNotifyToast('success', `Now serving ${res.calledTicket.code} at ${res.station.name}.`);
      } else {
        onNotifyToast('info', `No waiting numbers left at ${res.station.name}.`);
      }
    } catch (err) {
      onNotifyToast('error', (err as Error).message);
    }
  }

  async function handleReset(stationId: string) {
    try {
      const res = await apiRequest<{ station?: QueueStation }>(
        `/api/queuing/stations/${stationId}/reset`,
        { method: 'POST' },
      );
      if (res?.station) {
        setStations((prev) => prev.map((s) => (s.id === res.station!.id ? res.station! : s)));
      } else {
        await loadStations(true);
      }
      onNotifyToast('success', 'Station counter reset to 0.');
    } catch (err) {
      onNotifyToast('error', (err as Error).message);
    }
  }

  async function handleOpenQr(station: QueueStation) {
    try {
      const res = await apiRequest<NonNullable<typeof qrModal>>(
        `/api/queuing/stations/${station.id}/qr`,
      );
      setQrModal(res);
    } catch (err) {
      onNotifyToast('error', (err as Error).message);
    }
  }

  const userOptions = allUsers.map((u) => ({
    value: u.id,
    label: u.fullName,
    sublabel: u.position,
  }));

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900 tracking-tight">
            Number Queuing Management
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Assign stations, rotate staff, customize 2-letter prefixes, and print QR codes for mobile tickets.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!isNativeApp() && (
            <a
              href="/?mode=queue-display"
              target="_blank"
              rel="noreferrer"
              className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg whitespace-nowrap"
            >
              <i className="fa-solid fa-display mr-1.5" aria-hidden="true" />
              Open Live Display Board
            </a>
          )}
          {isQueueAdmin && (
            <button
              type="button"
              onClick={openCreate}
              className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg whitespace-nowrap"
            >
              <i className="fa-solid fa-plus mr-1.5" aria-hidden="true" />
              Add Station
            </button>
          )}
        </div>
      </div>

      {loading ? (
        <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-4">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-56 bg-white border border-slate-200 rounded-xl animate-pulse" />
          ))}
        </div>
      ) : (
        <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-5">
          {stations.map((station) => {
            const waiting = station.tickets.filter((t) => t.status === 'waiting');
            const isAssigned = station.assignedUserIds.includes(currentUser.id);
            const assignedNames = station.assignedUserIds
              .map((id) => allUsers.find((u) => u.id === id)?.fullName)
              .filter(Boolean);
            return (
              <div
                key={station.id}
                data-focus-id={station.id}
                className={`bg-white border rounded-xl p-5 flex flex-col justify-between gap-4 transition-all ${
                  isAssigned ? 'border-blue-300 ring-1 ring-blue-100' : 'border-slate-200'
                }`}
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <h2 className="text-base font-semibold text-slate-900">{station.name}</h2>
                        {isAssigned && (
                          <span className="text-[11px] font-semibold text-blue-700 inline-flex items-center gap-1">
                            <i className="fa-solid fa-user-check text-[10px]" aria-hidden="true" />
                            Your Station
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5">
                        Prefix <span className="font-mono font-semibold text-slate-800">{station.prefix}</span> ·{' '}
                        {waiting.length} waiting
                      </div>
                    </div>
                    {(isQueueAdmin || isAssigned) && (
                      <button
                        type="button"
                        onClick={() => openEdit(station)}
                        className="text-xs font-medium text-slate-600 hover:text-blue-700"
                      >
                        Edit
                      </button>
                    )}
                  </div>

                  <div className="my-5 py-5 px-4 rounded-xl bg-slate-950 text-center">
                    <div className="text-[11px] uppercase tracking-widest text-slate-400">
                      Now Serving
                    </div>
                    <div
                      key={station.currentTicketCode || 'none'}
                      className="text-4xl font-mono font-bold text-white mt-1 tabular-nums anim-pop"
                    >
                      {station.currentTicketCode || '—'}
                    </div>
                    {waiting.length > 0 && (
                      <div className="text-xs text-slate-400 mt-2 font-mono tabular-nums truncate">
                        Next: {waiting.slice(0, 4).map((t) => t.code).join(', ')}
                      </div>
                    )}
                  </div>

                  <div className="text-xs text-slate-600">
                    <span className="font-medium text-slate-800">Assigned Staff:</span>{' '}
                    {assignedNames.length > 0 ? assignedNames.join(', ') : 'Unassigned'}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-slate-100">
                  {isAssigned ? (
                    <button
                      type="button"
                      onClick={() => handleCallNext(station.id)}
                      className="flex-1 min-h-[38px] px-3 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg whitespace-nowrap"
                    >
                      <i className="fa-solid fa-bullhorn mr-1.5" aria-hidden="true" />
                      Call Next
                    </button>
                  ) : (
                    <div className="flex-1 min-h-[38px] px-3 py-2 text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded-lg flex items-center gap-1.5">
                      <i className="fa-solid fa-lock text-[11px] text-slate-400" aria-hidden="true" />
                      <span className="truncate">Assigned staff only</span>
                    </div>
                  )}
                  <Tooltip content="View & print station QR code">
                    <button
                      type="button"
                      onClick={() => handleOpenQr(station)}
                      className="min-h-[38px] px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg whitespace-nowrap"
                    >
                      <i className="fa-solid fa-qrcode mr-1.5" aria-hidden="true" />
                      QR Code
                    </button>
                  </Tooltip>
                  {isQueueAdmin && (
                    <Tooltip content="Reset counter to 0" position="top">
                      <button
                        type="button"
                        onClick={() => handleReset(station.id)}
                        aria-label={`Reset ${station.name}`}
                        className="min-h-[38px] px-2.5 py-2 text-xs text-slate-500 border border-slate-300 hover:text-red-700 hover:border-red-300 rounded-lg"
                      >
                        <i className="fa-solid fa-rotate-left" aria-hidden="true" />
                      </button>
                    </Tooltip>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Station Add / Edit Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title={editingStation ? `Edit Station: ${editingStation.name}` : 'Create Queue Station'}
        subtitle="Customize the 2-letter queue prefix (e.g. CA or MN) and rotate assigned personnel anytime."
      >
        <form noValidate onSubmit={handleSaveStation} className="space-y-4">
          {formError && (
            <InlineAlert tone="error" message={formError} onDismiss={() => setFormError('')} />
          )}
          <div className="grid sm:grid-cols-12 gap-3">
            <div className="sm:col-span-8">
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Station Name *
              </label>
              <input
                type="text"
                disabled={Boolean(editingStation && !isQueueAdmin)}
                value={formName}
                onChange={(e) => {
                  setFormName(e.target.value);
                  if (formError) setFormError('');
                }}
                placeholder="e.g. Cashier"
                className={`w-full px-3 py-2 text-sm border rounded-lg disabled:bg-slate-100 ${
                  formError && !formName.trim() ? 'border-red-400 bg-red-50/40' : 'border-slate-300'
                }`}
              />
              {formError && !formName.trim() && (
                <FieldFeedback tone="error" message="Station name is required." />
              )}
            </div>
            <div className="sm:col-span-4">
              <label className="block text-xs font-medium text-slate-700 mb-1">
                2-Letter Code
              </label>
              <input
                type="text"
                maxLength={2}
                value={formPrefix}
                onChange={(e) => setFormPrefix(e.target.value.toUpperCase().replace(/[^A-Z]/g, ''))}
                placeholder="e.g. MN"
                className="w-full px-3 py-2 text-sm font-mono uppercase border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          {isQueueAdmin && (
            <>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Description</label>
                <input
                  type="text"
                  value={formDesc}
                  onChange={(e) => setFormDesc(e.target.value)}
                  placeholder="Optional counter description"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <SearchableSelect
                label="Assigned Staff (multi-select)"
                multiple
                options={userOptions}
                values={formUserIds}
                onChange={setFormUserIds}
                placeholder="Search employees to assign..."
              />
            </>
          )}

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
            >
              Save Station
            </button>
          </div>
        </form>
      </Modal>

      {/* Printable QR Code Modal */}
      <Modal
        open={Boolean(qrModal)}
        onClose={() => setQrModal(null)}
        title="Printable Station QR Code"
        subtitle="Clients scanning this code on the office network receive a queue ticket saved to their device."
        maxWidthClass="max-w-md"
      >
        {qrModal && (
          <div className="space-y-4 text-center">
            <div className="print-only-area p-6 border-2 border-slate-900 rounded-xl bg-white">
              <div className="text-xs uppercase tracking-widest text-slate-500">Scan for Queue Number</div>
              <h3 className="text-2xl font-bold text-slate-900 mt-1">{qrModal.stationName}</h3>
              <div className="text-sm font-mono text-blue-700 mt-0.5">Code Prefix: {qrModal.prefix}</div>
              <img
                src={qrModal.qrDataUrl}
                alt={`QR code for ${qrModal.stationName}`}
                className="w-56 h-56 mx-auto my-4 border border-slate-200 rounded-lg p-2 bg-white"
              />
              <div className="text-[11px] text-slate-500">
                Your ticket number remains bound to your phone even if you close the browser.
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2 no-print">
              <a
                href={qrModal.ticketUrl}
                target="_blank"
                rel="noreferrer"
                className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                Open Ticket Page
              </a>
              <button
                type="button"
                onClick={() => window.print()}
                className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
              >
                <i className="fa-solid fa-print mr-1.5" aria-hidden="true" />
                Print QR Sheet
              </button>
              <button
                type="button"
                onClick={() => setQrModal(null)}
                className="px-4 py-2 text-xs font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-lg"
              >
                Close
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}

/** Public Fullscreen Queue Board showing exactly as many panels as assigned stations. */
export function QueueDisplayBoard({ onBack }: { onBack?: () => void }) {
  const [companySettings, setCompanySettings] = useState<CompanySettings | null>(null);
  const [stations, setStations] = useState<
    Array<{
      id: string;
      name: string;
      prefix: string;
      description?: string;
      currentTicketCode: string | null;
      waitingCount: number;
      waitingTickets: QueueTicket[];
    }>
  >([]);
  const [now, setNow] = useState(new Date());
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [lastAnnounced, setLastAnnounced] = useState<{
    code: string;
    stationName: string;
    stationId?: string;
    calledAt: number;
  } | null>(null);
  const [activeCallStationId, setActiveCallStationId] = useState<string | null>(null);
  const voiceEnabledRef = useRef(voiceEnabled);
  voiceEnabledRef.current = voiceEnabled;
  const callTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await apiRequest<{
        companySettings: CompanySettings;
        stations: typeof stations;
      }>('/api/public/overview');
      setCompanySettings(res.companySettings);
      setStations(res.stations);
    } catch {
      // Keep last known board state if a transient refresh fails
    }
  }, []);

  useEffect(() => {
    void load();
    const ws = createOfficeWebSocket(null, (event, payload) => {
      if (event === 'queue:updated') {
        const data = payload as {
          calledTicket?: QueueTicket | null;
          calledStationName?: string;
          calledStationId?: string;
        };
        if (data?.calledTicket?.code && data?.calledStationName) {
          const phrase = formatQueueSpeechPhrase(data.calledTicket.code, data.calledStationName);
          setLastAnnounced({
            code: data.calledTicket.code,
            stationName: data.calledStationName,
            stationId: data.calledStationId,
            calledAt: Date.now(),
          });
          setActiveCallStationId(data.calledStationId || null);
          if (callTimerRef.current) clearTimeout(callTimerRef.current);
          callTimerRef.current = setTimeout(() => setActiveCallStationId(null), 12000);
          if (voiceEnabledRef.current) {
            speakVoicePhrase(phrase);
          }
        }
        void load();
      } else if (event === 'portal:updated') {
        void load();
      }
    });
    const clockId = setInterval(() => setNow(new Date()), 1000);
    return () => {
      ws.close();
      clearInterval(clockId);
      if (callTimerRef.current) clearTimeout(callTimerRef.current);
    };
  }, [load]);

  const totalWaiting = stations.reduce((sum, s) => sum + s.waitingCount, 0);
  const gridCols =
    stations.length <= 1
      ? 'grid-cols-1 max-w-3xl mx-auto w-full'
      : stations.length === 2
        ? 'grid-cols-1 md:grid-cols-2'
        : stations.length === 3
          ? 'grid-cols-1 md:grid-cols-3'
          : 'grid-cols-1 md:grid-cols-2 xl:grid-cols-4';

  const marqueeItems =
    companySettings?.marqueeItems && companySettings.marqueeItems.length > 0
      ? companySettings.marqueeItems
      : ['Please wait for your queue number to be called on this screen.'];

  const isHighlightedCall = (stn: (typeof stations)[number]) =>
    Boolean(
      (activeCallStationId && stn.id === activeCallStationId) ||
        (lastAnnounced &&
          stn.name === lastAnnounced.stationName &&
          stn.currentTicketCode === lastAnnounced.code &&
          Date.now() - lastAnnounced.calledAt < 12000),
    );

  return (
    <div className="min-h-screen bg-slate-950 text-white flex flex-col justify-between">
      {/* Top Civic Display Header */}
      <header className="px-6 lg:px-10 py-4 bg-slate-900 border-b border-slate-800 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3.5 min-w-0">
          <SafeImage
            src={companySettings?.companyLogo || '/assets/aistudio/images_310155cb.png'}
            alt="Office logo"
            className="w-11 h-11 rounded-lg bg-white p-0.5 object-contain shrink-0"
          />
          <div className="min-w-0">
            <h1 className="text-lg sm:text-xl font-semibold text-white tracking-tight truncate">
              {companySettings?.companyName || 'CivicDesk Operations Office'}
            </h1>
            <div className="text-xs text-slate-400 flex items-center gap-2">
              <span>Live Queue Display</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums text-slate-300">
                {stations.length} {stations.length === 1 ? 'counter' : 'counters'}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums text-slate-300">
                {totalWaiting} waiting
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-3 sm:gap-5 shrink-0">
          <button
            type="button"
            onClick={() => setVoiceEnabled((v) => !v)}
            className={`px-3.5 py-2 text-xs font-medium rounded-lg border flex items-center gap-2 whitespace-nowrap transition-colors ${
              voiceEnabled
                ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25'
                : 'border-slate-700 bg-slate-800/60 text-slate-300 hover:bg-slate-800'
            }`}
          >
            <i
              className={`fa-solid ${voiceEnabled ? 'fa-volume-high' : 'fa-volume-xmark'}`}
              aria-hidden="true"
            />
            <span>{voiceEnabled ? 'Voice On' : 'Muted'}</span>
          </button>

          <div className="text-right font-mono tabular-nums pl-3 sm:pl-5 border-l border-slate-800">
            <div className="text-xl sm:text-2xl font-semibold text-white leading-tight">
              {now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
            </div>
            <div className="text-[11px] sm:text-xs text-slate-400">
              {now.toLocaleDateString(undefined, {
                weekday: 'short',
                month: 'short',
                day: 'numeric',
                year: 'numeric',
              })}
            </div>
          </div>

          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className="px-3.5 py-2 text-xs font-medium text-slate-200 border border-slate-700 hover:bg-slate-800 rounded-lg whitespace-nowrap"
            >
              Exit
            </button>
          )}
        </div>
      </header>

      {/* Active Call Spotlight Strip */}
      {lastAnnounced && (
        <div
          role="status"
          aria-live="polite"
          className="px-6 lg:px-10 py-3 bg-emerald-700 border-b border-emerald-600 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-white anim-view-enter"
        >
          <span className="inline-flex items-center gap-2 text-xs sm:text-sm font-medium text-emerald-100">
            <i className="fa-solid fa-bullhorn" aria-hidden="true" />
            <span>Now Calling</span>
          </span>
          <span className="text-xl sm:text-2xl font-mono font-bold tracking-tight tabular-nums">
            {lastAnnounced.code}
          </span>
          <span className="text-sm sm:text-base text-emerald-50">
            Please proceed to <span className="font-semibold text-white">{lastAnnounced.stationName}</span>
          </span>
          <button
            type="button"
            onClick={() =>
              speakVoicePhrase(
                formatQueueSpeechPhrase(lastAnnounced.code, lastAnnounced.stationName),
              )
            }
            className="ml-1 px-2.5 py-1 text-xs font-medium rounded-md bg-emerald-800/80 hover:bg-emerald-800 text-emerald-50 border border-emerald-500/40 whitespace-nowrap"
          >
            <i className="fa-solid fa-repeat mr-1.5 text-[10px]" aria-hidden="true" />
            Repeat Call
          </button>
        </div>
      )}

      {/* Station Grid */}
      <main className={`flex-1 px-6 lg:px-10 py-6 lg:py-8 grid ${gridCols} gap-6 items-stretch`}>
        {stations.length === 0 ? (
          <div className="col-span-full flex flex-col items-center justify-center py-24 text-center">
            <i className="fa-solid fa-ticket text-4xl text-slate-700 mb-3" aria-hidden="true" />
            <div className="text-lg font-medium text-slate-300">No queue counters active</div>
            <div className="text-sm text-slate-500 mt-1">
              Add a station in Number Queuing Management to display live numbers here.
            </div>
          </div>
        ) : (
          stations.map((stn) => {
            const spotlight = isHighlightedCall(stn);
            const nextUp = stn.waitingTickets[0] || null;
            const laterTickets = stn.waitingTickets.slice(1, 5);
            const remainingCount = Math.max(0, stn.waitingCount - stn.waitingTickets.slice(0, 5).length);
            return (
              <section
                key={stn.id}
                aria-label={`${stn.name} queue status`}
                className={`rounded-2xl border flex flex-col overflow-hidden transition-all duration-300 ${
                  spotlight
                    ? 'bg-emerald-950/60 border-emerald-500 ring-2 ring-emerald-400/40 shadow-2xl shadow-emerald-950/60'
                    : 'bg-slate-900 border-slate-800'
                }`}
              >
                {/* Station Header Band */}
                <div
                  className={`px-6 py-4 border-b flex items-center justify-between gap-3 ${
                    spotlight
                      ? 'bg-emerald-900/50 border-emerald-700/60'
                      : 'bg-slate-900 border-slate-800'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span
                      className={`w-11 h-11 rounded-xl font-mono font-bold text-base flex items-center justify-center shrink-0 tabular-nums ${
                        spotlight
                          ? 'bg-emerald-600 text-white'
                          : 'bg-blue-600/20 text-blue-300 border border-blue-500/30'
                      }`}
                    >
                      {stn.prefix}
                    </span>
                    <div className="min-w-0">
                      <h2 className="text-lg sm:text-xl font-semibold text-white truncate">
                        {stn.name}
                      </h2>
                      <div className="text-xs text-slate-400 font-mono tabular-nums">
                        {stn.waitingCount === 0
                          ? 'No queue'
                          : `${stn.waitingCount} waiting`}
                      </div>
                    </div>
                  </div>
                  {spotlight && (
                    <span className="text-xs font-semibold text-emerald-200 whitespace-nowrap shrink-0">
                      Calling Now
                    </span>
                  )}
                </div>

                {/* Now Serving Hero Number */}
                <div className="flex-1 flex flex-col items-center justify-center px-6 py-10 lg:py-14 text-center">
                  <div
                    className={`text-xs sm:text-sm font-medium tracking-wide mb-3 ${
                      spotlight ? 'text-emerald-300' : 'text-slate-400'
                    }`}
                  >
                    Now Serving
                  </div>
                  <div
                    key={stn.currentTicketCode || 'idle'}
                    className={`font-mono font-bold tabular-nums leading-none tracking-tight anim-pop ${
                      stations.length <= 2
                        ? 'text-7xl sm:text-8xl xl:text-9xl'
                        : 'text-6xl sm:text-7xl xl:text-8xl'
                    } ${
                      stn.currentTicketCode
                        ? spotlight
                          ? 'text-emerald-300'
                          : 'text-white'
                        : 'text-slate-700'
                    }`}
                  >
                    {stn.currentTicketCode || '—'}
                  </div>
                  {spotlight && stn.currentTicketCode && (
                    <div className="mt-4 text-sm text-emerald-200 font-medium">
                      Please proceed to {stn.name}
                    </div>
                  )}
                </div>

                {/* Next in Line Footer Strip */}
                <div
                  className={`px-6 py-4 border-t ${
                    spotlight
                      ? 'bg-emerald-950/70 border-emerald-800/70'
                      : 'bg-slate-950/50 border-slate-800'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-2.5 text-xs">
                    <span className="font-medium text-slate-400">Up Next</span>
                    {nextUp ? (
                      <span className="font-mono font-semibold text-blue-300 tabular-nums">
                        {nextUp.code}
                      </span>
                    ) : (
                      <span className="text-slate-500">Ready</span>
                    )}
                  </div>
                  {laterTickets.length > 0 ? (
                    <div className="flex items-center flex-wrap gap-x-4 gap-y-1.5 font-mono text-sm text-slate-300 tabular-nums">
                      {laterTickets.map((t) => (
                        <span key={t.id}>{t.code}</span>
                      ))}
                      {remainingCount > 0 && (
                        <span className="text-xs font-sans text-slate-500">
                          +{remainingCount} more
                        </span>
                      )}
                    </div>
                  ) : nextUp ? (
                    <div className="text-xs text-slate-500">
                      Next client waiting for call
                    </div>
                  ) : (
                    <div className="text-xs text-slate-500">
                      No other clients in queue
                    </div>
                  )}
                </div>
              </section>
            );
          })
        )}
      </main>

      {/* Bottom Public Ticker */}
      <footer className="bg-slate-900 border-t border-slate-800 px-6 lg:px-10 py-3 flex items-center gap-5 overflow-hidden">
        <span className="text-xs font-semibold text-blue-300 whitespace-nowrap shrink-0 flex items-center gap-2">
          <i className="fa-solid fa-qrcode" aria-hidden="true" />
          <span>Scan station QR for mobile ticket</span>
        </span>
        <span className="h-4 w-px bg-slate-700 shrink-0" aria-hidden="true" />
        <div className="flex-1 overflow-hidden">
          <div className="animate-portal-marquee text-xs text-slate-300">
            {[...marqueeItems, ...marqueeItems].map((item, idx) => (
              <span key={idx} className="inline-flex items-center mr-10">
                <span>{item}</span>
                <span className="ml-10 text-slate-600" aria-hidden="true">·</span>
              </span>
            ))}
          </div>
        </div>
      </footer>
    </div>
  );
}

function playTicketCalledChime() {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const notes = [587.33, 880]; // D5 -> A5 gentle alert chime
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const start = ctx.currentTime + i * 0.16;
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.exponentialRampToValueAtTime(0.22, start + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.42);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.45);
    });
  } catch {
    // Ignore audio context autoplay restrictions
  }
}

/** Public Mobile Ticket Page bound to browser localStorage per station ID. */
export function QueueTicketView({ stationId, onBack }: { stationId: string; onBack?: () => void }) {
  const storageKey = `civicdesk_queue_ticket_${stationId}`;
  const [ticket, setTicket] = useState<QueueTicket | null>(null);
  const [station, setStation] = useState<{
    id: string;
    name: string;
    prefix: string;
    currentTicketCode: string | null;
    waitingCount: number;
  } | null>(null);
  const [reused, setReused] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [alertBanner, setAlertBanner] = useState(false);
  const [notifPerm, setNotifPerm] = useState<NotificationPermission | 'unsupported'>(() =>
    typeof window !== 'undefined' && 'Notification' in window ? Notification.permission : 'unsupported',
  );
  const prevStatusRef = useRef<QueueTicket['status'] | null>(null);
  const inFlightRef = useRef(false);

  const issueOrRestore = useCallback(
    async (silent = false) => {
      if (inFlightRef.current) return;
      inFlightRef.current = true;
      if (!silent) setLoading(true);
      try {
        const savedCode = localStorage.getItem(storageKey) || '';
        const res = await apiRequest<{
          station: NonNullable<typeof station>;
          ticket: QueueTicket;
          reused: boolean;
        }>(`/api/public/queue/${encodeURIComponent(stationId)}/ticket`, {
          method: 'POST',
          body: JSON.stringify({ existingTicketCode: savedCode }),
        });

        const nextStatus = res.ticket.status;
        const justCalled =
          nextStatus === 'serving' && prevStatusRef.current !== null && prevStatusRef.current !== 'serving';

        setAlertBanner(nextStatus === 'serving');

        if (justCalled) {
          playTicketCalledChime();
          try {
            navigator.vibrate?.([220, 100, 220]);
          } catch {
            // Ignore unsupported vibration
          }
          try {
            if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
              new Notification(`Now Serving ${res.ticket.code}!`, {
                body: `It is your turn. Please proceed to ${res.station.name}.`,
              });
            }
          } catch {
            // Ignore notification errors in restricted contexts
          }
        }

        prevStatusRef.current = nextStatus;
        setStation(res.station);
        setTicket(res.ticket);
        setReused(res.reused);
        localStorage.setItem(storageKey, res.ticket.code);
        setError('');
      } catch (err) {
        if (!silent) {
          setError((err as Error).message || 'Could not retrieve queue number.');
        }
      } finally {
        inFlightRef.current = false;
        setLoading(false);
      }
    },
    [stationId, storageKey],
  );

  useEffect(() => {
    void issueOrRestore(false);
    const ws = createOfficeWebSocket(null, (event) => {
      if (event === 'queue:updated') {
        void issueOrRestore(true);
      }
    });
    const pollId = setInterval(() => {
      void issueOrRestore(true);
    }, 5000);
    return () => {
      ws.close();
      clearInterval(pollId);
    };
  }, [issueOrRestore]);

  async function requestPhoneAlert() {
    playTicketCalledChime();
    if (typeof window !== 'undefined' && 'Notification' in window) {
      try {
        const perm = await Notification.requestPermission();
        setNotifPerm(perm);
      } catch {
        setNotifPerm('unsupported');
      }
    }
  }

  const isCalled = Boolean(ticket && ticket.status === 'serving');
  const isCompleted = Boolean(ticket && ticket.status === 'completed');

  return (
    <div
      className={`min-h-screen flex items-center justify-center p-5 transition-colors duration-500 ${
        isCalled ? 'bg-emerald-50' : 'bg-[#F4F6F9]'
      }`}
    >
      <div
        className={`w-full max-w-sm bg-white border rounded-2xl p-6 text-center shadow-sm transition-all duration-300 ${
          isCalled ? 'border-emerald-400 shadow-xl shadow-emerald-600/15 ring-2 ring-emerald-200' : 'border-slate-200'
        }`}
      >
        {loading ? (
          <div className="py-10 text-sm text-slate-500">Retrieving your queue number...</div>
        ) : error ? (
          <div className="space-y-4">
            <StatusText tone="danger" label={error} />
            {onBack && (
              <button
                type="button"
                onClick={onBack}
                className="w-full py-2.5 text-sm font-medium border border-slate-300 rounded-lg"
              >
                Go Home
              </button>
            )}
          </div>
        ) : ticket && station ? (
          <div className="space-y-5">
            {isCalled && alertBanner && (
              <div
                role="alert"
                className="p-3.5 rounded-xl bg-emerald-100 border border-emerald-300 text-emerald-950 text-left flex items-start gap-3 anim-view-enter"
              >
                <span className="w-8 h-8 rounded-full bg-emerald-600 text-white flex items-center justify-center shrink-0 mt-0.5">
                  <i className="fa-solid fa-bell text-sm" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <div className="text-sm font-bold leading-tight">It&apos;s your turn!</div>
                  <div className="text-xs text-emerald-900 mt-0.5 leading-snug">
                    Please proceed to <span className="font-semibold">{station.name}</span> now.
                  </div>
                </div>
              </div>
            )}

            <div>
              <div className="text-xs uppercase tracking-widest text-slate-500">Queue Ticket</div>
              <h1 className="text-xl font-semibold text-slate-900 mt-1">{station.name}</h1>
            </div>

            <div
              data-testid="ticket-number-card"
              data-status={ticket.status}
              className={`py-8 px-4 rounded-xl transition-all duration-300 ${
                isCalled
                  ? 'bg-emerald-600 text-white shadow-lg shadow-emerald-600/30 ring-4 ring-emerald-200 anim-pop'
                  : isCompleted
                    ? 'bg-slate-200 text-slate-600'
                    : 'bg-slate-950 text-white'
              }`}
            >
              <div
                className={`text-xs uppercase tracking-widest font-semibold flex items-center justify-center gap-2 ${
                  isCalled ? 'text-emerald-100' : isCompleted ? 'text-slate-500' : 'text-blue-300'
                }`}
              >
                {isCalled && <span className="w-2 h-2 rounded-full bg-white animate-pulse" aria-hidden="true" />}
                {isCalled ? 'Now Calling Your Number' : isCompleted ? 'Served' : 'Your Number'}
              </div>
              <div className="text-5xl font-mono font-bold mt-2 tabular-nums">{ticket.code}</div>
              <div
                className={`text-xs mt-3 ${
                  isCalled ? 'text-emerald-50 font-medium' : isCompleted ? 'text-slate-500' : 'text-slate-400'
                }`}
              >
                {isCalled
                  ? `Proceed to ${station.name} now`
                  : reused
                    ? 'Restored from your device'
                    : 'Saved to your device automatically'}
              </div>
            </div>

            <div className="flex items-center justify-between px-4 py-3 rounded-lg bg-slate-50 border border-slate-200 text-xs">
              <span className="text-slate-500">Now Serving</span>
              <span
                className={`font-mono font-semibold tabular-nums ${
                  isCalled ? 'text-emerald-700' : 'text-slate-900'
                }`}
              >
                {station.currentTicketCode || '—'}
              </span>
            </div>

            <div className="flex items-center justify-center gap-2 text-xs">
              <StatusText
                tone={isCalled ? 'success' : isCompleted ? 'neutral' : 'info'}
                label={
                  isCalled
                    ? `Please proceed to ${station.name}.`
                    : isCompleted
                      ? 'Completed'
                      : 'Waiting to be called'
                }
              />
            </div>

            {ticket.status === 'waiting' && notifPerm === 'default' && (
              <button
                type="button"
                onClick={requestPhoneAlert}
                className="w-full py-2.5 text-xs font-medium text-blue-800 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg inline-flex items-center justify-center gap-2"
              >
                <i className="fa-solid fa-bell" aria-hidden="true" />
                <span>Enable Call Notification & Chime</span>
              </button>
            )}

            {isCompleted && (
              <button
                type="button"
                onClick={() => {
                  prevStatusRef.current = null;
                  setAlertBanner(false);
                  localStorage.removeItem(storageKey);
                  void issueOrRestore(false);
                }}
                className="w-full py-2.5 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
              >
                Get New Queue Number
              </button>
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
}
