import { useEffect, useMemo, useRef, useState } from 'react';
import { apiRequest } from '../api.ts';
import type {
  ChatMessage,
  ChatUnreadSummary,
  TaggedRequestRef,
  UserPublic,
} from '../types.ts';
import { buildDmChannelId, formatServerTimeOnly } from '../utils/officeLogic.ts';
import { isNativeApp } from '../utils/serverConfig.ts';
import { TaggedRequestCard, Tooltip, UserAvatar } from './UiPrimitives.tsx';

interface OpenChatWindow {
  channelId: string;
  recipientId: string; // '' for #general
  title: string;
  subtitle: string;
  avatarUrl?: string | null;
  minimized: boolean;
}

const MAX_WINDOWS = 3;

function ChatWindowBox({
  win,
  currentUser,
  incomingMessage,
  unreadCount,
  requestOptions,
  onMarkChannelRead,
  onOpenRequest,
  onToggleMinimize,
  onClose,
  onNotifyToast,
}: {
  win: OpenChatWindow;
  currentUser: UserPublic;
  incomingMessage: ChatMessage | null;
  unreadCount: number;
  requestOptions: TaggedRequestRef[];
  onMarkChannelRead: (channelId: string) => void;
  onOpenRequest?: (requestId: string) => void;
  onToggleMinimize: () => void;
  onClose: () => void;
  onNotifyToast: (tone: 'success' | 'error' | 'info', message: string) => void;
}) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [tagOpen, setTagOpen] = useState(false);
  const [selectedReq, setSelectedReq] = useState<TaggedRequestRef | null>(null);
  const [replyingTo, setReplyingTo] = useState<ChatMessage | null>(null);
  const [unreadCutoffAt, setUnreadCutoffAt] = useState<string | null>(null);
  const [firstUnreadMsgId, setFirstUnreadMsgId] = useState<string | null>(null);
  const [highlightedMsgId, setHighlightedMsgId] = useState<string | null>(null);

  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const msgRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const onMarkReadRef = useRef(onMarkChannelRead);
  onMarkReadRef.current = onMarkChannelRead;

  useEffect(() => {
    let active = true;
    setLoading(true);
    setReplyingTo(null);
    void apiRequest<{ messages: ChatMessage[]; lastReadAt?: string | null }>(
      `/api/chat/messages?channelId=${encodeURIComponent(win.channelId)}`,
    )
      .then((res) => {
        if (!active) return;
        const list = res.messages || [];
        const cursor = res.lastReadAt ?? null;
        const firstUnread = list.find(
          (m) => m.senderId !== currentUser.id && (!cursor || m.createdAt > cursor),
        );
        setUnreadCutoffAt(firstUnread ? cursor || '' : null);
        setFirstUnreadMsgId(firstUnread ? firstUnread.id : null);
        setMessages(list);
        if (!win.minimized) {
          onMarkReadRef.current(win.channelId);
        }
      })
      .catch((err) => {
        if (active) onNotifyToast('error', (err as Error).message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [win.channelId, currentUser.id, onNotifyToast]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!win.minimized && unreadCount > 0) {
      onMarkReadRef.current(win.channelId);
    }
  }, [win.minimized, unreadCount, win.channelId]);

  useEffect(() => {
    if (!incomingMessage || incomingMessage.channelId !== win.channelId) return;
    setMessages((prev) =>
      prev.some((m) => m.id === incomingMessage.id) ? prev : [...prev, incomingMessage],
    );
    if (!win.minimized && incomingMessage.senderId !== currentUser.id) {
      onMarkReadRef.current(win.channelId);
    }
  }, [incomingMessage, win.channelId, win.minimized, currentUser.id]);

  useEffect(() => {
    if (!win.minimized) {
      endRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages.length, win.minimized]);

  useEffect(() => {
    if (!highlightedMsgId) return;
    const t = setTimeout(() => setHighlightedMsgId(null), 1500);
    return () => clearTimeout(t);
  }, [highlightedMsgId]);

  function jumpToMessage(messageId: string) {
    const el = msgRefs.current.get(messageId);
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setHighlightedMsgId(messageId);
  }

  function startReply(msg: ChatMessage) {
    setReplyingTo(msg);
    requestAnimationFrame(() => inputRef.current?.focus());
  }

  async function handleSend(e: React.FormEvent) {
    e.preventDefault();
    const content = draft.trim();
    if ((!content && !selectedReq) || sending) return;
    setSending(true);
    try {
      const res = await apiRequest<{ message: ChatMessage }>('/api/chat/messages', {
        method: 'POST',
        body: JSON.stringify({
          content,
          recipientId: win.recipientId || undefined,
          taggedRequestId: selectedReq?.id || undefined,
          replyToMessageId: replyingTo?.id || undefined,
        }),
      });
      setMessages((prev) =>
        prev.some((m) => m.id === res.message.id) ? prev : [...prev, res.message],
      );
      setDraft('');
      setSelectedReq(null);
      setReplyingTo(null);
      setTagOpen(false);
    } catch (err) {
      onNotifyToast('error', (err as Error).message);
    } finally {
      setSending(false);
    }
  }

  const hasUnreadHighlight = win.minimized && unreadCount > 0;

  return (
    <div
      className={`pointer-events-auto w-72 sm:w-80 bg-white border border-b-0 rounded-t-xl shadow-2xl flex flex-col overflow-hidden anim-panel-enter ${
        hasUnreadHighlight ? 'border-blue-500 ring-2 ring-blue-300/60' : 'border-slate-300'
      }`}
    >
      {/* Chat Box Header */}
      <div
        className={`px-3 py-2.5 text-white flex items-center justify-between gap-2 transition-colors ${
          hasUnreadHighlight ? 'bg-blue-700' : 'bg-slate-900'
        }`}
      >
        <button
          type="button"
          onClick={onToggleMinimize}
          className="flex items-center gap-2 min-w-0 flex-1 text-left"
        >
          {win.recipientId ? (
            <UserAvatar
              name={win.title}
              avatarUrl={win.avatarUrl}
              sizeClass="w-7 h-7 text-xs"
              bgClass={hasUnreadHighlight ? 'bg-white text-blue-800' : 'bg-blue-600 text-white'}
            />
          ) : (
            <span
              className={`w-7 h-7 rounded-full text-xs font-semibold flex items-center justify-center shrink-0 ${
                hasUnreadHighlight ? 'bg-white text-blue-800' : 'bg-blue-600 text-white'
              }`}
            >
              <i className="fa-solid fa-hashtag text-[10px]" aria-hidden="true" />
            </span>
          )}
          <span className="min-w-0 flex-1">
            <span className="block text-xs font-semibold truncate">{win.title}</span>
            <span
              className={`block text-[10px] truncate ${
                hasUnreadHighlight ? 'text-blue-100 font-medium' : 'text-slate-300'
              }`}
            >
              {hasUnreadHighlight ? `${unreadCount} unread message${unreadCount === 1 ? '' : 's'}` : win.subtitle}
            </span>
          </span>
          {hasUnreadHighlight && (
            <span className="px-1.5 py-0.5 rounded-full bg-red-600 text-white text-[10px] font-mono font-bold tabular-nums shrink-0">
              {unreadCount > 99 ? '99+' : unreadCount}
            </span>
          )}
        </button>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={onToggleMinimize}
            aria-label={win.minimized ? `Expand chat with ${win.title}` : `Minimize chat with ${win.title}`}
            className="w-6 h-6 rounded hover:bg-black/20 text-slate-200 hover:text-white flex items-center justify-center text-xs"
          >
            <i
              className={`fa-solid ${win.minimized ? 'fa-chevron-up' : 'fa-minus'}`}
              aria-hidden="true"
            />
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label={`Close chat with ${win.title}`}
            className="w-6 h-6 rounded hover:bg-black/20 text-slate-200 hover:text-white flex items-center justify-center text-xs"
          >
            <i className="fa-solid fa-xmark" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Message Body */}
      {!win.minimized && (
        <>
          <div className="h-72 overflow-y-auto p-3 space-y-2.5 bg-slate-50">
            {loading ? (
              <div className="h-full flex items-center justify-center text-xs text-slate-400">
                Loading messages...
              </div>
            ) : messages.length === 0 ? (
              <div className="h-full flex items-center justify-center text-center text-xs text-slate-400 px-4">
                Start a conversation with {win.title}.
              </div>
            ) : (
              messages.map((msg) => {
                const mine = msg.senderId === currentUser.id;
                const showUnreadDivider = firstUnreadMsgId === msg.id;
                const isNewUnread =
                  !mine &&
                  unreadCutoffAt !== null &&
                  (unreadCutoffAt === '' || msg.createdAt > unreadCutoffAt);
                const isHighlighted = highlightedMsgId === msg.id;

                return (
                  <div key={msg.id}>
                    {showUnreadDivider && (
                      <div className="flex items-center gap-2 my-2" role="separator">
                        <div className="h-px flex-1 bg-blue-200" />
                        <span className="text-[10px] font-semibold text-blue-700 whitespace-nowrap">
                          Unread
                        </span>
                        <div className="h-px flex-1 bg-blue-200" />
                      </div>
                    )}
                    <div
                      ref={(el) => {
                        if (el) msgRefs.current.set(msg.id, el);
                        else msgRefs.current.delete(msg.id);
                      }}
                      className={`group flex flex-col ${mine ? 'items-end' : 'items-start'}`}
                    >
                      {!mine && (
                        <span className="text-[10px] text-slate-500 mb-0.5 px-1 flex items-center gap-1">
                          <span>{msg.senderName}</span>
                          {isNewUnread && (
                            <span className="text-blue-700 font-semibold">· New</span>
                          )}
                        </span>
                      )}
                      <div
                        className={`flex items-center gap-1.5 max-w-[92%] ${
                          mine ? 'flex-row-reverse' : 'flex-row'
                        }`}
                      >
                        <div
                          className={`min-w-0 px-3 py-2 rounded-2xl text-xs leading-relaxed break-words transition-shadow ${
                            mine
                              ? 'bg-blue-700 text-white rounded-br-sm'
                              : isNewUnread
                                ? 'bg-blue-50 border border-blue-200 text-slate-900 rounded-bl-sm'
                                : 'bg-white border border-slate-200 text-slate-800 rounded-bl-sm'
                          } ${isHighlighted ? 'ring-2 ring-blue-500 ring-offset-1' : ''}`}
                        >
                          {msg.replyTo && (
                            <button
                              type="button"
                              onClick={() => jumpToMessage(msg.replyTo!.id)}
                              className={`w-full text-left mb-1.5 px-2 py-1 rounded-md text-[10px] flex flex-col gap-0.5 transition-colors ${
                                mine
                                  ? 'bg-blue-800/70 hover:bg-blue-800 text-blue-50 border border-blue-500/40'
                                  : 'bg-slate-100 hover:bg-slate-200/70 text-slate-700 border border-slate-200'
                              }`}
                            >
                              <span
                                className={`font-semibold flex items-center gap-1 ${
                                  mine ? 'text-blue-100' : 'text-blue-700'
                                }`}
                              >
                                <i className="fa-solid fa-reply text-[9px]" aria-hidden="true" />
                                <span>
                                  {msg.replyTo.senderId === currentUser.id
                                    ? 'You'
                                    : msg.replyTo.senderName.split(' ')[0]}
                                </span>
                              </span>
                              <span
                                className={`truncate max-w-[180px] ${
                                  mine ? 'text-blue-100/90' : 'text-slate-600'
                                }`}
                              >
                                {msg.replyTo.content}
                              </span>
                            </button>
                          )}
                          <div>{msg.content}</div>
                          {msg.taggedRequest && (
                            <TaggedRequestCard
                              request={msg.taggedRequest}
                              isMine={mine}
                              onOpen={onOpenRequest}
                            />
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => startReply(msg)}
                          title="Reply"
                          aria-label={`Reply to ${mine ? 'your' : msg.senderName + "'s"} message`}
                          className="w-6 h-6 rounded-full border border-slate-200 bg-white text-slate-400 hover:text-blue-700 hover:border-blue-300 hover:bg-blue-50 flex items-center justify-center shrink-0 opacity-75 sm:opacity-45 sm:group-hover:opacity-100 focus-visible:opacity-100 transition-all"
                        >
                          <i className="fa-solid fa-reply text-[10px]" aria-hidden="true" />
                        </button>
                      </div>
                      <span className="text-[10px] font-mono text-slate-400 mt-0.5 px-1 tabular-nums">
                        {formatServerTimeOnly(msg.createdAt)}
                      </span>
                    </div>
                  </div>
                );
              })
            )}
            <div ref={endRef} />
          </div>

          <div className="relative bg-white border-t border-slate-200">
            {tagOpen && (
              <div className="absolute bottom-full left-1 right-1 mb-1 bg-white border border-slate-200 rounded-xl shadow-xl overflow-hidden max-h-44 overflow-y-auto z-20 anim-panel-enter">
                <div className="px-2.5 py-1.5 bg-slate-900 text-white text-[10px] font-semibold flex items-center justify-between">
                  <span>Tag Request</span>
                  <button
                    type="button"
                    onClick={() => setTagOpen(false)}
                    aria-label="Close tag picker"
                    className="text-slate-300 hover:text-white"
                  >
                    <i className="fa-solid fa-xmark" aria-hidden="true" />
                  </button>
                </div>
                <div className="divide-y divide-slate-100">
                  {requestOptions.map((r) => (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => {
                        setSelectedReq(r);
                        setTagOpen(false);
                      }}
                      className="w-full px-2.5 py-2 text-left hover:bg-blue-50 text-[11px]"
                    >
                      <div className="font-mono font-semibold text-blue-700">{r.referenceCode}</div>
                      <div className="text-slate-800 truncate">{r.title}</div>
                    </button>
                  ))}
                  {requestOptions.length === 0 && (
                    <div className="p-3 text-center text-[11px] text-slate-400">No requests yet.</div>
                  )}
                </div>
              </div>
            )}

            {replyingTo && (
              <div className="px-2.5 py-1.5 bg-slate-50 border-b border-blue-200 flex items-center justify-between gap-2 text-[10px]">
                <div className="min-w-0 flex items-center gap-1.5 text-slate-700">
                  <i className="fa-solid fa-reply text-blue-600 shrink-0" aria-hidden="true" />
                  <span className="truncate">
                    <span className="font-semibold text-slate-900">
                      {replyingTo.senderId === currentUser.id
                        ? 'Replying to you: '
                        : `Replying to ${replyingTo.senderName.split(' ')[0]}: `}
                    </span>
                    {replyingTo.content}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setReplyingTo(null)}
                  aria-label="Cancel reply"
                  className="text-slate-400 hover:text-slate-700 shrink-0"
                >
                  <i className="fa-solid fa-xmark" aria-hidden="true" />
                </button>
              </div>
            )}

            {selectedReq && (
              <div className="px-2 pt-2 flex items-center justify-between gap-1 text-[10px] bg-blue-50 border-b border-blue-100 pb-1.5">
                <span className="truncate font-medium text-blue-800">
                  <i className="fa-solid fa-tag mr-1" aria-hidden="true" />
                  {selectedReq.referenceCode}: {selectedReq.title}
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedReq(null)}
                  aria-label="Remove tagged request"
                  className="text-blue-600 hover:text-blue-900 shrink-0"
                >
                  <i className="fa-solid fa-xmark" aria-hidden="true" />
                </button>
              </div>
            )}

            <form noValidate onSubmit={handleSend} className="p-2 flex items-center gap-1.5">
              <Tooltip content="Tag a request" align="start">
                <button
                  type="button"
                  onClick={() => setTagOpen((v) => !v)}
                  aria-label="Tag internal request in chat"
                  className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 text-[11px] transition-colors ${
                    selectedReq || tagOpen
                      ? 'bg-blue-100 text-blue-700'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  <i className="fa-solid fa-tag" aria-hidden="true" />
                </button>
              </Tooltip>
              <input
                ref={inputRef}
                type="text"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder={replyingTo ? 'Write a reply...' : 'Write a message...'}
                aria-label={`Message ${win.title}`}
                className="flex-1 min-w-0 px-3 py-2 text-xs bg-slate-100 rounded-full focus:outline-none focus:bg-white focus:ring-1 focus:ring-blue-600"
              />
              <button
                type="submit"
                disabled={sending || (!draft.trim() && !selectedReq)}
                aria-label="Send message"
                className="w-8 h-8 rounded-full bg-blue-700 hover:bg-blue-800 text-white flex items-center justify-center shrink-0 disabled:opacity-40"
              >
                <i className="fa-solid fa-paper-plane text-[11px]" aria-hidden="true" />
              </button>
            </form>
          </div>
        </>
      )}
    </div>
  );
}

export function FloatingChatWidgets({
  currentUser,
  allUsers,
  incomingMessage,
  chatUnread,
  refreshSignal,
  onMarkChannelRead,
  onOpenRequest,
  onNotifyToast,
}: {
  currentUser: UserPublic;
  allUsers: UserPublic[];
  incomingMessage: ChatMessage | null;
  chatUnread: ChatUnreadSummary;
  refreshSignal?: number;
  onMarkChannelRead: (channelId: string) => void;
  onOpenRequest?: (requestId: string) => void;
  onNotifyToast: (tone: 'success' | 'error' | 'info', message: string) => void;
}) {
  const [windows, setWindows] = useState<OpenChatWindow[]>([]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [requestOptions, setRequestOptions] = useState<TaggedRequestRef[]>([]);

  useEffect(() => {
    void apiRequest<{ requests: TaggedRequestRef[] }>('/api/requests/options')
      .then((res) => setRequestOptions(res.requests || []))
      .catch(() => {});
  }, [refreshSignal]);

  const colleagues = useMemo(() => {
    return allUsers
      .filter((u) => u.id !== currentUser.id)
      .slice()
      .sort((a, b) => {
        const chA = buildDmChannelId(currentUser.id, a.id);
        const chB = buildDmChannelId(currentUser.id, b.id);
        const uA = chatUnread.unreadByChannel[chA] || 0;
        const uB = chatUnread.unreadByChannel[chB] || 0;
        if (uA !== uB) return uB - uA;
        const tA = chatUnread.latestByChannel[chA]?.createdAt || '';
        const tB = chatUnread.latestByChannel[chB]?.createdAt || '';
        if (tA !== tB) return tB.localeCompare(tA);
        return a.fullName.localeCompare(b.fullName);
      });
  }, [allUsers, currentUser.id, chatUnread]);

  const filteredColleagues = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return colleagues;
    return colleagues.filter(
      (u) =>
        u.fullName.toLowerCase().includes(q) ||
        u.position.toLowerCase().includes(q),
    );
  }, [colleagues, search]);

  const generalUnread = chatUnread.unreadByChannel.general || 0;
  const generalLatest = chatUnread.latestByChannel.general;
  const totalUnread = chatUnread.totalUnread || 0;

  function openChannel(
    recipientId: string,
    title: string,
    subtitle: string,
    avatarUrl?: string | null,
  ) {
    const channelId = recipientId ? buildDmChannelId(currentUser.id, recipientId) : 'general';
    onMarkChannelRead(channelId);
    setWindows((prev) => {
      const existing = prev.find((w) => w.channelId === channelId);
      if (existing) {
        return prev.map((w) =>
          w.channelId === channelId ? { ...w, minimized: false, avatarUrl } : w,
        );
      }
      const next: OpenChatWindow = {
        channelId,
        recipientId,
        title,
        subtitle,
        avatarUrl,
        minimized: false,
      };
      const trimmed = prev.length >= MAX_WINDOWS ? prev.slice(prev.length - (MAX_WINDOWS - 1)) : prev;
      return [...trimmed, next];
    });
    setPickerOpen(false);
    setSearch('');
  }

  return (
    <div
      className={`fixed right-4 z-40 flex items-end gap-3 pointer-events-none no-print ${
        isNativeApp() ? 'bottom-[calc(4.5rem+env(safe-area-inset-bottom))]' : 'bottom-0'
      }`}
    >
      {/* Side-by-side Floating Chat Boxes (max 3 on desktop, last 1 visible on very small phones) */}
      {windows.map((win, idx) => (
        <div
          key={win.channelId}
          className={idx < windows.length - 1 ? 'hidden md:flex' : 'flex'}
        >
          <ChatWindowBox
            win={win}
            currentUser={currentUser}
            incomingMessage={incomingMessage}
            unreadCount={chatUnread.unreadByChannel[win.channelId] || 0}
            requestOptions={requestOptions}
            onMarkChannelRead={onMarkChannelRead}
            onOpenRequest={onOpenRequest}
            onToggleMinimize={() => {
              const nextMin = !win.minimized;
              if (!nextMin) onMarkChannelRead(win.channelId);
              setWindows((prev) =>
                prev.map((w) =>
                  w.channelId === win.channelId ? { ...w, minimized: nextMin } : w,
                ),
              );
            }}
            onClose={() =>
              setWindows((prev) => prev.filter((w) => w.channelId !== win.channelId))
            }
            onNotifyToast={onNotifyToast}
          />
        </div>
      ))}

      {/* Launcher & Contact Picker Popover */}
      <div className="relative pointer-events-auto pb-3">
        {pickerOpen && (
          <div className="absolute bottom-14 right-0 w-76 max-w-[calc(100vw-2rem)] bg-white border border-slate-200 rounded-xl shadow-2xl overflow-hidden anim-panel-enter">
            <div className="px-3.5 py-2.5 bg-slate-900 text-white flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold">Start a Chat</span>
                {totalUnread > 0 && (
                  <span className="text-[10px] font-mono font-semibold text-blue-200 tabular-nums">
                    {totalUnread} unread
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => setPickerOpen(false)}
                aria-label="Close chat contact picker"
                className="text-slate-300 hover:text-white text-xs"
              >
                <i className="fa-solid fa-xmark" aria-hidden="true" />
              </button>
            </div>
            <div className="p-2 border-b border-slate-100">
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search colleagues..."
                aria-label="Search colleagues to chat"
                className="w-full px-3 py-1.5 text-xs bg-slate-100 rounded-lg focus:outline-none focus:bg-white focus:ring-1 focus:ring-blue-600"
              />
            </div>
            <div className="max-h-72 overflow-y-auto divide-y divide-slate-100">
              <button
                type="button"
                onClick={() => openChannel('', 'Office General', 'All staff channel')}
                className={`w-full px-3.5 py-2.5 text-left flex items-center gap-2.5 transition-colors ${
                  generalUnread > 0
                    ? 'bg-blue-50 hover:bg-blue-100/80'
                    : 'hover:bg-slate-50'
                }`}
              >
                <span
                  className={`w-8 h-8 rounded-full text-white flex items-center justify-center text-xs shrink-0 ${
                    generalUnread > 0 ? 'bg-blue-700' : 'bg-slate-900'
                  }`}
                >
                  <i className="fa-solid fa-hashtag" aria-hidden="true" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center justify-between gap-2">
                    <span
                      className={`text-xs truncate ${
                        generalUnread > 0 ? 'font-bold text-slate-950' : 'font-semibold text-slate-900'
                      }`}
                    >
                      Office General
                    </span>
                    {generalUnread > 0 && (
                      <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-red-600 text-white text-[10px] font-mono font-bold tabular-nums inline-flex items-center justify-center shrink-0">
                        {generalUnread > 99 ? '99+' : generalUnread}
                      </span>
                    )}
                  </span>
                  <span
                    className={`block text-[11px] truncate ${
                      generalUnread > 0 ? 'text-blue-900 font-medium' : 'text-slate-500'
                    }`}
                  >
                    {generalLatest ? generalLatest.content : 'Everyone in the office'}
                  </span>
                </span>
              </button>
              {filteredColleagues.map((u) => {
                const dmChannelId = buildDmChannelId(currentUser.id, u.id);
                const unread = chatUnread.unreadByChannel[dmChannelId] || 0;
                const latest = chatUnread.latestByChannel[dmChannelId];
                return (
                  <button
                    key={u.id}
                    type="button"
                    onClick={() => openChannel(u.id, u.fullName, u.position, u.avatarUrl)}
                    className={`w-full px-3.5 py-2.5 text-left flex items-center gap-2.5 transition-colors ${
                      unread > 0
                        ? 'bg-blue-50 hover:bg-blue-100/80'
                        : 'hover:bg-slate-50'
                    }`}
                  >
                    <UserAvatar
                      name={u.fullName}
                      avatarUrl={u.avatarUrl}
                      bgClass={unread > 0 ? 'bg-blue-700 text-white' : 'bg-blue-100 text-blue-800'}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center justify-between gap-2">
                        <span
                          className={`text-xs truncate ${
                            unread > 0 ? 'font-bold text-slate-950' : 'font-semibold text-slate-900'
                          }`}
                        >
                          {u.fullName}
                        </span>
                        {unread > 0 && (
                          <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-red-600 text-white text-[10px] font-mono font-bold tabular-nums inline-flex items-center justify-center shrink-0">
                            {unread > 99 ? '99+' : unread}
                          </span>
                        )}
                      </span>
                      <span
                        className={`block text-[11px] truncate ${
                          unread > 0 ? 'text-blue-900 font-medium' : 'text-slate-500'
                        }`}
                      >
                        {latest
                          ? `${latest.senderId === currentUser.id ? 'You: ' : ''}${latest.content}`
                          : u.position}
                      </span>
                    </span>
                  </button>
                );
              })}
              {filteredColleagues.length === 0 && (
                <div className="px-4 py-6 text-center text-xs text-slate-400">
                  No colleagues match &ldquo;{search}&rdquo;.
                </div>
              )}
            </div>
          </div>
        )}

        <button
          type="button"
          onClick={() => setPickerOpen((v) => !v)}
          aria-label={totalUnread > 0 ? `Open office chat dock (${totalUnread} unread)` : 'Open office chat dock'}
          className={`h-11 px-4 rounded-full bg-blue-700 hover:bg-blue-800 text-white shadow-xl flex items-center gap-2 text-xs font-semibold transition-all whitespace-nowrap ${
            totalUnread > 0 ? 'ring-4 ring-red-400/50' : ''
          }`}
        >
          <i className="fa-solid fa-comments text-sm" aria-hidden="true" />
          <span className="hidden sm:inline">Chat</span>
          {totalUnread > 0 && (
            <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-red-600 text-white text-[10px] font-mono font-bold tabular-nums inline-flex items-center justify-center">
              {totalUnread > 99 ? '99+' : totalUnread}
            </span>
          )}
        </button>
      </div>
    </div>
  );
}
