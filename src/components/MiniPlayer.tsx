import React, { useEffect, useRef } from 'react';
import { Animated, StyleSheet, Text, View } from 'react-native';

import type { Track } from '../services/api';
import { useProgress } from '../playback';
import { color, radius, space, type } from '../theme/theme';
import { Artwork } from './Artwork';
import { Icon } from './Icon';
import { Press } from './Press';

/**
 * The dock above the tab bar. Slides in the first time a track loads and stays
 * mounted afterwards, so play/pause does not re-animate it.
 */
export function MiniPlayer({
  track,
  playing,
  onOpen,
  onToggle,
}: {
  track: Track;
  playing: boolean;
  onOpen: () => void;
  onToggle: () => void;
}): React.JSX.Element {
  const enter = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.spring(enter, {
      toValue: 1,
      damping: 20,
      stiffness: 180,
      mass: 0.9,
      useNativeDriver: true,
    }).start();
  }, [enter]);

  return (
    <Animated.View
      style={{
        opacity: enter,
        transform: [{ translateY: enter.interpolate({ inputRange: [0, 1], outputRange: [16, 0] }) }],
      }}>
      <Press
        onPress={onOpen}
        accessibilityRole="button"
        accessibilityLabel={`Now playing ${track.title}. Open player.`}
        style={styles.dock}>
        <Artwork uri={track.thumb} size={42} label={track.title} />
        <View style={styles.body}>
          <Text style={styles.title} numberOfLines={1}>
            {track.title}
          </Text>
          <Text style={styles.sub} numberOfLines={1}>
            {track.artist || '—'}
          </Text>
        </View>
        <Press
          onPress={onToggle}
          hitSlop={12}
          accessibilityRole="button"
          accessibilityLabel={playing ? 'Pause' : 'Play'}
          style={styles.toggle}>
          <Icon name={playing ? 'pause' : 'play'} size={16} tint={color.onAccent} />
        </Press>
        <MiniProgress />
      </Press>
    </Animated.View>
  );
}

function MiniProgress(): React.JSX.Element {
  const { pos, duration } = useProgress();
  const ratio = duration > 0 ? Math.min(1, pos / duration) : 0;
  return (
    <View style={styles.progressTrack}>
      <View style={[styles.progressFill, { width: `${ratio * 100}%` }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  dock: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    marginHorizontal: space.md,
    marginBottom: space.sm,
    padding: space.sm,
    paddingBottom: space.md,
    borderRadius: radius.md,
    backgroundColor: color.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: color.line,
    overflow: 'hidden',
  },
  body: { flex: 1, gap: 1 },
  title: { ...type.small, color: color.ink, fontWeight: '600' },
  sub: { ...type.caption, color: color.inkMuted },
  toggle: {
    width: 34,
    height: 34,
    borderRadius: radius.pill,
    backgroundColor: color.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  progressTrack: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 2,
    backgroundColor: color.wash,
  },
  progressFill: { height: 2, backgroundColor: color.ink },
});
