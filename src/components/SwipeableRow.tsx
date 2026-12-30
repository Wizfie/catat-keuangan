import { Pencil, Trash2, X } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';

interface SwipeSecondaryAction {
  label: string;
  icon?: ReactNode;
  onClick: () => void;
  /** Tailwind bg classes for the revealed swipe button (default: bg-primary active:bg-primary-hover) */
  className?: string;
}

interface SwipeableRowProps {
  /** Enables swipe-left & long-press gestures (typically true in Mobile View). */
  enabled: boolean;
  /** Label shown in the long-press confirmation sheet (e.g. transaction or wallet name). */
  itemLabel: string;
  onDelete: () => void;
  onEdit?: () => void;
  onTap?: () => void;
  secondaryAction?: SwipeSecondaryAction;
  className?: string;
  roundedClass?: string;
  children: ReactNode;
}

const BUTTON_WIDTH = 76;
const FULL_SWIPE_DELETE = 180;
const LONG_PRESS_MS = 480;

export function SwipeableRow({
  enabled,
  itemLabel,
  onDelete,
  onEdit,
  onTap,
  secondaryAction,
  className = '',
  roundedClass = 'rounded-xl',
  children,
}: SwipeableRowProps) {
  const revealWidth = secondaryAction ? BUTTON_WIDTH * 2 : 84;
  const maxSlide = secondaryAction ? BUTTON_WIDTH * 2 + 56 : 190;
  const [offsetX, setOffsetX] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [pressModalOpen, setPressModalOpen] = useState(false);

  const startX = useRef(0);
  const startY = useRef(0);
  const baseOffset = useRef(0);
  const directionLock = useRef<'none' | 'horizontal' | 'vertical'>('none');
  const didGesture = useRef(false);
  const longPressTimer = useRef<number | null>(null);

  const clearLongPress = () => {
    if (longPressTimer.current !== null) {
      window.clearTimeout(longPressTimer.current);
      longPressTimer.current = null;
    }
  };

  useEffect(() => {
    if (!enabled) {
      setOffsetX(0);
      setPressModalOpen(false);
    }
    return clearLongPress;
  }, [enabled]);

  if (!enabled) {
    return (
      <div className={className} onClick={onTap}>
        {children}
      </div>
    );
  }

  const startPointer = (clientX: number, clientY: number) => {
    startX.current = clientX;
    startY.current = clientY;
    baseOffset.current = offsetX;
    directionLock.current = 'none';
    didGesture.current = false;
    setDragging(true);

    clearLongPress();
    longPressTimer.current = window.setTimeout(() => {
      didGesture.current = true;
      setDragging(false);
      setOffsetX(0);
      if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
        navigator.vibrate(14);
      }
      setPressModalOpen(true);
    }, LONG_PRESS_MS);
  };

  const movePointer = (clientX: number, clientY: number) => {
    if (!dragging) return;
    const dx = clientX - startX.current;
    const dy = clientY - startY.current;

    if (Math.abs(dx) > 8 || Math.abs(dy) > 8) {
      clearLongPress();
    }

    if (directionLock.current === 'none') {
      if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy) * 1.2) {
        directionLock.current = 'horizontal';
      } else if (Math.abs(dy) > 10) {
        directionLock.current = 'vertical';
        setDragging(false);
        return;
      } else {
        return;
      }
    }

    if (directionLock.current === 'horizontal') {
      didGesture.current = true;
      const raw = baseOffset.current + dx;
      const clamped = Math.max(-maxSlide, Math.min(0, raw));
      setOffsetX(clamped);
    }
  };

  const endPointer = () => {
    clearLongPress();
    if (!dragging) return;
    setDragging(false);

    if (!secondaryAction && offsetX <= -FULL_SWIPE_DELETE) {
      setOffsetX(0);
      if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
        navigator.vibrate(14);
      }
      onDelete();
      return;
    }

    if (offsetX <= -revealWidth / 2) {
      setOffsetX(-revealWidth);
    } else {
      setOffsetX(0);
    }
  };

  const handleClick = () => {
    if (didGesture.current) {
      didGesture.current = false;
      return;
    }
    if (offsetX < 0) {
      setOffsetX(0);
      return;
    }
    onTap?.();
  };

  return (
    <>
      <div className={`relative overflow-hidden select-none ${roundedClass} ${className}`}>
        {/* Revealed Actions Behind Row */}
        <div className="absolute inset-y-0 right-0 flex items-stretch">
          {secondaryAction && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setOffsetX(0);
                secondaryAction.onClick();
              }}
              className={`flex w-[76px] flex-col items-center justify-center gap-1 text-[11px] font-medium text-primary-foreground transition ${
                secondaryAction.className ?? 'bg-primary active:bg-primary-hover'
              }`}
              aria-label={`${secondaryAction.label} ${itemLabel}`}
            >
              {secondaryAction.icon}
              <span>{secondaryAction.label}</span>
            </button>
          )}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setOffsetX(0);
              onDelete();
            }}
            className={`flex ${secondaryAction ? 'w-[76px]' : 'w-[84px]'} flex-col items-center justify-center gap-1 bg-expense-strong text-[11px] font-medium text-expense-foreground transition active:opacity-90`}
            aria-label={`Hapus ${itemLabel}`}
          >
            <Trash2 size={15} />
            <span>Hapus</span>
          </button>
        </div>

        {/* Foreground Slideable Surface */}
        <div
          onTouchStart={(e) => {
            if (e.touches.length === 1) {
              startPointer(e.touches[0].clientX, e.touches[0].clientY);
            }
          }}
          onTouchMove={(e) => {
            if (e.touches.length === 1) {
              movePointer(e.touches[0].clientX, e.touches[0].clientY);
            }
          }}
          onTouchEnd={endPointer}
          onTouchCancel={endPointer}
          onMouseDown={(e) => {
            if (e.button === 0) startPointer(e.clientX, e.clientY);
          }}
          onMouseMove={(e) => {
            if (dragging) movePointer(e.clientX, e.clientY);
          }}
          onMouseUp={endPointer}
          onMouseLeave={() => {
            if (dragging) endPointer();
          }}
          onClick={handleClick}
          style={{
            transform: `translateX(${offsetX}px)`,
            transition: dragging ? 'none' : 'transform 200ms cubic-bezier(0.22, 1, 0.36, 1)',
          }}
          className="relative z-10 bg-card touch-pan-y"
        >
          {children}
        </div>
      </div>

      {/* Long-Press Action Sheet */}
      {pressModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-zinc-950/40 p-3 backdrop-blur-[1px]"
          onClick={() => setPressModalOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-xl border border-border bg-card p-3 shadow-xl space-y-2"
          >
            <div className="flex items-center justify-between border-b border-border-subtle pb-2">
              <p className="truncate text-xs font-semibold text-foreground">{itemLabel}</p>
              <button
                type="button"
                onClick={() => setPressModalOpen(false)}
                className="rounded-md p-1 text-subtle-foreground hover:bg-muted"
              >
                <X size={14} />
              </button>
            </div>

            {secondaryAction && (
              <button
                type="button"
                onClick={() => {
                  setPressModalOpen(false);
                  secondaryAction.onClick();
                }}
                className="flex h-10 w-full items-center justify-center gap-2 rounded-md bg-primary text-xs font-medium text-primary-foreground hover:bg-primary-hover"
              >
                {secondaryAction.icon} {secondaryAction.label}
              </button>
            )}

            {onEdit && (
              <button
                type="button"
                onClick={() => {
                  setPressModalOpen(false);
                  onEdit();
                }}
                className="flex h-10 w-full items-center justify-center gap-2 rounded-md border border-border bg-card text-xs font-medium text-foreground hover:bg-muted"
              >
                <Pencil size={14} /> Edit
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                setPressModalOpen(false);
                onDelete();
              }}
              className="flex h-10 w-full items-center justify-center gap-2 rounded-md bg-expense-strong text-xs font-medium text-expense-foreground hover:opacity-90"
            >
              <Trash2 size={14} /> Hapus
            </button>

            <button
              type="button"
              onClick={() => setPressModalOpen(false)}
              className="flex h-9 w-full items-center justify-center rounded-md text-xs font-medium text-muted-foreground hover:bg-muted"
            >
              Batal
            </button>
          </div>
        </div>
      )}
    </>
  );
}
