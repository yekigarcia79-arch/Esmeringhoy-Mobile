import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

import { content, playlistOps, queueOps, type Track } from './services/api';

/**
 * Liked tracks.
 *
 * The backend has no like endpoint, so "Liked Songs" is an ordinary playlist on
 * the account: liking adds to it, unliking removes, and it shows up in Library
 * like any other list. One account, every device.
 *
 * shortcut: a playlist named "Liked Songs" is the collection; renaming or
 * deleting it starts a fresh empty one, <upgrade to a real like endpoint when
 * the backend grows one>.
 */
const LIKED_NAME = 'Liked Songs';

interface LikesValue {
  ids: Set<string>;
  toggle: (track: Track) => Promise<void>;
  ready: boolean;
}

const LikesContext = createContext<LikesValue>({
  ids: new Set(),
  toggle: async () => undefined,
  ready: false,
});

export function useLikes(): LikesValue {
  return useContext(LikesContext);
}

async function likedPlaylistId(create: boolean): Promise<string | null> {
  const state = await content.state();
  const found = state.data?.playlists?.find(p => p.name === LIKED_NAME);
  if (found) return found.id;
  if (!create) return null;
  const made = await playlistOps.create(LIKED_NAME);
  return made.data?.playlists?.find(p => p.name === LIKED_NAME)?.id ?? null;
}

export function LikesProvider({ children }: { children: React.ReactNode }): React.JSX.Element {
  const [ids, setIds] = useState<Set<string>>(new Set());
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let alive = true;
    void (async () => {
      const id = await likedPlaylistId(false).catch(() => null);
      if (!alive) return;
      if (id) {
        const list = await content.playlist(id).catch(() => null);
        if (!alive) return;
        setIds(new Set((list?.data?.tracks ?? []).map(t => t.videoId)));
      }
      setReady(true);
    })();
    return () => {
      alive = false;
    };
  }, []);

  const toggle = useCallback(
    async (track: Track) => {
      const already = ids.has(track.videoId);
      setIds(prev => {
        const next = new Set(prev);
        if (already) next.delete(track.videoId);
        else next.add(track.videoId);
        return next;
      });

      try {
        const id = await likedPlaylistId(!already);
        if (!id) throw new Error('no playlist');
        if (already) {
          const list = await content.playlist(id);
          const index = (list.data?.tracks ?? []).findIndex(t => t.videoId === track.videoId);
          if (index >= 0) await playlistOps.removeAt(id, index);
        } else {
          await playlistOps.add(id, track);
        }
      } catch {
        // Put the optimistic flip back on failure.
        setIds(prev => {
          const next = new Set(prev);
          if (already) next.add(track.videoId);
          else next.delete(track.videoId);
          return next;
        });
      }
    },
    [ids],
  );

  const value = useMemo(() => ({ ids, toggle, ready }), [ids, ready, toggle]);
  return <LikesContext.Provider value={value}>{children}</LikesContext.Provider>;
}

// ------------------------------------------------------------ track actions

interface ActionsValue {
  openMenu: (track: Track) => void;
}

const ActionsContext = createContext<ActionsValue>({ openMenu: () => undefined });

export function useTrackActions(): ActionsValue {
  return useContext(ActionsContext);
}

export function TrackActionsProvider({
  openMenu,
  children,
}: {
  openMenu: (track: Track) => void;
  children: React.ReactNode;
}): React.JSX.Element {
  const value = useMemo(() => ({ openMenu }), [openMenu]);
  return <ActionsContext.Provider value={value}>{children}</ActionsContext.Provider>;
}

/** Queue append used by the long-press menu. */
export function addToQueue(track: Track): Promise<unknown> {
  return queueOps.append(track).then(result => {
    // The engine's queue lives on the server; nothing local to update.
    if (!result.ok) throw new Error(result.error ?? 'could not queue that track');
    return result;
  });
}
