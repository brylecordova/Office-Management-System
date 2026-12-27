import { useRef, useState } from 'react';
import type { CertificateTemplate, UserPublic, WalkInTransaction } from '../types.ts';
import {
  ensureAllCertificateFields,
  formatDurationSeconds,
  formatServerTimeOnly,
} from '../utils/officeLogic.ts';
import { SearchableSelect } from './SearchableSelect.tsx';
import { Modal, SafeImage } from './UiPrimitives.tsx';

export function CertificateSheet({
  template,
  transaction,
  editable = false,
  selectedFieldId = null,
  onSelectField,
  onFieldMove,
}: {
  template: CertificateTemplate;
  transaction: WalkInTransaction;
  editable?: boolean;
  selectedFieldId?: string | null;
  onSelectField?: (fieldId: string) => void;
  onFieldMove?: (fieldId: string, xPercent: number, yPercent: number) => void;
}) {
  const sheetRef = useRef<HTMLDivElement>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);

  const allFields = ensureAllCertificateFields(template.fields);

  const firstStart = transaction.entries.find((e) => e.timeStart)?.timeStart || transaction.createdAt;
  const lastEnd =
    transaction.entries
      .slice()
      .reverse()
      .find((e) => e.timeEnd)?.timeEnd || transaction.updatedAt;
  const appearanceDate = new Date(firstStart).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
  const totalDuration = transaction.entries.reduce((sum, e) => sum + (e.durationSeconds || 0), 0);

  function valueForField(fieldId: string): string {
    switch (fieldId) {
      case 'headerLine1':
        return template.agencyHeaderLine1;
      case 'headerLine2':
        return template.agencyHeaderLine2;
      case 'title':
        return template.title;
      case 'subtitle':
        return template.subtitle;
      case 'clientName':
        return transaction.fullName;
      case 'agency':
        return transaction.agency;
      case 'bodyText':
        return template.bodyText;
      case 'date':
        return `Date: ${appearanceDate}`;
      case 'timeIn':
        return `Time In: ${formatServerTimeOnly(firstStart)}`;
      case 'timeOut':
        return `Time Out: ${formatServerTimeOnly(lastEnd)}`;
      case 'higherOfficial':
        return template.officialName;
      case 'signatory':
        return template.signatoryName;
      case 'footerNote':
        return template.footerNote;
      default:
        return '';
    }
  }

  function handlePointerDown(e: React.PointerEvent<HTMLDivElement>, fieldId: string) {
    if (!editable || !onFieldMove) return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDraggingId(fieldId);
    onSelectField?.(fieldId);
  }

  function handlePointerMove(e: React.PointerEvent<HTMLDivElement>, fieldId: string) {
    if (!editable || draggingId !== fieldId || !onFieldMove || !sheetRef.current) return;
    const rect = sheetRef.current.getBoundingClientRect();
    const rawX = ((e.clientX - rect.left) / rect.width) * 100;
    const rawY = ((e.clientY - rect.top) / rect.height) * 100;
    const clampedX = Math.round(Math.max(4, Math.min(96, rawX)));
    const clampedY = Math.round(Math.max(4, Math.min(96, rawY)));
    onFieldMove(fieldId, clampedX, clampedY);
  }

  function handlePointerUp(e: React.PointerEvent<HTMLDivElement>, fieldId: string) {
    if (draggingId === fieldId) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore capture release errors
      }
      setDraggingId(null);
    }
  }

  return (
    <div
      ref={sheetRef}
      data-testid="certificate-sheet"
      className={`print-only-area relative w-full aspect-[1.414/1] bg-white border border-slate-300 shadow-sm overflow-hidden text-slate-900 select-none ${
        editable ? 'touch-none' : ''
      }`}
    >
      {/* Subtle formal inner border frame */}
      <div className="absolute inset-4 border-2 border-slate-800 pointer-events-none" />
      <div className="absolute inset-5 border border-slate-300 pointer-events-none" />

      {/* Center alignment guide shown only while actively dragging an element */}
      {editable && draggingId && (
        <>
          <div className="absolute top-5 bottom-5 left-1/2 -translate-x-1/2 w-px bg-blue-500/40 pointer-events-none" />
          <div className="absolute left-5 right-5 top-1/2 -translate-y-1/2 h-px bg-blue-500/40 pointer-events-none" />
        </>
      )}

      {/* Every element inside the certificate is positioned & draggable when editable */}
      {allFields
        .filter((f) => f.visible)
        .map((field) => {
          const translateX =
            field.align === 'center' ? '-50%' : field.align === 'right' ? '-100%' : '0%';
          const isSignature = field.id === 'higherOfficial' || field.id === 'signatory';
          const isLogo = field.id === 'logo';
          const isBody = field.id === 'bodyText';
          const isFooter = field.id === 'footerNote';
          const isHeaderLine1 = field.id === 'headerLine1';
          const isTitle = field.id === 'title';
          const isSubtitle = field.id === 'subtitle';
          const isWrapping = isBody || isFooter;
          const isSelected = editable && (selectedFieldId === field.id || draggingId === field.id);
          const isDragging = draggingId === field.id;
          const logoPx = Math.max(24, Math.min(120, Math.round(field.fontSize * 3.5)));

          return (
            <div
              key={field.id}
              data-cert-field={field.id}
              role={editable ? 'button' : undefined}
              tabIndex={editable ? 0 : undefined}
              aria-label={editable ? `Drag ${field.label}` : undefined}
              onPointerDown={(e) => handlePointerDown(e, field.id)}
              onPointerMove={(e) => handlePointerMove(e, field.id)}
              onPointerUp={(e) => handlePointerUp(e, field.id)}
              onPointerCancel={(e) => handlePointerUp(e, field.id)}
              onClick={(e) => {
                if (!editable) return;
                e.stopPropagation();
                onSelectField?.(field.id);
              }}
              style={{
                left: `${field.xPercent}%`,
                top: `${field.yPercent}%`,
                transform: `translate(${translateX}, -50%)`,
                fontSize: isLogo ? undefined : `${field.fontSize}px`,
                textAlign: field.align,
                width: isBody ? '76%' : isFooter ? '80%' : undefined,
              }}
              className={`absolute transition-[box-shadow,background-color] duration-150 ${
                isWrapping ? 'leading-relaxed' : 'whitespace-nowrap'
              } ${
                isHeaderLine1
                  ? 'uppercase tracking-[0.18em] text-slate-600'
                  : isTitle
                    ? 'tracking-wider text-slate-900'
                    : isSubtitle
                      ? 'text-slate-500'
                      : isFooter
                        ? 'text-slate-400'
                        : field.bold
                          ? 'font-semibold text-slate-900'
                          : 'text-slate-700'
              } ${
                editable
                  ? `cursor-grab active:cursor-grabbing rounded px-2 py-1 ${
                      isDragging
                        ? 'bg-blue-50/90 ring-2 ring-blue-600 shadow-md z-20'
                        : isSelected
                          ? 'bg-blue-50/70 ring-1 ring-dashed ring-blue-600 z-10'
                          : 'hover:bg-blue-50/40 hover:ring-1 hover:ring-dashed hover:ring-blue-400'
                    }`
                  : ''
              }`}
            >
              {editable && isSelected && (
                <span className="absolute -top-5 left-1/2 -translate-x-1/2 px-1.5 py-0.5 rounded bg-blue-700 text-white text-[9px] font-mono leading-none whitespace-nowrap pointer-events-none">
                  {field.label} ({Math.round(field.xPercent)}%, {Math.round(field.yPercent)}%)
                </span>
              )}

              {isLogo ? (
                <div
                  className="pointer-events-none mx-auto"
                  style={{ width: `${logoPx}px`, height: `${logoPx}px` }}
                >
                  <SafeImage
                    src={template.logoUrl}
                    alt="Office Logo"
                    className="w-full h-full object-contain pointer-events-none"
                  />
                </div>
              ) : isSignature ? (
                <div className="flex flex-col items-center pointer-events-none">
                  <div className="border-t border-slate-800 pt-1.5 min-w-[170px] text-center">
                    {valueForField(field.id)}
                  </div>
                  <span className="text-[10px] font-normal text-slate-500 mt-0.5">
                    {field.id === 'higherOfficial' ? template.officialTitle : template.signatoryTitle}
                  </span>
                </div>
              ) : isBody ? (
                <div className="pointer-events-none">
                  <div>{valueForField(field.id)}</div>
                  <div className="mt-1.5 text-[10px] text-slate-500 font-mono tabular-nums">
                    Ref: {transaction.referenceCode} · Transactions: {transaction.entries.length} · Total Duration:{' '}
                    {formatDurationSeconds(totalDuration)}
                  </div>
                </div>
              ) : (
                <span className="pointer-events-none">{valueForField(field.id)}</span>
              )}
            </div>
          );
        })}
    </div>
  );
}

export function CertificateModal({
  open,
  onClose,
  template,
  transaction,
  allUsers = [],
  isWalkInAdmin = false,
  onSelectSignatory,
}: {
  open: boolean;
  onClose: () => void;
  template: CertificateTemplate | null;
  transaction: WalkInTransaction | null;
  allUsers?: UserPublic[];
  isWalkInAdmin?: boolean;
  onSelectSignatory?: (userId: string) => Promise<void> | void;
}) {
  const [savingSig, setSavingSig] = useState(false);

  if (!open || !template || !transaction) return null;

  const staffOptions = allUsers
    .filter((u) => u.isActive)
    .map((u) => ({
      value: u.id,
      label: u.fullName,
      sublabel: u.position,
    }));

  async function handleSignatoryChange(userId: string) {
    if (!onSelectSignatory || !userId) return;
    setSavingSig(true);
    try {
      await onSelectSignatory(userId);
    } finally {
      setSavingSig(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Certificate of Appearance"
      subtitle={`${transaction.fullName} · ${transaction.referenceCode}`}
      maxWidthClass="max-w-4xl"
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3 p-3.5 rounded-lg bg-slate-50 border border-slate-200 no-print">
          <div className="flex-1 min-w-[240px] max-w-sm">
            <SearchableSelect
              label="Certifying Staff Signatory"
              options={staffOptions}
              value={template.signatoryUserId || ''}
              onChange={(userId) => void handleSignatoryChange(userId)}
              placeholder="Choose staff who will sign..."
            />
            <p className="text-[11px] text-slate-500 mt-1">
              {savingSig
                ? 'Updating signatory...'
                : isWalkInAdmin
                  ? 'Admins can edit layout & text in the Certificate Builder tab.'
                  : 'Only admins can edit the certificate layout. You can select who signs above.'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => window.print()}
            className="px-4 py-2.5 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg whitespace-nowrap"
          >
            <i className="fa-solid fa-print mr-2" aria-hidden="true" />
            Print Certificate
          </button>
        </div>
        <CertificateSheet template={template} transaction={transaction} />
      </div>
    </Modal>
  );
}
