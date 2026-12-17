import React, { useMemo, useRef, useState } from 'react';
import { PanResponder, StyleSheet, View } from 'react-native';

import { color, radius, space } from '../theme/theme';

const clamp = (value: number): number => Math.max(0, Math.min(1, value));

/**
 * Scrubbable progress bar.
 *
 * PanResponder rather than a gesture library: one slider does not justify a
 * native dependency, and the drag never moves anything but this bar's fill.
 */
export function SeekBar({
  pos,
  duration,
  onSeek,
}: {
  pos: number;
  duration: number;
  onSeek: (ratio: number) => void;
}): React.JSX.Element {
  const [width, setWidth] = useState(0);
  const [drag, setDrag] = useState<number | null>(null);
  const dragRef = useRef(0);
  const [dragging, setDragging] = useState(false);

  const seekable = duration > 0;

  const responder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => seekable && width > 0,
        onMoveShouldSetPanResponder: () => seekable && width > 0,
        onPanResponderGrant: event => {
          const next = clamp(event.nativeEvent.locationX / width);
          dragRef.current = next;
          setDragging(true);
          setDrag(next);
        },
        onPanResponderMove: (_event, gesture) => {
          const next = clamp(dragRef.current + gesture.dx / width);
          setDrag(next);
        },
        onPanResponderRelease: () => {
          const next = dragRef.current;
          setDragging(false);
          setDrag(null);
          onSeek(next);
        },
        onPanResponderTerminate: () => {
          setDragging(false);
          setDrag(null);
        },
      }),
    [onSeek, seekable, width],
  );

  const ratio = drag ?? (duration > 0 ? clamp(pos / duration) : 0);

  return (
    <View
      style={styles.hit}
      onLayout={event => setWidth(event.nativeEvent.layout.width)}
      {...responder.panHandlers}>
      <View style={styles.track}>
        <View style={[styles.fill, { width: `${ratio * 100}%` }]} />
      </View>
      <View
        style={[
          styles.thumb,
          { left: Math.max(0, ratio * width - 7) },
          dragging && styles.thumbActive,
        ]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  hit: { height: 34, justifyContent: 'center', marginTop: space.sm },
  track: {
    height: 4,
    borderRadius: radius.pill,
    backgroundColor: color.wash,
    overflow: 'hidden',
  },
  fill: { height: '100%', borderRadius: radius.pill, backgroundColor: color.ink },
  thumb: {
    position: 'absolute',
    top: 10,
    width: 14,
    height: 14,
    borderRadius: 7,
    backgroundColor: color.ink,
  },
  thumbActive: { transform: [{ scale: 1.25 }] },
});
