import React, { useRef, useState } from 'react';
import {
  Animated,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

import { color, motion, radius } from '../theme/theme';

/**
 * Album art with a deterministic letter tile behind it.
 *
 * The backend sends data: URLs for thumbnails, and those arrive a beat after
 * the row renders, so the image fades in over the tile instead of popping the
 * row's height or flashing white.
 */
export function Artwork({
  uri,
  size,
  label,
  square = true,
  style,
}: {
  uri?: string;
  size: number;
  label?: string;
  square?: boolean;
  style?: StyleProp<ViewStyle>;
}): React.JSX.Element {
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const fade = useRef(new Animated.Value(0)).current;

  const letter = (label ?? '?').trim().charAt(0).toUpperCase() || '?';
  const radiusFor = square ? Math.max(radius.xs, size * 0.09) : size / 2;

  return (
    <View
      style={[
        styles.wrap,
        { width: size, height: size, borderRadius: radiusFor },
        style,
      ]}>
      <Text style={[styles.letter, { fontSize: size * 0.36, opacity: loaded ? 0 : 1 }]}>
        {letter}
      </Text>
      {uri && !failed ? (
        <Animated.Image
          source={{ uri }}
          resizeMode="cover"
          onLoad={() => {
            setLoaded(true);
            Animated.timing(fade, {
              toValue: 1,
              duration: motion.base,
              easing: motion.ease,
              useNativeDriver: true,
            }).start();
          }}
          onError={() => setFailed(true)}
          style={[StyleSheet.absoluteFill, { opacity: fade }]}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    backgroundColor: color.surfaceRaised,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  letter: { color: color.inkDim, fontWeight: '800' },
});
