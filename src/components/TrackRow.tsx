import React, { useEffect, useRef } from 'react';
import { Animated, StyleSheet, Text, View } from 'react-native';

import type { Track } from '../services/api';
import { formatTime } from '../services/engine';
import { color, MONO_TABULAR, motion, radius, space, type } from '../theme/theme';
import { useLikes, useTrackActions } from '../likes';
import { Artwork } from './Artwork';
import { Icon, type IconName } from './Icon';
import { Press } from './Press';

/** Three bars that bounce while a track is playing. */
export function Equalizer({ playing, tint = color.ink }: { playing: boolean; tint?: string }): React.JSX.Element {
  const bars = useRef([new Animated.Value(0.35), new Animated.Value(0.7), new Animated.Value(0.5)]).current;

  useEffect(() => {
    if (!playing) {
      bars.forEach(bar => bar.stopAnimation());
      return undefined;
    }
    const loops = bars.map((bar, index) =>
      Animated.loop(
        Animated.sequence([
          Animated.timing(bar, {
            toValue: 0.25 + index * 0.12,
            duration: 380 + index * 90,
            easing: motion.ease,
            useNativeDriver: true,
          }),
          Animated.timing(bar, {
            toValue: 1,
            duration: 320 + index * 70,
            easing: motion.ease,
            useNativeDriver: true,
          }),
        ]),
      ),
    );
    loops.forEach(loop => loop.start());
    return () => loops.forEach(loop => loop.stop());
  }, [bars, playing]);

  return (
    <View style={styles.equalizer}>
      {bars.map((bar, index) => (
        <Animated.View
          key={index}
          style={{
            width: 3,
            height: 14,
            borderRadius: 2,
            backgroundColor: tint,
            transform: [{ scaleY: playing ? bar : 0.3 }],
          }}
        />
      ))}
    </View>
  );
}

export function TrackRow({
  track,
  onPlay,
  meta,
  active,
  playing,
  index,
  trailing,
  onLongPress,
}: {
  track: Track;
  onPlay: (track: Track) => void;
  meta?: string;
  active?: boolean;
  playing?: boolean;
  index?: number;
  trailing?: React.ReactNode;
  onLongPress?: () => void;
}): React.JSX.Element {
  const liked = useLikes().ids.has(track.videoId);
  const { openMenu } = useTrackActions();
  // The artist, then how big the track is — the two things that tell a search
  // row apart from the one above it when the titles read the same.
  const sub = [track.artist || 'Unknown artist', track.plays].filter(Boolean).join(' · ');
  // The catalogue sends a length as durationSec; the player reads duration.
  const seconds = track.duration ?? track.durationSec ?? 0;

  return (
    // The row and its controls are siblings, not nested: a Pressable inside a
    // Pressable loses the touch on Android and the tap toggled playback
    // instead of the like.
    <View style={[styles.row, active && styles.rowActive]}>
      <Press
        onPress={() => onPlay(track)}
        onLongPress={onLongPress ?? (() => openMenu(track))}
        accessibilityRole="button"
        accessibilityLabel={`Play ${track.title} by ${track.artist || 'unknown artist'}`}
        style={styles.rowMain}>
        {index != null ? <Text style={styles.index}>{index}</Text> : null}
        <Artwork uri={track.thumb} size={48} label={track.title} />
        <View style={styles.body}>
          <Text style={[styles.title, active && styles.titleActive]} numberOfLines={1}>
            {track.title}
          </Text>
          <Text style={[styles.sub, active && styles.subActive]} numberOfLines={1}>
            {sub}
          </Text>
        </View>
      </Press>
      {/* The same menu a long press opens: queue, playlist, artist, album
          and Liked Songs. The icon still says whether the track is in
          Liked Songs, so the row keeps showing what the menu changed. */}
      <Press
        onPress={() => openMenu(track)}
        hitSlop={10}
        accessibilityRole="button"
        accessibilityLabel={`Options for ${track.title}`}
        style={styles.like}>
        <Icon
          name={liked ? 'check' : 'plus'}
          size={18}
          tint={liked ? color.success : color.inkMuted}
          strokeWidth={3.2}
        />
      </Press>
      {trailing ??
        (active && playing ? (
          <Equalizer playing />
        ) : meta || seconds > 0 ? (
          <Text style={styles.meta}>{meta ?? formatTime(seconds)}</Text>
        ) : null)}
    </View>
  );
}

export function TrackList({
  tracks,
  onPlay,
  currentId,
  playing,
}: {
  tracks: Track[];
  onPlay: (track: Track) => void;
  currentId?: string;
  playing?: boolean;
}): React.JSX.Element {
  return (
    <View>
      {tracks.map(track => (
        <TrackRow
          key={track.videoId}
          track={track}
          // No `ahead` here: outside a playlist the server decides what comes
          // next (it builds a radio), so prefetching these rows would fetch
          // audio nobody is going to hear. Playlists and the queue pass their
          // own order; the engine falls back to the server's nextId.
          onPlay={() => onPlay(track)}
          active={track.videoId === currentId}
          playing={playing}
        />
      ))}
    </View>
  );
}

/** "1 track", "12 tracks" — one spelling of a count everywhere it appears. */
export function trackLabel(count: number): string {
  return count === 1 ? '1 track' : `${count} tracks`;
}

/** A row that opens something else: an artist, an album, a playlist. */
export function ActionRow({
  icon,
  title,
  sub,
  onPress,
  trailing,
  thumb,
  squareThumb = false,
}: {
  icon: IconName;
  title: string;
  sub?: string;
  onPress: () => void;
  trailing?: React.ReactNode;
  /** Face instead of the glyph tile — used for the artist hit on Search. */
  thumb?: string;
  /** Playlist covers are square; artist faces are round. */
  squareThumb?: boolean;
}): React.JSX.Element {
  return (
    <View style={styles.row}>
      <Press
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={sub ? `${title}, ${sub}` : title}
        style={styles.rowMain}>
        {thumb ? (
          <Artwork uri={thumb} size={48} label={title} square={squareThumb} />
        ) : (
          <View style={styles.iconTile}>
            <Icon name={icon} size={18} tint={color.inkMuted} />
          </View>
        )}
        <View style={styles.body}>
          <Text style={styles.title} numberOfLines={1}>
            {title}
          </Text>
          {sub ? (
            <Text style={styles.sub} numberOfLines={1}>
              {sub}
            </Text>
          ) : null}
        </View>
      </Press>
      {trailing ?? null}
    </View>
  );
}

const styles = StyleSheet.create({
  rowMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.md },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    paddingVertical: space.sm,
    paddingHorizontal: space.sm,
    marginHorizontal: -space.sm,
    borderRadius: radius.md,
  },
  rowActive: { backgroundColor: color.wash },
  index: { ...type.mono, ...MONO_TABULAR, color: color.inkDim, width: 20, textAlign: 'right' },
  body: { flex: 1, gap: 2 },
  title: { ...type.headline, color: color.ink },
  titleActive: { color: color.ink },
  sub: { ...type.small, color: color.inkMuted },
  subActive: { color: color.inkMuted },
  meta: { ...type.mono, ...MONO_TABULAR, color: color.inkDim },
  iconTile: {
    width: 48,
    height: 48,
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: color.surfaceRaised,
  },
  equalizer: { flexDirection: 'row', alignItems: 'flex-end', gap: 2, height: 14, paddingRight: 2 },
  like: {
    width: 30,
    height: 30,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: space.xs,
  },
});

