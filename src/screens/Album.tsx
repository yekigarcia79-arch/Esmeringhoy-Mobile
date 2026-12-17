import React, { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { content, type Track } from '../services/api';
import { color, space, type } from '../theme/theme';
import { Artwork } from '../components/Artwork';
import { EmptyState, SheetHeader, TrackSkeletons } from '../components/Primitives';
import { TrackRow } from '../components/TrackRow';
import type { CommonProps } from './types';

export function AlbumScreen({
  albumId,
  onPlay,
  onClose,
}: CommonProps & {
  albumId: string;
  onPlay: (track: Track) => void;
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
});
