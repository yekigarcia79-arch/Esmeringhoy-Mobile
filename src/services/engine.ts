/**
 * Typed access to the native engine.
 *
 * The C++ engine owns playback state. Nothing here caches position or playing
 * flags: `state()` is read from the engine and events are mirrored verbatim.
 */
import { DeviceEventEmitter, NativeModules } from 'react-native';

export type PlaybackState = 'idle' | 'loading' | 'playing' | 'paused';

export interface Track {
  videoId: string;
  title: string;
  artist: string;
  album: string;
  duration: number;
  thumb: string;
}

export interface CacheStats {
  bytes: number;
  entries: number;
  cap: number;
}

export interface EngineSnapshot {
  state: PlaybackState;
  pos: number;
  duration: number;
  volume: number;
  track: Track | null;
  cache: CacheStats;
}

export interface EngineEvent {
  name:
    | 'player:position'
    | 'player:loading'
    | 'player:track-changed'
    | 'player:error'
    | 'player:idle'
    | 'preload:status'
    | 'download:progress'
    | 'download:done';
  /** Kotlin emits the engine payload as a JSON string; older paths send an object. */
  payload: Record<string, unknown> | string;
}

/**
 * Engine events cross the bridge as {name, payload} where payload is the JSON
 * text the native side emitted. Parse it once here instead of every consumer
 * guessing at the shape.
 */
export function eventPayload(event: EngineEvent): Record<string, unknown> {
  const raw: unknown = event.payload;
  if (typeof raw !== 'string') return (raw ?? {}) as Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export interface PlaylistRow {
  title: string;
  artist: string;
  album: string;
  dur: number;
}

export interface PlaylistImport {
  rows: PlaylistRow[];
  skipped: number;
}

interface NativeEngine {
  create(baseUrl: string | null): Promise<boolean>;
  setToken(token: string | null): Promise<void>;
  setVolume(volume: number): Promise<void>;
  load(trackJson: string): Promise<boolean>;
  playNext(): Promise<boolean>;
  playPrevious(): Promise<boolean>;
  togglePause(): Promise<boolean>;
  seek(secs: number): Promise<boolean>;
  stop(): Promise<void>;
  state(): Promise<string>;
  cacheStats(): Promise<string>;
  setCacheLimit(gb: number): Promise<boolean>;
  clearCache(): Promise<number>;
  preloadTargets(tracksJson: string): Promise<void>;
  warmUrls(tracksJson: string): Promise<void>;
  downloadTracks(tracksJson: string, key: string): Promise<void>;
  setPrefetch(tracksJson: string): Promise<void>;
  downloadedIds(): Promise<string>;
  removeTracks(tracksJson: string): Promise<number>;
  preloadStatus(): Promise<string>;
  importPlaylist(text: string, limit: number): Promise<string>;
  parseLyrics(lrc: string): Promise<string>;
  release(): Promise<void>;
}

const native = NativeModules.EsmEngine as NativeEngine | undefined;

if (!native) {
  // Loud on purpose: a silent no-op here looks like "the app is just quiet".
  console.error(
    '[EsmEngine] native module missing. The APK was built without the JNI library.',
  );
}

// DeviceEventEmitter rather than NativeEventEmitter: the module emits through
// RCTDeviceEventEmitter on the native side, and NativeEventEmitter additionally
// requires addListener/removeListeners to exist on the module — a requirement
// that turns into a startup crash when the runtime shape changes.
const EVENT_NAME = 'EsmEngineEvent';

export const engine = {
  isAvailable: Boolean(native),

  async create(baseUrl?: string): Promise<void> {
    if (!native) return;
    await native.create(baseUrl ?? null);
  },

  async setToken(token: string | null): Promise<void> {
    await native?.setToken(token);
  },

  async setVolume(volume: number): Promise<void> {
    await native?.setVolume(volume);
  },

  async load(track: Track): Promise<boolean> {
    if (!native) return false;
    return native.load(JSON.stringify(track));
  },

  async playNext(): Promise<boolean> {
    return (await native?.playNext()) ?? false;
  },

  async playPrevious(): Promise<boolean> {
    return (await native?.playPrevious()) ?? false;
  },

  async togglePause(): Promise<boolean> {
    return (await native?.togglePause()) ?? false;
  },

  async seek(secs: number): Promise<boolean> {
    return (await native?.seek(secs)) ?? false;
  },

  async stop(): Promise<void> {
    await native?.stop();
  },

  async snapshot(): Promise<EngineSnapshot> {
    const raw = (await native?.state()) ?? '{}';
    const parsed = JSON.parse(raw) as Partial<EngineSnapshot>;
    return {
      state: parsed.state ?? 'idle',
      pos: parsed.pos ?? 0,
      duration: parsed.duration ?? 0,
      volume: parsed.volume ?? 0,
      track: parsed.track ?? null,
      cache: parsed.cache ?? { bytes: 0, entries: 0, cap: 0 },
    };
  },

  async cacheStats(): Promise<CacheStats> {
    const raw = (await native?.cacheStats()) ?? '{}';
    const parsed = JSON.parse(raw) as Partial<CacheStats>;
    return { bytes: parsed.bytes ?? 0, entries: parsed.entries ?? 0, cap: parsed.cap ?? 0 };
  },

  async setCacheLimit(gb: number): Promise<boolean> {
    return (await native?.setCacheLimit(gb)) ?? false;
  },

  async clearCache(): Promise<number> {
    return (await native?.clearCache()) ?? 0;
  },

  async preloadTargets(tracks: Track[]): Promise<void> {
    await native?.preloadTargets(JSON.stringify(tracks));
  },

  /** Resolves stream URLs ahead of the tap for tracks already on screen. */
  async warmUrls(tracks: Array<{ videoId: string }>): Promise<void> {
    await native?.warmUrls(JSON.stringify(tracks));
  },

  /**
   * Downloads these tracks to the device. `key` comes back in every progress
   * event, so the row that started a playlist download can report its own
   * count while other batches and prefetches run underneath.
   */
  async download(tracks: Array<{ videoId: string }>, key: string): Promise<void> {
    await native?.downloadTracks(JSON.stringify(tracks.map(t => ({ videoId: t.videoId }))), key);
  },

  /**
   * The order a skip would follow. The engine fetches the first few while the
   * current track plays, which is what makes a skip land on a local file
   * instead of starting a network fetch.
   */
  async setPrefetch(tracks: Array<{ videoId: string }>): Promise<void> {
    await native?.setPrefetch(JSON.stringify(tracks.map(t => ({ videoId: t.videoId }))));
  },

  async downloadedIds(): Promise<string[]> {
    const raw = (await native?.downloadedIds()) ?? '[]';
    try {
      return JSON.parse(raw) as string[];
    } catch {
      return [];
    }
  },

  /** Deletes downloaded audio for these ids; answers how many tracks went. */
  async removeDownloads(ids: string[]): Promise<number> {
    return (await native?.removeTracks(JSON.stringify(ids))) ?? 0;
  },

  async preloadStatus(): Promise<Array<{ videoId: string; status: string }>> {
    return JSON.parse((await native?.preloadStatus()) ?? '[]');
  },

  async importPlaylist(text: string, limit = 500): Promise<PlaylistImport> {
    return JSON.parse((await native?.importPlaylist(text, limit)) ?? '{"rows":[],"skipped":0}');
  },

  async parseLyrics(lrc: string): Promise<{
    synced: boolean;
    lines: Array<{ time: number; text: string }>;
  }> {
    return JSON.parse(
      (await native?.parseLyrics(lrc)) ?? '{"synced":false,"lines":[]}',
    );
  },

  async release(): Promise<void> {
    await native?.release();
  },

  subscribe(handler: (event: EngineEvent) => void): () => void {
    if (!native) return () => undefined;
    const subscription = DeviceEventEmitter.addListener(EVENT_NAME, handler);
    return () => subscription.remove();
  },
};

export function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const index = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / Math.pow(1024, index);
  return `${value.toFixed(index === 0 ? 0 : 1)} ${units[index]}`;
}

export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}
