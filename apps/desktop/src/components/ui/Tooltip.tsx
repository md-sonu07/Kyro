import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

interface TooltipProps {
  label: string;
  shortcut?: string;
  position?: 'top' | 'bottom';
  align?: 'center' | 'left' | 'right';
  children: React.ReactNode;
}

const VIEWPORT_MARGIN = 8;
const TOOLTIP_GAP = 6;
const SHOW_DELAY_MS = 100;

export const Tooltip: React.FC<TooltipProps> = ({
  label,
  shortcut,
  position = 'top',
  align = 'center',
  children,
}) => {
  const triggerRef = useRef<HTMLSpanElement | null>(null);
  const tipRef = useRef<HTMLSpanElement | null>(null);
  const timerRef = useRef<number | null>(null);

  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{ left: number; top: number } | null>(null);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const handleShow = useCallback(() => {
    clearTimer();
    timerRef.current = window.setTimeout(() => {
      setOpen(true);
    }, SHOW_DELAY_MS);
  }, [clearTimer]);

  const handleHide = useCallback(() => {
    clearTimer();
    setOpen(false);
    setCoords(null);
  }, [clearTimer]);

  useEffect(() => clearTimer, [clearTimer]);

  const updatePosition = useCallback(() => {
    const triggerEl = triggerRef.current;
    const tipEl = tipRef.current;
    if (!triggerEl || !tipEl) return;

    const triggerRect = triggerEl.getBoundingClientRect();
    const tipRect = tipEl.getBoundingClientRect();

    let top =
      position === 'bottom'
        ? triggerRect.bottom + TOOLTIP_GAP
        : triggerRect.top - tipRect.height - TOOLTIP_GAP;

    if (position === 'top' && top < VIEWPORT_MARGIN) {
      top = triggerRect.bottom + TOOLTIP_GAP;
    } else if (
      position === 'bottom' &&
      top + tipRect.height > window.innerHeight - VIEWPORT_MARGIN
    ) {
      top = triggerRect.top - tipRect.height - TOOLTIP_GAP;
    }

    top = Math.max(
      VIEWPORT_MARGIN,
      Math.min(top, window.innerHeight - tipRect.height - VIEWPORT_MARGIN)
    );

    let left =
      align === 'left'
        ? triggerRect.left
        : align === 'right'
          ? triggerRect.right - tipRect.width
          : triggerRect.left + triggerRect.width / 2 - tipRect.width / 2;

    left = Math.max(
      VIEWPORT_MARGIN,
      Math.min(left, window.innerWidth - tipRect.width - VIEWPORT_MARGIN)
    );

    setCoords({ left, top });
  }, [align, position]);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
  }, [open, label, shortcut, updatePosition]);

  useEffect(() => {
    if (!open) return;
    const dismiss = () => handleHide();
    window.addEventListener('scroll', dismiss, true);
    window.addEventListener('resize', dismiss);
    return () => {
      window.removeEventListener('scroll', dismiss, true);
      window.removeEventListener('resize', dismiss);
    };
  }, [open, handleHide]);

  return (
    <>
      <span
        ref={triggerRef}
        className="inline-flex items-center"
        onMouseEnter={handleShow}
        onMouseLeave={handleHide}
        onFocus={handleShow}
        onBlur={handleHide}
        onPointerDown={handleHide}
      >
        {children}
      </span>
      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <span
            ref={tipRef}
            role="tooltip"
            style={{
              position: 'fixed',
              left: coords ? `${coords.left}px` : '0px',
              top: coords ? `${coords.top}px` : '0px',
              opacity: coords ? 1 : 0,
              zIndex: 9999,
            }}
            className="pointer-events-none transition-opacity duration-100 whitespace-nowrap rounded-md px-2 py-1 text-[10px] font-medium leading-none bg-[#18181B] text-[#FAFAFA] dark:bg-[#ECECEC] dark:text-[#171717] border border-white/10 dark:border-black/10 shadow-md flex items-center gap-1.5 select-none"
          >
            <span>{label}</span>
            {shortcut && (
              <kbd className="font-mono text-[9px] px-1 py-0.5 rounded bg-white/15 dark:bg-black/10 text-white/90 dark:text-[#171717]/80">
                {shortcut}
              </kbd>
            )}
          </span>,
          document.body
        )}
    </>
  );
};
