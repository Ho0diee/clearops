import { useCallback, useEffect, useRef } from 'react';
import type React from 'react';

const HOLD_MS = 450;
const MOVE_TOLERANCE_PX = 10;

/**
 * Returns a binder that turns any element into a press-and-hold target.
 * Only one press can be active at a time, so a single hook instance can
 * safely bind many elements (e.g. inside a .map()).
 * The click that follows a successful long-press is swallowed so the
 * element's normal tap action (expand/collapse) doesn't also fire.
 */
export function useLongPress() {
  const timerRef = useRef<number | null>(null);
  const startRef = useRef<{ x: number; y: number } | null>(null);
  const firedRef = useRef(false);

  const clear = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    startRef.current = null;
  }, []);

  useEffect(() => clear, [clear]);

  return useCallback(
    (onLongPress: () => void) => ({
      onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        firedRef.current = false;
        clear();
        startRef.current = { x: e.clientX, y: e.clientY };
        timerRef.current = window.setTimeout(() => {
          timerRef.current = null;
          firedRef.current = true;
          try {
            window.getSelection()?.removeAllRanges();
          } catch {
            /* ignore */
          }
          if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
            try {
              navigator.vibrate(10);
            } catch {
              /* ignore */
            }
          }
          onLongPress();
        }, HOLD_MS);
      },
      onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
        const start = startRef.current;
        if (!start) return;
        if (
          Math.abs(e.clientX - start.x) > MOVE_TOLERANCE_PX ||
          Math.abs(e.clientY - start.y) > MOVE_TOLERANCE_PX
        ) {
          clear();
        }
      },
      onPointerUp: clear,
      onPointerCancel: clear,
      onPointerLeave: clear,
      onContextMenu: (e: React.MouseEvent<HTMLElement>) => {
        e.preventDefault();
        try {
          window.getSelection()?.removeAllRanges();
        } catch {
          /* ignore */
        }
        if (firedRef.current) return;
        clear();
        onLongPress();
      },
      onClickCapture: (e: React.MouseEvent<HTMLElement>) => {
        if (firedRef.current) {
          e.preventDefault();
          e.stopPropagation();
          firedRef.current = false;
        }
      },
    }),
    [clear],
  );
}
