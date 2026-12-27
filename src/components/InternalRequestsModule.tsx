import { useCallback, useEffect, useRef, useState } from 'react';
import { apiRequest, readFileAsDataUrl } from '../api.ts';
import type {
  EffectivePermissions,
  InternalRequest,
  InternalRequestCategory,
  InternalRequestPriority,
  InternalRequestStatus,
  NavigationFocus,
  PaginatedResult,
  UserPublic,
} from '../types.ts';
import {
  formatServerDateTime,
  getRequestCategoryLabel,
  REQUEST_CATEGORIES,
  REQUEST_PRIORITIES,
} from '../utils/officeLogic.ts';
import { SearchableSelect } from './SearchableSelect.tsx';
import {
  FieldFeedback,
  InlineAlert,
  Modal,
  PaginationBar,
  StatusText,
  Tooltip,
  triggerPulseElement,
} from './UiPrimitives.tsx';

function getRequestTheme(status: InternalRequestStatus) {
  switch (status) {
    case 'completed':
      return {
        label: 'Completed',
        tone: 'success' as const,
        card: 'bg-emerald-50/75 border-emerald-200 hover:border-emerald-300',
        dot: 'bg-emerald-600',
      };
    case 'in_progress':
      return {
        label: 'In Progress',
        tone: 'info' as const,
        card: 'bg-blue-50/80 border-blue-300 hover:border-blue-400',
        dot: 'bg-blue-600',
      };
    case 'cancelled':
      return {
        label: 'Cancelled',
        tone: 'neutral' as const,
        card: 'bg-slate-50 border-slate-200 opacity-80',
        dot: 'bg-slate-400',
      };
    default:
      return {
        label: 'Open',
        tone: 'warning' as const,
        card: 'bg-amber-50/75 border-amber-200 hover:border-amber-300',
        dot: 'bg-amber-500',
      };
  }
}

function getPriorityTone(priority: InternalRequestPriority): string {
  if (priority === 'critical') return 'text-red-700 font-semibold';
  if (priority === 'urgent') return 'text-amber-700 font-semibold';
  return 'text-slate-600';
}

export function InternalRequestsModule({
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
  const [box, setBox] = useState<'all' | 'inbox' | 'sent'>('all');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [reqPage, setReqPage] = useState<PaginatedResult<InternalRequest>>({
    items: [],
    total: 0,
    page: 1,
    limit: 15,
    totalPages: 1,
  });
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

  // Create request modal
  const [createOpen, setCreateOpen] = useState(false);
  const [rTitle, setRTitle] = useState('');
  const [rDesc, setRDesc] = useState('');
  const [rCategory, setRCategory] = useState<InternalRequestCategory>('documents');
  const [rPriority, setRPriority] = useState<InternalRequestPriority>('normal');
  const [rTargetId, setRTargetId] = useState('');
  const [rTagInChat, setRTagInChat] = useState(true);
  const [rChatChannel, setRChatChannel] = useState<'dm' | 'general'>('dm');
  const [rImages, setRImages] = useState<string[]>([]);
  const [rDragging, setRDragging] = useState(false);
  const [formError, setFormError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const imageInputRef = useRef<HTMLInputElement>(null);

  // Image lightbox viewer
  const [lightbox, setLightbox] = useState<{
    urls: string[];
    index: number;
    title: string;
  } | null>(null);

  // Tag existing request in chat modal
  const [tagModalReq, setTagModalReq] = useState<InternalRequest | null>(null);
  const [tagRecipientId, setTagRecipientId] = useState('');
  const [tagNote, setTagNote] = useState('');
  const [tagging, setTagging] = useState(false);

  // Complete request note modal
  const [completeModalReq, setCompleteModalReq] = useState<InternalRequest | null>(null);
  const [resolutionDraft, setResolutionDraft] = useState('');

  const loadRequests = useCallback(async (silent = false) => {
    if (!pendingFocus && suppressPageLoadRef.current !== null && suppressPageLoadRef.current === page) {
      suppressPageLoadRef.current = null;
      return;
    }
    const seq = ++fetchSeqRef.current;
    if (!silent && !hasLoadedRef.current) setLoading(true);
    try {
      const qs = new URLSearchParams({
        box,
        search,
        status: statusFilter,
        category: categoryFilter,
        page: String(page),
        limit: '15',
      });
      if (pendingFocus) {
        qs.set('focusId', pendingFocus.id);
      }
      const res = await apiRequest<PaginatedResult<InternalRequest> & { focusFound?: boolean }>(
        `/api/requests?${qs.toString()}`,
      );
      if (seq !== fetchSeqRef.current) return;
      setReqPage(res);
      hasLoadedRef.current = true;
      if (pendingFocus) {
        const target = pendingFocus;
        setPendingFocus(null);
        if (res.page !== page) {
          suppressPageLoadRef.current = res.page;
          setPage(res.page);
        }
        if (res.focusFound === false) {
          onNotifyToast('info', 'That internal request is no longer available.');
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
  }, [box, search, statusFilter, categoryFilter, page, pendingFocus, onNotifyToast]);

  useEffect(() => {
    void loadRequests(hasLoadedRef.current);
  }, [loadRequests, refreshSignal]);

  useEffect(() => {
    if (!focusTarget || focusTarget.nonce === lastHandledNonceRef.current) return;
    lastHandledNonceRef.current = focusTarget.nonce;

    if (focusTarget.id) {
      setBox('all');
      setSearch('');
      setStatusFilter('all');
      setCategoryFilter('all');
      setPendingFocus({ id: focusTarget.id, nonce: focusTarget.nonce });
    } else {
      if (focusTarget.subTab === 'all' || focusTarget.subTab === 'inbox' || focusTarget.subTab === 'sent') {
        setBox(focusTarget.subTab);
        setPage(1);
      }
      if (focusTarget.filter) {
        setStatusFilter(focusTarget.filter);
        setPage(1);
      }
      onFocusConsumedRef.current?.(focusTarget.nonce);
    }
  }, [focusTarget]);

  useEffect(() => {
    if (!readyHighlight || loading) return;
    const frame = requestAnimationFrame(() => {
      const el = document.querySelector(`[data-focus-id="${CSS.escape(readyHighlight.id)}"]`);
      if (el) {
        triggerPulseElement(el, 'card');
      } else {
        onNotifyToast('info', 'The referenced request could not be located on this page.');
      }
      onFocusConsumedRef.current?.(readyHighlight.nonce);
      setReadyHighlight(null);
    });
    return () => cancelAnimationFrame(frame);
  }, [readyHighlight, loading, reqPage.items, onNotifyToast]);

  async function handleAddImages(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    const remaining = 5 - rImages.length;
    if (remaining <= 0) {
      setFormError('You can attach up to 5 images per internal request.');
      return;
    }
    const added: string[] = [];
    for (const file of Array.from(fileList).slice(0, remaining)) {
      if (!file.type.startsWith('image/')) {
        setFormError(`"${file.name}" is not a supported image file.`);
        continue;
      }
      if (file.size > 5 * 1024 * 1024) {
        setFormError(`"${file.name}" exceeds the 5 MB image size limit.`);
        continue;
      }
      const dataUrl = await readFileAsDataUrl(file);
      added.push(dataUrl);
    }
    if (added.length > 0) {
      setRImages((prev) => [...prev, ...added].slice(0, 5));
      setFormError('');
    }
    if (imageInputRef.current) imageInputRef.current.value = '';
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setFormError('');
    if (!rTitle.trim()) {
      setFormError('Please enter a request title before sending.');
      return;
    }
    if (!rTargetId) {
      setFormError('Please select a colleague to receive this request.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiRequest<{ request: InternalRequest }>('/api/requests', {
        method: 'POST',
        body: JSON.stringify({
          title: rTitle.trim(),
          description: rDesc.trim(),
          category: rCategory,
          priority: rPriority,
          targetUserId: rTargetId,
          tagInChat: rTagInChat,
          chatChannel: rChatChannel,
          images: rImages,
        }),
      });
      setReqPage((prev) => ({
        ...prev,
        total: prev.total + 1,
        items: [res.request, ...prev.items.filter((r) => r.id !== res.request.id)].slice(
          0,
          prev.limit,
        ),
      }));
      setCreateOpen(false);
      setRTitle('');
      setRDesc('');
      setRCategory('documents');
      setRPriority('normal');
      setRTargetId('');
      setRImages([]);
      setFormError('');
      onNotifyToast(
        'success',
        rTagInChat
          ? `Request ${res.request.referenceCode} sent and tagged in chat.`
          : `Request ${res.request.referenceCode} sent.`,
      );
    } catch (err) {
      const msg = (err as Error).message;
      setFormError(msg);
      onNotifyToast('error', msg);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleUpdateStatus(
    reqItem: InternalRequest,
    status: InternalRequestStatus,
    resolutionNote?: string,
  ) {
    try {
      const res = await apiRequest<{ request: InternalRequest }>(
        `/api/requests/${reqItem.id}/status`,
        {
          method: 'POST',
          body: JSON.stringify({ status, resolutionNote }),
        },
      );
      setReqPage((prev) => ({
        ...prev,
        items: prev.items.map((r) => (r.id === res.request.id ? res.request : r)),
      }));
      onNotifyToast('success', `${reqItem.referenceCode} marked as ${status.replace('_', ' ')}.`);
    } catch (err) {
      onNotifyToast('error', (err as Error).message);
    }
  }

  async function handleSendTagToChat(e: React.FormEvent) {
    e.preventDefault();
    if (!tagModalReq) return;
    setTagging(true);
    try {
      await apiRequest('/api/chat/messages', {
        method: 'POST',
        body: JSON.stringify({
          recipientId: tagRecipientId || undefined,
          content: tagNote.trim() || `Following up on ${tagModalReq.referenceCode}: ${tagModalReq.title}`,
          taggedRequestId: tagModalReq.id,
        }),
      });
      onNotifyToast(
        'success',
        `Tagged ${tagModalReq.referenceCode} in ${tagRecipientId ? 'direct message' : '#general'}.`,
      );
      setTagModalReq(null);
      setTagNote('');
      setTagRecipientId('');
    } catch (err) {
      onNotifyToast('error', (err as Error).message);
    } finally {
      setTagging(false);
    }
  }

  const colleagueOptions = allUsers
    .filter((u) => u.id !== currentUser.id)
    .map((u) => ({ value: u.id, label: u.fullName, sublabel: u.position }));

  const chatTargetOptions = [
    { value: '', label: '#general — Office-Wide Channel', sublabel: 'All staff members' },
    ...colleagueOptions,
  ];

  const categoryOptions = REQUEST_CATEGORIES.map((c) => ({ value: c.value, label: c.label }));
  const priorityOptions = REQUEST_PRIORITIES.map((p) => ({ value: p.value, label: p.label }));

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900 tracking-tight">
            Internal Requests
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Send requests for documents, records pull-outs, ICT equipment repairs, or office tasks and tag them straight into chat boxes.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setCreateOpen(true)}
          className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg whitespace-nowrap"
        >
          <i className="fa-solid fa-plus mr-1.5" aria-hidden="true" />
          New Internal Request
        </button>
      </div>

      {/* Box Tabs */}
      <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
        {[
          { id: 'all', label: 'All Office Requests' },
          { id: 'inbox', label: 'Assigned to Me' },
          { id: 'sent', label: 'Sent by Me' },
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => {
              setBox(tab.id as typeof box);
              setPage(1);
            }}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              box === tab.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {/* Filter Toolbar */}
        <div className="p-4 border-b border-slate-200 grid sm:grid-cols-2 lg:grid-cols-12 gap-3 items-end bg-slate-50/50">
          <div className="lg:col-span-5">
            <label htmlFor="req-search" className="block text-xs font-medium text-slate-600 mb-1">
              Search Title, Reference, or Staff
            </label>
            <input
              id="req-search"
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search requests..."
              className="w-full min-h-[40px] px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
            />
          </div>
          <div className="lg:col-span-4">
            <SearchableSelect
              label="Category"
              value={categoryFilter}
              onChange={(v) => {
                setCategoryFilter(v);
                setPage(1);
              }}
              options={[{ value: 'all', label: 'All Categories' }, ...categoryOptions]}
            />
          </div>
          <div className="lg:col-span-3">
            <SearchableSelect
              label="Status"
              value={statusFilter}
              onChange={(v) => {
                setStatusFilter(v);
                setPage(1);
              }}
              options={[
                { value: 'all', label: 'All Statuses' },
                { value: 'open', label: 'Open' },
                { value: 'in_progress', label: 'In Progress' },
                { value: 'completed', label: 'Completed' },
                { value: 'cancelled', label: 'Cancelled' },
              ]}
            />
          </div>
        </div>

        {/* Status Guide Legend */}
        <div className="px-4 py-2.5 border-b border-slate-200 bg-white flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs text-slate-600">
          <span className="font-medium text-slate-500">Status Guide:</span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-amber-500" aria-hidden="true" />
            Open
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-blue-600" aria-hidden="true" />
            In Progress
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-600" aria-hidden="true" />
            Completed
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-slate-400" aria-hidden="true" />
            Cancelled
          </span>
        </div>

        {loading ? (
          <div className="p-6 space-y-3">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-24 bg-slate-100 rounded-xl animate-pulse" />
            ))}
          </div>
        ) : (
          <div className="p-4 space-y-3 bg-slate-50/40">
            {reqPage.items.map((item) => {
              const theme = getRequestTheme(item.status);
              const canManage =
                permissions.isSuperAdmin ||
                item.requesterId === currentUser.id ||
                item.targetUserId === currentUser.id;
              return (
                <div
                  key={item.id}
                  data-focus-id={item.id}
                  className={`p-4 sm:p-5 rounded-xl border transition-colors duration-200 ${theme.card}`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span
                          className={`w-2.5 h-2.5 rounded-full shrink-0 ${theme.dot} ${
                            item.status === 'in_progress' ? 'animate-pulse' : ''
                          }`}
                          aria-hidden="true"
                        />
                        <span className="text-xs font-mono font-semibold text-slate-600 tabular-nums">
                          {item.referenceCode}
                        </span>
                        <span aria-hidden="true" className="text-slate-300">·</span>
                        <span className="text-xs text-slate-600">
                          {getRequestCategoryLabel(item.category)}
                        </span>
                        <span aria-hidden="true" className="text-slate-300">·</span>
                        <span className={`text-xs capitalize ${getPriorityTone(item.priority)}`}>
                          {item.priority} Priority
                        </span>
                      </div>
                      <h3 className="text-base font-semibold text-slate-900">{item.title}</h3>
                      {item.description && (
                        <p className="text-sm text-slate-700 leading-relaxed max-w-3xl">
                          {item.description}
                        </p>
                      )}
                      <div className="text-xs text-slate-600 pt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                        <span>
                          From <span className="font-medium text-slate-900">{item.requesterName}</span>
                        </span>
                        <i className="fa-solid fa-arrow-right text-[10px] text-slate-400" aria-hidden="true" />
                        <span>
                          To <span className="font-medium text-slate-900">{item.targetUserName}</span>
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums text-slate-500">
                          {formatServerDateTime(item.createdAt)}
                        </span>
                      </div>
                      {item.imageUrls && item.imageUrls.length > 0 && (
                        <div className="pt-2 flex flex-wrap gap-2">
                          {item.imageUrls.map((url, idx) => (
                            <Tooltip key={`${item.id}-img-${idx}`} content="Click to preview image">
                              <button
                                type="button"
                                onClick={() =>
                                  setLightbox({
                                    urls: item.imageUrls || [],
                                    index: idx,
                                    title: `${item.referenceCode} — ${item.title}`,
                                  })
                                }
                                className="group relative w-16 h-16 rounded-lg overflow-hidden border border-slate-200 bg-white hover:border-blue-500 transition-colors shrink-0"
                              >
                                <img
                                  src={url}
                                  alt={`Attachment ${idx + 1} for ${item.referenceCode}`}
                                  className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                                />
                              </button>
                            </Tooltip>
                          ))}
                        </div>
                      )}
                      {item.resolutionNote && (
                        <div className="mt-2 px-3 py-2 rounded-lg bg-white/80 border border-slate-200/80 text-xs text-slate-700">
                          <span className="font-semibold text-slate-900">Note:</span> {item.resolutionNote}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-col items-end gap-2 shrink-0">
                      <StatusText tone={theme.tone} label={theme.label} />
                      <div className="flex flex-wrap items-center justify-end gap-1.5 pt-1">
                        <button
                          type="button"
                          onClick={() => {
                            setTagModalReq(item);
                            setTagRecipientId(
                              item.targetUserId === currentUser.id ? item.requesterId : item.targetUserId,
                            );
                            setTagNote('');
                          }}
                          className="px-2.5 py-1.5 text-xs font-medium text-blue-700 bg-white border border-blue-200 hover:bg-blue-50 rounded-md whitespace-nowrap"
                        >
                          <i className="fa-solid fa-tag mr-1" aria-hidden="true" />
                          Tag in Chat
                        </button>

                        {canManage && item.status === 'open' && (
                          <button
                            type="button"
                            onClick={() => void handleUpdateStatus(item, 'in_progress')}
                            className="px-2.5 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md whitespace-nowrap"
                          >
                            Start Work
                          </button>
                        )}
                        {canManage && (item.status === 'open' || item.status === 'in_progress') && (
                          <button
                            type="button"
                            onClick={() => {
                              setCompleteModalReq(item);
                              setResolutionDraft(item.resolutionNote || '');
                            }}
                            className="px-2.5 py-1.5 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-md whitespace-nowrap"
                          >
                            Complete
                          </button>
                        )}
                        {canManage && (item.status === 'open' || item.status === 'in_progress') && (
                          <button
                            type="button"
                            onClick={() => void handleUpdateStatus(item, 'cancelled')}
                            className="px-2.5 py-1.5 text-xs font-medium text-slate-600 bg-white border border-slate-300 hover:text-red-700 hover:border-red-300 rounded-md whitespace-nowrap"
                          >
                            Cancel
                          </button>
                        )}
                        {canManage && (item.status === 'completed' || item.status === 'cancelled') && (
                          <button
                            type="button"
                            onClick={() => void handleUpdateStatus(item, 'open')}
                            className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md whitespace-nowrap"
                          >
                            Reopen
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
            {reqPage.items.length === 0 && (
              <div className="p-10 text-center text-sm text-slate-500 bg-white rounded-xl border border-slate-200">
                No internal requests match your current filter.
              </div>
            )}
          </div>
        )}

        <PaginationBar
          page={reqPage.page}
          totalPages={reqPage.totalPages}
          total={reqPage.total}
          limit={reqPage.limit}
          onPageChange={setPage}
        />
      </div>

      {/* Create Request Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="New Internal Office Request"
        subtitle="Send a document, records pull-out, ICT repair, or general task to a colleague."
      >
        <form noValidate onSubmit={handleCreate} className="space-y-4">
          {formError && (
            <InlineAlert tone="error" message={formError} onDismiss={() => setFormError('')} />
          )}
          <div>
            <label htmlFor="req-title" className="block text-xs font-medium text-slate-700 mb-1">
              Request Title *
            </label>
            <input
              id="req-title"
              type="text"
              value={rTitle}
              onChange={(e) => {
                setRTitle(e.target.value);
                if (formError) setFormError('');
              }}
              placeholder="e.g. Repair projector HDMI port in Conference Room B"
              className={`w-full px-3 py-2 text-sm border rounded-lg ${
                formError && !rTitle.trim() ? 'border-red-400 bg-red-50/40' : 'border-slate-300'
              }`}
            />
            {formError && !rTitle.trim() && (
              <FieldFeedback tone="error" message="Request title is required." />
            )}
          </div>

          <div className="grid sm:grid-cols-2 gap-3">
            <SearchableSelect
              label="Category"
              options={categoryOptions}
              value={rCategory}
              onChange={(v) => setRCategory(v as InternalRequestCategory)}
            />
            <SearchableSelect
              label="Priority"
              options={priorityOptions}
              value={rPriority}
              onChange={(v) => setRPriority(v as InternalRequestPriority)}
            />
          </div>

          <div>
            <SearchableSelect
              label="Send Request To"
              options={colleagueOptions}
              value={rTargetId}
              onChange={(v) => {
                setRTargetId(v);
                if (formError) setFormError('');
              }}
              placeholder="Search employee..."
            />
            {formError && !rTargetId && (
              <FieldFeedback tone="error" message="Choose a colleague to send this request to." />
            )}
          </div>

          <div>
            <label htmlFor="req-desc" className="block text-xs font-medium text-slate-700 mb-1">
              Details & Instructions
            </label>
            <textarea
              id="req-desc"
              rows={3}
              value={rDesc}
              onChange={(e) => setRDesc(e.target.value)}
              placeholder="Include file references, room numbers, equipment tags, or deadlines..."
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>

          {/* Optional Image Attachments */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-medium text-slate-700">
                Attach Images <span className="text-slate-400 font-normal">(optional, up to 5)</span>
              </label>
              {rImages.length > 0 && (
                <span className="text-[11px] font-mono text-slate-500">{rImages.length} / 5</span>
              )}
            </div>
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setRDragging(true);
              }}
              onDragLeave={() => setRDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setRDragging(false);
                void handleAddImages(e.dataTransfer.files);
              }}
              onClick={() => imageInputRef.current?.click()}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  imageInputRef.current?.click();
                }
              }}
              className={`border-2 border-dashed rounded-xl px-4 py-3.5 text-center cursor-pointer transition-colors ${
                rDragging
                  ? 'border-blue-600 bg-blue-50/60'
                  : 'border-slate-300 bg-slate-50/60 hover:border-blue-500 hover:bg-blue-50/30'
              }`}
            >
              <input
                ref={imageInputRef}
                type="file"
                accept="image/*"
                multiple
                className="sr-only"
                onChange={(e) => void handleAddImages(e.target.files)}
              />
              <div className="flex items-center justify-center gap-2 text-xs text-slate-600">
                <i className="fa-regular fa-images text-slate-400 text-sm" aria-hidden="true" />
                <span>Drop screenshots or photos here, or click to browse</span>
              </div>
            </div>

            {rImages.length > 0 && (
              <div className="flex flex-wrap gap-2.5 pt-1">
                {rImages.map((imgUrl, idx) => (
                  <div
                    key={`preview-${idx}`}
                    className="relative w-16 h-16 rounded-lg overflow-hidden border border-slate-200 bg-white group"
                  >
                    <img
                      src={imgUrl}
                      alt={`Selected attachment ${idx + 1}`}
                      className="w-full h-full object-cover"
                    />
                    <Tooltip content="Remove image">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setRImages((prev) => prev.filter((_, i) => i !== idx));
                        }}
                        aria-label={`Remove image ${idx + 1}`}
                        className="absolute top-1 right-1 w-5 h-5 rounded-full bg-slate-900/80 text-white text-[10px] flex items-center justify-center hover:bg-red-600"
                      >
                        <i className="fa-solid fa-xmark" aria-hidden="true" />
                      </button>
                    </Tooltip>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-2.5">
            <label className="flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer">
              <input
                type="checkbox"
                checked={rTagInChat}
                onChange={(e) => setRTagInChat(e.target.checked)}
              />
              <span>Automatically tag this request in chat</span>
            </label>
            {rTagInChat && (
              <div className="pl-5 flex flex-wrap gap-4 text-xs text-slate-700">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="radio"
                    name="chat-channel"
                    checked={rChatChannel === 'dm'}
                    onChange={() => setRChatChannel('dm')}
                  />
                  Direct Message with assignee
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="radio"
                    name="chat-channel"
                    checked={rChatChannel === 'general'}
                    onChange={() => setRChatChannel('general')}
                  />
                  #general office channel
                </label>
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-60"
            >
              {submitting ? 'Sending...' : 'Send Request'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Tag Existing Request in Chat Modal */}
      <Modal
        open={Boolean(tagModalReq)}
        onClose={() => setTagModalReq(null)}
        title={tagModalReq ? `Tag ${tagModalReq.referenceCode} in Chat` : 'Tag Request'}
        subtitle={tagModalReq?.title}
        maxWidthClass="max-w-md"
      >
        {tagModalReq && (
          <form noValidate onSubmit={handleSendTagToChat} className="space-y-4">
            <SearchableSelect
              label="Send To Chat Box"
              options={chatTargetOptions}
              value={tagRecipientId}
              onChange={setTagRecipientId}
            />
            <div>
              <label htmlFor="tag-note" className="block text-xs font-medium text-slate-700 mb-1">
                Message (optional)
              </label>
              <input
                id="tag-note"
                type="text"
                value={tagNote}
                onChange={(e) => setTagNote(e.target.value)}
                placeholder={`Following up on ${tagModalReq.referenceCode}...`}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setTagModalReq(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={tagging}
                className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-60"
              >
                {tagging ? 'Sending...' : 'Post Tagged Request'}
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Complete Request Resolution Note Modal */}
      <Modal
        open={Boolean(completeModalReq)}
        onClose={() => setCompleteModalReq(null)}
        title={completeModalReq ? `Complete ${completeModalReq.referenceCode}` : 'Complete Request'}
        subtitle={completeModalReq?.title}
        maxWidthClass="max-w-md"
      >
        {completeModalReq && (
          <form
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              const target = completeModalReq;
              setCompleteModalReq(null);
              void handleUpdateStatus(target, 'completed', resolutionDraft.trim());
            }}
            className="space-y-4"
          >
            <div>
              <label htmlFor="res-note" className="block text-xs font-medium text-slate-700 mb-1">
                Resolution / Delivery Note
              </label>
              <textarea
                id="res-note"
                rows={3}
                value={resolutionDraft}
                onChange={(e) => setResolutionDraft(e.target.value)}
                placeholder="e.g. Delivered signed document, replaced cable, pulled folder..."
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setCompleteModalReq(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg"
              >
                Mark Completed
              </button>
            </div>
          </form>
        )}
      </Modal>
      {/* Image Lightbox Modal */}
      <Modal
        open={Boolean(lightbox)}
        onClose={() => setLightbox(null)}
        title={lightbox?.title || 'Attached Image'}
        subtitle={
          lightbox ? `Image ${lightbox.index + 1} of ${lightbox.urls.length}` : undefined
        }
        maxWidthClass="max-w-3xl"
      >
        {lightbox && (
          <div className="space-y-4">
            <div className="bg-slate-950 rounded-xl overflow-hidden flex items-center justify-center max-h-[68vh]">
              <img
                src={lightbox.urls[lightbox.index]}
                alt={`Attachment ${lightbox.index + 1}`}
                className="max-h-[68vh] w-auto object-contain"
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {lightbox.urls.length > 1 && (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        setLightbox((prev) =>
                          prev
                            ? {
                                ...prev,
                                index: (prev.index - 1 + prev.urls.length) % prev.urls.length,
                              }
                            : null,
                        )
                      }
                      className="px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50"
                    >
                      <i className="fa-solid fa-chevron-left mr-1.5" aria-hidden="true" />
                      Prev
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setLightbox((prev) =>
                          prev ? { ...prev, index: (prev.index + 1) % prev.urls.length } : null,
                        )
                      }
                      className="px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50"
                    >
                      Next
                      <i className="fa-solid fa-chevron-right ml-1.5" aria-hidden="true" />
                    </button>
                  </>
                )}
              </div>
              <a
                href={lightbox.urls[lightbox.index]}
                download
                className="px-3.5 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg inline-flex items-center gap-1.5"
              >
                <i className="fa-solid fa-download" aria-hidden="true" />
                Download Image
              </a>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
