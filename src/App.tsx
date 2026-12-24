import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, BackHandler, Linking, StyleSheet, Text, View } from 'react-native';

import { AuthScreen } from './AuthScreen';
import { AlbumScreen } from './screens/Album';
import { ArtistPicker } from './screens/ArtistPicker';
import { ArtistScreen } from './screens/Artist';
import { EditProfileScreen } from './screens/EditProfile';
import { HomeScreen } from './screens/Home';
import { ImportScreen } from './screens/Import';
import { LibraryScreen } from './screens/Library';
import { LyricsScreen } from './screens/Lyrics';
import { PlayerScreen } from './screens/Player';
import { PlaylistScreen } from './screens/Playlist';
import { ProfileScreen } from './screens/Profile';
import { QueueScreen } from './screens/Queue';
import { SearchScreen } from './screens/Search';
import { UpdateScreen } from './screens/Update';
import type { Now } from './screens/types';
import { auth, cmd, content, type Track, type User } from './services/api';
import { engine, eventPayload, formatTime, type EngineSnapshot } from './services/engine';
import { clearSession, loadSession, updateCachedUser } from './services/session';
import { updater, type UpdateCheck } from './services/updater';
import { trackIdFromUrl } from './services/share';
import { ProgressContext, type Progress } from './playback';
import { TabBar, type TabKey } from './components/TabBar';
import { TrackMenu } from './components/TrackMenu';
import { LikesProvider, TrackActionsProvider } from './likes';
import { DownloadsProvider } from './downloads';
import { MiniPlayer } from './components/MiniPlayer';
import { Icon } from './components/Icon';
import { Press } from './components/Press';
import { Sheet } from './components/Sheet';
import { Spin } from './components/Primitives';
import { color, radius, space, type } from './theme/theme';

const EMPTY_NOW: Now = {
  track: null,
  state: 'idle',
  volume: 0.7,
  cache: { bytes: 0, entries: 0, cap: 0 },
};

type Overlay = 'player' | 'queue' | 'lyrics' | 'playlist' | 'artist' | 'album' | 'import' | 'profile' | 'update';

class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { message: string | null }
> {
  state = { message: null as string | null };

  static getDerivedStateFromError(error: unknown) {
    return { message: error instanceof Error ? error.message : String(error) };
  }

  componentDidCatch(error: unknown) {
    console.error('[Esm] render error', error);
  }

  render() {
    if (this.state.message) {
      return (
        <View style={styles.fatalScreen}>
          <View style={styles.fatalIcon}>
            <Icon name="x" size={18} tint={color.danger} />
          </View>
          <Text style={styles.fatalTitle}>Something broke</Text>
          <Text style={styles.fatalBody}>{this.state.message}</Text>
        </View>
      );
    }
    return this.props.children;
  }
}

export default function App(): React.JSX.Element {
  return (
    <ErrorBoundary>
      <Shell />
    </ErrorBoundary>
  );
}

function friendlyError(raw: string): string {
  if (raw.includes('BAD_HTTP_STATUS')) return 'The stream is unavailable right now. Tap play to retry.';
  if (raw.includes('NETWORK') || raw.includes('Connection reset')) {
    return 'The connection dropped. Tap play to retry.';
  }
  return raw;
}

function sameNow(a: Now, b: EngineSnapshot): boolean {
  return (
    a.track?.videoId === b.track?.videoId &&
    a.state === b.state &&
    a.volume === b.volume &&
    a.cache.bytes === b.cache.bytes &&
    a.cache.entries === b.cache.entries &&
    a.cache.cap === b.cache.cap
  );
}

function Shell(): React.JSX.Element {
  const [now, setNow] = useState<Now>(EMPTY_NOW);
  const [progress, setProgress] = useState<Progress>({ pos: 0, duration: 0 });
  const [ready, setReady] = useState(false);
  const [fatal, setFatal] = useState<string | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  // A new account has nobody followed, so the server puts it behind its artist
  // gate. The tabs stay unmounted until that gate is answered.
  const [gate, setGate] = useState<'checking' | 'open' | 'done'>('checking');
  const [tab, setTab] = useState<TabKey>('home');
  const [searchSeed, setSearchSeed] = useState<string | undefined>(undefined);
  const [playlistId, setPlaylistId] = useState<string | null>(null);
  const [artistId, setArtistId] = useState<string | null>(null);
  const [albumId, setAlbumId] = useState<string | null>(null);
  const [menuTrack, setMenuTrack] = useState<Track | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  // Bumped whenever a sheet closes, so lists that changed behind it reload.
  const [dataRev, setDataRev] = useState(0);
  const noteTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [overlay, setOverlay] = useState<Overlay | null>(null);
  const [sheetVisible, setSheetVisible] = useState(false);
  // The launch check's answer, handed to the update sheet so it does not
  // ask GitHub a second time. Null means "check when the sheet opens".
  const [updateInitial, setUpdateInitial] = useState<UpdateCheck | null>(null);
  const updateChecked = useRef(false);
  const mounted = useRef(true);
  const polling = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The newest playhead the engine reported, readable from timers without
  // dragging a render through on every tick.
  const lastPos = useRef<Track | null>(null);
  const lastPlace = useRef({ id: '', pos: 0, dur: 0 });

  const apply = useCallback((next: EngineSnapshot) => {
    lastPos.current = next.track;
    lastPlace.current = { id: next.track?.videoId ?? '', pos: next.pos, dur: next.duration };
    setProgress(prev =>
      Math.abs(prev.pos - next.pos) > 0.02 || prev.duration !== next.duration
        ? { pos: next.pos, duration: next.duration }
        : prev,
    );
    setNow(prev => (sameNow(prev, next) ? prev : {
      track: next.track,
      state: next.state,
      volume: next.volume,
      cache: next.cache,
    }));
  }, []);

  const refresh = useCallback(async () => {
    try {
      const next = await engine.snapshot();
      if (mounted.current) apply(next);
    } catch {
      /* engine busy; the poll catches up */
    }
  }, [apply]);

  useEffect(() => {
    mounted.current = true;

    const boot = async () => {
      if (!engine.isAvailable) {
        setFatal('Native engine module missing — the JNI library did not load.');
        setAuthChecked(true);
        return;
      }
      try {
        await engine.create();
        if (mounted.current) setReady(true);
      } catch (error) {
        if (mounted.current) setFatal(String(error));
      }
      const restored = await loadSession();
      if (mounted.current) {
        setUser(restored);
        setAuthChecked(true);
      }
    };
    void boot();

    const unsubscribe = engine.subscribe(event => {
      if (!mounted.current) return;
      if (event.name === 'player:error') {
        setFatal(friendlyError(String(eventPayload(event).message ?? 'playback error')));
      }
    });

    return () => {
      mounted.current = false;
      unsubscribe();
    };
  }, []);

  // The engine is polled on a timer rather than every frame: 500 ms while a
  // track is playing, slower when it is not. Reading position into its own
  // state keeps ticks from re-rendering the screens.
  useEffect(() => {
    if (!ready) return undefined;
    let cancelled = false;

    const tick = async () => {
      const next = await engine.snapshot().catch(() => null);
      if (cancelled) return;
      if (next) apply(next);
      polling.current = setTimeout(tick, next?.state === 'playing' ? 500 : 1200);
    };
    polling.current = setTimeout(tick, 250);

    return () => {
      cancelled = true;
      if (polling.current) clearTimeout(polling.current);
    };
  }, [apply, ready]);

  const onToggle = useCallback(async () => {
    // An errored player ignores play() until it is re-prepared, so the first
    // tap after a failed load re-opens the current track instead.
    const track = now.track;
    if (now.state === 'idle' && track) {
      await engine.load({
        videoId: track.videoId,
        title: track.title,
        artist: track.artist ?? '',
        album: track.album ?? '',
        duration: track.duration ?? 0,
        thumb: track.thumb ?? '',
      });
      await refresh();
      return;
    }
    const wasPlaying = now.state === 'playing';
    await engine.togglePause();
    // The pause happens in the native player, so the server would otherwise
    // keep believing the track is playing and start the next one when a
    // background radio fill lands after the track ends.
    void cmd('transport', { paused: wasPlaying });
    await refresh();
  }, [now.state, now.track, refresh]);

  // A skip is one queue row. A second request within half a second is the
  // same swipe being counted twice (the finger leaves, the release fires, the
  // dock settles), and it was eating the next track in the queue.
  const lastSkip = useRef(0);

  const onNext = useCallback(async () => {
    const stamp = Date.now();
    if (stamp - lastSkip.current < 500) return;
    lastSkip.current = stamp;
    await engine.playNext();
    await refresh();
  }, [refresh]);

  const onPrevious = useCallback(async () => {
    const stamp = Date.now();
    if (stamp - lastSkip.current < 500) return;
    lastSkip.current = stamp;
    await engine.playPrevious();
    await refresh();
  }, [refresh]);

  const onSeek = useCallback(
    async (ratio: number) => {
      const duration = progress.duration;
      if (duration <= 0) return;
      await engine.seek(duration * ratio);
      await refresh();
    },
    [progress.duration, refresh],
  );

  const openOverlay = useCallback((next: Overlay) => {
    setOverlay(next);
    setSheetVisible(true);
  }, []);

  const onPlay = useCallback(
    async (
      track: Track,
      options?: { retry?: boolean; keepContext?: boolean; ahead?: Track[] },
    ) => {
      // Issued before the load, so the engine already knows what comes next
      // when it starts fetching. Local-first skips are the whole point.
      if (options?.ahead?.length) void engine.setPrefetch(options.ahead);
      // Two different jobs, neither waiting on the other: the server records
      // what this device is playing, and the engine opens the audio from the
      // CDN. Run together, the tap reaches sound a round trip sooner.
      //
      // A playlist start is the exception: the server has already made this
      // track current and set the playlist as the source, so sending play here
      // would clear that context and hand the next track to the radio.
      const accepted: Promise<{ ok: boolean; status: number; error?: string }> = options?.keepContext
        ? Promise.resolve({ ok: true, status: 200 })
        : cmd('play', { track });
      const loaded = await engine.load({
        videoId: track.videoId,
        title: track.title,
        artist: track.artist ?? '',
        album: track.album ?? '',
        duration: track.duration ?? 0,
        thumb: track.thumb ?? '',
      });
      let result = await accepted;
      // A link tap is a single deliberate request, so a lost answer is sent
      // once more rather than reported as a refusal that never happened.
      if (!result.ok && options?.retry && !options?.keepContext && result.status === 0) {
        result = await cmd('play', { track });
      }
      if (!result.ok) {
        // Nothing to stream if the server did not register the track: /api/stream
        // only serves what is already doc.current for this device.
        setFatal(`server refused play (${result.status}): ${result.error ?? 'no detail'}`);
        return;
      }
      if (!loaded) setFatal('engine could not open the stream');
      openOverlay('player');
      await refresh();
    },
    [openOverlay, refresh],
  );

  const onSignOut = useCallback(async () => {
    await auth.logout().catch(() => undefined);
    await clearSession();
    void engine.stop().catch(() => undefined);
    setNow(EMPTY_NOW);
    setUser(null);
    setOverlay(null);
    setSheetVisible(false);
  }, []);

  const onSignedIn = useCallback((signed: User | null) => {
    // The token just changed, so everything on screen belongs to the account
    // that left: stop its playback and let the screens remount under the new
    // session instead of showing the previous listener's lists.
    void engine.stop().catch(() => undefined);
    setNow(EMPTY_NOW);
    setTab('home');
    setOverlay(null);
    setSheetVisible(false);
    setDataRev(value => value + 1);
    setGate('checking');
    setUser(signed ?? { username: 'signed-in' });
  }, []);

  // A profile edit answers the account as the server now sees it. The
  // cached copy in SecureStore follows, so the next cold start shows the
  // new name and picture before /auth/me has answered.
  const onUserChanged = useCallback((next: User) => {
    setUser(next);
    void updateCachedUser(next);
  }, []);

  // Which account is signed in decides the gate: the server flags an account
  // that follows nobody. A failed check lets the app through — the login is
  // still valid, and blocking on a network hiccup would strand the listener.
  const signedIn = Boolean(user);
  useEffect(() => {
    if (!signedIn) {
      setGate('done');
      return undefined;
    }
    let alive = true;
    setGate('checking');
    void content.state().then(res => {
      if (alive) setGate(res.ok && res.data?.artistGate === true ? 'open' : 'done');
    });
    return () => {
      alive = false;
    };
  }, [signedIn]);

  const closeOverlay = useCallback(() => setSheetVisible(false), []);

  // One update check per launch, in the background: the app is already
  // usable while GitHub answers, and a failed check changes nothing. The
  // sheet only opens when a newer release is actually published.
  useEffect(() => {
    if (!ready || !signedIn || updateChecked.current) return undefined;
    updateChecked.current = true;
    let alive = true;
    // A previous update's APK is no longer needed once the app runs again.
    void updater.cleanup();
    void updater.check().then(result => {
      if (!alive || result.status !== 'available') return;
      setUpdateInitial(result);
      openOverlay('update');
    });
    return () => {
      alive = false;
    };
  }, [openOverlay, ready, signedIn]);

  const note = useCallback((text: string) => {
    setToast(text);
    if (noteTimer.current) clearTimeout(noteTimer.current);
    noteTimer.current = setTimeout(() => setToast(null), 2400);
  }, []);

  const openMenu = useCallback((track: Track) => setMenuTrack(track), []);

  // A track left unfinished belongs to the listener: its place is written
  // back with the length that place is measured against, and the server
  // drops it again when the track reaches its end. Anything under three
  // seconds in is not a place anyone wants to return to.
  const savePlace = useCallback(
    async (
      track = lastPos.current,
      pos = lastPlace.current.pos,
      dur = lastPlace.current.dur,
    ) => {
      if (!track?.videoId || pos < 3 || dur <= 0) return;
      await cmd('savePosition', { videoId: track.videoId, track, pos, dur }).catch(
        () => undefined,
      );
    },
    [],
  );

  // Written every few seconds while the music plays, so a call that kills
  // the app, a crash or a battery pull still leaves the last place behind.
  useEffect(() => {
    if (!ready || !signedIn) return undefined;
    const timer = setInterval(() => {
      if (now.state === 'playing') void savePlace();
    }, 5000);
    return () => clearInterval(timer);
  }, [now.state, ready, savePlace, signedIn]);

  // A pause and leaving the app are both "I am stopping here".
  const wasPlaying = useRef(now.state);
  useEffect(() => {
    if (wasPlaying.current === 'playing' && now.state === 'paused') void savePlace();
    wasPlaying.current = now.state;
  }, [now.state, savePlace]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => {
      if (state !== 'active') void savePlace();
    });
    return () => subscription.remove();
  }, [savePlace]);

  // The engine moves on by itself — a skip, the end of a track, a radio
  // fill — so a new id means the new track's own place, if it has one, has to
  // be applied. Once per id: repeat-one replays the same track from the top
  // on purpose.
  const resumedTrack = useRef('');
  useEffect(() => {
    const id = now.track?.videoId;
    if (!ready || !id || resumedTrack.current === id) return;
    resumedTrack.current = id;
    void (async () => {
      // Nothing is written for the track being left: only what is playing
      // now is ever a place to come back to.
      const res = await content.state();
      const place = res.ok ? res.data?.resume : null;
      if (!place || place.p < 3) return;
      // The engine reports the new id on its next tick; until it does, the
      // playhead in hand still belongs to the track that was left. A seek
      // forced onto a track already under way would yank the listener back.
      for (let attempt = 0; attempt < 10; attempt += 1) {
        const live = lastPlace.current;
        if (live.id === id) {
          if (live.pos > 5) return;
          const resumed = await engine.seek(place.p);
          if (resumed && place.p >= 10) note(`Picked up at ${formatTime(place.p)}`);
          return;
        }
        await new Promise<void>(resolve => setTimeout(resolve, 200));
      }
    })();
  }, [note, now.track?.videoId, ready, savePlace]);

  // A shared link arrives as a URL — the verified app link, or the scheme the
  // share page offers as a fallback. The id waits here until there is a
  // session to play it in, so a link opened before signing in still lands.
  const [sharedId, setSharedId] = useState<string | null>(null);

  useEffect(() => {
    const open = (url?: string | null) => {
      const id = url ? trackIdFromUrl(url) : null;
      if (id) setSharedId(id);
    };
    void Linking.getInitialURL().then(open).catch(() => undefined);
    const subscription = Linking.addEventListener('url', event => open(event.url));
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    if (!sharedId || !signedIn || !ready) return undefined;
    let alive = true;
    // Cleared after the answer, not before: clearing it here would change the
    // dependency and run the cleanup first, which cancels the very request
    // that was just started.
    void content.track(sharedId).then(result => {
      if (!alive) return;
      setSharedId(null);
      const track = result.ok ? result.data?.track : null;
      if (track) void onPlay(track, { retry: true });
      else note('That shared track could not be opened.');
    });
    return () => {
      alive = false;
    };
  }, [sharedId, signedIn, ready, onPlay, note]);

  // Android's back gesture should unwind the app the way the UI does: close
  // the sheet first, then leave a tab for Home, and only then exit.
  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (overlay === 'lyrics') {
        openOverlay('player');
        return true;
      }
      if (overlay) {
        closeOverlay();
        return true;
      }
      if (tab !== 'home') {
        setTab('home');
        return true;
      }
      return false;
    });
    return () => subscription.remove();
  }, [closeOverlay, openOverlay, overlay, tab]);

  const common = useMemo(
    () => ({ now, onPlay, onOpenPlayer: () => openOverlay('player'), onToggle }),
    [now, onPlay, onToggle, openOverlay],
  );

  const openSearch = useCallback(
    (query?: string) => {
      // onPress hands its event to the handler, so a button wired straight
      // to this would seed the search with an event object and the Search
      // screen would call trim() on it.
      setSearchSeed(typeof query === 'string' ? query : undefined);
      setTab('search');
    },
    [],
  );

  // All four tabs stay mounted and are hidden with `display: none`. Switching
  // is then instant, scroll positions survive, and a search does not have to be
  // retyped after a detour through the player.
  const screens = useMemo(
    () => (
      <>
        <View style={[styles.tabPane, tab !== 'home' && styles.hidden]}>
          <HomeScreen
            {...common}
            active={tab === 'home'}
            onSearch={openSearch}
            onOpenArtist={id => {
              setArtistId(id);
              openOverlay('artist');
            }}
          />
        </View>
        <View style={[styles.tabPane, tab !== 'search' && styles.hidden]}>
          <SearchScreen
            {...common}
            initialQuery={searchSeed}
            visible={tab === 'search'}
            onClearSeed={() => setSearchSeed(undefined)}
            onOpenArtist={id => {
              setArtistId(id);
              openOverlay('artist');
            }}
          />
        </View>
        <View style={[styles.tabPane, tab !== 'library' && styles.hidden]}>
          <LibraryScreen
            {...common}
            onOpenPlaylist={id => {
              setPlaylistId(id);
              openOverlay('playlist');
            }}
            visible={tab === 'library'}
            refreshKey={dataRev}
            onImport={() => openOverlay('import')}
          />
        </View>
        <View style={[styles.tabPane, tab !== 'profile' && styles.hidden]}>
          <ProfileScreen
            {...common}
            user={user}
            onEditProfile={() => openOverlay('profile')}
            onCheckUpdates={() => {
              setUpdateInitial(null);
              openOverlay('update');
            }}
            onSignOut={() => void onSignOut()}
            onRefresh={() => void refresh()}
          />
        </View>
      </>
    ),
    [common, onSignOut, openOverlay, openSearch, refresh, searchSeed, tab, user],
  );

  if (!authChecked) {
    return (
      <View style={styles.splash}>
        <Text style={styles.splashMark}>Esmeringhoy</Text>
        <Spin tint={color.inkMuted} />
      </View>
    );
  }

  if (!user) {
    return (
      <View style={styles.root}>
        <AuthScreen onSignedIn={onSignedIn} />
      </View>
    );
  }

  if (gate === 'checking') {
    return (
      <View style={styles.splash}>
        <Text style={styles.splashMark}>Esmeringhoy</Text>
        <Spin tint={color.inkMuted} />
      </View>
    );
  }

  if (gate === 'open') {
    return (
      <View style={styles.root}>
        <ArtistPicker onDone={() => setGate('done')} onSignOut={() => void onSignOut()} />
      </View>
    );
  }

  return (
    <ProgressContext.Provider value={progress}>
      <LikesProvider key={user.username}>
        <DownloadsProvider>
        <TrackActionsProvider openMenu={openMenu}>
      <View style={styles.root}>
        {!ready && !fatal ? (
          <View style={styles.boot}>
            <Spin small tint={color.inkMuted} />
            <Text style={styles.bootText}>Starting engine…</Text>
          </View>
        ) : null}

        {fatal ? (
          <View style={styles.banner}>
            <Icon name="x" size={14} tint={color.danger} />
            <Text style={styles.bannerText} numberOfLines={3}>
              {fatal}
            </Text>
            <Press
              onPress={() => setFatal(null)}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Dismiss error">
              <Text style={styles.bannerDismiss}>Dismiss</Text>
            </Press>
          </View>
        ) : null}

        <View style={styles.content}>{screens}</View>

        {now.track ? (
          <MiniPlayer
            track={now.track}
            playing={now.state === 'playing'}
            onOpen={() => openOverlay('player')}
            onToggle={onToggle}
            onNext={() => void onNext()}
            onPrevious={() => void onPrevious()}
          />
        ) : null}

        <TabBar active={tab} onChange={setTab} />

        {overlay ? (
          <Sheet
            visible={sheetVisible}
            onClosed={() => {
              setOverlay(null);
              setDataRev(value => value + 1);
            }}>
            {overlay === 'player' ? (
              <PlayerScreen
                {...common}
                onNext={onNext}
                onPrevious={onPrevious}
                onSeek={onSeek}
                onLyrics={() => openOverlay('lyrics')}
                onQueue={() => openOverlay('queue')}
                onClose={closeOverlay}
                onMenu={openMenu}
              />
            ) : null}
            {overlay === 'lyrics' ? (
              <LyricsScreen {...common} onClose={() => openOverlay('player')} />
            ) : null}
            {overlay === 'queue' ? (
              <QueueScreen {...common} onClose={closeOverlay} />
            ) : null}
            {overlay === 'playlist' && playlistId ? (
              <PlaylistScreen
                {...common}
                playlistId={playlistId}
                onPlay={onPlay}
                onClose={closeOverlay}
              />
            ) : null}
            {overlay === 'artist' && artistId ? (
              <ArtistScreen
                {...common}
                artistId={artistId}
                onPlay={onPlay}
                onClose={closeOverlay}
                onOpenAlbum={id => {
                  setAlbumId(id);
                  openOverlay('album');
                }}
              />
            ) : null}
            {overlay === 'album' && albumId ? (
              <AlbumScreen
                {...common}
                albumId={albumId}
                onPlay={onPlay}
                onClose={closeOverlay}
              />
            ) : null}
            {overlay === 'import' ? <ImportScreen onDone={closeOverlay} /> : null}
            {overlay === 'profile' ? (
              <EditProfileScreen user={user} onUserChanged={onUserChanged} onClose={closeOverlay} />
            ) : null}
            {overlay === 'update' ? (
              <UpdateScreen initial={updateInitial} onClose={closeOverlay} />
            ) : null}
          </Sheet>
        ) : null}

        {toast ? (
          <View style={styles.note} pointerEvents="none">
            <Text style={styles.noteText}>{toast}</Text>
          </View>
        ) : null}

        <TrackMenu
          track={menuTrack}
          onClose={() => setMenuTrack(null)}
          onNote={note}
          onOpenArtist={id => {
            setArtistId(id);
            openOverlay('artist');
          }}
          onOpenAlbum={id => {
            setAlbumId(id);
            openOverlay('album');
          }}
        />
      </View>
        </TrackActionsProvider>
        </DownloadsProvider>
      </LikesProvider>
    </ProgressContext.Provider>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: color.bg },
  content: { flex: 1 },
  tabPane: { flex: 1 },
  note: {
    position: 'absolute',
    left: space.lg,
    right: space.lg,
    bottom: 96,
    alignItems: 'center',
  },
  noteText: {
    ...type.caption,
    color: color.ink,
    backgroundColor: color.surfaceHigh,
    borderRadius: radius.pill,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
    overflow: 'hidden',
  },
  hidden: { display: 'none' },

  splash: {
    flex: 1,
    backgroundColor: color.bg,
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.lg,
  },
  splashMark: { ...type.display, color: color.ink },

  boot: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
    paddingVertical: space.sm,
  },
  bootText: { ...type.caption, color: color.inkDim },

  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    marginHorizontal: space.lg,
    marginTop: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    backgroundColor: color.dangerWash,
  },
  bannerText: { ...type.caption, color: color.danger, flex: 1 },
  bannerDismiss: { ...type.caption, color: color.danger, fontWeight: '700' },

  fatalScreen: {
    flex: 1,
    backgroundColor: color.bg,
    alignItems: 'flex-start',
    justifyContent: 'center',
    padding: space.xl,
    gap: space.sm,
  },
  fatalIcon: {
    width: 36,
    height: 36,
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: color.dangerWash,
    marginBottom: space.sm,
  },
  fatalTitle: { ...type.title, color: color.ink },
  fatalBody: { ...type.body, color: color.inkMuted },
});

