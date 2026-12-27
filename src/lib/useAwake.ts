import { useCallback, useEffect, useRef, useState } from 'react';

const IDLE_MS = 3500;

/** The buttons only exist while someone is using them: the rest of the time it is just the deck. */
export function useAwake(): { awake: boolean; wake: () => void } {
  const [awake, setAwake] = useState(true);
  const timer = useRef(0);
  const wake = useCallback(() => {
    setAwake(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setAwake(false), IDLE_MS);
  }, []);

  useEffect(() => {
    wake();
    window.addEventListener('pointermove', wake);
    window.addEventListener('pointerdown', wake);
    window.addEventListener('touchstart', wake, { passive: true });
    return () => {
      window.clearTimeout(timer.current);
      window.removeEventListener('pointermove', wake);
      window.removeEventListener('pointerdown', wake);
      window.removeEventListener('touchstart', wake);
    };
  }, [wake]);

  return { awake, wake };
}

/** Keeps the screen on. Browsers drop the lock when the tab is hidden, so it asks again on return. */
export function useScreenOn(active = true): void {
  useEffect(() => {
    if (!active) return;
    let lock: WakeLockSentinel | null = null;
    let alive = true;
    const request = async () => {
      if (document.visibilityState !== 'visible') return;
      const next = await navigator.wakeLock?.request('screen').catch(() => null);
      if (alive) lock = next ?? null;
      else void next?.release();
    };
    void request();
    document.addEventListener('visibilitychange', request);
    return () => {
      alive = false;
      document.removeEventListener('visibilitychange', request);
      void lock?.release();
    };
  }, [active]);
}
