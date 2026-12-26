'use client';
import { useCallback, useEffect, useRef, useState } from 'react';

const PAUSE_AFTER_MS = 10 * 60_000;

/**
 * Runs `load` now and then every `everyMs`, but only while the tab is visible. After 10 minutes without any activity it
 * stops, so that a forgotten tab does not keep the free database awake. A new `key` loads again at once.
 */
export function usePolling(load: () => Promise<void>, everyMs: number, key = '') {
  const [paused, setPaused] = useState(false);
  const latest = useRef(load);
  latest.current = load;
  const lastActivity = useRef(0);
  const refresh = useCallback(() => latest.current(), []);

  useEffect(() => {
    if (paused) return;
    lastActivity.current = Date.now();
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;
    const run = async () => {
      clearTimeout(timer);
      if (Date.now() - lastActivity.current > PAUSE_AFTER_MS) return setPaused(true);
      if (document.visibilityState === 'visible') await latest.current();
      if (!stopped) timer = setTimeout(run, everyMs);
    };
    const active = () => (lastActivity.current = Date.now());
    const events = ['pointerdown', 'pointermove', 'keydown', 'scroll'] as const;
    events.forEach((e) => window.addEventListener(e, active, { passive: true, capture: true }));
    void run();
    return () => {
      stopped = true;
      clearTimeout(timer);
      events.forEach((e) => window.removeEventListener(e, active, { capture: true }));
    };
  }, [paused, everyMs, key]);

  return { paused, resume: () => setPaused(false), refresh };
}
