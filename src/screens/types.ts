import type { Track } from '../services/api';

export interface CacheStats {
  bytes: number;
  entries: number;
  cap: number;
}

/** Everything about playback that does not tick. */
export interface Now {
  track: Track | null;
  state: string;
  volume: number;
  cache: CacheStats;
}

export interface CommonProps {
  now: Now;
  /**
   * keepContext: the server already made this track current (a playlist start,
   * for example), so the app must not send its own play command — that would
   * replace the playlist context with a radio.
   */
  onPlay: (
    track: Track,
    options?: {
      keepContext?: boolean;
      /**
       * The tracks a skip would land on, in order: the engine fetches them
       * while this one plays so the next press starts from disk.
       */
      ahead?: Track[];
    },
  ) => void;
  onOpenPlayer: () => void;
  onToggle: () => void;
}
