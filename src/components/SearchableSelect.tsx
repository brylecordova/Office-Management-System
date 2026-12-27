import { useEffect, useId, useMemo, useRef, useState } from 'react';

export interface SelectOption {
  value: string;
  label: string;
  sublabel?: string;
  disabled?: boolean;
}

interface BaseProps {
  label?: string;
  options: SelectOption[];
  placeholder?: string;
  searchPlaceholder?: string;
  disabled?: boolean;
  required?: boolean;
  id?: string;
  emptyText?: string;
  className?: string;
  ariaLabel?: string;
}

interface SingleSelectProps extends BaseProps {
  multiple?: false;
  value: string;
  onChange: (value: string) => void;
}

interface MultiSelectProps extends BaseProps {
  multiple: true;
  values: string[];
  onChange: (values: string[]) => void;
}

export type SearchableSelectProps = SingleSelectProps | MultiSelectProps;

/**
 * Accessible, keyboard-navigable searchable dropdown supporting both single and multi-select.
 * Used uniformly across every dropdown in the application.
 */
export function SearchableSelect(props: SearchableSelectProps) {
  const generatedId = useId();
  const controlId = props.id || generatedId;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const selectedValues = props.multiple ? props.values : props.value ? [props.value] : [];

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return props.options;
    return props.options.filter(
      (opt) =>
        opt.label.toLowerCase().includes(q) ||
        (opt.sublabel || '').toLowerCase().includes(q) ||
        opt.value.toLowerCase().includes(q),
    );
  }, [props.options, query]);

  useEffect(() => {
    if (!open) return;
    setActiveIndex(0);
    const t = setTimeout(() => searchInputRef.current?.focus(), 20);
    const onOutsideClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onOutsideClick);
    document.addEventListener('keydown', onEscape);
    return () => {
      clearTimeout(t);
      document.removeEventListener('mousedown', onOutsideClick);
      document.removeEventListener('keydown', onEscape);
    };
  }, [open]);

  function handleSelect(option: SelectOption) {
    if (option.disabled) return;
    if (props.multiple) {
      const exists = props.values.includes(option.value);
      const next = exists
        ? props.values.filter((v) => v !== option.value)
        : [...props.values, option.value];
      props.onChange(next);
    } else {
      props.onChange(option.value);
      setOpen(false);
      setQuery('');
    }
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        if (!props.disabled) setOpen(true);
      }
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => (prev + 1) % Math.max(1, filtered.length));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) => (prev - 1 + Math.max(1, filtered.length)) % Math.max(1, filtered.length));
    } else if (e.key === 'Enter' && filtered[activeIndex]) {
      e.preventDefault();
      handleSelect(filtered[activeIndex]);
    }
  }

  const displayText = (() => {
    if (selectedValues.length === 0) return props.placeholder || 'Select an option...';
    if (props.multiple) {
      if (selectedValues.length === 1) {
        return props.options.find((o) => o.value === selectedValues[0])?.label || '1 selected';
      }
      const names = selectedValues
        .map((val) => props.options.find((o) => o.value === val)?.label)
        .filter(Boolean);
      if (names.length <= 2) return names.join(', ');
      return `${names.slice(0, 2).join(', ')} +${names.length - 2} more`;
    }
    return props.options.find((o) => o.value === props.value)?.label || props.placeholder || 'Select an option...';
  })();

  return (
    <div ref={containerRef} className={`relative w-full ${props.className || ''}`}>
      {props.label && (
        <label
          htmlFor={controlId}
          className="block text-xs font-medium text-slate-700 mb-1.5"
        >
          {props.label}
          {props.required && <span className="text-red-600 ml-0.5">*</span>}
        </label>
      )}
      <button
        id={controlId}
        type="button"
        disabled={props.disabled}
        aria-label={props.ariaLabel || props.label || props.placeholder || 'Searchable dropdown'}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => !props.disabled && setOpen((v) => !v)}
        onKeyDown={handleKeyDown}
        className={`w-full min-h-[40px] px-3 py-2 text-left text-sm rounded-lg border transition-colors flex items-center justify-between gap-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
          props.disabled
            ? 'bg-slate-100 border-slate-200 text-slate-400 cursor-not-allowed'
            : open
              ? 'bg-white border-blue-600 text-slate-900'
              : 'bg-white border-slate-300 hover:border-slate-400 text-slate-900'
        }`}
      >
        <span className={`truncate ${selectedValues.length === 0 ? 'text-slate-400' : 'text-slate-900'}`}>
          {displayText}
        </span>
        <i
          className={`fa-solid fa-chevron-down text-xs text-slate-400 shrink-0 transition-transform ${
            open ? 'rotate-180 text-blue-600' : ''
          }`}
          aria-hidden="true"
        />
      </button>

      {open && (
        <div
          role="listbox"
          aria-multiselectable={props.multiple || undefined}
          className="absolute z-50 mt-1.5 w-full min-w-[220px] bg-white border border-slate-300 rounded-lg shadow-xl overflow-hidden anim-panel-enter"
        >
          <div className="p-2 border-b border-slate-100 bg-slate-50/70">
            <div className="relative">
              <i
                className="fa-solid fa-magnifying-glass text-xs text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2"
                aria-hidden="true"
              />
              <input
                ref={searchInputRef}
                type="text"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setActiveIndex(0);
                }}
                onKeyDown={handleKeyDown}
                placeholder={props.searchPlaceholder || 'Type to search...'}
                aria-label="Search options"
                className="w-full pl-8 pr-7 py-1.5 text-sm bg-white border border-slate-200 rounded-md focus:outline-none focus:border-blue-600"
              />
              {query && (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => setQuery('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                >
                  <i className="fa-solid fa-xmark text-xs" aria-hidden="true" />
                </button>
              )}
            </div>
          </div>

          <ul className="max-h-60 overflow-y-auto py-1 divide-y divide-slate-50">
            {filtered.length === 0 ? (
              <li className="px-3 py-4 text-center text-xs text-slate-500">
                {props.emptyText || 'No matching options'}
              </li>
            ) : (
              filtered.map((opt, idx) => {
                const isSelected = selectedValues.includes(opt.value);
                const isActive = idx === activeIndex;
                return (
                  <li key={opt.value}>
                    <button
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      disabled={opt.disabled}
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => handleSelect(opt)}
                      className={`w-full px-3 py-2 text-left text-sm flex items-center justify-between gap-2 transition-colors ${
                        opt.disabled
                          ? 'text-slate-300 cursor-not-allowed'
                          : isSelected
                            ? 'bg-blue-50 text-blue-800'
                            : isActive
                              ? 'bg-slate-100 text-slate-900'
                              : 'text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="font-medium truncate">{opt.label}</div>
                        {opt.sublabel && (
                          <div className="text-xs text-slate-500 truncate">{opt.sublabel}</div>
                        )}
                      </div>
                      {props.multiple ? (
                        <span
                          className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 text-[10px] ${
                            isSelected
                              ? 'bg-blue-700 border-blue-700 text-white'
                              : 'border-slate-300 bg-white'
                          }`}
                        >
                          {isSelected && <i className="fa-solid fa-check" aria-hidden="true" />}
                        </span>
                      ) : (
                        isSelected && (
                          <i className="fa-solid fa-check text-xs text-blue-700 shrink-0" aria-hidden="true" />
                        )
                      )}
                    </button>
                  </li>
                );
              })
            )}
          </ul>

          {props.multiple && selectedValues.length > 0 && (
            <div className="px-3 py-2 border-t border-slate-100 bg-slate-50 flex items-center justify-between text-xs">
              <span className="text-slate-600 tabular-nums">{selectedValues.length} selected</span>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="font-medium text-blue-700 hover:text-blue-800"
              >
                Done
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
