import React, { useCallback, useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { content, playlistOps, type Track } from '../services/api';
import { color, radius, space, type } from '../theme/theme';
import { Artwork } from '../components/Artwork';
import { Icon } from '../components/Icon';
import { Press } from '../components/Press';
import { Button, EmptyState, SheetHeader, TrackSkeletons } from '../components/Primitives';
import type { CommonProps } from './types';

export function PlaylistScreen({
  playlistId,
  onPlay,
  onClose,
}: CommonProps & {
  playlistId: string;
  onPlay: (track: Track) => void;
  onClose: () => void;
}): React.JSX.Element {
  const [name, setName] = useState('');
  const [tracks, setTracks] = useState<Track[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draftName, setDraftName] = useState('');
  const [editing, setEditing] = useState(false);

  const reload = useCallback(async () => {
    const res = await content.playlist(playlistId);
    if (res.ok) {
      setName(res.data?.name ?? 'Playlist');
      setTracks(res.data?.tracks ?? []);
    } else {
      setError(res.error ?? 'Could not load the playlist.');
      setTracks([]);
    }
  }, [playlistId]);

  useEffect(() => {
    void reload();
  }, [reload]);

  return (
    <View style={styles.screen}>
      <SheetHeader
        title={(name || 'PLAYLIST').toUpperCase()}
        onClose={onClose}
        trailing={
          <Press
            onPress={() => {
              setDraftName(name);
              setEditing(value => !value);
            }}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel="Rename playlist">
            <Icon name={editing ? 'x' : 'plus'} size={18} tint={color.inkMuted} />
          </Press>
        }
      />

      {editing ? (
        <View style={styles.renameRow}>
          <TextInput
            style={styles.renameInput}
            value={draftName}
            onChangeText={setDraftName}
            placeholder="Playlist name"
            placeholderTextColor={color.inkDim}
            autoFocus
            selectionColor={color.ink}
            onSubmitEditing={() => {
              const next = draftName.trim();
              setEditing(false);
              if (next && next !== name) {
                void playlistOps.rename(playlistId, next).then(() => void reload());
              }
            }}
          />
          <Button
            label="Save"
            tone="solid"
            onPress={() => {
              const next = draftName.trim();
              setEditing(false);
              if (next && next !== name) {
                void playlistOps.rename(playlistId, next).then(() => void reload());
              }
            }}
          />
        </View>
      ) : null}

      <ScrollView contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
        {tracks && tracks.length > 0 ? (
          tracks.map((track, index) => (
            <View key={`${track.videoId}-${index}`} style={styles.row}>
              <Press
                onPress={async () => {
                  // Starting at an index makes the server treat the playlist as
                  // the queue, which is what keeps next/prev inside it.
                  const res = await playlistOps.play(playlistId, index);
                  if (res.ok && res.data?.current) onPlay(res.data.current);
                }}
                accessibilityRole="button"
                accessibilityLabel={`Play ${track.title}`}
                style={styles.rowMain}>
                <Text style={styles.index}>{String(index + 1).padStart(2, '0')}</Text>
                <Artwork uri={track.thumb} size={44} label={track.title} />
                <View style={styles.rowText}>
                  <Text style={styles.title} numberOfLines={1}>
                    {track.title}
                  </Text>
                  <Text style={styles.sub} numberOfLines={1}>
                    {track.artist}
                  </Text>
                </View>
              </Press>
              <Press
                hitSlop={6}
                disabled={index === 0}
                onPress={() =>
                  void playlistOps.move(playlistId, index, -1).then(() => void reload())
                }
                accessibilityRole="button"
                accessibilityLabel="Move up"
                style={[styles.move, index === 0 && styles.dimmed]}>
                <Icon name="arrow-up" size={14} tint={color.inkDim} />
              </Press>
              <Press
                hitSlop={6}
                disabled={index === tracks.length - 1}
                onPress={() => void playlistOps.move(playlistId, index, 1).then(() => void reload())}
                accessibilityRole="button"
                accessibilityLabel="Move down"
                style={[styles.move, index === tracks.length - 1 && styles.dimmed]}>
                <Icon name="arrow-down" size={14} tint={color.inkDim} />
              </Press>
            </View>
          ))
        ) : tracks ? (
          <EmptyState
            icon="list-music"
            title={error ?? 'Playlist is empty'}
            body={error ?? 'Add tracks from a search result or the player.'}
          />
        ) : (
          <TrackSkeletons count={4} />
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  body: { paddingHorizontal: space.lg, paddingBottom: space.xxxl },
  renameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingHorizontal: space.lg,
    paddingBottom: space.md,
  },
  renameInput: {
    flex: 1,
    height: 44,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: color.lineStrong,
    backgroundColor: color.surface,
    color: color.ink,
    paddingHorizontal: space.md,
    ...type.body,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  rowMain: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingVertical: space.sm,
  },
  index: { ...type.mono, color: color.inkDim, width: 22 },
  rowText: { flex: 1, gap: 1 },
  title: { ...type.headline, color: color.ink },
  sub: { ...type.small, color: color.inkMuted },
  move: {
    width: 28,
    height: 28,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: color.wash,
  },
  dimmed: { opacity: 0.25 },
});
