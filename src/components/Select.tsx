import { Check, ChevronDown } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';

export interface SelectOption<T extends string = string> {
  value: T;
  label: string;
  description?: string;
  trailing?: ReactNode;
  icon?: ReactNode;
  group?: string;
  disabled?: boolean;
  keywords?: string;
}

interface SelectProps<T extends string = string> {
  value: T;
  onChange: (value: T) => void;
  options: SelectOption<T>[];
  placeholder?: string;
  size?: 'sm' | 'md';
  fullWidth?: boolean;
  minWidthClass?: string;
  className?: string;
  menuClassName?: string;
  disabled?: boolean;
  id?: string;
  name?: string;
  ariaLabel?: string;
  /** Optional custom text/node inside trigger when closed. Defaults to selected option icon + label. */
  renderValue?: (option: SelectOption<T>) => ReactNode;
  /** Optional minimum width in px for the popup menu. Defaults to trigger width. */
  menuMinWidth?: number;
  align?: 'start' | 'end';
}

interface MenuCoords {
  top: number;
  left: number;
  width: number;
  maxHeight: number;
  placement: 'bottom' | 'top';
}

export function Select<T extends string = string>({
  value,
  onChange,
  options,
  placeholder = 'Pilih...',
  size = 'md',
  fullWidth = true,
  minWidthClass,
  className = '',
  menuClassName = '',
  disabled = false,
  id,
  name,
  ariaLabel,
  renderValue,
  menuMinWidth,
  align = 'start',
}: SelectProps<T>) {
  const generatedId = useId();
  const listboxId = `${id ?? generatedId}-listbox`;

  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState<number>(-1);
  const [coords, setCoords] = useState<MenuCoords | null>(null);

  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const typeaheadRef = useRef<{ buffer: string; timer: number | null }>({ buffer: '', timer: null });

  const selectedIndex = useMemo(
    () => options.findIndex((o) => o.value === value),
    [options, value]
  );
  const selectedOption = selectedIndex >= 0 ? options[selectedIndex] : undefined;

  const groupedSections = useMemo(() => {
    const sections: Array<{ group?: string; items: Array<{ option: SelectOption<T>; index: number }> }> = [];
    options.forEach((option, index) => {
      const last = sections[sections.length - 1];
      if (!last || last.group !== option.group) {
        sections.push({ group: option.group, items: [{ option, index }] });
      } else {
        last.items.push({ option, index });
      }
    });
    return sections;
  }, [options]);

  const computePosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;

    const rect = trigger.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const margin = 8;
    const gap = 6;
    const desiredMax = 280;

    const spaceBelow = vh - rect.bottom - margin - gap;
    const spaceAbove = rect.top - margin - gap;
    const preferTop = spaceBelow < 180 && spaceAbove > spaceBelow;
    const placement: 'bottom' | 'top' = preferTop ? 'top' : 'bottom';
    const available = Math.max(120, placement === 'bottom' ? spaceBelow : spaceAbove);
    const maxHeight = Math.min(desiredMax, available);

    const targetWidth = Math.min(
      Math.max(rect.width, menuMinWidth ?? 0),
      vw - margin * 2
    );

    let left = align === 'end' ? rect.right - targetWidth : rect.left;
    if (left + targetWidth > vw - margin) left = vw - margin - targetWidth;
    if (left < margin) left = margin;

    const top = placement === 'bottom' ? rect.bottom + gap : rect.top - gap;

    setCoords({ top, left, width: targetWidth, maxHeight, placement });
  }, [align, menuMinWidth]);

  useLayoutEffect(() => {
    if (!open) return;
    computePosition();
  }, [open, computePosition]);

  useEffect(() => {
    if (!open) return;

    const handleOutside = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) {
        return;
      }
      setOpen(false);
    };

    const handleViewportChange = () => {
      computePosition();
    };

    const handleKeyGlobal = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };

    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('touchstart', handleOutside);
    window.addEventListener('resize', handleViewportChange);
    window.addEventListener('scroll', handleViewportChange, true);
    document.addEventListener('keydown', handleKeyGlobal);

    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('touchstart', handleOutside);
      window.removeEventListener('resize', handleViewportChange);
      window.removeEventListener('scroll', handleViewportChange, true);
      document.removeEventListener('keydown', handleKeyGlobal);
    };
  }, [open, computePosition]);

  useEffect(() => {
    if (!open) return;
    const initial = selectedIndex >= 0 ? selectedIndex : options.findIndex((o) => !o.disabled);
    setActiveIndex(initial);
  }, [open, selectedIndex, options]);

  useEffect(() => {
    if (!open || activeIndex < 0) return;
    const el = optionRefs.current[activeIndex];
    if (el) {
      el.scrollIntoView({ block: 'nearest' });
    }
  }, [open, activeIndex]);

  useEffect(() => {
    return () => {
      if (typeaheadRef.current.timer) {
        window.clearTimeout(typeaheadRef.current.timer);
      }
    };
  }, []);

  const findNextEnabled = (start: number, step: 1 | -1) => {
    if (options.length === 0) return -1;
    let idx = start;
    for (let i = 0; i < options.length; i++) {
      idx = (idx + step + options.length) % options.length;
      if (!options[idx].disabled) return idx;
    }
    return -1;
  };

  const commitSelection = (idx: number) => {
    const opt = options[idx];
    if (!opt || opt.disabled) return;
    onChange(opt.value);
    setOpen(false);
    triggerRef.current?.focus();
  };

  const handleTypeahead = (key: string) => {
    const state = typeaheadRef.current;
    state.buffer += key.toLowerCase();
    if (state.timer) window.clearTimeout(state.timer);
    state.timer = window.setTimeout(() => {
      state.buffer = '';
    }, 550);

    const start = open ? activeIndex : selectedIndex;
    for (let offset = 1; offset <= options.length; offset++) {
      const idx = (start + offset + options.length) % options.length;
      const opt = options[idx];
      if (opt.disabled) continue;
      const hay = `${opt.label} ${opt.keywords ?? ''}`.toLowerCase();
      if (hay.startsWith(state.buffer) || hay.includes(` ${state.buffer}`)) {
        if (open) {
          setActiveIndex(idx);
        } else {
          onChange(opt.value);
        }
        break;
      }
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (disabled) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!open) {
        setOpen(true);
      } else {
        setActiveIndex((prev) => findNextEnabled(prev < 0 ? -1 : prev, 1));
      }
      return;
    }

    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) {
        setOpen(true);
      } else {
        setActiveIndex((prev) => findNextEnabled(prev < 0 ? 0 : prev, -1));
      }
      return;
    }

    if (e.key === 'Home' && open) {
      e.preventDefault();
      const first = options.findIndex((o) => !o.disabled);
      if (first >= 0) setActiveIndex(first);
      return;
    }

    if (e.key === 'End' && open) {
      e.preventDefault();
      for (let i = options.length - 1; i >= 0; i--) {
        if (!options[i].disabled) {
          setActiveIndex(i);
          break;
        }
      }
      return;
    }

    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (!open) {
        setOpen(true);
      } else if (activeIndex >= 0) {
        commitSelection(activeIndex);
      }
      return;
    }

    if (e.key === 'Tab' && open) {
      setOpen(false);
      return;
    }

    if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      handleTypeahead(e.key);
    }
  };

  const sizeClasses =
    size === 'sm' ? 'h-8 px-2.5 text-xs gap-1.5 rounded-md' : 'h-9 px-3 text-xs gap-2 rounded-md';

  const hasGroups = groupedSections.some((s) => s.group);

  const menuNode =
    open && coords
      ? createPortal(
          <div
            ref={menuRef}
            id={listboxId}
            role="listbox"
            aria-label={ariaLabel}
            aria-activedescendant={
              activeIndex >= 0 ? `${listboxId}-opt-${activeIndex}` : undefined
            }
            onClick={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
            onTouchStart={(e) => e.stopPropagation()}
            className={`dropdown-popover fixed z-[70] overflow-y-auto overscroll-contain rounded-lg border border-border bg-popover p-1 shadow-lg ${
              coords.placement === 'top' ? 'dropdown-from-bottom' : 'dropdown-from-top'
            } ${menuClassName}`}
            style={{
              top: coords.placement === 'bottom' ? coords.top : undefined,
              bottom: coords.placement === 'top' ? window.innerHeight - coords.top : undefined,
              left: coords.left,
              width: coords.width,
              maxHeight: coords.maxHeight,
            }}
          >
            {options.length === 0 ? (
              <div className="px-3 py-4 text-center text-xs text-subtle-foreground">Tidak ada pilihan</div>
            ) : (
              groupedSections.map((section, sIdx) => (
                <div
                  key={section.group ?? `sec-${sIdx}`}
                  className={sIdx > 0 && hasGroups ? 'mt-1 border-t border-border-subtle pt-1' : ''}
                >
                  {section.group && (
                    <div className="px-2.5 py-1.5 text-[10px] font-semibold tracking-wider text-subtle-foreground uppercase">
                      {section.group}
                    </div>
                  )}
                  <div className="space-y-0.5">
                    {section.items.map(({ option, index }) => {
                      const isSelected = option.value === value;
                      const isActive = index === activeIndex;
                      return (
                        <button
                          key={option.value}
                          id={`${listboxId}-opt-${index}`}
                          ref={(el) => {
                            optionRefs.current[index] = el;
                          }}
                          type="button"
                          role="option"
                          aria-selected={isSelected}
                          aria-disabled={option.disabled || undefined}
                          disabled={option.disabled}
                          onMouseEnter={() => {
                            if (!option.disabled) setActiveIndex(index);
                          }}
                          onClick={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            commitSelection(index);
                          }}
                          className={`flex w-full items-center justify-between gap-2.5 rounded-md px-2.5 py-2 text-left text-xs transition-colors outline-none ${
                            option.disabled
                              ? 'cursor-not-allowed opacity-45'
                              : 'cursor-pointer'
                          } ${
                            isSelected
                              ? 'bg-primary-soft/70 text-primary-soft-foreground font-semibold'
                              : isActive
                                ? 'bg-muted text-foreground'
                                : 'text-card-foreground hover:bg-muted hover:text-foreground'
                          }`}
                        >
                          <div className="flex min-w-0 flex-1 items-center gap-2">
                            {option.icon && (
                              <span className="inline-flex shrink-0 items-center justify-center">
                                {option.icon}
                              </span>
                            )}
                            <div className="min-w-0 flex-1">
                              <div className="truncate leading-snug">{option.label}</div>
                              {option.description && (
                                <div
                                  className={`truncate text-[11px] font-normal leading-snug ${
                                    isSelected ? 'text-primary-soft-foreground opacity-80' : 'text-muted-foreground'
                                  }`}
                                >
                                  {option.description}
                                </div>
                              )}
                            </div>
                          </div>

                          <div className="flex shrink-0 items-center gap-1.5">
                            {option.trailing && (
                              <span
                                className={`text-[11px] font-medium tabular-nums ${
                                  isSelected ? 'text-primary-soft-foreground' : 'text-muted-foreground'
                                }`}
                              >
                                {option.trailing}
                              </span>
                            )}
                            <span
                              className={`flex h-4 w-4 shrink-0 items-center justify-center ${
                                isSelected ? 'text-primary' : 'opacity-0'
                              }`}
                              aria-hidden="true"
                            >
                              <Check size={13} strokeWidth={2.4} />
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))
            )}
          </div>,
          document.body
        )
      : null;

  return (
    <>
      {name && <input type="hidden" name={name} value={value} />}
      <button
        ref={triggerRef}
        id={id}
        type="button"
        disabled={disabled}
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listboxId}
        aria-label={ariaLabel}
        onClick={(e) => {
          e.stopPropagation();
          if (!disabled) setOpen((v) => !v);
        }}
        onKeyDown={handleKeyDown}
        className={`inline-flex items-center justify-between border font-medium shadow-2xs outline-none transition ${sizeClasses} ${
          fullWidth ? 'w-full' : 'w-auto'
        } ${minWidthClass ?? ''} ${
          disabled
            ? 'cursor-not-allowed border-border bg-muted text-subtle-foreground'
            : open
              ? 'border-primary bg-card text-foreground ring-2 ring-ring/15'
              : 'border-input bg-card text-foreground hover:bg-muted/80 focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-ring/15'
        } ${className}`}
      >
        <span className="flex min-w-0 flex-1 items-center gap-2 text-left">
          {selectedOption ? (
            renderValue ? (
              renderValue(selectedOption)
            ) : (
              <>
                {selectedOption.icon && (
                  <span className="inline-flex shrink-0 items-center justify-center">
                    {selectedOption.icon}
                  </span>
                )}
                <span className="truncate">{selectedOption.label}</span>
              </>
            )
          ) : (
            <span className="truncate text-subtle-foreground">{placeholder}</span>
          )}
        </span>
        <ChevronDown
          size={14}
          strokeWidth={2}
          className={`shrink-0 text-subtle-foreground transition-transform duration-150 ${
            open ? 'rotate-180 text-primary' : ''
          }`}
          aria-hidden="true"
        />
      </button>
      {menuNode}
    </>
  );
}
