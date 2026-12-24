/**
 * Esmeringhoy backend client.
 *
 * Endpoints and payloads are taken from the desktop implementation, not
 * invented: `/api/auth/*` from desktop/src-tauri/src/commands.rs, the rest from
 * public/js/app.js. Same base URL the C++ engine uses.
 */
import { NativeModules } from 'react-native';

export const API_BASE = 'https://esmeringhoy.pages.dev';

export interface ApiResult<T> {
  ok: boolean;
  status: number;
  data: T;
  error?: string;
}

export interface User {
  username: string;
  email?: string;
  id?: string;
  /** The name shown on the profile; empty means "use the username". */
  displayName?: string | null;
  /** A path or URL to the profile picture, null when there is none. */
  avatar?: string | null;
  [key: string]: unknown;
}

/** The full URL of the account picture, or undefined when there is none. */
export function avatarUri(user: User | null | undefined): string | undefined {
  const raw = user?.avatar;
  if (!raw) return undefined;
  return /^https?:\/\//.test(raw) ? raw : `${API_BASE}${raw}`;
}

/** What the activation link reports back once the app opens it. */
export type ActivationResult = {
  status: 'activated' | 'expired' | 'used' | 'invalid' | 'unreachable';
  email?: string;
};

export interface Track {
  videoId: string;
  title: string;
  artist?: string;
  album?: string;
  duration?: number;
  /** The catalogue's own name for the length; album and search rows carry this. */
  durationSec?: number;
  thumb?: string;
  /** "1.2M views" when the server knows the count. */
  plays?: string;
  /** Set on a video result: this upload is the picture, not the art track. */
  video?: boolean;
}

export interface Artist {
  name: string;
  thumb?: string;
  browseId?: string;
}

export interface Catalog {
  ready?: boolean;
  /** Artists, not tracks — /api/catalog maps cat.artists.country. */
  country?: Artist[];
  global?: Artist[];
  trending?: Track[];
  countryName?: string;
}

export interface LyricLine {
  time?: number;
  t?: number;
  text?: string;
}

export interface Lyrics {
  loaded?: boolean;
  synced?: boolean;
  instrumental?: boolean;
  notFound?: boolean;
  plain?: string;
  lines?: LyricLine[];
  sourceName?: string;
}

/** What /api/import/spotify answers: playlist name plus artist/title rows. */
export interface ImportRows {
  name?: string;
  rows?: unknown[];
  cover?: string;
}

export interface AlbumRef {
  id: string;
  title: string;
  year?: string;
  thumb?: string;
  section?: string;
}

export interface Playlist {
  id: string;
  name: string;
  count?: number;
  /** The imported playlist's own picture, when it came from Spotify. */
  cover?: string;
}

export interface AppSnapshot {
  rev?: number;
  view?: string;
  status?: string;
  transport?: string;
  shuffle?: boolean;
  repeat?: string | boolean;
  volume?: number;
  hasCurrent?: boolean;
  current?: Track | null;
  results?: Track[];
  artistHit?: Artist | null;
  /** True while the server is still filling the rest of a search's list. */
  searchFill?: boolean;
  queue?: Track[];
  queueCount?: number;
  playlists?: Playlist[];
  recent?: Track[];
  picks?: Track[];
  mix?: Track[];
  searches?: string[];
  jump?: Track[];
  countryName?: string;
  /** Artists this account follows — the same list the gate waits on. */
  artists?: string[];
  selectedArtists?: string[];
  /** True while the account follows nobody: the app opens on the picker. */
  artistGate?: boolean;
  lyrics?: Lyrics;
  lyricsPending?: boolean;
  /** Seconds added to every lyric time on the current track, set from the lyrics sheet. */
  lyOffset?: number;
  /** Where this track was left last time, so playback can pick it up again. */
  resume?: { p: number; d: number } | null;
  /** The one track that was left unfinished, and where — the saved place. */
  saved?: SavedPlace | null;
  /** The song a video upload was found for, when the current track is a video. */
  videoOf?: Track | null;
  [key: string]: unknown;
}

export interface SavedPlace {
  track: Track;
  /** Seconds already played. */
  p: number;
  /** The track's length, which the place is measured against. */
  d: number;
}

export interface AuthConfig {
  turnstileRequired: boolean;
  turnstileSiteKey: string;
}

let token: string | null = null;

function engineModule(): { setToken(token: string | null): Promise<void> } | undefined {
  return NativeModules.EsmEngine;
}

export function currentToken(): string | null {
  return token;
}

export async function setSessionToken(next: string | null): Promise<void> {
  token = next;
  // The C++ engine authenticates its own requests (stream, cmd, ended), so the
  // token has to reach both sides or playback 401s while the UI looks signed in.
  await engineModule()?.setToken(next);
}

// Every request names the app: the edge in front of the API resets connections
// carrying React Native's default okhttp agent, and `x-esm-client` marks the
// caller as native so the browser-only Turnstile gate is skipped
// (functions/_lib/turnstile.js in the site repo).
const CLIENT_HEADERS: Record<string, string> = {
  accept: 'application/json',
  'user-agent': 'Esmeringhoy-Android/1.0',
  'x-esm-client': 'android/1.0.0',
};

// React Native reports a failed fetch as `TypeError: Network request failed`,
// which is internal wording, not something to put on screen. Callers render
// `error` verbatim, so the sentence is written for a person here, once.
const OFFLINE = 'No connection to Esmeringhoy. Check your network and try again.';

// What React Native's fetch throws when the request never completed: the
// platform wording, not a server answer.
const NETWORK_FAILURE = /network request failed|failed to fetch|network error|aborted/i;

// React Native's own HTTP client is built with every timeout disabled, so a
// stalled connection never fails and never retries. Each attempt gets its own
// ceiling here; what it really buys is a hung request turning into an attempt
// the retry loop can make again.
const ATTEMPT_TIMEOUT_MS = 15000;

/**
 * Turns anything thrown on the way to a request into a line worth showing.
 * A network drop reads as a dropped connection; anything else keeps its own
 * message, minus the JavaScript type name in front of it.
 */
export function readableError(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error ?? '');
  if (NETWORK_FAILURE.test(text)) return OFFLINE;
  return text.replace(/^TypeError:\s*/i, '').trim() || 'Something went wrong. Try again.';
}

// React Native ships a partial URL polyfill, so the query string of a redirect
// target is read by hand instead of through searchParams.
function queryValue(url: string, key: string): string | null {
  const match = new RegExp(`[?&]${key}=([^&#]*)`).exec(url);
  return match ? decodeURIComponent(match[1]) : null;
}

async function once<T>(
  method: string,
  path: string,
  body?: unknown,
  extra?: Record<string, string>,
): Promise<ApiResult<T>> {
  const headers: Record<string, string> = { ...CLIENT_HEADERS, ...extra };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (token) headers.authorization = `Bearer ${token}`;

  const controller = new AbortController();
  const ceiling = setTimeout(() => controller.abort(), ATTEMPT_TIMEOUT_MS);
  try {
    const response = await fetch(`${API_BASE}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
    const text = await response.text();
    let data: unknown = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    const error =
      !response.ok && data && typeof data === 'object' && 'error' in data
        ? String((data as { error: unknown }).error)
        : response.ok
          ? undefined
          : `HTTP ${response.status}`;
    return { ok: response.ok, status: response.status, data: data as T, error };
  } catch (error) {
    return { ok: false, status: 0, data: null as T, error: readableError(error) };
  } finally {
    clearTimeout(ceiling);
  }
}

// TLS handshakes to the API get reset on this phone's link often enough that a
// single attempt shows up as "Network request failed". Reads are idempotent, so
// they get re-tried before a screen gives up and renders an error.
async function request<T>(
  method: string,
  path: string,
  body?: unknown,
  extra?: Record<string, string>,
): Promise<ApiResult<T>> {
  // A TLS handshake that gets reset — the common failure on this phone's link —
  // never reaches the server, so an auth write can safely try again. Other
  // writes stay single-shot: /api/cmd mutates player state, and a retry could
  // apply the same queue change twice.
  const attempts = method === 'GET' ? 3 : path.startsWith('/api/auth/') ? 3 : 1;
  let result: ApiResult<T> = { ok: false, status: 0, data: null as T, error: OFFLINE };
  for (let attempt = 0; attempt < attempts; attempt++) {
    result = await once<T>(method, path, body, extra);
    if (result.status !== 0) return result;
    if (attempt + 1 < attempts) {
      await new Promise<void>(resolve => setTimeout(() => resolve(), 300 * (attempt + 1)));
    }
  }
  if (result.status === 0 && method !== 'GET') {
    // A dead link fails everything; an edge that drops one request still
    // answers a cheap read. Naming the right one stops the message blaming the
    // network for something the network did fine.
    const probe = await once<{ ok?: boolean }>('GET', '/api/auth/config');
    if (probe.status !== 0) return { ...result, error: 'The server dropped that request. Try again.' };
  }
  return result;
}

const get = <T>(path: string, extra?: Record<string, string>) => request<T>('GET', path, undefined, extra);
const post = <T>(path: string, body?: unknown) => request<T>('POST', path, body);
const del = <T>(path: string) => request<T>('DELETE', path);

// ------------------------------------------------------------------- auth
export const auth = {
  config: () => get<{ turnstileRequired?: boolean; turnstileSiteKey?: string }>('/api/auth/config'),

  login: (username: string, password: string, turnstileToken?: string) =>
    // `code: 'pending'` on a 403 means the password was right but the mailbox
    // was never activated; `email` is the address the link went to.
    post<{ token?: string; user?: User; error?: string; code?: string; email?: string }>('/api/auth/login', {
      username: username.trim(),
      password,
      token: true,
      ...(turnstileToken ? { turnstileToken } : {}),
    }),

  register: (
    username: string,
    password: string,
    options: { email?: string; invite?: string; terms?: boolean; turnstileToken?: string } = {},
  ) =>
    // A successful registration answers `{ pending: true, email, message }`
    // with no token: the account exists but is locked until the emailed link
    // is opened, so the client must not sign in here.
    post<{
      token?: string;
      user?: User;
      pending?: boolean;
      email?: string;
      message?: string;
      warning?: string;
      mailFailed?: boolean;
      error?: string;
      code?: string;
    }>('/api/auth/register', {
      username: username.trim(),
      password,
      token: true,
      ...(options.email ? { email: options.email.trim() } : {}),
      ...(options.invite ? { invite: options.invite.trim() } : {}),
      ...(options.terms ? { terms: true } : {}),
      ...(options.turnstileToken ? { turnstileToken: options.turnstileToken } : {}),
    }),

  resendActivation: (email: string) =>
    post<{ ok?: boolean; message?: string; error?: string }>('/api/auth/activation/resend', {
      email: email.trim(),
    }),

  /**
   * Opens the token from the emailed link.
   *
   * The route is a browser navigation, so it answers with a redirect to the
   * sign-in page and puts the outcome in that URL. React Native follows the
   * redirect and exposes where it landed as `response.url`.
   */
  activate: async (token: string): Promise<ActivationResult> => {
    try {
      const response = await fetch(
        `${API_BASE}/api/auth/activate?token=${encodeURIComponent(token)}`,
        { headers: CLIENT_HEADERS },
      );
      const landed = response.url || '';
      const email = queryValue(landed, 'email') ?? undefined;
      if (queryValue(landed, 'activated') === '1') return { status: 'activated', email };
      const reason = queryValue(landed, 'activation');
      if (reason === 'expired') return { status: 'expired', email };
      if (reason === 'used') return { status: 'used', email };
      return { status: reason === 'invalid' ? 'invalid' : 'unreachable', email };
    } catch {
      return { status: 'unreachable' };
    }
  },

  startEmail: (email: string, turnstileToken?: string) =>
    post<{ ok?: boolean }>('/api/auth/email/start', {
      email: email.trim(),
      ...(turnstileToken ? { turnstileToken } : {}),
    }),

  verifyEmail: (email: string, code: string) =>
    post<{ token?: string; user?: User }>('/api/auth/email/verify', {
      email: email.trim(),
      code: code.trim(),
      token: true,
    }),

  me: () => get<{ user?: User }>('/api/auth/me'),
  logout: () => post<unknown>('/api/auth/logout'),
};

// ----------------------------------------------------------------- profile
// The display name and the picture live on the account, so every client
// that signs in reads them back from /api/auth/me.
export const profile = {
  saveName: (displayName: string) =>
    post<{ user?: User; error?: string }>('/api/profile', { displayName }),
  saveAvatar: (image: string) =>
    post<{ user?: User; error?: string }>('/api/profile/avatar', { image }),
  removeAvatar: () => del<{ user?: User; error?: string }>('/api/profile/avatar'),
};

// ---------------------------------------------------------------- content
// Read-only endpoints. Navigation and mutation go through `cmd` below: the
// backend keeps view, queue, playlists and lyrics in a server-side state
// machine (functions/_lib/player.js), so there is no /playlist/{id} route.
export const content = {
  catalog: () => get<Catalog>('/api/catalog'),
  state: () => get<AppSnapshot>('/api/state'),
  search: (query: string) =>
    get<{ tracks?: Track[] }>(`/api/v1/search?q=${encodeURIComponent(query)}`),
  // These three are startsWith routes in the Function, not `path ===` — which
  // is why they looked absent the first time. Playlist detail is what the
  // playlist screen was missing.
  playlist: (id: string) =>
    get<{
      id?: string;
      name?: string;
      count?: number;
      cover?: string;
      duration?: number;
      tracks?: Track[];
    }>(`/api/playlist/${id}`),
  // The artist page answers with a header, top songs and a discography; the
  // album route answers with a header and its track list.
  artistPage: (id: string) =>
    get<{
      name?: string;
      description?: string;
      thumb?: string;
      tracks?: Track[];
      albums?: AlbumRef[];
    }>(`/api/artist/${id}`),
  albumPage: (id: string) =>
    get<{
      title?: string;
      subtitle?: string;
      meta?: string;
      thumb?: string;
      tracks?: Track[];
    }>(`/api/album/${id}`),
  // Public route: a shared link only carries the video id, so the title and
  // picture behind it are fetched by id rather than by search.
  // no-cache: React Native's HTTP cache keeps a response for its max-age, and
  // a stale share card is a wrong picture for an hour.
  track: (videoId: string) =>
    get<{ track?: Track }>(`/api/track/${videoId}`, { 'cache-control': 'no-cache' }),
  importSpotify: (url: string) => post<ImportRows>('/api/import/spotify', { url }),
  importMatch: (rows: unknown) => post<{ tracks?: Track[] }>('/api/import/match', { rows }),
  // A song's own id is usually an art track — the cover encoded as a still.
  // This asks the backend for the music video of it, and back again for the
  // audio track behind a video.
  videoFind: (track: Track) =>
    get<{ track?: Track | null }>(
      `/api/videofind?title=${encodeURIComponent(track.title || '')}` +
        `&artist=${encodeURIComponent(track.artist || '')}` +
        `&id=${encodeURIComponent(track.videoId)}` +
        `&dur=${encodeURIComponent(String(track.duration ?? track.durationSec ?? 0))}`,
      { 'cache-control': 'no-cache' },
    ),
  songFind: (track: Track) =>
    get<{ track?: Track | null }>(
      `/api/songfind?title=${encodeURIComponent(track.title || '')}` +
        `&artist=${encodeURIComponent(track.artist || '')}`,
      { 'cache-control': 'no-cache' },
    ),
};

// ------------------------------------------------------------------- cmd
// The full dispatch surface from player.js: back, setView, search, play,
// playList, queueAppend/Next/PlayAt/Remove/Move/Clear, playlistCreate/Add/
// Remove/Move/Rename/Delete/Import/Play, next, prev, transport, togglePlay,
// volume, shuffle, repeat, lyricsCycle, lyricsOffset, followArtist,
// toggleArtist, changeArtists, clearArtists, buildMix, skipGate, ended.
export function cmd(command: string, extra: Record<string, unknown> = {}) {
  return post<AppSnapshot>('/api/cmd', { cmd: command, ...extra });
}

export const setView = (view: string) => cmd('setView', { view });

// Payload keys taken from player.js: volume takes `pct` 0-100, transport takes
// `state`, queue ops take `index`, playlist ops take `id`.
export const player = {
  togglePlay: () => cmd('togglePlay'),
  next: (pos = 0, dur = 0) => cmd('next', { pos, dur }),
  prev: () => cmd('prev'),
  transport: (state: 'idle' | 'loading' | 'playing' | 'paused') => cmd('transport', { state }),
  volume: (pct: number) => cmd('volume', { pct }),
  shuffle: () => cmd('shuffle'),
  setShuffle: (on: boolean) => cmd('shuffle', { on }),
  repeat: () => cmd('repeat'),
  buildMix: () => cmd('buildMix'),
  // Absolute seconds, stored per track by the server so the shift outlives
  // the app and applies on every device.
  lyricsOffset: (sec: number) => cmd('lyricsOffset', { sec }),
  // Where a track was left, with the length that place is measured against.
  // The track travels with it so the shelf can draw the card without
  // another lookup.
  savePosition: (track: Track, pos: number, dur: number) =>
    cmd('savePosition', { videoId: track.videoId, track, pos, dur }),
  // An album's Play button: the album's tracks become the queue and nothing
  // else plays — no radio when the last one ends.
  playAlbum: (tracks: Track[]) => cmd('playAlbum', { tracks }),
};

export const queueOps = {
  playAt: (index: number) => cmd('queuePlayAt', { index }),
  append: (track: Track) => cmd('queueAppend', { track }),
  playNext: (track: Track) => cmd('queueNext', { track }),
  remove: (index: number) => cmd('queueRemove', { index }),
  move: (index: number, delta: number) => cmd('queueMove', { index, delta }),
  clear: () => cmd('queueClear'),
};

export const playlistOps = {
  create: (name: string) => cmd('playlistCreate', { name }),
  remove: (id: string) => cmd('playlistDelete', { id }),
  rename: (id: string, name: string) => cmd('playlistRename', { id, name }),
  add: (id: string, track: Track) => cmd('playlistAdd', { id, track }),
  removeAt: (id: string, index: number) => cmd('playlistRemove', { id, index }),
  move: (id: string, index: number, delta: number) => cmd('playlistMove', { id, index, delta }),
  // shuffle starts the same playlist from a random track and keeps the
  // shuffle pass inside it — the queue is cleared either way, so nothing from
  // the library can slip in.
  play: (id: string, index = 0, shuffle = false) => cmd('playlistPlay', { id, index, shuffle }),
  importTracks: (name: string, tracks: Track[], cover = '') =>
    cmd('playlistImport', { name, tracks, cover }),
};

export const importOps = {
  spotify: (url: string) => post<ImportRows>('/api/import/spotify', { url }),
  match: (rows: unknown[]) => post<{ tracks?: Track[] }>('/api/import/match', { rows }),
};
