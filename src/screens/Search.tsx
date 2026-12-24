import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Keyboard, StyleSheet, Text, TextInput, View } from 'react-native';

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
  const [focused, setFocused] = useState(false);

  // The newest thing typed, and whether a request is already out. Typing
  // fires a search by itself, so without both of these a slow answer for
  // "hong" could land after the answer for "hongkong" and put the wrong list
  // under a box that no longer says that.
  const latest = useRef('');
  const inflight = useRef(false);

  const run = useCallback(async (raw: string) => {
    const value = raw.trim();
    latest.current = value;
    if (!value) {
      // Emptying the field clears the answer instead of leaving the last one
      // on screen under a box that no longer describes it.
      setTracks(null);
      setArtistHit(null);
      setRanFor(null);
      setError(null);
      return;
    }
    // One request at a time: the loop below walks to whatever is typed next,
    // so a half-typed word never blocks the word it became.
    if (inflight.current) return;
    inflight.current = true;
    try {
      let target = value;
      while (target) {
        setBusy(true);
        setRanFor(target);
        setError(null);
        // Server-side search: the same dispatch the desktop uses, so the
        // result set and the artist hit match it exactly.
        const res = await cmd('search', { q: target });
        if (res.ok) {
          setTracks(res.data?.results ?? []);
          setArtistHit(res.data?.artistHit ?? null);
          // The named rows are on screen now; the rest of the list is
          // filled in on the server. Follow the fill so the radio rows
          // appear without another search.
          if (res.data?.searchFill) {
            setBusy(false);
            for (let i = 0; i < 16 && latest.current === target; i++) {
              await new Promise<void>(resolve => setTimeout(resolve, 250));
              const st = await content.state();
              if (!st.ok || latest.current !== target) break;
              setTracks(st.data?.results ?? []);
              setArtistHit(st.data?.artistHit ?? null);
              if (!st.data?.searchFill) break;
            }
          }
        } else {
          // A failed call is not an empty catalogue; say so and offer a retry.
          setTracks([]);
          setArtistHit(null);
          setError(res.error ?? `Search failed (${res.status})`);
        }
        const next = latest.current;
        target = next && next !== target ? next : '';
      }
    } finally {
      inflight.current = false;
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

  // Typing searches. The keyboard's search key still fires immediately; this
  // is what keeps a half-typed query from sitting on a blank screen.
  const runRef = useRef(run);
  runRef.current = run;
  useEffect(() => {
    const value = query.trim();
    if (!value || value === ranFor) return undefined;
    // The server answers with the named rows in one round trip and fills
    // the rest in the background, so the pause only has to be long enough
    // that typing does not fire one search per letter.
    const timer = setTimeout(() => void runRef.current(value), 220);
    return () => clearTimeout(timer);
  }, [query, ranFor]);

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
      <Header title="Search" />

      {/* The iOS search field: a filled rounded pill that sits a step above
          the canvas, a heavy magnifier, and a Cancel that appears with the
          keyboard instead of a label that is always there. */}
      <View style={styles.searchRow}>
        <View style={[styles.box, focused && styles.boxFocused]}>
          <Icon name="search" size={20} strokeWidth={2.8} tint={color.inkMuted} />
          <TextInput
            style={styles.input}
            placeholder="Tracks, artists, albums"
            placeholderTextColor={color.inkDim}
            value={query}
            onChangeText={setQuery}
            onSubmitEditing={() => void run(query)}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            returnKeyType="search"
            autoCorrect={false}
            autoCapitalize="none"
            selectionColor={color.ink}
            accessibilityLabel="Search tracks, artists and albums"
          />
          {query.length > 0 ? (
            <Press
              onPress={clear}
              hitSlop={12}
              accessibilityRole="button"
              accessibilityLabel="Clear search"
              style={styles.clear}>
              <Icon name="x" size={13} strokeWidth={3} tint={color.onAccent} />
            </Press>
          ) : null}
        </View>
        {query.length > 0 ? (
          <Press
            onPress={() => {
              clear();
              setFocused(false);
              Keyboard.dismiss();
            }}
            hitSlop={12}
            accessibilityRole="button"
            accessibilityLabel="Cancel the search">
            <Text style={styles.cancel}>Cancel</Text>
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
        <Section title={`${tracks.length} ${tracks.length === 1 ? 'RESULT' : 'RESULTS'}`}>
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
            icon="search"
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
  searchRow: { marginTop: space.xl, flexDirection: 'row', alignItems: 'center', gap: space.md },
  box: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingHorizontal: space.lg,
    height: 50,
    borderRadius: radius.md,
    backgroundColor: color.surfaceRaised,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: color.line,
  },
  boxFocused: { borderColor: color.lineStrong, backgroundColor: color.surfaceHigh },
  input: { flex: 1, color: color.ink, fontSize: 16.5, fontWeight: '600', padding: 0 },
  cancel: { ...type.headline, color: color.inkMuted, fontWeight: '700' },
  clear: {
    width: 22,
    height: 22,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: color.inkDim,
  },
});

