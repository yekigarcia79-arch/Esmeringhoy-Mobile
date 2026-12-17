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
  onPlay: (track: Track) => void;
  onOpenPlayer: () => void;
  onToggle: () => void;
}
