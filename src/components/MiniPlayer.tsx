import React, { useEffect, useRef } from 'react';
import { Animated, PanResponder, StyleSheet, Text, View } from 'react-native';

import type { Track } from '../services/api';
import { useProgress } from '../playback';
import { color, motion, radius, space, type } from '../theme/theme';
import { Artwork } from './Artwork';
import { Icon } from './Icon';
import { Press } from './Press';

/**
 * The dock above the tab bar.
 *
 * Swiping it sideways is a skip: right for the next track in the queue, left
 * to go back. The gesture surface takes the touch on the way down instead of
 * asking for it back halfway — a pan handler that negotiates with the Pressable
 * underneath loses that race often enough on a real thumb to feel broken. The
 * play/pause button sits outside the surface, so it keeps its own taps.
 */
export function MiniPlayer({
  track,
  playing,
  onOpen,
  onToggle,
  onNext,
  onPrevious,
}: {
  track: Track;
  playing: boolean;
  onOpen: () => void;
  onToggle: () => void;
  onNext: () => void;
  onPrevious: () => void;
}): React.JSX.Element {
  const enter = useRef(new Animated.Value(0)).current;
  const shift = useRef(new Animated.Value(0)).current;
  const actions = useRef({ onNext, onPrevious, onOpen });
  actions.current = { onNext, onPrevious, onOpen };

  useEffect(() => {
    Animated.spring(enter, {
      toValue: 1,
      damping: 20,
      stiffness: 180,
      mass: 0.9,
      useNativeDriver: true,
    }).start();
  }, [enter]);

  const settle = (): void => {
    Animated.spring(shift, {
      toValue: 0,
      damping: 22,
      stiffness: 260,
      mass: 0.9,
      useNativeDriver: true,
    }).start();
  };

  // `exit` is where the card leaves the screen; `go` is what it asks for.
  // Swiping left moves the line forward, so the card leaves to the left and
  // the next track arrives from the right.
  const leave = (exit: number, go: 'next' | 'previous'): void => {
    Animated.timing(shift, {
      toValue: exit * 380,
      duration: 150,
      easing: motion.easeOut,
      useNativeDriver: true,
    }).start(() => {
      if (go === 'next') actions.current.onNext();
      else actions.current.onPrevious();
      shift.setValue(-exit * 140);
      Animated.timing(shift, {
        toValue: 0,
        duration: 240,
        easing: motion.ease,
        useNativeDriver: true,
      }).start();
    });
  };

  const handlers = useRef(
    PanResponder.create({
      // The surface claims every touch inside it from the first pixel; a
      // release that never really moved is the tap that opens the player.
      onStartShouldSetPanResponder: () => true,
      onStartShouldSetPanResponderCapture: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderMove: (_, gesture) => shift.setValue(gesture.dx),
      onPanResponderRelease: (_, gesture) => {
        // Swiping the dock the way a list moves: the finger goes left, the
        // card goes left, the next track comes in from the right. Right does
        // the opposite and walks back through what already played.
        const far = Math.abs(gesture.dx) >= 40;
        const flick = Math.abs(gesture.vx) >= 0.3 && Math.abs(gesture.dx) >= 16;
        if (gesture.dx < 0 && (far || flick)) {
          // Finger travels left: the line advances, next track comes in.
          leave(-1, 'next');
          return;
        }
        if (gesture.dx > 0 && (far || flick)) {
          leave(1, 'previous');
          return;
        }
        if (Math.abs(gesture.dx) < 8 && Math.abs(gesture.dy) < 8) {
          settle();
          actions.current.onOpen();
          return;
        }
        settle();
      },
      onPanResponderTerminate: settle,
    }),
  ).current;

  return (
    <Animated.View
      style={{
        opacity: enter,
        transform: [{ translateY: enter.interpolate({ inputRange: [0, 1], outputRange: [16, 0] }) }],
      }}>
      <View style={styles.dock}>
        <Animated.View
          {...handlers.panHandlers}
          style={[styles.surface, { transform: [{ translateX: shift }] }]}
          accessibilityRole="button"
          accessibilityLabel={`Now playing ${track.title}. Swipe right for the next track.`}>
          <Artwork uri={track.thumb} size={42} label={track.title} />
          <View style={styles.body}>
            <Text style={styles.title} numberOfLines={1}>
              {track.title}
            </Text>
            <Text style={styles.sub} numberOfLines={1}>
              {track.artist || '—'}
            </Text>
          </View>
        </Animated.View>
        <Press
          onPress={onToggle}
          hitSlop={12}
          accessibilityRole="button"
          accessibilityLabel={playing ? 'Pause' : 'Play'}
          style={styles.toggle}>
          <Icon name={playing ? 'pause' : 'play'} size={16} tint={color.onAccent} />
        </Press>
        <MiniProgress />
      </View>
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
  surface: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.md },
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
