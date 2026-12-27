import { Info } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

interface InfoTooltipProps {
  text: string;
  align?: 'left' | 'center' | 'right';
}

interface SafeInsets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

interface TooltipPos {
  left: number;
  top: number;
  maxWidth: number;
  placement: 'top' | 'bottom';
  arrowLeft: number;
  ready: boolean;
}

const EDGE_PADDING = 12;
const GAP = 8;
const MAX_TOOLTIP_WIDTH = 250;

let cachedSafeInsets: SafeInsets | null = null;

function readSafeAreaInsets(forceRefresh = false): SafeInsets {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return { top: 0, right: 0, bottom: 0, left: 0 };
  }
  if (cachedSafeInsets && !forceRefresh) return cachedSafeInsets;
  const probe = document.createElement('div');
  probe.style.cssText =
    'position:fixed;top:0;left:0;width:0;height:0;visibility:hidden;pointer-events:none;' +
    'padding-top:env(safe-area-inset-top,0px);' +
    'padding-right:env(safe-area-inset-right,0px);' +
    'padding-bottom:env(safe-area-inset-bottom,0px);' +
    'padding-left:env(safe-area-inset-left,0px);';
  document.body.appendChild(probe);
  const cs = window.getComputedStyle(probe);
  const insets: SafeInsets = {
    top: parseFloat(cs.paddingTop) || 0,
    right: parseFloat(cs.paddingRight) || 0,
    bottom: parseFloat(cs.paddingBottom) || 0,
    left: parseFloat(cs.paddingLeft) || 0,
  };
  document.body.removeChild(probe);
  cachedSafeInsets = insets;
  return insets;
}

export function InfoTooltip({ text, align = 'center' }: InfoTooltipProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLSpanElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const tooltipRef = useRef<HTMLSpanElement>(null);
  const [pos, setPos] = useState<TooltipPos>({
    left: EDGE_PADDING,
    top: EDGE_PADDING,
    maxWidth: MAX_TOOLTIP_WIDTH,
    placement: 'top',
    arrowLeft: 16,
    ready: false,
  });

  const updatePosition = useCallback((refreshInsets = false) => {
    const btn = buttonRef.current;
    const tip = tooltipRef.current;
    if (!btn || !tip) return;

    const vv = window.visualViewport;
    const vw = vv?.width ?? window.innerWidth;
    const vh = vv?.height ?? window.innerHeight;
    const safe = readSafeAreaInsets(refreshInsets);

    const minLeft = safe.left + EDGE_PADDING;
    const maxRight = vw - safe.right - EDGE_PADDING;
    const minTop = safe.top + EDGE_PADDING;
    const maxBottom = vh - safe.bottom - EDGE_PADDING;

    const availWidth = Math.max(140, maxRight - minLeft);
    const maxWidth = Math.min(MAX_TOOLTIP_WIDTH, Math.floor(availWidth));

    const trigger = btn.getBoundingClientRect();

    // If the trigger scrolled completely out of the visible safe area, auto-close
    if (
      trigger.bottom < safe.top ||
      trigger.top > vh - safe.bottom ||
      trigger.right < safe.left ||
      trigger.left > vw - safe.right
    ) {
      setOpen(false);
      return;
    }

    // Measure tooltip at constrained maxWidth
    const tipRect = tip.getBoundingClientRect();
    const tipW = Math.min(tipRect.width || maxWidth, maxWidth);
    const tipH = tipRect.height || 36;

    const triggerCenterX = trigger.left + trigger.width / 2;
    let rawLeft: number;
    if (align === 'left') {
      rawLeft = trigger.left;
    } else if (align === 'right') {
      rawLeft = trigger.right - tipW;
    } else {
      rawLeft = triggerCenterX - tipW / 2;
    }

    const clampedLeft = Math.max(minLeft, Math.min(rawLeft, Math.max(minLeft, maxRight - tipW)));

    // Prefer placing above the icon; flip below if there isn't enough room inside safe area
    const topAbove = trigger.top - GAP - tipH;
    const topBelow = trigger.bottom + GAP;
    const fitsAbove = topAbove >= minTop;
    const fitsBelow = topBelow + tipH <= maxBottom;

    let placement: 'top' | 'bottom' = 'top';
    let rawTop = topAbove;
    if (!fitsAbove && (fitsBelow || maxBottom - trigger.bottom > trigger.top - minTop)) {
      placement = 'bottom';
      rawTop = topBelow;
    }

    const clampedTop = Math.max(minTop, Math.min(rawTop, Math.max(minTop, maxBottom - tipH)));
    const arrowLeft = Math.max(10, Math.min(tipW - 10, triggerCenterX - clampedLeft));

    setPos({
      left: Math.round(clampedLeft),
      top: Math.round(clampedTop),
      maxWidth,
      placement,
      arrowLeft: Math.round(arrowLeft),
      ready: true,
    });
  }, [align]);

  useLayoutEffect(() => {
    if (!open) {
      setPos((prev) => (prev.ready ? { ...prev, ready: false } : prev));
      return;
    }
    updatePosition(true);
    const raf = window.requestAnimationFrame(() => updatePosition(false));
    return () => window.cancelAnimationFrame(raf);
  }, [open, text, updatePosition]);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node | null;
      if (
        target &&
        containerRef.current &&
        !containerRef.current.contains(target) &&
        (!tooltipRef.current || !tooltipRef.current.contains(target))
      ) {
        setOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const handleResize = () => updatePosition(true);
    const handleScroll = () => updatePosition(false);

    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('touchstart', handleOutside, { passive: true });
    document.addEventListener('keydown', handleKey);
    window.addEventListener('resize', handleResize);
    window.addEventListener('orientationchange', handleResize);
    window.addEventListener('scroll', handleScroll, true);
    window.visualViewport?.addEventListener('resize', handleResize);
    window.visualViewport?.addEventListener('scroll', handleScroll);

    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('touchstart', handleOutside);
      document.removeEventListener('keydown', handleKey);
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('orientationchange', handleResize);
      window.removeEventListener('scroll', handleScroll, true);
      window.visualViewport?.removeEventListener('resize', handleResize);
      window.visualViewport?.removeEventListener('scroll', handleScroll);
    };
  }, [open, updatePosition]);

  return (
    <span
      ref={containerRef}
      className="relative inline-flex items-center align-middle"
      onPointerEnter={(e) => {
        if (e.pointerType === 'mouse') setOpen(true);
      }}
      onPointerLeave={(e) => {
        if (e.pointerType === 'mouse') setOpen(false);
      }}
    >
      <button
        ref={buttonRef}
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        onFocus={(e) => {
          if (e.currentTarget.matches(':focus-visible')) setOpen(true);
        }}
        onBlur={() => setOpen(false)}
        aria-label={text}
        aria-expanded={open}
        className="inline-flex h-4 w-4 items-center justify-center rounded-full text-zinc-400 transition hover:text-zinc-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/30"
      >
        <Info size={13} strokeWidth={1.9} />
      </button>

      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <span
            ref={tooltipRef}
            role="tooltip"
            data-preserve-theme="true"
            style={{
              position: 'fixed',
              left: pos.left,
              top: pos.top,
              maxWidth: pos.maxWidth,
              visibility: pos.ready ? 'visible' : 'hidden',
            }}
            className="pointer-events-none z-[80] w-max whitespace-normal break-words rounded-md border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-left text-[11px] font-normal leading-relaxed text-zinc-50 shadow-lg"
          >
            {text}
            <span
              aria-hidden="true"
              style={{ left: pos.arrowLeft }}
              className={`absolute h-2 w-2 -translate-x-1/2 rotate-45 border-zinc-800 bg-zinc-950 ${
                pos.placement === 'top'
                  ? '-bottom-1 border-r border-b'
                  : '-top-1 border-l border-t'
              }`}
            />
          </span>,
          document.body
        )}
    </span>
  );
}
