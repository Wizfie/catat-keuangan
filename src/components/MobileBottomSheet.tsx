import { X } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';

interface MobileBottomSheetProps {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
}

const DISMISS_DISTANCE_PX = 90;
const DISMISS_VELOCITY_PX_MS = 0.55;

/**
 * Native-like iOS/mobile bottom sheet with:
 * - Background scroll lock while open
 * - Pinned drag handle & header (touch-none)
 * - Swipe-down to close (from header anywhere, or from body when scrolled to top)
 * - Horizontally locked, overscroll-contained body (no wobbling / side-shift on iPhone)
 */
export function MobileBottomSheet({ open, onClose, title, children }: MobileBottomSheetProps) {
  const [dragY, setDragY] = useState(0);
  const [dragging, setDragging] = useState(false);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const startYRef = useRef<number | null>(null);
  const startXRef = useRef<number | null>(null);
  const startTimeRef = useRef<number>(0);
  const fromHeaderRef = useRef(false);
  const lockedDragRef = useRef(false);

  // Lock background page scroll while sheet is open
  useEffect(() => {
    if (!open) return;
    const prevBodyOverflow = document.body.style.overflow;
    const prevHtmlOverscroll = document.documentElement.style.overscrollBehavior;
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overscrollBehavior = 'none';
    setDragY(0);
    setDragging(false);

    return () => {
      document.body.style.overflow = prevBodyOverflow;
      document.documentElement.style.overscrollBehavior = prevHtmlOverscroll;
    };
  }, [open]);

  if (!open) return null;

  const beginTouch = (clientX: number, clientY: number, fromHeader: boolean) => {
    startXRef.current = clientX;
    startYRef.current = clientY;
    startTimeRef.current = Date.now();
    fromHeaderRef.current = fromHeader;
    lockedDragRef.current = fromHeader;
  };

  const moveTouch = (clientX: number, clientY: number) => {
    if (startYRef.current === null || startXRef.current === null) return;
    const dy = clientY - startYRef.current;
    const dx = clientX - startXRef.current;

    if (!lockedDragRef.current) {
      const atTop = (scrollRef.current?.scrollTop ?? 0) <= 0;
      if (dy > 6 && atTop && Math.abs(dy) > Math.abs(dx) * 1.2) {
        lockedDragRef.current = true;
      } else if (dy < -4 || Math.abs(dx) > Math.abs(dy)) {
        // User is scrolling content normally — do not hijack gesture
        startYRef.current = null;
        return;
      } else {
        return;
      }
    }

    const nextY = Math.max(0, dy);
    setDragging(true);
    setDragY(nextY);
  };

  const endTouch = () => {
    if (startYRef.current !== null && lockedDragRef.current) {
      const elapsed = Math.max(1, Date.now() - startTimeRef.current);
      const velocity = dragY / elapsed;
      if (dragY > DISMISS_DISTANCE_PX || (dragY > 40 && velocity > DISMISS_VELOCITY_PX_MS)) {
        setDragY(0);
        setDragging(false);
        startYRef.current = null;
        lockedDragRef.current = false;
        onClose();
        return;
      }
    }
    setDragY(0);
    setDragging(false);
    startYRef.current = null;
    startXRef.current = null;
    lockedDragRef.current = false;
  };

  const backdropOpacity = Math.max(0, 1 - dragY / 320);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center overflow-hidden overscroll-none bg-zinc-950/40 backdrop-blur-[1px] transition-opacity"
      style={{ opacity: dragging ? backdropOpacity : 1 }}
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
        style={{
          transform: dragY > 0 ? `translate3d(0, ${dragY}px, 0)` : undefined,
          transition: dragging ? 'none' : 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)',
        }}
        className="flex max-h-[92dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-2xl border-t border-border bg-card shadow-xl"
      >
        {/* Pinned drag handle & header */}
        <div
          className="shrink-0 touch-none select-none border-b border-border-subtle bg-card px-4 pb-3 pt-2.5"
          onTouchStart={(e) => {
            const t = e.touches[0];
            if (t) beginTouch(t.clientX, t.clientY, true);
          }}
          onTouchMove={(e) => {
            const t = e.touches[0];
            if (t) moveTouch(t.clientX, t.clientY);
          }}
          onTouchEnd={endTouch}
          onTouchCancel={endTouch}
        >
          <div className="mx-auto mb-2.5 h-1.5 w-10 rounded-full bg-input/90" />
          <div className="flex items-center justify-between gap-2">
            <h2 className="truncate text-sm font-semibold text-foreground">{title}</h2>
            <button
              type="button"
              onClick={onClose}
              aria-label="Tutup"
              className="rounded-md p-1 text-subtle-foreground transition hover:bg-muted hover:text-card-foreground"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {/* Scrollable & horizontally locked body */}
        <div
          ref={scrollRef}
          onTouchStart={(e) => {
            const t = e.touches[0];
            if (t) beginTouch(t.clientX, t.clientY, false);
          }}
          onTouchMove={(e) => {
            const t = e.touches[0];
            if (t) moveTouch(t.clientX, t.clientY);
          }}
          onTouchEnd={endTouch}
          onTouchCancel={endTouch}
          className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain touch-pan-y px-4 pb-[calc(1.5rem+env(safe-area-inset-bottom,0px))] pt-3"
        >
          <div className="min-w-0 max-w-full">{children}</div>
        </div>
      </div>
    </div>
  );
}
