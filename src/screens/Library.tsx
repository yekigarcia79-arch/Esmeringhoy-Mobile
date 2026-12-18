import React, { useCallback, useEffect, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';

import { content, playlistOps, type AppSnapshot } from '../services/api';
import { formatBytes } from '../services/engine';
import { color, radius, space, type } from '../theme/theme';
import { Icon } from '../components/Icon';
import { Press } from '../components/Press';
import {
  Button,
  Card,
  EmptyState,
  Header,
  Meter,
  ScreenScroll,
  Section,
  TrackSkeletons,
} from '../components/Primitives';
import { ActionRow, TrackList } from '../components/TrackRow';
import type { CommonProps } from './types';

export function LibraryScreen({
  now,
  onPlay,
  onOpenPlaylist,
  onImport,
  visible,
  refreshKey,
}: CommonProps & {
  onOpenPlaylist: (id: string) => void;
  onImport: () => void;
  visible: boolean;
  refreshKey?: number;
}): React.JSX.Element {
  const [state, setState] = useState<AppSnapshot | null>(null);
  const [newName, setNewName] = useState('');
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    const res = await content.state();
    if (res.ok) setState(res.data);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Likes and imports land on the account from other screens; reload when the
  // tab comes back into view so the list is never a step behind.
  useEffect(() => {
    if (visible) void load();
  }, [load, refreshKey, visible]);

  const playlists = state?.playlists ?? [];
  const recent = state?.recent ?? [];
  const upcoming = state?.queue ?? [];
  const cacheRatio = now.cache.cap > 0 ? now.cache.bytes / now.cache.cap : 0;

  const create = useCallback(async () => {
    const name = newName.trim();
    if (!name) return;
    setCreating(true);
    try {
      await playlistOps.create(name);
      setNewName('');
      await load();
    } finally {
      setCreating(false);
    }
  }, [load, newName]);

  return (
    <ScreenScroll>
      <Header title="Library" eyebrow="Collection" />

      <Section title="ON THIS DEVICE">
        <Card>
          <View style={styles.stats}>
            <Stat label="CACHED" value={formatBytes(now.cache.bytes)} />
            <Stat label="TRACKS" value={String(now.cache.entries)} />
            <Stat label="LIMIT" value={formatBytes(now.cache.cap)} />
          </View>
          <Meter value={cacheRatio} />
        </Card>
      </Section>

      <Section title="PLAYLISTS" action="Import" onAction={onImport}>
        <View style={styles.createRow}>
          <View style={styles.inputWrap}>
            <Icon name="list-plus" size={16} tint={color.inkDim} />
            <TextInput
              style={styles.input}
              value={newName}
              onChangeText={setNewName}
              placeholder="New playlist"
              placeholderTextColor={color.inkDim}
              autoCapitalize="none"
              returnKeyType="done"
              onSubmitEditing={() => void create()}
              selectionColor={color.ink}
              accessibilityLabel="New playlist name"
            />
          </View>
          <Button
            label="Create"
            tone={newName.trim() ? 'solid' : 'quiet'}
            busy={creating}
            disabled={!newName.trim()}
            onPress={() => void create()}
          />
        </View>

        {playlists.length > 0 ? (
          <View style={styles.list}>
            {playlists.map(playlist => (
              <ActionRow
                key={playlist.id}
                icon="list-music"
                title={playlist.name}
                thumb={playlist.cover}
                squareThumb
                sub={playlist.count != null ? `${playlist.count} track(s)` : 'Playlist'}
                onPress={() => onOpenPlaylist(playlist.id)}
                trailing={
                  <Press
                    onPress={() => void playlistOps.remove(playlist.id).then(() => void load())}
                    hitSlop={10}
                    accessibilityRole="button"
                    accessibilityLabel={`Delete ${playlist.name}`}
                    style={styles.trash}>
                    <Icon name="trash-2" size={16} tint={color.inkDim} />
                  </Press>
                }
              />
            ))}
          </View>
        ) : (
          <EmptyState
            icon="list-music"
            title="No playlists yet"
            body="Create one above, or import a Spotify export — playlists live on the account, so they show up on every device."
          />
        )}
      </Section>

      <Section title="RECENTLY PLAYED">
        {recent.length > 0 ? (
          <TrackList
            tracks={recent}
            onPlay={onPlay}
            currentId={now.track?.videoId}
            playing={now.state === 'playing'}
          />
        ) : state ? (
          <EmptyState
            icon="audio-lines"
            title="No history yet"
            body="Playback history is per account. It fills as you listen, on any device."
          />
        ) : (
          <TrackSkeletons count={3} />
        )}
      </Section>

      {upcoming.length > 0 ? (
        <Section title="UP NEXT">
          <TrackList
            tracks={upcoming.slice(0, 20)}
            onPlay={onPlay}
            currentId={now.track?.videoId}
            playing={now.state === 'playing'}
          />
        </Section>
      ) : null}
    </ScreenScroll>
  );
}

function Stat({ label, value }: { label: string; value: string }): React.JSX.Element {
  return (
    <View style={styles.stat}>
      <Text style={styles.statValue}>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  stats: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: space.sm },
  stat: { gap: 2 },
  statValue: { ...type.title, fontSize: 20, color: color.ink },
  statLabel: { ...type.label, color: color.inkDim },

  createRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, marginBottom: space.sm },
  inputWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    height: 44,
    paddingHorizontal: space.md,
    borderRadius: radius.pill,
    backgroundColor: color.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: color.line,
  },
  input: { flex: 1, color: color.ink, ...type.body, padding: 0 },
  list: { gap: 2 },
  trash: {
    width: 32,
    height: 32,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: color.wash,
  },
});
