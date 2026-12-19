import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Animated, ScrollView, StyleSheet, Text, View } from 'react-native';

import { cmd, content, type Artist, type Catalog, type Track } from '../services/api';
import { engine } from '../services/engine';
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
  onPlay,
  onOpenPlayer,
  onToggle,
  onSearch,
  onOpenArtist,
}: CommonProps & {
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

      <HeroCard now={now} onOpenPlayer={onOpenPlayer} onToggle={onToggle} />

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
  onOpenPlayer,
  onToggle,
}: {
  now: CommonProps['now'];
  onOpenPlayer: () => void;
  onToggle: () => void;
}): React.JSX.Element {
  const track = now.track;
  const playing = now.state === 'playing';

  return (
    <View style={styles.heroWrap}>
      <Press
        onPress={track ? onOpenPlayer : onToggle}
        accessibilityRole="button"
        accessibilityLabel={track ? `Continue ${track.title}` : 'Start your mix'}
        scaleTo={0.99}
        style={styles.hero}>
        {track ? (
          <Artwork uri={track.thumb} size={68} label={track.title} />
        ) : (
          <Mosaic />
        )}
        <View style={styles.heroBody}>
          <Text style={styles.heroLabel} numberOfLines={1}>
            {track ? 'NOW PLAYING' : 'MADE FOR YOU'}
          </Text>
          <Text style={styles.heroTitle} numberOfLines={1}>
            {track ? track.title : 'Your Mix'}
          </Text>
          <Text style={styles.heroSub} numberOfLines={2}>
            {track ? track.artist || '—' : 'Built from the artists you follow'}
          </Text>
        </View>
        <Press
          onPress={onToggle}
          hitSlop={10}
          accessibilityRole="button"
          accessibilityLabel={playing ? 'Pause' : 'Play'}
          style={styles.heroPlay}>
          <Icon name={playing ? 'pause' : 'play'} size={18} tint={color.onAccent} />
        </Press>
        {track ? <HeroProgress /> : null}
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
  artistCard: { width: 92, alignItems: 'center', gap: space.sm },
  artistName: { ...type.small, color: color.inkMuted, textAlign: 'center' },
});

