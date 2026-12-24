import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Animated, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { cmd, content, playlistOps, readableError, type Playlist, type Track } from '../services/api';
import { addToQueue, useLikes } from '../likes';
import { color, motion, radius, space, type } from '../theme/theme';
import { Artwork } from './Artwork';
import { Icon, type IconName } from './Icon';
import { Press } from './Press';
import { trackLabel } from './TrackRow';
import { Spin } from './Primitives';

/**
 * Long-press menu for a track: queue, playlist, artist and album, all wired to
 * the same server commands the rest of the app uses.
 */
export function TrackMenu({
  track,
  onClose,
  onOpenArtist,
  onOpenAlbum,
  onNote,
}: {
  track: Track | null;
  onClose: () => void;
  onOpenArtist: (browseId: string) => void;
  onOpenAlbum: (albumId: string) => void;
  onNote: (text: string) => void;
}): React.JSX.Element | null {
  const anim = useRef(new Animated.Value(0)).current;
  const likes = useLikes();
  const liked = Boolean(track && likes.ids.has(track.videoId));
  const [mounted, setMounted] = useState(Boolean(track));
  const [busy, setBusy] = useState(false);
  const [picker, setPicker] = useState(false);
  const [playlists, setPlaylists] = useState<Playlist[] | null>(null);

  useEffect(() => {
    if (track) {
      setMounted(true);
      setPicker(false);
      Animated.timing(anim, {
        toValue: 1,
        duration: motion.base,
        easing: motion.ease,
        useNativeDriver: true,
      }).start();
    }
  }, [anim, track]);

  const close = useCallback(() => {
    Animated.timing(anim, {
      toValue: 0,
      duration: motion.fast,
      easing: motion.easeOut,
      useNativeDriver: true,
    }).start(() => {
      setMounted(false);
      onClose();
    });
  }, [anim, onClose]);

  useEffect(() => {
    if (!picker) return;
    let alive = true;
    void content.state().then(res => {
      if (alive) setPlaylists(res.data?.playlists ?? []);
    });
    return () => {
      alive = false;
    };
  }, [picker]);

  const resolveArtist = useCallback(async (artist: string): Promise<string | null> => {
    if (!artist) return null;
    const res = await cmd('search', { q: artist });
    return res.ok ? (res.data?.artistHit?.browseId ?? null) : null;
  }, []);

  const run = useCallback(
    async (label: string, action: () => Promise<boolean | void>) => {
      setBusy(true);
      try {
        const done = await action();
        if (done === false) return;
        close();
      } catch (error) {
        onNote(`${label} failed: ${readableError(error)}`);
      } finally {
        setBusy(false);
      }
    },
    [close, onNote],
  );

  if (!mounted || !track) return null;

  return (
    <View style={StyleSheet.absoluteFill}>
      <Pressable
        style={[StyleSheet.absoluteFill, styles.scrim]}
        onPress={close}
        accessibilityRole="button"
        accessibilityLabel="Close track menu"
      />
      <Animated.View
        style={[
          styles.sheet,
          {
            transform: [
              { translateY: anim.interpolate({ inputRange: [0, 1], outputRange: [40, 0] }) },
            ],
            opacity: anim,
          },
        ]}>
        <View style={styles.handle} />
        <View style={styles.head}>
          <Artwork uri={track.thumb} size={44} label={track.title} />
          <View style={styles.headBody}>
            <Text style={styles.headTitle} numberOfLines={1}>
              {track.title}
            </Text>
            <Text style={styles.headSub} numberOfLines={1}>
              {track.artist || 'Unknown artist'}
            </Text>
          </View>
          {busy ? <Spin small tint={color.inkMuted} /> : null}
        </View>

        {picker ? (
          <>
            <View style={styles.pickerHead}>
              <Press onPress={() => setPicker(false)} hitSlop={10} accessibilityRole="button">
                <Icon name="chevron-left" size={18} tint={color.inkMuted} />
              </Press>
              <Text style={styles.pickerTitle}>ADD TO PLAYLIST</Text>
            </View>
            <ScrollView style={styles.list} showsVerticalScrollIndicator={false}>
              {playlists && playlists.length > 0 ? (
                playlists.map(playlist => (
                  <MenuRow
                    key={playlist.id}
                    icon="list-music"
                    label={playlist.name}
                    meta={playlist.count != null ? trackLabel(playlist.count) : undefined}
                    disabled={busy}
                    onPress={() =>
                      void run('Adding', async () => {
                        const res = await playlistOps.add(playlist.id, track);
                        if (!res.ok) throw new Error(res.error ?? 'server refused');
                        onNote(`Added to ${playlist.name}`);
                      })
                    }
                  />
                ))
              ) : (
                <Text style={styles.empty}>
                  {playlists ? 'No playlists yet — create one in Library.' : 'Loading playlists…'}
                </Text>
              )}
            </ScrollView>
          </>
        ) : (
          <View style={styles.list}>
            <MenuRow
              icon={liked ? 'check' : 'plus'}
              tint={liked ? color.success : color.inkMuted}
              strokeWidth={3}
              label="Liked Songs"
              disabled={busy}
              onPress={() =>
                void run('Liked Songs', async () => {
                  await likes.toggle(track);
                  onNote(liked ? 'Removed from Liked Songs' : 'Added to Liked Songs');
                })
              }
            />
            <MenuRow
              icon="list-music"
              label="Add to queue"
              disabled={busy}
              onPress={() =>
                void run('Queue', async () => {
                  await addToQueue(track);
                  onNote('Added to queue');
                })
              }
            />
            <MenuRow
              icon="list-plus"
              label="Add to playlist"
              disabled={busy}
              onPress={() => setPicker(true)}
            />
            <MenuRow
              icon="user-round"
              label="Go to artist"
              disabled={busy}
              onPress={() =>
                void run('Artist', async () => {
                  const id = await resolveArtist(track.artist ?? '');
                  if (!id) {
                    onNote('No artist page for that track');
                    return false;
                  }
                  onOpenArtist(id);
                })
              }
            />
            <MenuRow
              icon="disc"
              label="Go to album"
              disabled={busy}
              onPress={() =>
                void run('Album', async () => {
                  const artistId = await resolveArtist(track.artist ?? '');
                  if (!artistId) {
                    onNote('No album found for that track');
                    return false;
                  }
                  const page = await content.artistPage(artistId);
                  const albums = page.data?.albums ?? [];
                  const wanted = (track.album ?? '').trim().toLowerCase();
                  const match = albums.find(a => (a.title ?? '').trim().toLowerCase() === wanted) ?? albums[0];
                  if (!match) {
                    onNote('No album found for that track');
                    return false;
                  }
                  onOpenAlbum(match.id);
                })
              }
            />
          </View>
        )}
      </Animated.View>
    </View>
  );
}

function MenuRow({
  icon,
  label,
  meta,
  onPress,
  disabled,
  tint = color.inkMuted,
  strokeWidth,
}: {
  icon: IconName;
  label: string;
  meta?: string;
  onPress: () => void;
  disabled?: boolean;
  tint?: string;
  strokeWidth?: number;
}): React.JSX.Element {
  return (
    <Press
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={styles.row}>
      <View style={styles.rowIcon}>
        <Icon name={icon} size={18} tint={tint} strokeWidth={strokeWidth} />
      </View>
      <Text style={styles.rowLabel} numberOfLines={1}>
        {label}
      </Text>
      {meta ? <Text style={styles.rowMeta}>{meta}</Text> : null}
    </Press>
  );
}

const styles = StyleSheet.create({
  scrim: { backgroundColor: 'rgba(0,0,0,0.55)' },
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: color.surfaceRaised,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    paddingBottom: space.xxl,
    paddingTop: space.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: color.lineStrong,
  },
  handle: {
    alignSelf: 'center',
    width: 34,
    height: 4,
    borderRadius: 2,
    backgroundColor: color.lineStrong,
    marginBottom: space.sm,
  },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
  },
  headBody: { flex: 1, gap: 2 },
  headTitle: { ...type.small, color: color.ink, fontWeight: '600' },
  headSub: { ...type.caption, color: color.inkMuted },

  list: { maxHeight: 340, paddingHorizontal: space.sm, paddingTop: space.sm },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingVertical: space.sm,
    paddingHorizontal: space.md,
    borderRadius: radius.md,
  },
  rowIcon: {
    width: 34,
    height: 34,
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: color.wash,
  },
  rowLabel: { ...type.body, color: color.ink, flex: 1 },
  rowMeta: { ...type.caption, color: color.inkDim },

  pickerHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingHorizontal: space.lg,
    paddingTop: space.sm,
  },
  pickerTitle: { ...type.label, color: color.inkDim },
  empty: { ...type.small, color: color.inkMuted, padding: space.lg },
});
