import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { apiRequest } from '../api.ts';
import type {
  ChatMessage,
  ChatUnreadSummary,
  NavigationFocus,
  TaggedRequestRef,
  UserPublic,
} from '../types.ts';
import { buildDmChannelId, formatServerTimeOnly } from '../utils/officeLogic.ts';
import { SearchableSelect } from './SearchableSelect.tsx';
import {
  TaggedRequestCard,
  Tooltip,
  triggerPulseElement,
  UserAvatar,
} from './UiPrimitives.tsx';

export function ChatModule({
  currentUser,
  allUsers,
  incomingMessage,
  chatUnread,
  refreshSignal,
  focusTarget,
  onFocusConsumed,
  onMarkChannelRead,
  onOpenRequest,
  onNotifyToast,
}: {
  currentUser: UserPublic;
  allUsers: UserPublic[];
  incomingMessage: ChatMessage | null;
  chatUnread: ChatUnreadSummary;
  refreshSignal?: number;
  focusTarget?: NavigationFocus | null;
  onFocusConsumed?: (nonce: number) => void;
  onMarkChannelRead: (channelId: string) => void;
  onOpenRequest?: (requestId: string) => void;
  onNotifyToast: (tone: 'success' | 'error' | 'info', message: string) => void;
}) {
  const [recipientId, setRecipientId] = useState<string>('');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [requestOptions, setRequestOptions] = useState<TaggedRequestRef[]>([]);
  const [tagPickerOpen, setTagPickerOpen] = useState(false);
  const [tagSearch, setTagSearch] = useState('');
  const [selectedRequest, setSelectedRequest] = useState<TaggedRequestRef | null>(null);
  const [replyingTo, setReplyingTo] = useState<ChatMessage | null>(null);
  const [unreadCutoffAt, setUnreadCutoffAt] = useState<string | null>(null);
  const [firstUnreadMsgId, setFirstUnreadMsgId] = useState<string | null>(null);

  const [pendingFocus, setPendingFocus] = useState<{ channelId: string; nonce: number } | null>(null);
  const [loadedChannelId, setLoadedChannelId] = useState<string | null>(null);

  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const msgRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const suppressBottomScrollRef = useRef(false);
  const lastHandledNonceRef = useRef<number | null>(null);
  const onMarkReadRef = useRef(onMarkChannelRead);
  onMarkReadRef.current = onMarkChannelRead;
  const onFocusConsumedRef = useRef(onFocusConsumed);
  onFocusConsumedRef.current = onFocusConsumed;

  const channelId = recipientId ? buildDmChannelId(currentUser.id, recipientId) : 'general';
  const selectedColleague = allUsers.find((u) => u.id === recipientId) || null;

  const loadMessages = useCallback(async () => {
    setLoading(true);
    setReplyingTo(null);
    try {
      const res = await apiRequest<{ messages: ChatMessage[]; lastReadAt?: string | null }>(
        `/api/chat/messages?channelId=${encodeURIComponent(channelId)}`,
      );
      const list = res.messages || [];
      const cursor = res.lastReadAt ?? null;
      const firstUnread = list.find(
        (m) => m.senderId !== currentUser.id && (!cursor || m.createdAt > cursor),
      );
      setUnreadCutoffAt(firstUnread ? cursor || '' : null);
      setFirstUnreadMsgId(firstUnread ? firstUnread.id : null);
      setMessages(list);
      setLoadedChannelId(channelId);
      onMarkReadRef.current(channelId);
    } catch (err) {
      onNotifyToast('error', (err as Error).message);
      setLoadedChannelId(channelId);
    } finally {
      setLoading(false);
    }
  }, [channelId, currentUser.id, onNotifyToast]);

  useEffect(() => {
    void loadMessages();
  }, [loadMessages]);

  useEffect(() => {
    void apiRequest<{ requests: TaggedRequestRef[] }>('/api/requests/options')
      .then((res) => setRequestOptions(res.requests || []))
      .catch(() => {});
  }, [refreshSignal]);

  useEffect(() => {
    if (!focusTarget || focusTarget.nonce === lastHandledNonceRef.current) return;
    lastHandledNonceRef.current = focusTarget.nonce;

    const targetCh = focusTarget.id || '';
    if (!targetCh) {
      onFocusConsumedRef.current?.(focusTarget.nonce);
      return;
    }

    if (targetCh === 'general') {
      suppressBottomScrollRef.current = true;
      setRecipientId('');
      setPendingFocus({ channelId: 'general', nonce: focusTarget.nonce });
    } else if (targetCh.startsWith('dm:')) {
      const parts = targetCh.slice(3).split(':');
      const otherId = parts.find((id) => id && id !== currentUser.id) || '';
      if (otherId) {
        const expectedCh = buildDmChannelId(currentUser.id, otherId);
        suppressBottomScrollRef.current = true;
        setRecipientId(otherId);
        setPendingFocus({ channelId: expectedCh, nonce: focusTarget.nonce });
      } else {
        onFocusConsumedRef.current?.(focusTarget.nonce);
      }
    } else {
      onFocusConsumedRef.current?.(focusTarget.nonce);
    }
  }, [focusTarget, currentUser.id]);

  useEffect(() => {
    if (!incomingMessage || incomingMessage.channelId !== channelId) return;
    setMessages((prev) => {
      if (prev.some((m) => m.id === incomingMessage.id)) return prev;
      return [...prev, incomingMessage];
    });
    if (incomingMessage.senderId !== currentUser.id) {
      onMarkReadRef.current(channelId);
    }
  }, [incomingMessage, channelId, currentUser.id]);

  useEffect(() => {
    if (suppressBottomScrollRef.current || pendingFocus) return;
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, pendingFocus]);

  useEffect(() => {
    if (!pendingFocus || loading || loadedChannelId !== pendingFocus.channelId) return;
    const frame = requestAnimationFrame(() => {
      const targetMsgId = firstUnreadMsgId || messages[messages.length - 1]?.id || null;
      if (targetMsgId) {
        const bubbleEl =
          document.querySelector(`[data-focus-msg="${CSS.escape(targetMsgId)}"]`) ||
          msgRefs.current.get(targetMsgId) ||
          null;
        triggerPulseElement(bubbleEl, 'card');
      }
      suppressBottomScrollRef.current = false;
      onFocusConsumedRef.current?.(pendingFocus.nonce);
      setPendingFocus(null);
    });
    return () => cancelAnimationFrame(frame);
  }, [pendingFocus, loading, loadedChannelId, firstUnreadMsgId, messages]);

  function jumpToMessage(messageId: string) {
    const bubbleEl =
      document.querySelector(`[data-focus-msg="${CSS.escape(messageId)}"]`) ||
      msgRefs.current.get(messageId) ||
      null;
    if (!bubbleEl) {
      onNotifyToast('info', 'Original message is outside the loaded history.');
      return;
    }
    triggerPulseElement(bubbleEl, 'card');
  }

  function startReply(msg: ChatMessage) {
    setReplyingTo(msg);
    requestAnimationFrame(() => inputRef.current?.focus());
  }

  async function handleSend(e: React.FormEvent) {
    e.preventDefault();
    const content = draft.trim();
    if (!content && !selectedRequest) return;
    setSending(true);
    try {
      const res = await apiRequest<{ message: ChatMessage }>('/api/chat/messages', {
        method: 'POST',
        body: JSON.stringify({
          content,
          recipientId: recipientId || undefined,
          taggedRequestId: selectedRequest?.id || undefined,
          replyToMessageId: replyingTo?.id || undefined,
        }),
      });
      setMessages((prev) => (prev.some((m) => m.id === res.message.id) ? prev : [...prev, res.message]));
      setDraft('');
      setSelectedRequest(null);
      setReplyingTo(null);
      setTagPickerOpen(false);
    } catch (err) {
      onNotifyToast('error', (err as Error).message);
    } finally {
      setSending(false);
    }
  }

  const filteredRequests = requestOptions.filter((r) => {
    const q = tagSearch.trim().toLowerCase();
    if (!q) return true;
    return r.referenceCode.toLowerCase().includes(q) || r.title.toLowerCase().includes(q);
  });

  const generalUnread = channelId === 'general' ? 0 : chatUnread.unreadByChannel.general || 0;
  const generalLatest = chatUnread.latestByChannel.general;

  const sortedColleagues = useMemo(() => {
    return allUsers
      .filter((u) => u.id !== currentUser.id)
      .slice()
      .sort((a, b) => {
        const chA = buildDmChannelId(currentUser.id, a.id);
        const chB = buildDmChannelId(currentUser.id, b.id);
        const unreadA = chA === channelId ? 0 : chatUnread.unreadByChannel[chA] || 0;
        const unreadB = chB === channelId ? 0 : chatUnread.unreadByChannel[chB] || 0;
        if (unreadA !== unreadB) return unreadB - unreadA;
        const timeA = chatUnread.latestByChannel[chA]?.createdAt || '';
        const timeB = chatUnread.latestByChannel[chB]?.createdAt || '';
        if (timeA !== timeB) return timeB.localeCompare(timeA);
        return a.fullName.localeCompare(b.fullName);
      });
  }, [allUsers, currentUser.id, channelId, chatUnread]);

  const colleagueOptions = [
    {
      value: '',
      label: `#general — Office-Wide Channel${generalUnread > 0 ? ` (${generalUnread} unread)` : ''}`,
      sublabel: 'All staff members',
    },
    ...sortedColleagues.map((u) => {
      const ch = buildDmChannelId(currentUser.id, u.id);
      const uCount = ch === channelId ? 0 : chatUnread.unreadByChannel[ch] || 0;
      return {
        value: u.id,
        label: uCount > 0 ? `${u.fullName} (${uCount} unread)` : u.fullName,
        sublabel: u.position,
      };
    }),
  ];

  const totalOtherUnread =
    generalUnread +
    sortedColleagues.reduce((sum, u) => {
      const ch = buildDmChannelId(currentUser.id, u.id);
      return sum + (ch === channelId ? 0 : chatUnread.unreadByChannel[ch] || 0);
    }, 0);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900 tracking-tight">
            Office Chat &amp; Communication
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Accessible to all staff regardless of account type. Real-time messaging with instant replies and unread highlights.
          </p>
        </div>
        {totalOtherUnread > 0 && (
          <div className="text-xs font-medium text-blue-800 bg-blue-50 border border-blue-200 px-3 py-1.5 rounded-lg inline-flex items-center gap-2 tabular-nums">
            <i className="fa-solid fa-envelope text-[11px]" aria-hidden="true" />
            <span>
              {totalOtherUnread} unread {totalOtherUnread === 1 ? 'message' : 'messages'} in other chats
            </span>
          </div>
        )}
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden grid lg:grid-cols-12 min-h-[560px]">
        {/* Channel & Colleague Sidebar */}
        <aside className="lg:col-span-4 xl:col-span-3 border-b lg:border-b-0 lg:border-r border-slate-200 p-4 space-y-4 bg-slate-50/60">
          <SearchableSelect
            label="Find Channel or Colleague"
            options={colleagueOptions}
            value={recipientId}
            onChange={setRecipientId}
            searchPlaceholder="Search staff..."
          />

          <div className="space-y-1.5">
            <button
              type="button"
              onClick={() => setRecipientId('')}
              className={`w-full px-3 py-2.5 rounded-lg text-left transition-colors flex items-center gap-2.5 border ${
                !recipientId
                  ? 'bg-blue-700 border-blue-700 text-white'
                  : generalUnread > 0
                    ? 'bg-blue-50 border-blue-200 text-blue-950 hover:bg-blue-100/80'
                    : 'bg-transparent border-transparent text-slate-700 hover:bg-slate-200/70'
              }`}
            >
              <span
                className={`w-8 h-8 rounded-full flex items-center justify-center text-xs shrink-0 ${
                  !recipientId
                    ? 'bg-blue-600 text-white'
                    : generalUnread > 0
                      ? 'bg-blue-700 text-white'
                      : 'bg-slate-200 text-slate-600'
                }`}
              >
                <i className="fa-solid fa-hashtag" aria-hidden="true" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`text-sm truncate ${
                      generalUnread > 0 && recipientId ? 'font-bold text-slate-950' : 'font-medium'
                    }`}
                  >
                    Office General
                  </span>
                  {generalUnread > 0 && (
                    <span
                      aria-label={`${generalUnread} unread messages`}
                      className="min-w-[20px] h-5 px-1.5 rounded-full bg-red-600 text-white text-[11px] font-mono font-bold tabular-nums inline-flex items-center justify-center shrink-0"
                    >
                      {generalUnread > 99 ? '99+' : generalUnread}
                    </span>
                  )}
                </div>
                {generalLatest && (
                  <div
                    className={`text-[11px] truncate mt-0.5 ${
                      !recipientId
                        ? 'text-blue-100'
                        : generalUnread > 0
                          ? 'text-blue-900 font-medium'
                          : 'text-slate-500'
                    }`}
                  >
                    {generalLatest.senderId === currentUser.id ? 'You: ' : `${generalLatest.senderName.split(' ')[0]}: `}
                    {generalLatest.content}
                  </div>
                )}
              </div>
            </button>

            <div className="pt-3 pb-1 px-2 text-xs font-medium text-slate-500 flex items-center justify-between">
              <span>Direct Messages</span>
            </div>
            {sortedColleagues.map((user) => {
              const dmChannelId = buildDmChannelId(currentUser.id, user.id);
              const isActive = recipientId === user.id;
              const unread = isActive ? 0 : chatUnread.unreadByChannel[dmChannelId] || 0;
              const latest = chatUnread.latestByChannel[dmChannelId];
              return (
                <button
                  key={user.id}
                  type="button"
                  onClick={() => setRecipientId(user.id)}
                  className={`w-full px-3 py-2.5 rounded-lg text-left transition-colors flex items-center gap-2.5 border ${
                    isActive
                      ? 'bg-blue-700 border-blue-700 text-white'
                      : unread > 0
                        ? 'bg-blue-50 border-blue-200 text-blue-950 hover:bg-blue-100/80'
                        : 'bg-transparent border-transparent text-slate-700 hover:bg-slate-200/70'
                  }`}
                >
                  <UserAvatar
                    name={user.fullName}
                    avatarUrl={user.avatarUrl}
                    sizeClass="w-8 h-8 text-xs"
                    bgClass={
                      isActive
                        ? 'bg-blue-600 text-white'
                        : unread > 0
                          ? 'bg-blue-700 text-white'
                          : 'bg-blue-100 text-blue-800'
                    }
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`text-sm truncate ${
                          unread > 0 ? 'font-bold text-slate-950' : 'font-medium'
                        }`}
                      >
                        {user.fullName}
                      </span>
                      {unread > 0 && (
                        <span
                          aria-label={`${unread} unread messages`}
                          className="min-w-[20px] h-5 px-1.5 rounded-full bg-red-600 text-white text-[11px] font-mono font-bold tabular-nums inline-flex items-center justify-center shrink-0"
                        >
                          {unread > 99 ? '99+' : unread}
                        </span>
                      )}
                    </div>
                    <div
                      className={`text-xs truncate mt-0.5 ${
                        isActive
                          ? 'text-blue-100'
                          : unread > 0
                            ? 'text-blue-900 font-medium'
                            : 'text-slate-500'
                      }`}
                    >
                      {latest
                        ? `${latest.senderId === currentUser.id ? 'You: ' : ''}${latest.content}`
                        : user.position}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </aside>

        {/* Message Stream */}
        <section className="lg:col-span-8 xl:col-span-9 flex flex-col max-h-[660px]">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-2 bg-white">
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-slate-900 truncate">
                {selectedColleague ? selectedColleague.fullName : '#general — Office-Wide Channel'}
              </h2>
              <p className="text-xs text-slate-500 truncate">
                {selectedColleague
                  ? selectedColleague.position
                  : 'Announcements and internal coordination for all personnel'}
              </p>
            </div>
            {firstUnreadMsgId && (
              <button
                type="button"
                onClick={() => jumpToMessage(firstUnreadMsgId)}
                className="text-xs font-medium text-blue-700 hover:text-blue-900 bg-blue-50 hover:bg-blue-100 border border-blue-200 px-2.5 py-1 rounded-lg whitespace-nowrap shrink-0"
              >
                Jump to unread
              </button>
            )}
          </div>

          <div className="flex-1 overflow-y-auto p-5 space-y-4 bg-white">
            {loading ? (
              <div className="text-xs text-slate-400">Loading messages...</div>
            ) : messages.length === 0 ? (
              <div className="py-16 text-center text-xs text-slate-400">
                No messages yet. Start the conversation below.
              </div>
            ) : (
              messages.map((msg) => {
                const isMine = msg.senderId === currentUser.id;
                const showUnreadDivider = firstUnreadMsgId === msg.id;
                const isNewUnread =
                  !isMine &&
                  unreadCutoffAt !== null &&
                  (unreadCutoffAt === '' || msg.createdAt > unreadCutoffAt);

                return (
                  <div key={msg.id}>
                    {showUnreadDivider && (
                      <div className="flex items-center gap-3 my-4" role="separator" aria-label="Unread messages">
                        <div className="h-px flex-1 bg-blue-200" />
                        <span className="text-[11px] font-semibold text-blue-700 whitespace-nowrap">
                          Unread messages
                        </span>
                        <div className="h-px flex-1 bg-blue-200" />
                      </div>
                    )}
                    <div
                      ref={(el) => {
                        if (el) msgRefs.current.set(msg.id, el);
                        else msgRefs.current.delete(msg.id);
                      }}
                      className={`group flex flex-col ${isMine ? 'items-end' : 'items-start'}`}
                    >
                      <div className="text-[11px] text-slate-500 mb-1 flex items-center gap-1.5 px-1">
                        <span className="font-medium text-slate-700">{isMine ? 'You' : msg.senderName}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">{formatServerTimeOnly(msg.createdAt)}</span>
                        {isNewUnread && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-blue-700 font-semibold">New</span>
                          </>
                        )}
                      </div>
                      <div
                        className={`flex items-center gap-2 max-w-[88%] ${
                          isMine ? 'flex-row-reverse' : 'flex-row'
                        }`}
                      >
                        <div
                          data-focus-msg={msg.id}
                          className={`min-w-0 px-4 py-2.5 rounded-2xl text-sm leading-relaxed break-words transition-colors ${
                            isMine
                              ? 'bg-blue-700 text-white rounded-br-sm'
                              : isNewUnread
                                ? 'bg-blue-50 text-slate-900 border border-blue-200 rounded-bl-sm'
                                : 'bg-slate-100 text-slate-900 border border-slate-200 rounded-bl-sm'
                          }`}
                        >
                          {msg.replyTo && (
                            <button
                              type="button"
                              onClick={() => jumpToMessage(msg.replyTo!.id)}
                              className={`w-full text-left mb-2 px-2.5 py-1.5 rounded-lg text-xs transition-colors flex flex-col gap-0.5 ${
                                isMine
                                  ? 'bg-blue-800/70 hover:bg-blue-800 text-blue-50 border border-blue-500/40'
                                  : 'bg-white/80 hover:bg-white text-slate-700 border border-slate-200'
                              }`}
                            >
                              <span
                                className={`text-[11px] font-semibold flex items-center gap-1.5 ${
                                  isMine ? 'text-blue-100' : 'text-blue-700'
                                }`}
                              >
                                <i className="fa-solid fa-reply text-[10px]" aria-hidden="true" />
                                <span>
                                  {msg.replyTo.senderId === currentUser.id ? 'You' : msg.replyTo.senderName}
                                </span>
                              </span>
                              <span
                                className={`truncate max-w-[260px] sm:max-w-[360px] ${
                                  isMine ? 'text-blue-100/90' : 'text-slate-600'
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
                              isMine={isMine}
                              onOpen={onOpenRequest}
                            />
                          )}
                        </div>
                        <Tooltip content="Reply to this message">
                          <button
                            type="button"
                            onClick={() => startReply(msg)}
                            aria-label={`Reply to ${isMine ? 'your' : msg.senderName + "'s"} message`}
                            className="w-8 h-8 rounded-full border border-slate-200 bg-white text-slate-500 hover:text-blue-700 hover:border-blue-300 hover:bg-blue-50 flex items-center justify-center shrink-0 opacity-75 sm:opacity-45 sm:group-hover:opacity-100 focus-visible:opacity-100 transition-all"
                          >
                            <i className="fa-solid fa-reply text-xs" aria-hidden="true" />
                          </button>
                        </Tooltip>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
            <div ref={endRef} />
          </div>

          <div className="relative border-t border-slate-200 bg-slate-50">
            {tagPickerOpen && (
              <div className="absolute bottom-full left-4 right-4 sm:right-auto sm:w-96 mb-2 bg-white border border-slate-200 rounded-xl shadow-xl overflow-hidden z-20 anim-panel-enter">
                <div className="px-3 py-2 bg-slate-900 text-white flex items-center justify-between text-xs font-semibold">
                  <span>Tag an Internal Request</span>
                  <button
                    type="button"
                    onClick={() => setTagPickerOpen(false)}
                    aria-label="Close request tag picker"
                    className="text-slate-300 hover:text-white"
                  >
                    <i className="fa-solid fa-xmark" aria-hidden="true" />
                  </button>
                </div>
                <div className="p-2 border-b border-slate-100">
                  <input
                    type="text"
                    value={tagSearch}
                    onChange={(e) => setTagSearch(e.target.value)}
                    placeholder="Search request code or title..."
                    aria-label="Search internal requests to tag"
                    className="w-full px-3 py-1.5 text-xs bg-slate-100 rounded-lg focus:outline-none focus:bg-white focus:ring-1 focus:ring-blue-600"
                  />
                </div>
                <div className="max-h-56 overflow-y-auto divide-y divide-slate-100">
                  {filteredRequests.map((reqItem) => (
                    <button
                      key={reqItem.id}
                      type="button"
                      onClick={() => {
                        setSelectedRequest(reqItem);
                        setTagPickerOpen(false);
                        setTagSearch('');
                      }}
                      className="w-full px-3 py-2 text-left hover:bg-blue-50 transition-colors"
                    >
                      <div className="flex items-center justify-between text-[11px] font-mono text-slate-500">
                        <span className="font-semibold text-blue-700">{reqItem.referenceCode}</span>
                        <span className="uppercase text-[10px] font-sans">
                          {reqItem.status.replace('_', ' ')}
                        </span>
                      </div>
                      <div className="text-xs font-medium text-slate-900 truncate mt-0.5">
                        {reqItem.title}
                      </div>
                    </button>
                  ))}
                  {filteredRequests.length === 0 && (
                    <div className="px-3 py-4 text-center text-xs text-slate-400">
                      No matching requests found.
                    </div>
                  )}
                </div>
              </div>
            )}

            {replyingTo && (
              <div className="px-4 pt-3">
                <div className="flex items-center justify-between gap-3 px-3 py-2 rounded-lg bg-white border border-blue-200 text-xs">
                  <div className="min-w-0 flex items-start gap-2">
                    <i className="fa-solid fa-reply text-blue-600 mt-0.5 shrink-0" aria-hidden="true" />
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900">
                        Replying to {replyingTo.senderId === currentUser.id ? 'yourself' : replyingTo.senderName}
                      </div>
                      <div className="text-slate-500 truncate mt-0.5">{replyingTo.content}</div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setReplyingTo(null)}
                    aria-label="Cancel reply"
                    className="w-6 h-6 rounded-full text-slate-400 hover:text-slate-700 hover:bg-slate-100 flex items-center justify-center shrink-0"
                  >
                    <i className="fa-solid fa-xmark" aria-hidden="true" />
                  </button>
                </div>
              </div>
            )}

            {selectedRequest && (
              <div className="px-4 pt-3 flex items-center justify-between gap-2">
                <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-blue-50 border border-blue-200 text-xs text-blue-800 max-w-full">
                  <i className="fa-solid fa-tag text-[10px]" aria-hidden="true" />
                  <span className="font-mono font-semibold">{selectedRequest.referenceCode}</span>
                  <span className="truncate">{selectedRequest.title}</span>
                  <button
                    type="button"
                    onClick={() => setSelectedRequest(null)}
                    aria-label="Remove tagged request"
                    className="text-blue-600 hover:text-blue-900 ml-1"
                  >
                    <i className="fa-solid fa-xmark" aria-hidden="true" />
                  </button>
                </div>
              </div>
            )}

            <form noValidate onSubmit={handleSend} className="p-4 flex gap-2">
              <Tooltip content="Tag an internal office request" align="start">
                <button
                  type="button"
                  onClick={() => setTagPickerOpen((v) => !v)}
                  aria-label="Tag internal request"
                  className={`px-3 min-h-[42px] rounded-lg border text-xs font-medium flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                    selectedRequest || tagPickerOpen
                      ? 'bg-blue-50 border-blue-500 text-blue-700'
                      : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <i className="fa-solid fa-tag" aria-hidden="true" />
                  <span className="hidden sm:inline">Tag Request</span>
                </button>
              </Tooltip>
              <input
                ref={inputRef}
                type="text"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder={
                  replyingTo
                    ? `Reply to ${replyingTo.senderId === currentUser.id ? 'yourself' : replyingTo.senderName.split(' ')[0]}...`
                    : `Message ${selectedColleague ? selectedColleague.firstName : '#general'}...`
                }
                aria-label="Chat message"
                className="flex-1 min-h-[42px] px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
              />
              <button
                type="submit"
                disabled={sending || (!draft.trim() && !selectedRequest)}
                className="px-5 min-h-[42px] text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-50 whitespace-nowrap"
              >
                <i className="fa-solid fa-paper-plane mr-1.5" aria-hidden="true" />
                Send
              </button>
            </form>
          </div>
        </section>
      </div>
    </div>
  );
}
