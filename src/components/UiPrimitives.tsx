import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import type { TaggedRequestRef } from '../types.ts';
import { getRequestCategoryLabel } from '../utils/officeLogic.ts';
import { resolveApiUrl } from '../utils/serverConfig.ts';

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  maxWidthClass = 'max-w-2xl',
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  maxWidthClass?: string;
  children: React.ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open || typeof document === 'undefined') return null;
  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center p-4 sm:p-6 bg-slate-950/55 backdrop-blur-[2px] no-print"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`w-full ${maxWidthClass} bg-white border border-slate-200 rounded-xl shadow-2xl max-h-[90vh] flex flex-col overflow-hidden anim-panel-enter`}
      >
        <div className="px-5 py-4 border-b border-slate-200 flex items-start justify-between gap-4 shrink-0 bg-white">
          <div>
            <h2 className="text-base font-semibold text-slate-900">{title}</h2>
            {subtitle && <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={`Close ${title}`}
            className="w-8 h-8 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 flex items-center justify-center shrink-0"
          >
            <i className="fa-solid fa-xmark text-base" aria-hidden="true" />
          </button>
        </div>
        <div className="p-5 overflow-y-auto flex-1">{children}</div>
      </div>
    </div>,
    document.body,
  );
}

export function PaginationBar({
  page,
  totalPages,
  total,
  limit,
  onPageChange,
}: {
  page: number;
  totalPages: number;
  total: number;
  limit: number;
  onPageChange: (nextPage: number) => void;
}) {
  const start = total === 0 ? 0 : (page - 1) * limit + 1;
  const end = Math.min(total, page * limit);
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-t border-slate-200 bg-slate-50/70 text-xs text-slate-600">
      <div className="tabular-nums">
        Showing <span className="font-medium text-slate-900">{start}–{end}</span> of{' '}
        <span className="font-medium text-slate-900">{total}</span> records
      </div>
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
          className="px-3 py-1.5 rounded-md border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
        >
          <i className="fa-solid fa-chevron-left text-[10px] mr-1.5" aria-hidden="true" />
          Previous
        </button>
        <span className="px-2 tabular-nums font-medium text-slate-800">
          Page {page} / {totalPages}
        </span>
        <button
          type="button"
          disabled={page >= totalPages}
          onClick={() => onPageChange(page + 1)}
          className="px-3 py-1.5 rounded-md border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
        >
          Next
          <i className="fa-solid fa-chevron-right text-[10px] ml-1.5" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

export function SafeImage({
  src,
  alt,
  className = '',
  fallbackIcon = 'fa-building',
}: {
  src: string;
  alt: string;
  className?: string;
  fallbackIcon?: string;
}) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) {
    return (
      <div
        className={`flex items-center justify-center bg-slate-100 text-slate-400 border border-slate-200 ${className}`}
        role="img"
        aria-label={alt}
      >
        <i className={`fa-solid ${fallbackIcon}`} aria-hidden="true" />
      </div>
    );
  }
  const resolvedSrc = src.startsWith('/api/') ? resolveApiUrl(src) : src;
  return (
    <img
      src={resolvedSrc}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={className}
    />
  );
}

export function speakVoicePhrase(phrase: string): void {
  try {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(phrase);
    utterance.rate = 0.96;
    utterance.pitch = 1.0;
    utterance.volume = 1.0;
    window.speechSynthesis.speak(utterance);
  } catch {
    // Ignore speech synthesis errors on restricted headless environments
  }
}

export function triggerPulseElement(el: Element | null, variant: 'card' | 'row' = 'card'): void {
  if (!el || typeof window === 'undefined') return;
  const cls = variant === 'row' ? 'anim-target-highlight-tr' : 'anim-target-highlight';
  el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  el.classList.remove(cls);
  // Force reflow so repeating the exact same target restarts the pulse animation cleanly
  void (el as HTMLElement).offsetWidth;
  el.classList.add(cls);
}

export function StatusText({
  tone,
  label,
}: {
  tone: 'neutral' | 'info' | 'warning' | 'danger' | 'success';
  label: string;
}) {
  const map = {
    neutral: 'text-slate-600',
    info: 'text-blue-700',
    warning: 'text-amber-700',
    danger: 'text-red-700',
    success: 'text-emerald-700',
  };
  const dot = {
    neutral: 'fa-circle',
    info: 'fa-bell',
    warning: 'fa-triangle-exclamation',
    danger: 'fa-circle-exclamation',
    success: 'fa-circle-check',
  };
  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap ${map[tone]}`}>
      <i className={`fa-solid ${dot[tone]} text-[11px]`} aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}

export function ToastBanner({
  toast,
  onDismiss,
}: {
  toast: {
    id: number;
    tone: 'success' | 'error' | 'warning' | 'info';
    message: string;
    onClick?: () => void;
  } | null;
  onDismiss: () => void;
}) {
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(onDismiss, 5000);
    return () => clearTimeout(t);
  }, [toast, onDismiss]);

  if (!toast) return null;
  const styles =
    toast.tone === 'error'
      ? 'bg-red-700 text-white border-red-800'
      : toast.tone === 'warning'
        ? 'bg-amber-600 text-white border-amber-700'
        : toast.tone === 'success'
          ? 'bg-slate-900 text-white border-slate-800'
          : 'bg-blue-700 text-white border-blue-800';
  const icon =
    toast.tone === 'error'
      ? 'fa-circle-exclamation'
      : toast.tone === 'warning'
        ? 'fa-triangle-exclamation'
        : toast.tone === 'success'
          ? 'fa-circle-check'
          : 'fa-bell';
  return (
    <div
      className="fixed top-16 right-5 z-[60] max-w-sm no-print anim-panel-enter"
      role={toast.tone === 'error' || toast.tone === 'warning' ? 'alert' : 'status'}
    >
      <div className={`flex items-center gap-3 px-4 py-3 rounded-xl border shadow-xl text-xs font-medium ${styles}`}>
        <i className={`fa-solid ${icon} text-sm shrink-0`} aria-hidden="true" />
        {toast.onClick ? (
          <button
            type="button"
            onClick={() => {
              toast.onClick?.();
              onDismiss();
            }}
            className="text-left underline underline-offset-2 flex-1 leading-snug"
          >
            {toast.message}
          </button>
        ) : (
          <span className="flex-1 leading-snug">{toast.message}</span>
        )}
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss notification"
          className="text-white/75 hover:text-white shrink-0"
        >
          <i className="fa-solid fa-xmark text-xs" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

export function Tooltip({
  content,
  position = 'top',
  align = 'center',
  children,
}: {
  content: string;
  position?: 'top' | 'bottom' | 'left' | 'right';
  align?: 'center' | 'start' | 'end';
  children: React.ReactNode;
}) {
  const [visible, setVisible] = useState(false);
  if (!content) return <>{children}</>;

  const horizontalClass =
    align === 'start'
      ? 'left-0'
      : align === 'end'
        ? 'right-0'
        : 'left-1/2 -translate-x-1/2';

  const horizontalCaretClass =
    align === 'start'
      ? 'left-2.5'
      : align === 'end'
        ? 'right-2.5'
        : 'left-1/2 -translate-x-1/2';

  const posClass =
    position === 'bottom'
      ? `top-full ${horizontalClass} mt-2`
      : position === 'left'
        ? 'right-full top-1/2 -translate-y-1/2 mr-2'
        : position === 'right'
          ? 'left-full top-1/2 -translate-y-1/2 ml-2'
          : `bottom-full ${horizontalClass} mb-2`;

  const caretClass =
    position === 'bottom'
      ? `-top-1 ${horizontalCaretClass} border-t border-l`
      : position === 'left'
        ? '-right-1 top-1/2 -translate-y-1/2 border-t border-r'
        : position === 'right'
          ? '-left-1 top-1/2 -translate-y-1/2 border-b border-l'
          : `-bottom-1 ${horizontalCaretClass} border-b border-r`;

  return (
    <span
      className="relative inline-flex"
      onMouseEnter={() => setVisible(true)}
      onMouseLeave={() => setVisible(false)}
      onFocus={() => setVisible(true)}
      onBlur={() => setVisible(false)}
    >
      {children}
      {visible && (
        <span
          role="tooltip"
          className={`pointer-events-none absolute z-[70] whitespace-nowrap px-2.5 py-1.5 rounded-lg bg-slate-900 text-white text-[11px] font-medium shadow-xl border border-slate-700/80 anim-panel-enter ${posClass}`}
        >
          {content}
          <span
            aria-hidden="true"
            className={`absolute w-2 h-2 bg-slate-900 border-slate-700/80 rotate-45 ${caretClass}`}
          />
        </span>
      )}
    </span>
  );
}

export function InlineAlert({
  tone = 'warning',
  title,
  message,
  onDismiss,
}: {
  tone?: 'error' | 'warning' | 'info' | 'success';
  title?: string;
  message: string;
  onDismiss?: () => void;
}) {
  const styles =
    tone === 'error'
      ? 'bg-red-50 border-red-200 text-red-900'
      : tone === 'warning'
        ? 'bg-amber-50 border-amber-200 text-amber-900'
        : tone === 'success'
          ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
          : 'bg-blue-50 border-blue-200 text-blue-900';
  const iconColor =
    tone === 'error'
      ? 'text-red-600'
      : tone === 'warning'
        ? 'text-amber-600'
        : tone === 'success'
          ? 'text-emerald-600'
          : 'text-blue-600';
  const icon =
    tone === 'error'
      ? 'fa-circle-exclamation'
      : tone === 'warning'
        ? 'fa-triangle-exclamation'
        : tone === 'success'
          ? 'fa-circle-check'
          : 'fa-circle-info';

  return (
    <div
      role={tone === 'error' || tone === 'warning' ? 'alert' : 'status'}
      className={`flex items-start gap-2.5 px-3.5 py-2.5 rounded-xl border text-xs anim-panel-enter ${styles}`}
    >
      <i className={`fa-solid ${icon} ${iconColor} mt-0.5 text-sm shrink-0`} aria-hidden="true" />
      <div className="flex-1 min-w-0 leading-relaxed">
        {title && <div className="font-semibold mb-0.5">{title}</div>}
        <div>{message}</div>
      </div>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss message"
          className="opacity-60 hover:opacity-100 shrink-0"
        >
          <i className="fa-solid fa-xmark" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

export function FieldFeedback({
  tone = 'warning',
  message,
}: {
  tone?: 'error' | 'warning';
  message: string | null | undefined;
}) {
  if (!message) return null;
  const styles =
    tone === 'error'
      ? 'bg-red-700 text-white border-red-800'
      : 'bg-amber-600 text-white border-amber-700';
  const caret =
    tone === 'error'
      ? 'bg-red-700 border-red-800'
      : 'bg-amber-600 border-amber-700';
  const icon = tone === 'error' ? 'fa-circle-exclamation' : 'fa-triangle-exclamation';

  return (
    <div
      role="alert"
      className={`relative mt-2 inline-flex items-start gap-2 px-3 py-2 rounded-lg border shadow-md text-[11px] font-medium leading-snug anim-panel-enter max-w-full ${styles}`}
    >
      <span
        aria-hidden="true"
        className={`absolute -top-1 left-4 w-2 h-2 border-t border-l rotate-45 ${caret}`}
      />
      <i className={`fa-solid ${icon} mt-0.5 shrink-0`} aria-hidden="true" />
      <span>{message}</span>
    </div>
  );
}

export function UserAvatar({
  name,
  avatarUrl,
  sizeClass = 'w-8 h-8 text-xs',
  bgClass = 'bg-blue-100 text-blue-800',
}: {
  name: string;
  avatarUrl?: string | null;
  sizeClass?: string;
  bgClass?: string;
}) {
  const [failed, setFailed] = useState(false);
  const initial = (name.trim().slice(0, 1) || 'U').toUpperCase();
  if (avatarUrl && !failed) {
    return (
      <img
        src={avatarUrl}
        alt={name}
        onError={() => setFailed(true)}
        className={`${sizeClass} rounded-full object-cover shrink-0 border border-slate-200/60 bg-white`}
      />
    );
  }
  return (
    <span
      className={`${sizeClass} ${bgClass} rounded-full font-semibold flex items-center justify-center shrink-0`}
      aria-hidden="true"
    >
      {initial}
    </span>
  );
}

export function TaggedRequestCard({
  request,
  isMine = false,
  onOpen,
}: {
  request: TaggedRequestRef;
  isMine?: boolean;
  onOpen?: (requestId: string) => void;
}) {
  const statusStyle =
    request.status === 'completed'
      ? isMine
        ? 'text-emerald-200'
        : 'text-emerald-700'
      : request.status === 'in_progress'
        ? isMine
          ? 'text-blue-200'
          : 'text-blue-700'
        : request.status === 'cancelled'
          ? isMine
            ? 'text-slate-300'
            : 'text-slate-500'
          : isMine
            ? 'text-amber-200'
            : 'text-amber-700';
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onOpen?.(request.id);
      }}
      title="Open and highlight this request"
      className={`group/tag w-full text-left mt-1.5 p-2.5 rounded-lg border transition-colors cursor-pointer ${
        isMine
          ? 'bg-blue-800/70 border-blue-500/50 hover:bg-blue-800 text-white'
          : 'bg-slate-50 border-slate-200 hover:bg-blue-50/70 hover:border-blue-300 text-slate-900'
      }`}
    >
      <div className="flex items-center justify-between gap-2 text-[10px] font-mono">
        <span className="font-semibold flex items-center gap-1">
          <i className="fa-solid fa-tag" aria-hidden="true" />
          {request.referenceCode}
        </span>
        <span className={`uppercase font-sans font-semibold ${statusStyle}`}>
          {request.status.replace('_', ' ')}
        </span>
      </div>
      <div className="text-xs font-medium mt-0.5 line-clamp-1">{request.title}</div>
      <div className={`text-[10px] mt-0.5 flex items-center justify-between gap-2 ${isMine ? 'text-blue-100' : 'text-slate-500'}`}>
        <span className="truncate">{getRequestCategoryLabel(request.category)} · {request.priority}</span>
        <span className="inline-flex items-center gap-1.5 shrink-0">
          {request.imageCount && request.imageCount > 0 ? (
            <span className="inline-flex items-center gap-1 font-mono">
              <i className="fa-regular fa-image" aria-hidden="true" />
              {request.imageCount}
            </span>
          ) : null}
          <i
            className="fa-solid fa-arrow-up-right-from-square text-[9px] opacity-60 group-hover/tag:opacity-100 transition-opacity"
            aria-hidden="true"
          />
        </span>
      </div>
    </button>
  );
}
