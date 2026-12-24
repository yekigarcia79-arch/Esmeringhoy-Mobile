import React, { useCallback, useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { cmd, content, type Track } from '../services/api';
import { color, radius, space, type } from '../theme/theme';
import { Artwork } from '../components/Artwork';
import { Icon } from '../components/Icon';
import { Press } from '../components/Press';
import { EmptyState, SheetHeader, TrackSkeletons } from '../components/Primitives';
import { TrackRow } from '../components/TrackRow';
import type { CommonProps } from './types';

export function AlbumScreen({
  albumId,
  onPlay,
  onClose,
}: CommonProps & {
  albumId: string;
  onClose: () => void;
}): React.JSX.Element {
  const [album, setAlbum] = useState<{
    title?: string;
    subtitle?: string;
    meta?: string;
    thumb?: string;
    tracks?: Track[];
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);

  useEffect(() => {
    let alive = true;
    void content.albumPage(albumId).then(res => {
      if (!alive) return;
      if (res.ok) setAlbum(res.data);
      else setError(res.error ?? 'Could not load that album.');
    });
    return () => {
      alive = false;
    };
  }, [albumId]);

  const tracks = album?.tracks ?? [];

  // The album's Play button starts this album and nothing else: the server
  // makes its tracks the queue and keeps next/prev inside it until another
  // source plays.
  const start = useCallback(async () => {
    if (tracks.length === 0 || starting) return;
    setStarting(true);
    const res = await cmd('playAlbum', { tracks });
    setStarting(false);
    // keepContext: the server already started this album, so the app only has
    // to open the stream — a play command here would replace the album with a
    // radio and let the next track leave it.
    if (res.ok && res.data?.current) {
      onPlay(res.data.current, { keepContext: true, ahead: tracks.slice(1, 3) });
    }
  }, [onPlay, starting, tracks]);

  return (
    <View style={styles.screen}>
      <SheetHeader title={(album?.title || 'ALBUM').toUpperCase()} onClose={onClose} />
      <ScrollView contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
        {album ? (
          <>
            <View style={styles.hero}>
              <Artwork uri={album.thumb} size={104} label={album.title ?? 'Album'} />
              <View style={styles.heroText}>
                <Text style={styles.title} numberOfLines={2}>
                  {album.title || 'Album'}
                </Text>
                <Text style={styles.sub} numberOfLines={2}>
                  {album.subtitle || '—'}
                </Text>
                {album.meta ? (
                  <Text style={styles.meta} numberOfLines={1}>
                    {album.meta}
                  </Text>
                ) : null}
              </View>
              <Press
                onPress={() => void start()}
                disabled={tracks.length === 0 || starting}
                accessibilityRole="button"
                accessibilityLabel="Play this album"
                scaleTo={0.94}
                style={[styles.playButton, tracks.length === 0 && styles.playDisabled]}>
                <Icon name="play" size={26} tint={color.onAccent} />
              </Press>
            </View>

            {tracks.length > 0 ? (
              tracks.map((track, index) => (
                <TrackRow
                  key={`${track.videoId}-${index}`}
                  track={track}
                  onPlay={onPlay}
                  index={index + 1}
                />
              ))
            ) : (
              <EmptyState
                icon="disc"
                title="No tracks"
                body={error ?? 'YouTube Music returned no track list for this album.'}
              />
            )}
          </>
        ) : error ? (
          <EmptyState icon="disc" title="Could not load that album" body={error} />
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
  hero: { flexDirection: 'row', alignItems: 'center', gap: space.lg, marginVertical: space.lg },
  heroText: { flex: 1, gap: 2 },
  title: { ...type.title, fontSize: 22, color: color.ink },
  sub: { ...type.small, color: color.inkMuted },
  meta: { ...type.caption, color: color.inkDim },
  playButton: {
    width: 54,
    height: 54,
    borderRadius: radius.pill,
    backgroundColor: color.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  playDisabled: { opacity: 0.4 },
});
