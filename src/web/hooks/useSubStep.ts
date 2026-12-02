import { useCallback, useState } from 'react';

// A step the interface splits in two or three screens (paying: the details, then "did you send it?"). The server
// knows only the trade's state, so the sub-step is the browser's: kept in sessionStorage under the trade and its
// state, it survives the page's polling and a reload, and starts over when the state changes (a new key).

// The sub-steps' names are part of the key, so two splits on one page (accepting and releasing) never share a value.
function key(tradeId: string, state: string, steps: readonly string[]): string {
  return `campfire.step:${tradeId}:${state}:${steps.join('|')}`;
}

function read<T extends string>(tradeId: string, state: string, steps: readonly T[]): T {
  try {
    const stored = sessionStorage.getItem(key(tradeId, state, steps));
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
        sessionStorage.setItem(key(tradeId, state, steps), next);
      } catch {
        // Not kept across a reload; the screen still changes.
      }
      setCurrent({ at: state, step: next });
    },
    // `steps` is a constant list at every call site, so its identity does not need to be a dependency.
    [tradeId, state],
  );
  return [step, go];
}
