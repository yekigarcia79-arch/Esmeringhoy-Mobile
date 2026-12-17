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
  [key: string]: unknown;
}

export interface Track {
  videoId: string;
  title: string;
  artist?: string;
  album?: string;
  duration?: number;
  thumb?: string;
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
  queue?: Track[];
  queueCount?: number;
  playlists?: Playlist[];
  recent?: Track[];
  picks?: Track[];
  mix?: Track[];
  searches?: string[];
  jump?: Track[];
  countryName?: string;
  lyrics?: Lyrics;
  lyricsPending?: boolean;
  [key: string]: unknown;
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

async function once<T>(
  method: string,
  path: string,
  body?: unknown,
): Promise<ApiResult<T>> {
  const headers: Record<string, string> = {
    accept: 'application/json',
    // React Native's default agent is "okhttp/4.x", and the edge in front of
    // the API resets connections carrying it, which surfaced as
    // "Network request failed" on every read. Naming the app fixes that and
    // matches what the native engine already sends.
    'user-agent': 'Esmeringhoy-Android/1.0',
    // Marks the native client. The API treats this as an already-verified
    // caller and skips the browser-only Turnstile gate
    // (functions/_lib/turnstile.js in the site repo).
    'x-esm-client': 'android/1.0.0',
  };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (token) headers.authorization = `Bearer ${token}`;

  try {
    const response = await fetch(`${API_BASE}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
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
    return { ok: false, status: 0, data: null as T, error: String(error) };
  }
}

// TLS handshakes to the API get reset on this phone's link often enough that a
// single attempt shows up as "Network request failed". Reads are idempotent, so
// they get re-tried before a screen gives up and renders an error.
async function request<T>(
  method: string,
  path: string,
  body?: unknown,
): Promise<ApiResult<T>> {
  const attempts = method === 'GET' ? 3 : 1;
  let result: ApiResult<T> = { ok: false, status: 0, data: null as T, error: 'Network request failed' };
  for (let attempt = 0; attempt < attempts; attempt++) {
    result = await once<T>(method, path, body);
    if (result.status !== 0) return result;
    if (attempt + 1 < attempts) {
      await new Promise<void>(resolve => setTimeout(() => resolve(), 400 * (attempt + 1)));
    }
  }
  return result;
}

const get = <T>(path: string) => request<T>('GET', path);
const post = <T>(path: string, body?: unknown) => request<T>('POST', path, body);

// ------------------------------------------------------------------- auth
export const auth = {
  config: () => get<{ turnstileRequired?: boolean; turnstileSiteKey?: string }>('/api/auth/config'),

  login: (username: string, password: string, turnstileToken?: string) =>
    post<{ token?: string; user?: User }>('/api/auth/login', {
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
    post<{ token?: string; user?: User }>('/api/auth/register', {
      username: username.trim(),
      password,
      token: true,
      ...(options.email ? { email: options.email.trim() } : {}),
      ...(options.invite ? { invite: options.invite.trim() } : {}),
      ...(options.terms ? { terms: true } : {}),
      ...(options.turnstileToken ? { turnstileToken: options.turnstileToken } : {}),
    }),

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
    get<{ id?: string; name?: string; count?: number; tracks?: Track[] }>(`/api/playlist/${id}`),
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
  importSpotify: (url: string) => post<ImportRows>('/api/import/spotify', { url }),
  importMatch: (rows: unknown) => post<{ tracks?: Track[] }>('/api/import/match', { rows }),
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
  repeat: () => cmd('repeat'),
  buildMix: () => cmd('buildMix'),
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
  play: (id: string, index = 0) => cmd('playlistPlay', { id, index }),
  importTracks: (name: string, tracks: Track[]) => cmd('playlistImport', { name, tracks }),
};

export const importOps = {
  spotify: (url: string) => post<ImportRows>('/api/import/spotify', { url }),
  match: (rows: unknown[]) => post<{ tracks?: Track[] }>('/api/import/match', { rows }),
};
