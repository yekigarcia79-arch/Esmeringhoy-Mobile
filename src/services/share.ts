/**
 * The link a shared track travels as.
 *
 * Same shape Spotify hands out — `/track/<id>` with a share id and the
 * copy-link source — because people already recognise it, and because the
 * page behind it can open the app on a phone that has it and show the track
 * on one that does not.
 */
import type { Track } from './api';

export const SHARE_ORIGIN = 'https://esmeringhoy.pages.dev';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

function token(length: number): string {
  let out = '';
  for (let index = 0; index < length; index += 1) {
    out += ALPHABET[Math.floor(Math.random() * ALPHABET.length)];
  }
  return out;
}

export function shareUrl(track: Track): string {
  const si = token(16);
  const sci = encodeURIComponent(`esmeringhoy:card-config:${token(12)}`);
  return `${SHARE_ORIGIN}/track/${track.videoId}?si=${si}&utm_source=copy-link&sci=${sci}`;
}

/** The video id inside a link this app handed out, or null for anything else. */
export function trackIdFromUrl(url: string): string | null {
  const match = /^(?:https?:\/\/esmeringhoy\.pages\.dev\/track\/|esmeringhoy:\/\/track\/)([A-Za-z0-9_-]{11})/.exec(
    url,
  );
  return match ? match[1] : null;
}
