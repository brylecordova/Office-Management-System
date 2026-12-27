import { useCallback, useEffect, useRef, useState } from 'react';
import { apiRequest, readFileAsDataUrl } from '../api.ts';
import type {
  AgencyRecord,
  CertificateTemplate,
  EffectivePermissions,
  NavigationFocus,
  PaginatedResult,
  UserPublic,
  WalkInTransaction,
} from '../types.ts';
import {
  DEFAULT_CERTIFICATE_FIELDS,
  ensureAllCertificateFields,
  formatDurationSeconds,
  formatServerDateTime,
  formatServerTimeOnly,
  NAME_SUFFIXES,
} from '../utils/officeLogic.ts';
import { CertificateModal, CertificateSheet } from './CertificateModal.tsx';
import { SearchableSelect } from './SearchableSelect.tsx';
import {
  FieldFeedback,
  Modal,
  PaginationBar,
  StatusText,
  triggerPulseElement,
} from './UiPrimitives.tsx';
import { VisitorKiosk } from './VisitorKiosk.tsx';

function LiveTimer({ startIso }: { startIso: string }) {
  const [elapsed, setElapsed] = useState(() =>
    Math.max(0, Math.round((Date.now() - Date.parse(startIso)) / 1000)),
  );
  useEffect(() => {
    const id = setInterval(() => {
      setElapsed(Math.max(0, Math.round((Date.now() - Date.parse(startIso)) / 1000)));
    }, 1000);
    return () => clearInterval(id);
  }, [startIso]);
  return (
    <span className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold text-blue-800 tabular-nums">
      <span className="w-2 h-2 rounded-full bg-blue-600 animate-pulse" aria-hidden="true" />
      {formatDurationSeconds(elapsed)}
    </span>
  );
}

function getWalkInTheme(status: string) {
  switch (status) {
    case 'completed':
      return {
        label: 'Completed',
        tone: 'success' as const,
        card: 'bg-emerald-50/75 border-emerald-200 hover:border-emerald-300',
        entry: 'bg-emerald-50/90 border-emerald-200',
        row: 'bg-emerald-50/60 hover:bg-emerald-50',
        dot: 'bg-emerald-600',
      };
    case 'in_progress':
      return {
        label: 'In Progress',
        tone: 'info' as const,
        card: 'bg-blue-50/85 border-blue-300 hover:border-blue-400',
        entry: 'bg-blue-100/55 border-blue-300',
        row: 'bg-blue-50/70 hover:bg-blue-50',
        dot: 'bg-blue-600',
      };
    case 'accepted':
      return {
        label: 'Accepted — Ready',
        tone: 'info' as const,
        card: 'bg-sky-50/75 border-sky-200 hover:border-sky-300',
        entry: 'bg-sky-50/95 border-sky-200',
        row: 'bg-sky-50/60 hover:bg-sky-50',
        dot: 'bg-sky-600',
      };
    case 'notified':
      return {
        label: 'Notified',
        tone: 'warning' as const,
        card: 'bg-amber-50/90 border-amber-300 hover:border-amber-400',
        entry: 'bg-amber-100/50 border-amber-300',
        row: 'bg-amber-50/70 hover:bg-amber-50',
        dot: 'bg-amber-500',
      };
    default:
      return {
        label: 'Waiting',
        tone: 'warning' as const,
        card: 'bg-amber-50/60 border-amber-200 hover:border-amber-300',
        entry: 'bg-white/85 border-amber-200',
        row: 'bg-amber-50/40 hover:bg-amber-50/80',
        dot: 'bg-amber-500',
      };
  }
}

export function WalkInModule({
  currentUser,
  permissions,
  allUsers,
  refreshSignal,
  focusTarget,
  onFocusConsumed,
  onNotifyToast,
}: {
  currentUser: UserPublic;
  permissions: EffectivePermissions;
  allUsers: UserPublic[];
  refreshSignal: number;
  focusTarget?: NavigationFocus | null;
  onFocusConsumed?: (nonce: number) => void;
  onNotifyToast: (tone: 'success' | 'error' | 'info', message: string) => void;
}) {
  const isWalkInAdmin = permissions.isSuperAdmin || permissions.modules.walkIn.isAdmin;
  const [subTab, setSubTab] = useState<'desk' | 'logs' | 'kiosk' | 'certificate'>('desk');
  const [targets, setTargets] = useState<UserPublic[]>([]);
  const [agencies, setAgencies] = useState<AgencyRecord[]>([]);
  const [txPage, setTxPage] = useState<PaginatedResult<WalkInTransaction>>({
    items: [],
    total: 0,
    page: 1,
    limit: 15,
    totalPages: 1,
  });
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [targetFilter, setTargetFilter] = useState('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [mineOnly, setMineOnly] = useState(false);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState('15');
  const [loading, setLoading] = useState(true);
  const [busyEntryKey, setBusyEntryKey] = useState<string | null>(null);
  const [pendingFocus, setPendingFocus] = useState<{ id: string; nonce: number } | null>(() =>
    focusTarget?.id ? { id: focusTarget.id, nonce: focusTarget.nonce } : null,
  );
  const [readyHighlight, setReadyHighlight] = useState<{ id: string; nonce: number } | null>(null);
  const hasLoadedRef = useRef(false);
  const lastHandledNonceRef = useRef<number | null>(focusTarget?.id ? focusTarget.nonce : null);
  const suppressPageLoadRef = useRef<number | null>(null);
  const fetchSeqRef = useRef(0);
  const onFocusConsumedRef = useRef(onFocusConsumed);
  onFocusConsumedRef.current = onFocusConsumed;

  // Registration Modal
  const [regOpen, setRegOpen] = useState(false);
  const [firstName, setFirstName] = useState('');
  const [middleName, setMiddleName] = useState('');
  const [lastName, setLastName] = useState('');
  const [suffix, setSuffix] = useState('');
  const [agency, setAgency] = useState('');
  const [agencyError, setAgencyError] = useState('');
  const [entries, setEntries] = useState([{ purpose: '', targetUserId: '' }]);

  // Certificate Template & Print
  const [template, setTemplate] = useState<CertificateTemplate | null>(null);
  const [selectedFieldId, setSelectedFieldId] = useState<string | null>(null);
  const [kioskBgUrl, setKioskBgUrl] = useState<string>('/src/assets/images/portal_banner_welcome_1798386244432.jpg');
  const [kioskBgInput, setKioskBgInput] = useState<string>('');
  const [printTx, setPrintTx] = useState<WalkInTransaction | null>(null);
  const [savingTpl, setSavingTpl] = useState(false);

  const loadTargetsAndTemplate = useCallback(async () => {
    const [tRes, cRes, sRes, aRes] = await Promise.all([
      apiRequest<{ targets: UserPublic[] }>('/api/walk-in/targets'),
      apiRequest<{ template: CertificateTemplate }>('/api/walk-in/certificate-template'),
      apiRequest<{ companySettings: { kioskBackgroundUrl?: string } }>('/api/settings'),
      apiRequest<{ agencies: AgencyRecord[] }>('/api/agencies'),
    ]);
    setTargets(tRes.targets);
    setTemplate({ ...cRes.template, fields: ensureAllCertificateFields(cRes.template.fields) });
    setAgencies(aRes.agencies || []);
    const bg = sRes.companySettings?.kioskBackgroundUrl || '';
    setKioskBgUrl(bg);
    setKioskBgInput(bg);
  }, []);

  const loadTransactions = useCallback(async (silent = false) => {
    if (!pendingFocus && suppressPageLoadRef.current !== null && suppressPageLoadRef.current === page) {
      suppressPageLoadRef.current = null;
      return;
    }
    const seq = ++fetchSeqRef.current;
    if (!silent && !hasLoadedRef.current) setLoading(true);
    try {
      const qs = new URLSearchParams({
        page: String(page),
        limit,
        search,
        status: statusFilter,
        targetUserId: targetFilter,
        dateFrom,
        dateTo,
        mineOnly: subTab === 'desk' && mineOnly ? 'true' : 'false',
      });
      if (pendingFocus) {
        qs.set('focusId', pendingFocus.id);
      }
      const res = await apiRequest<PaginatedResult<WalkInTransaction> & { focusFound?: boolean }>(
        `/api/walk-in/transactions?${qs.toString()}`,
      );
      if (seq !== fetchSeqRef.current) return;
      setTxPage(res);
      hasLoadedRef.current = true;
      if (pendingFocus) {
        const target = pendingFocus;
        setPendingFocus(null);
        if (res.page !== page) {
          suppressPageLoadRef.current = res.page;
          setPage(res.page);
        }
        if (res.focusFound === false) {
          onNotifyToast('info', 'That walk-in record is no longer available.');
          onFocusConsumedRef.current?.(target.nonce);
        } else {
          setReadyHighlight(target);
        }
      }
    } catch (err) {
      if (seq !== fetchSeqRef.current) return;
      if (!silent) onNotifyToast('error', (err as Error).message);
      if (pendingFocus) {
        onFocusConsumedRef.current?.(pendingFocus.nonce);
        setPendingFocus(null);
      }
    } finally {
      if (seq === fetchSeqRef.current) {
        setLoading(false);
      }
    }
  }, [page, limit, search, statusFilter, targetFilter, dateFrom, dateTo, mineOnly, subTab, pendingFocus, onNotifyToast]);

  useEffect(() => {
    void loadTargetsAndTemplate();
  }, [loadTargetsAndTemplate, refreshSignal]);

  useEffect(() => {
    void loadTransactions(hasLoadedRef.current);
  }, [loadTransactions, refreshSignal]);

  useEffect(() => {
    if (!focusTarget || focusTarget.nonce === lastHandledNonceRef.current) return;
    lastHandledNonceRef.current = focusTarget.nonce;

    const nextSubTab =
      focusTarget.subTab === 'logs'
        ? 'logs'
        : focusTarget.subTab === 'kiosk'
          ? 'kiosk'
          : focusTarget.subTab === 'certificate' && isWalkInAdmin
            ? 'certificate'
            : 'desk';

    if (focusTarget.id) {
      setSubTab(nextSubTab === 'logs' ? 'logs' : 'desk');
      setSearch('');
      setStatusFilter('all');
      setTargetFilter('all');
      setDateFrom('');
      setDateTo('');
      setMineOnly(false);
      setPendingFocus({ id: focusTarget.id, nonce: focusTarget.nonce });
    } else {
      setSubTab(nextSubTab);
      if (focusTarget.filter) {
        setStatusFilter(focusTarget.filter);
        setPage(1);
      }
      onFocusConsumedRef.current?.(focusTarget.nonce);
    }
  }, [focusTarget, isWalkInAdmin]);

  useEffect(() => {
    if (!readyHighlight || loading || (subTab !== 'desk' && subTab !== 'logs')) return;
    const frame = requestAnimationFrame(() => {
      const el = document.querySelector(`[data-focus-id="${CSS.escape(readyHighlight.id)}"]`);
      if (el) {
        triggerPulseElement(el, subTab === 'logs' ? 'row' : 'card');
      } else {
        onNotifyToast('info', 'The referenced walk-in record could not be located on this page.');
      }
      onFocusConsumedRef.current?.(readyHighlight.nonce);
      setReadyHighlight(null);
    });
    return () => cancelAnimationFrame(frame);
  }, [readyHighlight, loading, subTab, txPage.items, onNotifyToast]);

  async function handleRegister(e: React.FormEvent) {
    e.preventDefault();
    setAgencyError('');
    if (!firstName.trim() || !lastName.trim()) {
      onNotifyToast('error', 'First name and last name are required.');
      return;
    }
    if (!agency.trim()) {
      setAgencyError('Please select an agency or organization from the list.');
      onNotifyToast('error', 'Please select an agency or organization.');
      return;
    }
    try {
      const res = await apiRequest<{ transaction?: WalkInTransaction }>('/api/walk-in/transactions', {
        method: 'POST',
        body: JSON.stringify({ firstName, middleName, lastName, suffix, agency, entries }),
      });
      setRegOpen(false);
      setFirstName('');
      setMiddleName('');
      setLastName('');
      setSuffix('');
      setAgency('');
      setAgencyError('');
      setEntries([{ purpose: '', targetUserId: '' }]);
      onNotifyToast('success', 'Walk-in visitor registered.');
      if (res?.transaction && page === 1 && !search && statusFilter === 'all') {
        setTxPage((prev) => ({
          ...prev,
          total: prev.total + 1,
          items: [res.transaction!, ...prev.items.filter((t) => t.id !== res.transaction!.id)].slice(
            0,
            prev.limit,
          ),
        }));
      }
      setPage(1);
      void loadTransactions(true);
    } catch (err) {
      onNotifyToast('error', (err as Error).message);
    }
  }

  async function handleEntryAction(
    txId: string,
    entryId: string,
    action: 'notify' | 'accept' | 'start' | 'finish',
  ) {
    const actionKey = `${entryId}:${action}`;
    setBusyEntryKey(actionKey);
    try {
      const res = await apiRequest<{ transaction: WalkInTransaction }>(
        `/api/walk-in/transactions/${txId}/entries/${entryId}/action`,
        {
          method: 'POST',
          body: JSON.stringify({ action }),
        },
      );
      if (res?.transaction) {
        setTxPage((prev) => ({
          ...prev,
          items: prev.items.map((t) => (t.id === res.transaction.id ? res.transaction : t)),
        }));
      }
      const labels = {
        notify: 'Notification & voice alert sent to target person.',
        accept: 'Client accepted. Front desk has been notified.',
        start: 'Transaction timer started.',
        finish: 'Transaction completed and duration recorded.',
      };
      onNotifyToast('success', labels[action]);
    } catch (err) {
      onNotifyToast('error', (err as Error).message);
    } finally {
      setBusyEntryKey((curr) => (curr === actionKey ? null : curr));
    }
  }

  async function handleSaveTemplate(e: React.FormEvent) {
    e.preventDefault();
    if (!template) return;
    setSavingTpl(true);
    try {
      const res = await apiRequest<{ template: CertificateTemplate }>(
        '/api/walk-in/certificate-template',
        {
          method: 'PUT',
          body: JSON.stringify(template),
        },
      );
      setTemplate(res.template);
      onNotifyToast('success', 'Certificate template saved.');
    } catch (err) {
      onNotifyToast('error', (err as Error).message);
    } finally {
      setSavingTpl(false);
    }
  }

  async function handleLogoUpload(file: File | null) {
    if (!file || !template) return;
    const dataUrl = await readFileAsDataUrl(file);
    setTemplate({ ...template, logoUrl: dataUrl });
    try {
      const res = await apiRequest<{ template: CertificateTemplate }>(
        '/api/walk-in/certificate-template',
        {
          method: 'PUT',
          body: JSON.stringify({ ...template, logoDataUrl: dataUrl }),
        },
      );
      setTemplate(res.template);
      onNotifyToast('success', 'Certificate logo uploaded.');
    } catch (err) {
      onNotifyToast('error', (err as Error).message);
    }
  }

  async function handleKioskBgUpload(file: File | null) {
    if (!file) return;
    try {
      const dataUrl = await readFileAsDataUrl(file);
      const res = await apiRequest<{ companySettings: { kioskBackgroundUrl: string } }>(
        '/api/settings',
        {
          method: 'PUT',
          body: JSON.stringify({ kioskBackgroundDataUrl: dataUrl }),
        },
      );
      setKioskBgUrl(res.companySettings.kioskBackgroundUrl);
      setKioskBgInput(res.companySettings.kioskBackgroundUrl);
      onNotifyToast('success', 'Kiosk background updated.');
    } catch (err) {
      onNotifyToast('error', (err as Error).message);
    }
  }

  async function handleSaveKioskBgUrl() {
    try {
      const res = await apiRequest<{ companySettings: { kioskBackgroundUrl: string } }>(
        '/api/settings',
        {
          method: 'PUT',
          body: JSON.stringify({ kioskBackgroundUrl: kioskBgInput }),
        },
      );
      setKioskBgUrl(res.companySettings.kioskBackgroundUrl);
      onNotifyToast('success', 'Kiosk background saved.');
    } catch (err) {
      onNotifyToast('error', (err as Error).message);
    }
  }

  function handleFieldMove(fieldId: string, xPercent: number, yPercent: number) {
    setTemplate((prev) => {
      if (!prev) return prev;
      const fields = ensureAllCertificateFields(prev.fields).map((f) =>
        f.id === fieldId ? { ...f, xPercent, yPercent } : f,
      );
      return { ...prev, fields };
    });
  }

  async function handleSelectSignatory(userId: string) {
    try {
      const res = await apiRequest<{ template: CertificateTemplate }>(
        '/api/walk-in/certificate-template/signatory',
        {
          method: 'PUT',
          body: JSON.stringify({ signatoryUserId: userId }),
        },
      );
      setTemplate({ ...res.template, fields: ensureAllCertificateFields(res.template.fields) });
      onNotifyToast('success', `Certifying signatory set to ${res.template.signatoryName}.`);
    } catch (err) {
      onNotifyToast('error', (err as Error).message);
    }
  }

  const targetOptions = targets.map((t) => ({
    value: t.id,
    label: t.fullName,
    sublabel: t.position,
  }));

  const agencyOptions = agencies.map((a) => ({
    value: a.name,
    label: a.name,
    sublabel: a.acronym ? `${a.acronym}${a.description ? ` · ${a.description}` : ''}` : a.description || undefined,
  }));

  const staffOptions = allUsers.map((u) => ({
    value: u.id,
    label: u.fullName,
    sublabel: u.position,
  }));

  const sampleTx: WalkInTransaction = txPage.items[0] || {
    id: 'preview',
    referenceCode: 'WK-2026-0001',
    firstName: 'Sample',
    middleName: 'A.',
    lastName: 'Visitor',
    suffix: '',
    fullName: 'Sample A. Visitor',
    agency: 'Partner Agency Office',
    entries: [
      {
        id: 'e1',
        purpose: 'Official document submission',
        targetUserId: currentUser.id,
        targetUserName: currentUser.fullName,
        status: 'completed',
        notifiedAt: new Date().toISOString(),
        acceptedAt: new Date().toISOString(),
        timeStart: new Date(Date.now() - 900_000).toISOString(),
        timeEnd: new Date().toISOString(),
        durationSeconds: 900,
      },
    ],
    overallStatus: 'completed',
    registeredByUserId: currentUser.id,
    registeredByName: currentUser.fullName,
    source: 'front_desk',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900 tracking-tight">
            Walk-In Client Management
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Register visitors, notify officers with voice alerts, track durations, and issue certificates of appearance.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <a
            href="/?mode=kiosk"
            target="_blank"
            rel="noreferrer"
            className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg whitespace-nowrap"
          >
            <i className="fa-solid fa-tablet-screen-button mr-1.5" aria-hidden="true" />
            Launch Fullscreen Kiosk
          </a>
          <button
            type="button"
            onClick={() => setRegOpen(true)}
            className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg whitespace-nowrap"
          >
            <i className="fa-solid fa-plus mr-1.5" aria-hidden="true" />
            Register Visitor
          </button>
        </div>
      </div>

      {/* Sub-navigation tabs */}
      <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
        {[
          { id: 'desk', label: 'Active Queue & Desk' },
          { id: 'logs', label: 'Transaction Logs' },
          { id: 'kiosk', label: 'Visitor Kiosk Preview' },
          ...(isWalkInAdmin ? [{ id: 'certificate', label: 'Certificate Builder' }] : []),
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => {
              setSubTab(tab.id as typeof subTab);
              setPage(1);
            }}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              subTab === tab.id
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {(subTab === 'desk' || subTab === 'logs') && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          {/* Search & Filter Toolbar */}
          <div className="p-4 border-b border-slate-200 grid sm:grid-cols-2 lg:grid-cols-12 gap-3 items-end bg-slate-50/50">
            <div className="lg:col-span-4">
              <label htmlFor="wk-search" className="block text-xs font-medium text-slate-600 mb-1">
                Search Visitor, Agency, or Ref Code
              </label>
              <input
                id="wk-search"
                type="text"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="Search transactions..."
                className="w-full min-h-[40px] px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
              />
            </div>

            <div className="lg:col-span-2">
              <SearchableSelect
                label="Status"
                value={statusFilter}
                onChange={(v) => {
                  setStatusFilter(v);
                  setPage(1);
                }}
                options={[
                  { value: 'all', label: 'All Statuses' },
                  { value: 'pending', label: 'Pending' },
                  { value: 'notified', label: 'Notified' },
                  { value: 'accepted', label: 'Accepted' },
                  { value: 'in_progress', label: 'In Progress' },
                  { value: 'completed', label: 'Completed' },
                ]}
              />
            </div>

            <div className="lg:col-span-3">
              <SearchableSelect
                label="Target Person"
                value={targetFilter}
                onChange={(v) => {
                  setTargetFilter(v);
                  setPage(1);
                }}
                options={[{ value: 'all', label: 'All Staff' }, ...targetOptions]}
              />
            </div>

            <div className="lg:col-span-3 flex items-center gap-2">
              {subTab === 'desk' ? (
                <button
                  type="button"
                  onClick={() => {
                    setMineOnly((v) => !v);
                    setPage(1);
                  }}
                  className={`w-full min-h-[40px] px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                    mineOnly
                      ? 'bg-blue-50 border-blue-600 text-blue-800'
                      : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <i className="fa-solid fa-user-check mr-1.5" aria-hidden="true" />
                  {mineOnly ? 'Showing My Clients' : 'Filter: My Clients'}
                </button>
              ) : (
                <SearchableSelect
                  label="Rows per page"
                  value={limit}
                  onChange={(v) => {
                    setLimit(v);
                    setPage(1);
                  }}
                  options={[
                    { value: '10', label: '10 rows' },
                    { value: '15', label: '15 rows' },
                    { value: '25', label: '25 rows' },
                    { value: '50', label: '50 rows' },
                  ]}
                />
              )}
            </div>

            {subTab === 'logs' && (
              <div className="sm:col-span-2 lg:col-span-12 flex flex-wrap gap-3 pt-1">
                <div>
                  <label htmlFor="wk-from" className="block text-[11px] text-slate-500 mb-1">
                    Date From
                  </label>
                  <input
                    id="wk-from"
                    type="date"
                    value={dateFrom}
                    onChange={(e) => {
                      setDateFrom(e.target.value);
                      setPage(1);
                    }}
                    className="px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label htmlFor="wk-to" className="block text-[11px] text-slate-500 mb-1">
                    Date To
                  </label>
                  <input
                    id="wk-to"
                    type="date"
                    value={dateTo}
                    onChange={(e) => {
                      setDateTo(e.target.value);
                      setPage(1);
                    }}
                    className="px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                  />
                </div>
              </div>
            )}
          </div>

          {/* Compact Status Color Legend */}
          <div className="px-4 py-2.5 border-b border-slate-200 bg-white flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs text-slate-600">
            <span className="font-medium text-slate-500">Status Guide:</span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-amber-500" aria-hidden="true" />
              Waiting / Notified
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-sky-600" aria-hidden="true" />
              Accepted / Ready
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-blue-600" aria-hidden="true" />
              In Progress
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-600" aria-hidden="true" />
              Completed
            </span>
          </div>

          {loading ? (
            <div className="p-6 space-y-3">
              {[1, 2, 3].map((i) => (
                <div key={i} className="h-20 bg-slate-100 rounded-xl animate-pulse" />
              ))}
            </div>
          ) : subTab === 'desk' ? (
            <div className="p-4 space-y-3 bg-slate-50/40">
              {txPage.items.map((tx) => {
                const txTheme = getWalkInTheme(tx.overallStatus);
                return (
                  <div
                    key={tx.id}
                    data-focus-id={tx.id}
                    className={`p-4 sm:p-5 rounded-xl border transition-colors duration-200 ${txTheme.card}`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-4 mb-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2.5">
                          <span
                            className={`w-2.5 h-2.5 rounded-full shrink-0 ${txTheme.dot} ${
                              tx.overallStatus === 'in_progress' ? 'animate-pulse' : ''
                            }`}
                            aria-hidden="true"
                          />
                          <h3 className="text-base font-semibold text-slate-900">{tx.fullName}</h3>
                          <span className="text-xs font-mono text-slate-500 tabular-nums">
                            {tx.referenceCode}
                          </span>
                        </div>
                        <div className="text-xs text-slate-600 mt-1 pl-5">
                          {tx.agency} · Registered {formatServerDateTime(tx.createdAt)} · Via{' '}
                          {tx.source === 'kiosk' ? 'Self-Service Kiosk' : 'Front Desk'}
                        </div>
                      </div>
                      <div className="flex items-center gap-3">
                        <StatusText tone={txTheme.tone} label={txTheme.label} />
                        <button
                          type="button"
                          onClick={() => setPrintTx(tx)}
                          className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg whitespace-nowrap"
                        >
                          <i className="fa-solid fa-print mr-1.5" aria-hidden="true" />
                          Certificate
                        </button>
                      </div>
                    </div>

                    <div className="space-y-2 pl-0 sm:pl-5">
                      {tx.entries.map((entry, idx) => {
                        const eTheme = getWalkInTheme(entry.status);
                        const isBusy = busyEntryKey?.startsWith(`${entry.id}:`) || false;
                        return (
                          <div
                            key={entry.id}
                            className={`p-3.5 rounded-lg border flex flex-wrap items-center justify-between gap-3 transition-colors duration-200 ${eTheme.entry}`}
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-sm font-medium text-slate-900">
                                  {idx + 1}. {entry.purpose}
                                </span>
                                <span className="text-xs text-slate-500">— {entry.targetUserName}</span>
                              </div>
                              <div className="text-xs text-slate-600 mt-1 flex flex-wrap items-center gap-2">
                                <StatusText tone={eTheme.tone} label={eTheme.label} />
                                {entry.timeStart && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span className="font-mono tabular-nums">
                                      Start {formatServerTimeOnly(entry.timeStart)}
                                    </span>
                                  </>
                                )}
                                {entry.status === 'in_progress' && entry.timeStart && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <LiveTimer startIso={entry.timeStart} />
                                  </>
                                )}
                                {entry.status === 'completed' && entry.timeEnd && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span className="font-mono tabular-nums font-semibold text-emerald-800">
                                      End {formatServerTimeOnly(entry.timeEnd)} (
                                      {formatDurationSeconds(entry.durationSeconds)})
                                    </span>
                                  </>
                                )}
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-2">
                              {entry.status === 'pending' && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => handleEntryAction(tx.id, entry.id, 'notify')}
                                  className="px-3 py-1.5 text-xs font-medium text-white bg-amber-600 hover:bg-amber-700 rounded-md whitespace-nowrap disabled:opacity-60"
                                >
                                  <i
                                    className={`fa-solid ${
                                      busyEntryKey === `${entry.id}:notify` ? 'fa-spinner fa-spin' : 'fa-bell'
                                    } mr-1.5`}
                                    aria-hidden="true"
                                  />
                                  Send Alert
                                </button>
                              )}
                              {(entry.status === 'pending' || entry.status === 'notified') && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => handleEntryAction(tx.id, entry.id, 'accept')}
                                  className="px-3 py-1.5 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 rounded-md whitespace-nowrap disabled:opacity-60"
                                >
                                  {busyEntryKey === `${entry.id}:accept` && (
                                    <i className="fa-solid fa-spinner fa-spin mr-1.5" aria-hidden="true" />
                                  )}
                                  Accept Client
                                </button>
                              )}
                              {(entry.status === 'accepted' || entry.status === 'notified') && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => handleEntryAction(tx.id, entry.id, 'start')}
                                  className="px-3 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md whitespace-nowrap disabled:opacity-60"
                                >
                                  <i
                                    className={`fa-solid ${
                                      busyEntryKey === `${entry.id}:start`
                                        ? 'fa-spinner fa-spin'
                                        : 'fa-play text-[10px]'
                                    } mr-1.5`}
                                    aria-hidden="true"
                                  />
                                  Start Transaction
                                </button>
                              )}
                              {entry.status === 'in_progress' && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => handleEntryAction(tx.id, entry.id, 'finish')}
                                  className="px-3 py-1.5 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-md whitespace-nowrap disabled:opacity-60"
                                >
                                  <i
                                    className={`fa-solid ${
                                      busyEntryKey === `${entry.id}:finish`
                                        ? 'fa-spinner fa-spin'
                                        : 'fa-check'
                                    } mr-1.5`}
                                    aria-hidden="true"
                                  />
                                  Transaction Finished
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
              {txPage.items.length === 0 && (
                <div className="p-10 text-center text-sm text-slate-500 bg-white rounded-xl border border-slate-200">
                  No walk-in clients match the current filters.
                </div>
              )}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium text-slate-600">
                    <th className="px-4 py-3">Ref</th>
                    <th className="px-4 py-3">Client & Agency</th>
                    <th className="px-4 py-3">Purposes & Staff</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Server Timestamps</th>
                    <th className="px-4 py-3 text-right">Certificate</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/80">
                  {txPage.items.map((tx) => {
                    const totalSec = tx.entries.reduce((s, e) => s + (e.durationSeconds || 0), 0);
                    const txTheme = getWalkInTheme(tx.overallStatus);
                    return (
                      <tr
                        key={tx.id}
                        data-focus-id={tx.id}
                        className={`transition-colors duration-200 ${txTheme.row}`}
                      >
                        <td className="px-4 py-3 font-mono text-xs text-slate-700 whitespace-nowrap tabular-nums">
                          {tx.referenceCode}
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-medium text-slate-900">{tx.fullName}</div>
                          <div className="text-xs text-slate-600">{tx.agency}</div>
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-700 max-w-xs">
                          {tx.entries.map((e, i) => (
                            <div key={e.id} className="truncate">
                              {i + 1}. {e.purpose} — <span className="font-medium">{e.targetUserName}</span>
                            </div>
                          ))}
                        </td>
                        <td className="px-4 py-3">
                          <StatusText tone={txTheme.tone} label={txTheme.label} />
                        </td>
                        <td className="px-4 py-3 font-mono text-xs text-slate-700 tabular-nums whitespace-nowrap">
                          <div>In: {formatServerTimeOnly(tx.createdAt)}</div>
                          <div>Duration: {totalSec > 0 ? formatDurationSeconds(totalSec) : 'Active'}</div>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <button
                            type="button"
                            onClick={() => setPrintTx(tx)}
                            className="px-2.5 py-1.5 text-xs font-medium text-blue-700 bg-white/80 border border-slate-200 hover:bg-blue-50 rounded-md whitespace-nowrap"
                          >
                            <i className="fa-solid fa-print mr-1" aria-hidden="true" />
                            Print
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                  {txPage.items.length === 0 && (
                    <tr>
                      <td colSpan={6} className="px-4 py-10 text-center text-xs text-slate-500">
                        No transactions found.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}

          <PaginationBar
            page={txPage.page}
            totalPages={txPage.totalPages}
            total={txPage.total}
            limit={txPage.limit}
            onPageChange={setPage}
          />
        </div>
      )}

      {subTab === 'kiosk' && (
        <div className="space-y-4 anim-view-enter">
          {isWalkInAdmin && (
            <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-end gap-3">
              <div className="flex-1 min-w-[200px]">
                <label htmlFor="kiosk-bg-url" className="block text-xs font-medium text-slate-700 mb-1">
                  Kiosk Background Image URL (or upload file)
                </label>
                <input
                  id="kiosk-bg-url"
                  type="text"
                  value={kioskBgInput}
                  onChange={(e) => setKioskBgInput(e.target.value)}
                  placeholder="https://... or /src/assets/..."
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>
              <button
                type="button"
                onClick={handleSaveKioskBgUrl}
                className="px-3.5 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg whitespace-nowrap"
              >
                Apply URL
              </button>
              <label className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg cursor-pointer whitespace-nowrap">
                <i className="fa-solid fa-image mr-1.5" aria-hidden="true" />
                Upload Image
                <input
                  type="file"
                  accept="image/*"
                  className="sr-only"
                  onChange={(e) => handleKioskBgUpload(e.target.files?.[0] || null)}
                />
              </label>
            </div>
          )}
          <VisitorKiosk embedded overrideBackgroundUrl={kioskBgUrl} />
        </div>
      )}

      {subTab === 'certificate' && isWalkInAdmin && template && (
        <div className="grid xl:grid-cols-12 gap-6 items-start">
          <form
            noValidate
            onSubmit={handleSaveTemplate}
            className="xl:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-4"
          >
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Certificate of Appearance Builder
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Customize logo, text, higher official, certifying staff, and exact field placement.
              </p>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Certificate Logo Image
              </label>
              <input
                type="file"
                accept="image/*"
                onChange={(e) => handleLogoUpload(e.target.files?.[0] || null)}
                className="w-full text-xs text-slate-600 file:mr-3 file:py-2 file:px-3 file:rounded-md file:border-0 file:text-xs file:font-medium file:bg-slate-100 file:text-slate-700 hover:file:bg-slate-200"
              />
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Header Line 1</label>
                <input
                  type="text"
                  value={template.agencyHeaderLine1}
                  onChange={(e) => setTemplate({ ...template, agencyHeaderLine1: e.target.value })}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Header Line 2</label>
                <input
                  type="text"
                  value={template.agencyHeaderLine2}
                  onChange={(e) => setTemplate({ ...template, agencyHeaderLine2: e.target.value })}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Document Title</label>
              <input
                type="text"
                value={template.title}
                onChange={(e) => setTemplate({ ...template, title: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Subtitle</label>
              <input
                type="text"
                value={template.subtitle}
                onChange={(e) => setTemplate({ ...template, subtitle: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Footer Note</label>
              <input
                type="text"
                value={template.footerNote}
                onChange={(e) => setTemplate({ ...template, footerNote: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Body Statement</label>
              <textarea
                rows={3}
                value={template.bodyText}
                onChange={(e) => setTemplate({ ...template, bodyText: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Higher Official Name
                </label>
                <input
                  type="text"
                  value={template.officialName}
                  onChange={(e) => setTemplate({ ...template, officialName: e.target.value })}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Higher Official Title
                </label>
                <input
                  type="text"
                  value={template.officialTitle}
                  onChange={(e) => setTemplate({ ...template, officialTitle: e.target.value })}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <SearchableSelect
              label="Certifying Staff Signatory"
              options={staffOptions}
              value={template.signatoryUserId || ''}
              onChange={(userId) => {
                const chosen = allUsers.find((u) => u.id === userId);
                if (chosen) {
                  setTemplate({
                    ...template,
                    signatoryUserId: chosen.id,
                    signatoryName: chosen.fullName,
                    signatoryTitle: chosen.position,
                  });
                }
              }}
            />

            <div className="pt-3 border-t border-slate-200 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-semibold text-slate-900">
                  Element Positions (% from left / top)
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setTemplate({
                      ...template,
                      fields: DEFAULT_CERTIFICATE_FIELDS.map((f) => ({ ...f })),
                    })
                  }
                  className="text-[11px] font-medium text-blue-700 hover:underline"
                >
                  Reset Layout
                </button>
              </div>
              <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                {ensureAllCertificateFields(template.fields).map((field, idx) => (
                  <div
                    key={field.id}
                    onClick={() => setSelectedFieldId(field.id)}
                    className={`p-2.5 rounded-lg border grid grid-cols-12 gap-2 items-center text-xs cursor-pointer transition-colors ${
                      selectedFieldId === field.id
                        ? 'bg-blue-50 border-blue-500'
                        : 'bg-slate-50 border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    <label className="col-span-5 flex items-center gap-2 font-medium text-slate-700 truncate">
                      <input
                        type="checkbox"
                        checked={field.visible}
                        onChange={(e) => {
                          const next = ensureAllCertificateFields(template.fields);
                          next[idx] = { ...field, visible: e.target.checked };
                          setTemplate({ ...template, fields: next });
                        }}
                      />
                      <span className="truncate">{field.label}</span>
                    </label>
                    <div className="col-span-3 flex items-center gap-1">
                      <span className="text-[10px] text-slate-400">X</span>
                      <input
                        type="number"
                        min={4}
                        max={96}
                        value={field.xPercent}
                        onChange={(e) => {
                          const next = ensureAllCertificateFields(template.fields);
                          next[idx] = { ...field, xPercent: Number(e.target.value) };
                          setTemplate({ ...template, fields: next });
                        }}
                        className="w-full px-1.5 py-1 bg-white border border-slate-300 rounded font-mono text-[11px]"
                      />
                    </div>
                    <div className="col-span-2 flex items-center gap-1">
                      <span className="text-[10px] text-slate-400">Y</span>
                      <input
                        type="number"
                        min={4}
                        max={96}
                        value={field.yPercent}
                        onChange={(e) => {
                          const next = ensureAllCertificateFields(template.fields);
                          next[idx] = { ...field, yPercent: Number(e.target.value) };
                          setTemplate({ ...template, fields: next });
                        }}
                        className="w-full px-1.5 py-1 bg-white border border-slate-300 rounded font-mono text-[11px]"
                      />
                    </div>
                    <div className="col-span-2 flex items-center gap-1">
                      <span className="text-[10px] text-slate-400">{field.id === 'logo' ? 'sz' : 'px'}</span>
                      <input
                        type="number"
                        min={8}
                        max={48}
                        value={field.fontSize}
                        onChange={(e) => {
                          const next = ensureAllCertificateFields(template.fields);
                          next[idx] = { ...field, fontSize: Number(e.target.value) };
                          setTemplate({ ...template, fields: next });
                        }}
                        className="w-full px-1.5 py-1 bg-white border border-slate-300 rounded font-mono text-[11px]"
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <button
              type="submit"
              disabled={savingTpl}
              className="w-full min-h-[42px] px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-60"
            >
              {savingTpl ? 'Saving...' : 'Save Certificate Template'}
            </button>
          </form>

          <div className="xl:col-span-7 xl:sticky xl:top-20 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
              <span>
                <i className="fa-solid fa-up-down-left-right mr-1.5 text-blue-700" aria-hidden="true" />
                Drag any element directly inside the certificate to reposition it, then click Save Certificate Template.
              </span>
            </div>
            <CertificateSheet
              template={template}
              transaction={sampleTx}
              editable
              selectedFieldId={selectedFieldId}
              onSelectField={setSelectedFieldId}
              onFieldMove={handleFieldMove}
            />
          </div>
        </div>
      )}

      {/* Front Desk Registration Modal */}
      <Modal
        open={regOpen}
        onClose={() => setRegOpen(false)}
        title="Register Walk-In Client"
        subtitle="Add one or more purposes and assign authorized personnel."
      >
        <form noValidate onSubmit={handleRegister} className="space-y-4">
          <div className="grid sm:grid-cols-12 gap-3">
            <div className="sm:col-span-4">
              <label className="block text-xs font-medium text-slate-700 mb-1">First Name *</label>
              <input
                type="text"
                required
                value={firstName}
                onChange={(e) => setFirstName(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div className="sm:col-span-3">
              <label className="block text-xs font-medium text-slate-700 mb-1">Middle Name</label>
              <input
                type="text"
                value={middleName}
                onChange={(e) => setMiddleName(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div className="sm:col-span-3">
              <label className="block text-xs font-medium text-slate-700 mb-1">Last Name *</label>
              <input
                type="text"
                required
                value={lastName}
                onChange={(e) => setLastName(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div className="sm:col-span-2">
              <SearchableSelect
                label="Suffix"
                value={suffix}
                onChange={setSuffix}
                options={[{ value: '', label: 'None' }, ...NAME_SUFFIXES.map((s) => ({ value: s, label: s }))]}
              />
            </div>
          </div>

          <div>
            <SearchableSelect
              label="Agency / Company / Organization"
              required
              options={agencyOptions}
              value={agency}
              onChange={(val) => {
                setAgency(val);
                if (agencyError) setAgencyError('');
              }}
              placeholder={agencyOptions.length > 0 ? 'Search encoded agency or organization...' : 'No agencies encoded yet'}
            />
            {agencyError && <FieldFeedback tone="error" message={agencyError} />}
          </div>

          <div className="space-y-3 pt-2 border-t border-slate-200">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-800">Transactions</span>
              <button
                type="button"
                onClick={() => setEntries((prev) => [...prev, { purpose: '', targetUserId: '' }])}
                className="text-xs font-medium text-blue-700 hover:underline"
              >
                + Add Purpose
              </button>
            </div>
            {entries.map((row, idx) => (
              <div key={idx} className="grid sm:grid-cols-12 gap-2 items-end">
                <div className="sm:col-span-6">
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Purpose {idx + 1} *
                  </label>
                  <input
                    type="text"
                    required
                    value={row.purpose}
                    onChange={(e) =>
                      setEntries((prev) =>
                        prev.map((item, i) => (i === idx ? { ...item, purpose: e.target.value } : item)),
                      )
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div className={entries.length > 1 ? 'sm:col-span-5' : 'sm:col-span-6'}>
                  <SearchableSelect
                    label={`Target Person ${idx + 1}`}
                    required
                    value={row.targetUserId}
                    onChange={(val) =>
                      setEntries((prev) =>
                        prev.map((item, i) => (i === idx ? { ...item, targetUserId: val } : item)),
                      )
                    }
                    options={targetOptions}
                  />
                </div>
                {entries.length > 1 && (
                  <button
                    type="button"
                    aria-label={`Remove row ${idx + 1}`}
                    onClick={() => setEntries((prev) => prev.filter((_, i) => i !== idx))}
                    className="sm:col-span-1 min-h-[40px] border border-slate-300 rounded-lg text-slate-500 hover:text-red-600"
                  >
                    <i className="fa-solid fa-trash-can text-xs" aria-hidden="true" />
                  </button>
                )}
              </div>
            ))}
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
            <button
              type="button"
              onClick={() => setRegOpen(false)}
              className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
            >
              Register Visitor
            </button>
          </div>
        </form>
      </Modal>

      <CertificateModal
        open={Boolean(printTx)}
        onClose={() => setPrintTx(null)}
        template={template}
        transaction={printTx}
        allUsers={allUsers}
        isWalkInAdmin={isWalkInAdmin}
        onSelectSignatory={handleSelectSignatory}
      />
    </div>
  );
}
