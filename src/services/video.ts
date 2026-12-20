/**
 * Switching between a song and its music video.
 *
 * A track's own id is usually an art track: the album cover encoded as a still
 * with audio. The music video is a different upload, so watching it means
 * playing that upload instead — and going back means finding the audio track
 * behind the video. Both directions keep the pair, so a second toggle is a map
 * lookup rather than two searches.
 */
import { content, type Track } from './api';

const pairs = new Map<string, Track>();

export function rememberPair(videoId: string, audio: Track): void {
  if (videoId) pairs.set(videoId, audio);
}

export function pairedAudio(videoId?: string): Track | null {
  if (!videoId) return null;
  return pairs.get(videoId) ?? null;
}

/**
 * The catalogue sends a length as `durationSec`; the player reads `duration`.
 * Without it the clock drops to 0:00 until the new stream reports its own.
 */
function withDuration(found: Track | null): Track | null {
  if (!found) return null;
  const secs = found.duration ?? (found as { durationSec?: number }).durationSec ?? 0;
  return secs > 0 ? { ...found, duration: secs } : found;
}

/** The music video for a song, or null when the catalogue has none. */
export async function findVideo(track: Track): Promise<Track | null> {
  const res = await content.videoFind(track).catch(() => null);
  const found = withDuration(res?.ok ? res.data?.track ?? null : null);
  if (!found || !found.videoId || found.videoId === track.videoId) return null;
  return found;
}

/** The plain audio track for a video, or null when there is no separate one. */
export async function findSong(track: Track): Promise<Track | null> {
  const res = await content.songFind(track).catch(() => null);
  const found = withDuration(res?.ok ? res.data?.track ?? null : null);
  if (!found || !found.videoId || found.videoId === track.videoId) return null;
  return found;
}
