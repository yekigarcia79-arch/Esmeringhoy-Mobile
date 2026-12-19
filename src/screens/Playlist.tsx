import React, { useCallback, useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { content, playlistOps, type Track } from '../services/api';
import { useDownloads } from '../downloads';
import { engine } from '../services/engine';
import { color, radius, space, type } from '../theme/theme';
import { Artwork } from '../components/Artwork';
import { Icon } from '../components/Icon';
import { Press } from '../components/Press';
import { Button, EmptyState, SheetHeader, TrackSkeletons } from '../components/Primitives';
import type { CommonProps } from './types';

function runtime(seconds: number): string {
  if (!seconds || seconds < 60) return '';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return `${hours} hr ${minutes % 60} min`;
}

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
  const [cover, setCover] = useState('');
  const [duration, setDuration] = useState(0);
  const [tracks, setTracks] = useState<Track[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draftName, setDraftName] = useState('');
  const [editing, setEditing] = useState(false);
  const [starting, setStarting] = useState<'play' | 'shuffle' | null>(null);
  const downloads = useDownloads();

  const reload = useCallback(async () => {
    const res = await content.playlist(playlistId);
    if (res.ok) {
      setName(res.data?.name ?? 'Playlist');
      setCover(res.data?.cover ?? '');
      setDuration(res.data?.duration ?? 0);
      setTracks(res.data?.tracks ?? []);
    } else {
      setError(res.error ?? 'Could not load the playlist.');
      setTracks([]);
    }
  }, [playlistId]);

  useEffect(() => {
    void reload();
  }, [reload]);

  // The first rows are the ones a tap is likely to land on, so their URLs are
  // resolved before the finger arrives.
  useEffect(() => {
    if (tracks && tracks.length > 0) void engine.warmUrls(tracks.slice(0, 8));
  }, [tracks]);

  // Both buttons start this playlist and nothing else: the server clears the
  // queue and keeps next/prev inside the playlist until another source plays.
  const start = useCallback(
    async (shuffle: boolean) => {
      if (!tracks || tracks.length === 0) return;
      setStarting(shuffle ? 'shuffle' : 'play');
      const res = await playlistOps.play(playlistId, 0, shuffle);
      setStarting(null);
      // keepContext: the server already started this playlist, so the app only
      // has to open the stream — a play command here would replace the
      // playlist with a radio and let the next track leave it.
      if (res.ok && res.data?.current) {
        onPlay(res.data.current, {
          keepContext: true,
          // Shuffle picked its own order on the server, so only plain play
          // knows what follows.
          ahead: shuffle ? undefined : tracks.slice(1, 3),
        });
      }
    },
    [onPlay, playlistId, tracks],
  );

  const saveName = useCallback(() => {
    const next = draftName.trim();
    setEditing(false);
    if (next && next !== name) {
      void playlistOps.rename(playlistId, next).then(() => void reload());
    }
  }, [draftName, name, playlistId, reload]);

  const count = tracks?.length ?? 0;
  const cached = downloads.cached;
  const batch = downloads.batches[playlistId];
  const onDevice = tracks ? tracks.filter(track => cached.has(track.videoId)).length : 0;
  const downloading = batch != null && batch.total > 0;
  const downloaded = !downloading && count > 0 && onDevice >= count;

  const onDownload = useCallback(() => {
    if (!tracks || tracks.length === 0 || downloading) return;
    if (downloaded) void downloads.remove(tracks);
    else downloads.start(playlistId, tracks);
  }, [downloaded, downloading, downloads, playlistId, tracks]);
  const meta = [count > 0 ? `${count} track${count === 1 ? '' : 's'}` : 'Empty', runtime(duration)]
    .filter(Boolean)
    .join(' · ');

  return (
    <View style={styles.screen}>
      <SheetHeader
        title="PLAYLIST"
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
            <Text style={styles.renameLink}>{editing ? 'Cancel' : 'Rename'}</Text>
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
            onSubmitEditing={saveName}
          />
          <Button label="Save" tone="solid" onPress={saveName} />
        </View>
      ) : null}

      <ScrollView contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
        <View style={styles.hero}>
          {cover ? (
            <Artwork uri={cover} size={96} label={name} />
          ) : (
            <View style={styles.coverTile}>
              <Icon name="list-music" size={32} tint={color.inkDim} />
            </View>
          )}
          <View style={styles.heroText}>
            <Text style={styles.eyebrow}>PLAYLIST</Text>
            <Text style={styles.heroName} numberOfLines={2}>
              {name || 'Playlist'}
            </Text>
            <Text style={styles.heroMeta}>{meta}</Text>
          </View>
        </View>

        <View style={styles.actions}>
          <Press
            onPress={() => void start(false)}
            disabled={count === 0 || starting !== null}
            accessibilityRole="button"
            accessibilityLabel="Play this playlist"
            scaleTo={0.97}
            style={[styles.playButton, count === 0 && styles.disabled]}>
            <Icon name="play" size={20} tint={color.onAccent} />
            <Text style={styles.playLabel}>{starting === 'play' ? 'Starting…' : 'Play'}</Text>
          </Press>
          <Press
            onPress={() => void start(true)}
            disabled={count === 0 || starting !== null}
            accessibilityRole="button"
            accessibilityLabel="Shuffle this playlist"
            scaleTo={0.97}
            style={[styles.shuffleButton, count === 0 && styles.disabled]}>
            <Icon name="shuffle" size={19} strokeWidth={2.3} tint={color.ink} />
            <Text style={styles.shuffleLabel}>{starting === 'shuffle' ? 'Starting…' : 'Shuffle'}</Text>
          </Press>
          <Press
            onPress={onDownload}
            disabled={count === 0}
            accessibilityRole="button"
            accessibilityLabel={
              downloaded
                ? `Remove the download of ${name || 'this playlist'}`
                : `Download ${name || 'this playlist'} to this device`
            }
            accessibilityState={{ busy: downloading, selected: downloaded }}
            scaleTo={0.94}
            style={[
              styles.downloadButton,
              downloaded && styles.downloadButtonDone,
              count === 0 && styles.disabled,
            ]}>
            {downloading ? (
              // A number, not a spinner: the ring was invisible at this size
              // and the percentage says how much is actually left.
              <Text style={styles.downloadPercent}>
                {`${Math.round(((batch?.done ?? 0) / Math.max(1, count)) * 100)}%`}
              </Text>
            ) : (
              <Icon
                name={downloaded ? 'check' : 'download'}
                size={26}
                strokeWidth={3}
                tint={downloaded ? color.success : color.ink}
              />
            )}
          </Press>
        </View>

        {downloading ? (
          <Text style={styles.downloadStatus}>{`Downloading ${batch?.done ?? 0} of ${count}`}</Text>
        ) : onDevice > 0 && !downloaded ? (
          <Text style={styles.downloadStatus}>{`${onDevice} of ${count} on this device`}</Text>
        ) : null}

        {tracks && tracks.length > 0 ? (
          <View style={styles.list}>
          {tracks.map((track, index) => (
            <View key={`${track.videoId}-${index}`} style={styles.row}>
              <Press
                onPress={async () => {
                  // Starting at an index makes the server treat the playlist as
                  // the queue, which is what keeps next/prev inside it.
                  const res = await playlistOps.play(playlistId, index, false);
                  if (res.ok && res.data?.current) {
                    onPlay(res.data.current, {
                      keepContext: true,
                      ahead: tracks.slice(index + 1, index + 3),
                    });
                  }
                }}
                accessibilityRole="button"
                accessibilityLabel={`Play ${track.title}`}
                style={styles.rowMain}>
                <Artwork uri={track.thumb} size={48} label={track.title} />
                <View style={styles.rowText}>
                  <Text style={styles.title} numberOfLines={1}>
                    {track.title}
                  </Text>
                  <Text style={styles.sub} numberOfLines={1}>
                    {track.artist}
                  </Text>
                </View>
              </Press>
              <View style={styles.cachedBadge}>
                {cached.has(track.videoId) ? (
                  <Icon name="check" size={17} strokeWidth={3.4} tint={color.success} />
                ) : null}
              </View>
              <Press
                hitSlop={8}
                disabled={index === 0}
                onPress={() => void playlistOps.move(playlistId, index, -1).then(() => void reload())}
                accessibilityRole="button"
                accessibilityLabel="Move up"
                style={[styles.move, index === 0 && styles.dimmed]}>
                <Icon name="arrow-up" size={14} tint={color.inkDim} />
              </Press>
              <Press
                hitSlop={8}
                disabled={index === tracks.length - 1}
                onPress={() => void playlistOps.move(playlistId, index, 1).then(() => void reload())}
                accessibilityRole="button"
                accessibilityLabel="Move down"
                style={[styles.move, index === tracks.length - 1 && styles.dimmed]}>
                <Icon name="arrow-down" size={14} tint={color.inkDim} />
              </Press>
            </View>
          ))}
          </View>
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
  renameLink: { color: color.inkMuted, fontSize: 13, fontWeight: '700' },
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

  hero: { flexDirection: 'row', alignItems: 'flex-end', gap: space.lg, paddingTop: space.sm },
  coverTile: {
    width: 96,
    height: 96,
    borderRadius: radius.md,
    backgroundColor: color.surfaceRaised,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroText: { flex: 1, gap: 2, paddingBottom: 2 },
  eyebrow: { ...type.mono, color: color.inkDim, fontSize: 11, letterSpacing: 1.4 },
  heroName: { color: color.ink, fontSize: 24, lineHeight: 29, fontWeight: '800', letterSpacing: -0.4 },
  heroMeta: { color: color.inkMuted, fontSize: 13, fontWeight: '600' },

  actions: { flexDirection: 'row', alignItems: 'center', gap: space.sm, marginTop: space.lg },
  playButton: {
    flex: 1,
    height: 48,
    borderRadius: radius.pill,
    backgroundColor: color.accent,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
  },
  playLabel: { color: color.onAccent, fontSize: 16, fontWeight: '800' },
  shuffleButton: {
    flex: 1,
    height: 48,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth * 2,
    borderColor: color.lineStrong,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
  },
  shuffleLabel: { color: color.ink, fontSize: 16, fontWeight: '700' },
  downloadButton: {
    width: 50,
    height: 48,
    borderRadius: radius.pill,
    borderWidth: 1.5,
    borderColor: color.lineStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  downloadButtonDone: { borderColor: 'rgba(92,201,141,0.55)' },
  downloadPercent: {
    color: color.ink,
    fontSize: 12.5,
    fontWeight: '800',
    letterSpacing: -0.3,
    fontVariant: ['tabular-nums'],
  },
  downloadStatus: { ...type.caption, color: color.inkMuted, marginTop: space.sm },
  cachedBadge: { width: 24, alignItems: 'center', justifyContent: 'center' },
  disabled: { opacity: 0.4 },

  list: { marginTop: space.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.xs, marginTop: space.xs },
  rowMain: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingVertical: space.sm,
  },
  rowText: { flex: 1, gap: 1 },
  title: { ...type.headline, color: color.ink },
  sub: { ...type.small, color: color.inkMuted },
  move: {
    width: 32,
    height: 32,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: color.wash,
  },
  dimmed: { opacity: 0.25 },
});

