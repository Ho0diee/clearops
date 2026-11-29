import { useCallback, useEffect, useRef, useState } from 'react';

interface WakeLockSentinelLike {
  released: boolean;
  release: () => Promise<void>;
  addEventListener: (type: 'release', listener: () => void) => void;
  removeEventListener: (type: 'release', listener: () => void) => void;
}

interface NavigatorWithWakeLock {
  wakeLock?: {
    request: (type: 'screen') => Promise<WakeLockSentinelLike>;
  };
}

export function useWakeLock() {
  const supported =
    typeof navigator !== 'undefined' &&
    Boolean((navigator as NavigatorWithWakeLock).wakeLock?.request);

  const [active, setActive] = useState(false);
  const sentinelRef = useRef<WakeLockSentinelLike | null>(null);
  const requestingRef = useRef(false);

  const requestWakeLock = useCallback(async () => {
    if (!supported || requestingRef.current) return;
    if (document.visibilityState !== 'visible') return;
    if (sentinelRef.current && !sentinelRef.current.released) {
      setActive(true);
      return;
    }

    requestingRef.current = true;
    try {
      const wl = (navigator as NavigatorWithWakeLock).wakeLock!;
      const sentinel = await wl.request('screen');
      sentinelRef.current = sentinel;
      setActive(!sentinel.released);

      const handleRelease = () => {
        setActive(false);
        sentinelRef.current = null;
      };
      sentinel.addEventListener('release', handleRelease);
    } catch {
      setActive(false);
    } finally {
      requestingRef.current = false;
    }
  }, [supported]);

  useEffect(() => {
    if (!supported) return;

    void requestWakeLock();

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void requestWakeLock();
      }
    };

    const onFirstGesture = () => {
      if (!sentinelRef.current || sentinelRef.current.released) {
        void requestWakeLock();
      }
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pointerdown', onFirstGesture, { passive: true });
    window.addEventListener('keydown', onFirstGesture, { passive: true });

    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pointerdown', onFirstGesture);
      window.removeEventListener('keydown', onFirstGesture);
      if (sentinelRef.current && !sentinelRef.current.released) {
        void sentinelRef.current.release().catch(() => {});
      }
      sentinelRef.current = null;
    };
  }, [supported, requestWakeLock]);

  return { supported, active, requestWakeLock };
}
