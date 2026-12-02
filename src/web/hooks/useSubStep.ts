import { useCallback, useState } from 'react';

// A step the interface splits in two or three screens (paying: the details, then "did you send it?"). The server
// knows only the trade's state, so the sub-step is the browser's: kept in sessionStorage under the trade and its
// state, it survives the page's polling and a reload, and starts over when the state changes (a new key).

function key(tradeId: string, state: string): string {
  return `campfire.step:${tradeId}:${state}`;
}

function read<T extends string>(tradeId: string, state: string, steps: readonly T[]): T {
  try {
    const stored = sessionStorage.getItem(key(tradeId, state));
    if (stored && (steps as readonly string[]).includes(stored)) return stored as T;
  } catch {
    // Storage blocked (private mode on some browsers): start at the first sub-step.
  }
  return steps[0];
}

export function useSubStep<T extends string>(tradeId: string, state: string, steps: readonly T[]): [T, (next: T) => void] {
  const [current, setCurrent] = useState<{ at: string; step: T }>(() => ({ at: state, step: read(tradeId, state, steps) }));
  // A new state of the trade is a new step: read again rather than keep the previous state's sub-step.
  const step = current.at === state ? current.step : read(tradeId, state, steps);
  const go = useCallback(
    (next: T) => {
      try {
        sessionStorage.setItem(key(tradeId, state), next);
      } catch {
        // Not kept across a reload; the screen still changes.
      }
      setCurrent({ at: state, step: next });
    },
    [tradeId, state],
  );
  return [step, go];
}
