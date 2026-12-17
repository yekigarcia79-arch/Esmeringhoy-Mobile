import React, { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { content, type AlbumRef, type Track } from '../services/api';
import { color, radius, space, type } from '../theme/theme';
import { Artwork } from '../components/Artwork';
import { Press } from '../components/Press';
import { EmptyState, Section, SheetHeader, TrackSkeletons } from '../components/Primitives';
import { TrackRow } from '../components/TrackRow';
import type { CommonProps } from './types';

export function ArtistScreen({
  artistId,
  onPlay,
  onClose,
  onOpenAlbum,
}: CommonProps & {
  artistId: string;
  onPlay: (track: Track) => void;
  onClose: () => void;
  onOpenAlbum: (albumId: string) => void;
}): React.JSX.Element {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [thumb, setThumb] = useState<string | undefined>(undefined);
  const [tracks, setTracks] = useState<Track[] | null>(null);
  const [albums, setAlbums] = useState<AlbumRef[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    void content.artistPage(artistId).then(res => {
      if (!alive) return;
      if (res.ok) {
        setName(res.data?.name ?? 'Artist');
        setDescription(res.data?.description ?? '');
        setThumb(res.data?.thumb || res.data?.tracks?.[0]?.thumb);
        setTracks(res.data?.tracks ?? []);
        setAlbums(res.data?.albums ?? []);
      } else {
        setError(res.error ?? 'Could not load that artist.');
        setTracks([]);
      }
    });
    return () => {
      alive = false;
    };
  }, [artistId]);

  return (
    <View style={styles.screen}>
      <SheetHeader title={(name || 'ARTIST').toUpperCase()} onClose={onClose} />
      <ScrollView contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
        {tracks ? (
          <>
            <View style={styles.hero}>
              <Artwork uri={thumb} size={96} label={name || 'Artist'} square={false} />
              <View style={styles.heroText}>
                <Text style={styles.name} numberOfLines={2}>
                  {name || 'Artist'}
                </Text>
                <Text style={styles.count}>
                  {tracks.length} top track{tracks.length === 1 ? '' : 's'}
                  {albums.length ? ` · ${albums.length} releases` : ''}
                </Text>
              </View>
            </View>

            {description ? (
              <Text style={styles.description} numberOfLines={4}>
                {description.replace(/https?:\/\/\S+/g, '').trim()}
              </Text>
            ) : null}

            {albums.length > 0 ? (
              <Section title="DISCOGRAPHY">
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.rail}>
                  {albums.map(album => (
                    <Press
                      key={album.id}
                      onPress={() => onOpenAlbum(album.id)}
                      accessibilityRole="button"
                      accessibilityLabel={`${album.title} album`}
                      style={styles.album}>
                      <Artwork uri={album.thumb} size={96} label={album.title} />
                      <Text style={styles.albumTitle} numberOfLines={2}>
                        {album.title}
                      </Text>
                      <Text style={styles.albumMeta} numberOfLines={1}>
                        {album.year || album.section || 'Album'}
                      </Text>
                    </Press>
                  ))}
                </ScrollView>
              </Section>
            ) : null}

            {tracks.length > 0 ? (
              <Section title="TOP TRACKS">
                {tracks.map((track, index) => (
                  <TrackRow
                    key={`${track.videoId}-${index}`}
                    track={track}
                    onPlay={onPlay}
                    index={index + 1}
                  />
                ))}
              </Section>
            ) : (
              <EmptyState
                icon="user-round"
                title={error ?? 'No tracks'}
                body={error ?? 'YouTube Music returned nothing for this artist.'}
              />
            )}
          </>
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
  hero: { flexDirection: 'row', alignItems: 'center', gap: space.lg, marginTop: space.sm },
  heroText: { flex: 1, gap: space.xs },
  name: { ...type.title, color: color.ink },
  count: { ...type.small, color: color.inkMuted },
  description: { ...type.small, color: color.inkMuted, marginTop: space.md, lineHeight: 19 },

  rail: { gap: space.md, paddingVertical: space.xs, paddingRight: space.lg },
  album: { width: 96, gap: 4 },
  albumTitle: { ...type.small, color: color.ink },
  albumMeta: { ...type.caption, color: color.inkDim },
  radiusRef: { borderRadius: radius.sm },
});
