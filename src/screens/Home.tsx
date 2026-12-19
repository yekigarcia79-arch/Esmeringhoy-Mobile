import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Animated, ScrollView, StyleSheet, Text, View } from 'react-native';

import {
  cmd,
  content,
  type Artist,
  type Catalog,
  type SavedPlace,
  type Track,
} from '../services/api';
import { engine, formatTime } from '../services/engine';
import { useProgress } from '../playback';
import { color, motion, radius, space, type } from '../theme/theme';
import { Artwork } from '../components/Artwork';
import { Icon } from '../components/Icon';
import { Press } from '../components/Press';
import {
  EmptyState,
  Header,
  IconButton,
  ScreenScroll,
  Section,
  TrackSkeletons,
} from '../components/Primitives';
import { TrackList } from '../components/TrackRow';
import type { CommonProps } from './types';

function greeting(): string {
  const hour = new Date().getHours();
  if (hour < 5) return 'Still up';
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
}

export function HomeScreen({
  now,
  active,
  onPlay,
  onOpenPlayer,
  onToggle,
  onSearch,
  onOpenArtist,
}: CommonProps & {
  /** True while this is the tab on screen; the shelf reloads on the way in. */
  active?: boolean;
  onSearch: (query?: string) => void;
  onOpenArtist: (browseId: string) => void;
}): React.JSX.Element {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    setFailed(null);
    void content.catalog().then(res => {
      if (!alive) return;
      if (res.ok) setCatalog(res.data);
      else setFailed(res.error ?? 'Catalogue unavailable');
    });
    return () => {
      alive = false;
    };
  }, [attempt]);

  // A rail card is an artist, not a search: open the profile. The country
  // chart ships a browseId with each name; the global list is names only, so
  // one artist-filtered search resolves the id before the profile opens.
  const openArtist = useCallback(
    async (artist: Artist) => {
      if (artist.browseId) {
        onOpenArtist(artist.browseId);
        return;
      }
      const res = await cmd('search', { q: artist.name });
      const id = res.ok ? res.data?.artistHit?.browseId : null;
      if (id) onOpenArtist(id);
      else onSearch(artist.name);
    },
    [onOpenArtist, onSearch],
  );

  const retry = useCallback(() => {
    setCatalog(null);
    setAttempt(value => value + 1);
  }, []);

  // The one track that was left playing. Read when Home opens, when the app
  // comes back to the foreground, and when the track changes — the moments
  // it can have moved.
  const [saved, setSaved] = useState<SavedPlace | null>(null);
  const pullSaved = useCallback(() => {
    void content.state().then(res => {
      if (!res.ok) return;
      setSaved(res.data?.saved ?? null);
    });
  }, []);

  useEffect(() => {
    pullSaved();
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') pullSaved();
    });
    return () => subscription.remove();
  }, [pullSaved]);

  useEffect(() => {
    if (active !== false) pullSaved();
  }, [active, pullSaved, now.track?.videoId]);

  // Who this account follows. Home is built from these names instead of the
  // anonymous country chart: the app only ever shows the listener their own
  // artists, the same list the player mixes from.
  const [followed, setFollowed] = useState<string[]>([]);

  useEffect(() => {
    let alive = true;
    void content.state().then(res => {
      if (!alive || !res.ok) return;
      setFollowed(Array.isArray(res.data?.selectedArtists) ? res.data.selectedArtists : []);
    });
    return () => {
      alive = false;
    };
  }, []);

  // Tracks from those artists, woven round-robin: one search each, then no two
  // neighbours from the same artist — the shape the server's mix uses.
  const [mix, setMix] = useState<Track[] | null>(null);

  useEffect(() => {
    if (!followed.length) {
      setMix([]);
      return undefined;
    }
    let alive = true;
    void (async () => {
      // Capped so a long follow list cannot fire dozens of reads on one screen.
      const names = followed.slice(0, 8);
      const each = names.length > 4 ? 2 : 4;
      const lists = await Promise.all(
        names.map(name =>
          content
            .search(name)
            .then(res => (res.ok ? (res.data?.tracks ?? []).slice(0, each) : []))
            .catch(() => [] as Track[]),
        ),
      );
      if (!alive) return;
      const woven: Track[] = [];
      for (let row = 0; row < each; row++) {
        for (const list of lists) {
          const track = list[row];
          if (track) woven.push(track);
        }
      }
      setMix(woven);
      // The URLs for these rows resolve now, so the tap only has to connect.
      void engine.warmUrls(woven.slice(0, 6));
    })();
    return () => {
      alive = false;
    };
  }, [followed]);

  // Remixes are built from the artist the listener is playing (or last played).
  const [remixes, setRemixes] = useState<Track[] | null>(null);
  const [seed, setSeed] = useState<string | null>(null);
  const playingArtist = now.track?.artist ?? '';

  useEffect(() => {
    let alive = true;
    void (async () => {
      const who =
        playingArtist ||
        (await content.state().then(res => res.data?.recent?.find(t => t.artist)?.artist ?? ''));
      if (!alive || !who) return;
      setSeed(who);
      const found = await content.search(`${who} remix`).catch(() => null);
      if (!alive || !found?.ok) return;
      setRemixes((found.data?.tracks ?? []).slice(0, 8));
    })();
    return () => {
      alive = false;
    };
  }, [playingArtist]);
  const countryArtists = catalog?.country ?? [];
  const globalArtists = catalog?.global ?? [];

  return (
    <ScreenScroll>
      <Header
        eyebrow={greeting()}
        title="Esmeringhoy"
        right={<IconButton name="search" label="Search" onPress={onSearch} bordered />}
      />

      <HeroCard
        now={now}
        fallback={saved}
        onPlay={onPlay}
        onOpenPlayer={onOpenPlayer}
        onToggle={onToggle}
      />

      {failed ? (
        <Section title="CATALOGUE">
          <EmptyState
            icon="cloud-download"
            title="Could not load the catalogue"
            body={failed}
            action="Try again"
            onAction={retry}
          />
        </Section>
      ) : null}

      {remixes && remixes.length > 0 ? (
        <Section title={`REMIXES · ${(seed ?? '').toUpperCase()}`}>
          <TrackList
            tracks={remixes}
            onPlay={onPlay}
            currentId={now.track?.videoId}
            playing={now.state === 'playing'}
          />
        </Section>
      ) : null}

      {followed.length > 0 ? (
        <Section title="YOUR MIX" action="Search" onAction={() => onSearch()}>
          {mix === null ? (
            <TrackSkeletons count={5} />
          ) : mix.length > 0 ? (
            <TrackList
              tracks={mix}
              onPlay={onPlay}
              currentId={now.track?.videoId}
              playing={now.state === 'playing'}
            />
          ) : null}
        </Section>
      ) : null}

      {followed.length === 0 && countryArtists.length > 0 ? (
        <Section title={catalog?.countryName ?? 'YOUR COUNTRY'}>
          <ArtistRail artists={countryArtists.slice(0, 8)} onPick={artist => void openArtist(artist)} />
        </Section>
      ) : null}

      {followed.length === 0 && globalArtists.length > 0 ? (
        <Section title="GLOBAL ARTISTS">
          <ArtistRail artists={globalArtists.slice(0, 8)} onPick={artist => void openArtist(artist)} />
        </Section>
      ) : null}
    </ScreenScroll>
  );
}

function HeroCard({
  now,
  fallback,
  onPlay,
  onOpenPlayer,
  onToggle,
}: {
  now: CommonProps['now'];
  fallback: SavedPlace | null;
  onPlay: (track: Track) => void;
  onOpenPlayer: () => void;
  onToggle: () => void;
}): React.JSX.Element {
  const live = now.track;
  // Nothing loaded yet — a fresh launch — but the account knows the last
  // place it was at, and that is what the card should offer first.
  const track = live ?? fallback?.track ?? null;
  const playing = now.state === 'playing';
  const open = (): void => {
    if (live) onOpenPlayer();
    else if (track) onPlay(track);
    else onToggle();
  };
  const toggle = (): void => {
    if (live) onToggle();
    else if (track) onPlay(track);
    else onToggle();
  };

  return (
    <View style={styles.heroWrap}>
      <Press
        onPress={open}
        accessibilityRole="button"
        accessibilityLabel={
          live
            ? `Continue ${live.title}`
            : fallback
              ? `Pick up ${fallback.track.title} at ${formatTime(fallback.p)}`
              : 'Start your mix'
        }
        scaleTo={0.99}
        style={styles.hero}>
        {track ? (
          <Artwork uri={track.thumb} size={68} label={track.title} />
        ) : (
          <Mosaic />
        )}
        <View style={styles.heroBody}>
          <Text style={styles.heroLabel} numberOfLines={1}>
            {live ? 'NOW PLAYING' : fallback ? 'CONTINUE' : 'MADE FOR YOU'}
          </Text>
          <Text style={styles.heroTitle} numberOfLines={1}>
            {track ? track.title : 'Your Mix'}
          </Text>
          {live || !fallback ? (
            <Text style={styles.heroSub} numberOfLines={2}>
              {live ? live.artist || '—' : 'Built from the artists you follow'}
            </Text>
          ) : (
            // The place is the point of this card, so the numbers keep their
            // room and the name takes the ellipsis.
            <View style={styles.heroMetaRow}>
              <Text style={[styles.heroSub, styles.heroMetaName]} numberOfLines={1}>
                {fallback.track.artist || '—'}
              </Text>
              <Text style={styles.heroTime} numberOfLines={1}>
                {formatTime(fallback.p)} / {formatTime(fallback.d)}
              </Text>
            </View>
          )}
        </View>
        <Press
          onPress={toggle}
          hitSlop={10}
          accessibilityRole="button"
          accessibilityLabel={live && playing ? 'Pause' : 'Play'}
          style={styles.heroPlay}>
          <Icon
            name={live && playing ? 'pause' : 'play'}
            size={18}
            tint={color.onAccent}
          />
        </Press>
        {live ? (
          <HeroProgress />
        ) : fallback ? (
          <View style={styles.heroProgressTrack}>
            <View
              style={[
                styles.heroProgressFill,
                { width: `${Math.min(100, (fallback.p / Math.max(1, fallback.d)) * 100)}%` },
              ]}
            />
          </View>
        ) : null}
      </Press>
    </View>
  );
}

function HeroProgress(): React.JSX.Element {
  const { pos, duration } = useProgress();
  const ratio = duration > 0 ? Math.min(1, pos / duration) : 0;
  return (
    <View style={styles.heroProgressTrack}>
      <View style={[styles.heroProgressFill, { width: `${ratio * 100}%` }]} />
    </View>
  );
}

/**
 * Unfinished tracks, newest place first.
 *
 * Each card carries the two numbers the place was saved with: how far in it
 * was, and how long the track is. The bar repeats that as a shape, so the
 * shelf can be read without reading.
 */
function Mosaic(): React.JSX.Element {
  return (
    <View style={styles.mosaic}>
      {['A', 'B', 'C', 'D'].map(letter => (
        <View key={letter} style={styles.mosaicTile}>
          <Text style={styles.mosaicLetter}>{letter}</Text>
        </View>
      ))}
    </View>
  );
}

function ArtistRail({
  artists,
  onPick,
}: {
  artists: Artist[];
  onPick: (artist: Artist) => void;
}): React.JSX.Element {
  const enter = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(enter, {
      toValue: 1,
      duration: motion.slow,
      easing: motion.ease,
      useNativeDriver: true,
    }).start();
  }, [enter]);

  return (
    <Animated.View style={{ opacity: enter }}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.rail}>
        {artists.map((artist, index) => (
          <Press
            key={`${artist.name}-${index}`}
            onPress={() => onPick(artist)}
            accessibilityRole="button"
            accessibilityLabel={`Artist ${artist.name}`}
            style={styles.artistCard}>
            <Artwork uri={artist.thumb} size={92} label={artist.name} square={false} />
            <Text style={styles.artistName} numberOfLines={2}>
              {artist.name}
            </Text>
          </Press>
        ))}
      </ScrollView>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  heroWrap: { marginTop: space.xl },
  hero: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    padding: space.md,
    paddingBottom: space.lg,
    borderRadius: radius.lg,
    backgroundColor: color.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: color.line,
    overflow: 'hidden',
  },
  heroBody: { flex: 1, gap: 2 },
  heroLabel: { ...type.label, color: color.inkDim },
  heroMetaRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, marginTop: 1 },
  heroMetaName: { flexShrink: 1 },
  heroTime: { ...type.caption, color: color.inkMuted, fontVariant: ['tabular-nums'], flexShrink: 0 },
  heroTitle: { ...type.title, fontSize: 21, color: color.ink },
  heroSub: { ...type.small, color: color.inkMuted },
  heroPlay: {
    width: 46,
    height: 46,
    borderRadius: radius.pill,
    backgroundColor: color.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroProgressTrack: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 2,
    backgroundColor: color.wash,
  },
  heroProgressFill: { height: 2, backgroundColor: color.ink },

  mosaic: {
    width: 68,
    height: 68,
    borderRadius: radius.sm,
    overflow: 'hidden',
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  mosaicTile: {
    width: 34,
    height: 34,
    backgroundColor: color.surfaceRaised,
    alignItems: 'center',
    justifyContent: 'center',
  },
  mosaicLetter: { ...type.caption, color: color.inkDim, fontWeight: '800' },

  rail: { gap: space.lg, paddingVertical: space.xs, paddingRight: space.lg },

  // A card is artwork, its progress, and two lines that never move: the
  // title holds one line, the count one line, both ellipsised.
  artistCard: { width: 92, alignItems: 'center', gap: space.sm },
  artistName: { ...type.small, color: color.inkMuted, textAlign: 'center' },
});

