import React, { useEffect, useState } from 'react';
import { Image, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { color, type } from '../theme/theme';

/**
 * The account picture: a circle with the image when there is one, and the
 * first letter of the name when there is not. A picture that fails to load
 * falls back to the letter instead of leaving a hole in the card.
 */
export function Avatar({
  uri,
  name,
  size = 48,
  style,
}: {
  uri?: string | null;
  name?: string | null;
  size?: number;
  style?: StyleProp<ViewStyle>;
}): React.JSX.Element {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [uri]);

  const initial = (name ?? '?').trim().charAt(0).toUpperCase() || '?';
  const showImage = Boolean(uri) && !failed;

  return (
    <View style={[styles.wrap, { width: size, height: size, borderRadius: size / 2 }, style]}>
      {showImage ? (
        <Image
          source={{ uri: uri as string }}
          style={{ width: size, height: size }}
          onError={() => setFailed(true)}
          accessibilityIgnoresInvertColors
        />
      ) : (
        <Text style={[styles.letter, { fontSize: Math.round(size * 0.4), lineHeight: Math.round(size * 0.5) }]}>
          {initial}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    backgroundColor: color.surfaceHigh,
  },
  letter: { ...type.title, color: color.ink },
});
