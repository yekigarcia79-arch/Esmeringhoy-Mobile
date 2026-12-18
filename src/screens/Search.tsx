import React, { useCallback, useEffect, useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';

import { cmd, content, type Artist, type Track } from '../services/api';
import { color, radius, space, type } from '../theme/theme';
import { Icon } from '../components/Icon';
import { Press } from '../components/Press';
import {
  EmptyState,
  Header,
  ScreenScroll,
  Section,
  TrackSkeletons,
} from '../components/Primitives';
import { ActionRow, TrackList } from '../components/TrackRow';
import type { CommonProps } from './types';

export function SearchScreen({
  now,
  onPlay,
  initialQuery,
  onOpenArtist,
  onClearSeed,
  visible,
}: CommonProps & {
  initialQuery?: string;
  onOpenArtist: (id: string) => void;
  onClearSeed: () => void;
  visible: boolean;
}): React.JSX.Element {
  const [query, setQuery] = useState(initialQuery ?? '');
  const [tracks, setTracks] = useState<Track[] | null>(null);
  const [artistHit, setArtistHit] = useState<Artist | null>(null);
  const [busy, setBusy] = useState(false);
  const [ranFor, setRanFor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [recent, setRecent] = useState<Track[]>([]);

  const run = useCallback(async (raw: string) => {
    const value = raw.trim();
    if (!value) return;
    setBusy(true);
    setRanFor(value);
    setError(null);
    try {
      // Server-side search: the same dispatch the desktop uses, so the result
      // set and the artist hit match it exactly.
      const res = await cmd('search', { q: value });
      if (!res.ok) {
        // A failed call is not an empty catalogue; say so and offer a retry.
        setTracks([]);
        setArtistHit(null);
        setError(res.error ?? `Search failed (${res.status})`);
        return;
      }
      setTracks(res.data?.results ?? []);
      setArtistHit(res.data?.artistHit ?? null);
    } finally {
      setBusy(false);
    }
  }, []);

  // The empty Search tab is a history of what was played, not a list of old
  // queries: a row you can tap and hear, with the same artwork as the queue.
  useEffect(() => {
    let alive = true;
    void content.state().then(res => {
      if (alive && res.ok) setRecent(res.data?.recent ?? []);
    });
    return () => {
      alive = false;
    };
  }, [visible]);

  useEffect(() => {
    if (!initialQuery || !initialQuery.trim()) return;
    setQuery(initialQuery);
    void run(initialQuery);
    onClearSeed();
    // Seeding is a one-shot handoff from Home; re-running on every render
    // would fight the text field.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialQuery]);

  const clear = useCallback(() => {
    setQuery('');
    setTracks(null);
    setArtistHit(null);
    setRanFor(null);
  }, []);

  return (
    <ScreenScroll>
      <Header title="Search" eyebrow="Catalogue" />

      <View style={styles.box}>
        <Icon name="search" size={18} tint={color.inkDim} />
        <TextInput
          style={styles.input}
          placeholder="Tracks, artists, albums"
          placeholderTextColor={color.inkDim}
          value={query}
          onChangeText={setQuery}
          onSubmitEditing={() => void run(query)}
          returnKeyType="search"
          autoCorrect={false}
          autoCapitalize="none"
          selectionColor={color.ink}
          accessibilityLabel="Search tracks, artists and albums"
        />
        {query.length > 0 ? (
          <Press
            onPress={clear}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel="Clear search"
            style={styles.clear}>
            <Icon name="x" size={14} tint={color.inkMuted} />
          </Press>
        ) : null}
      </View>

      {busy ? (
        <Section title="SEARCHING">
          <TrackSkeletons count={4} />
        </Section>
      ) : null}

      {!busy && !error && artistHit ? (
        <Section title="ARTIST">
          <ActionRow
            icon="user-round"
            thumb={artistHit.thumb}
            title={artistHit.name}
            sub="Artist · tap to open the profile"
            trailing={<Icon name="chevron-right" size={16} tint={color.inkDim} />}
            onPress={() => {
              // The artist route wants a browseId, not a name. Without one,
              // fall back to searching the name — still useful.
              if (artistHit.browseId) onOpenArtist(artistHit.browseId);
              else void run(artistHit.name);
            }}
          />
        </Section>
      ) : null}

      {!busy && !error && tracks && tracks.length > 0 ? (
        <Section title={`${tracks.length} RESULTS`}>
          <TrackList
            tracks={tracks}
            onPlay={onPlay}
            currentId={now.track?.videoId}
            playing={now.state === 'playing'}
          />
        </Section>
      ) : null}

      {!busy && error ? (
        <Section title="SEARCH FAILED">
          <EmptyState
            icon="cloud-download"
            title="Could not search"
            body={error}
            action="Try again"
            onAction={() => void run(query)}
          />
        </Section>
      ) : null}

      {!busy && !error && tracks && tracks.length === 0 ? (
        <Section title="NO MATCHES">
          <EmptyState
            icon="search"
            title={`Nothing for “${ranFor ?? query.trim()}”`}
            body="Try a shorter query, or the artist name on its own."
            action="Search again"
            onAction={() => void run(query)}
          />
        </Section>
      ) : null}

      {!query.trim() && !busy && recent.length > 0 ? (
        <Section title="RECENTLY PLAYED">
          <TrackList
            tracks={recent}
            onPlay={onPlay}
            currentId={now.track?.videoId}
            playing={now.state === 'playing'}
          />
        </Section>
      ) : null}

      {!busy && !error && !tracks && !recent.length ? (
        <Section title="START HERE">
          <EmptyState
            icon="sparkles"
            title="Search the catalogue"
            body="Everything the desktop app can find: tracks, artists and albums from the same backend."
          />
        </Section>
      ) : null}
    </ScreenScroll>
  );
}

const styles = StyleSheet.create({
  box: {
    marginTop: space.xl,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingHorizontal: space.md,
    height: 50,
    borderRadius: radius.md,
    backgroundColor: color.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: color.lineStrong,
  },
  input: { flex: 1, color: color.ink, ...type.body, padding: 0 },
  clear: {
    width: 24,
    height: 24,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: color.wash,
  },
});
