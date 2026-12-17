import { createContext, useContext } from 'react';

export interface Progress {
  /** Seconds elapsed. */
  pos: number;
  /** Track length in seconds, 0 while unknown. */
  duration: number;
}

export const ProgressContext = createContext<Progress>({ pos: 0, duration: 0 });

/**
 * Reading position, kept in its own context so ticking every 500 ms re-renders
 * the progress bar and the clock — not the screen that hosts them.
 */
export function useProgress(): Progress {
  return useContext(ProgressContext);
}
