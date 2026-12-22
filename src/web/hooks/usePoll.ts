import { useCallback, useEffect, useRef, useState } from 'react';
import { pagePresence, shouldPoll } from '../presence';
import { pushActive } from '../push';

export interface PollState<T> {
  data: T | undefined;
  error: unknown;
  loading: boolean;
  /** Loads again now (the "Try again" buttons). */
  reload: () => void;
}

/**
 * Runs `load` now and then every `intervalMs` (once if omitted). A refresh that fails keeps the last
 * good data and reports the error; `key` restarts the cycle when what to load changes.
 *
 * The refreshes pause while nobody is looking (presence.ts) and one runs on return. `live` marks a trade in
 * progress, which keeps refreshing for a while in a visible tab nobody touches, unless a push will wake it.
 */
export function usePoll<T>(load: () => Promise<T>, key: string, intervalMs?: number, { live = false } = {}): PollState<T> {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  // The latest `load`, so a new closure on every render does not restart the timer.
  const loadRef = useRef(load);
  loadRef.current = load;
  const liveRef = useRef(live);
  liveRef.current = live;

  useEffect(() => {
    let current = true;
    const run = () => {
      loadRef.current().then(
        (value) => {
          if (!current) return;
          setData(value);
          setError(null);
          setLoading(false);
        },
        (err: unknown) => {
          if (!current) return;
          setError(err);
          setLoading(false);
        },
      );
    };
    setLoading(true);
    run();
    let timer: ReturnType<typeof setInterval> | undefined;
    let stopWaiting: (() => void) | undefined;
    if (intervalMs) {
      const presence = pagePresence();
      timer = setInterval(() => {
        if (shouldPoll(presence.get(), liveRef.current, pushActive())) run();
      }, intervalMs);
      stopWaiting = presence.onReturn(run);
    }
    return () => {
      current = false;
      clearInterval(timer);
      stopWaiting?.();
    };
  }, [key, intervalMs, attempt]);

  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  return { data, error, loading, reload };
}
