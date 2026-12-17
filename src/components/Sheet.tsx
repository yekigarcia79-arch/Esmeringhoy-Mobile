import React, { useEffect, useRef, useState } from 'react';
import { Animated, StyleSheet } from 'react-native';

import { color, motion } from '../theme/theme';

/**
 * Full-screen sheet with a slide-up entrance and a quicker exit.
 *
 * The sheet owns its own unmounting so a parent can drop `visible` to false
 * and still see the close animation play.
 */
export function Sheet({
  visible,
  onClosed,
  children,
}: {
  visible: boolean;
  onClosed?: () => void;
  children: React.ReactNode;
}): React.JSX.Element | null {
  const anim = useRef(new Animated.Value(0)).current;
  const [mounted, setMounted] = useState(visible);

  useEffect(() => {
    if (visible) {
      setMounted(true);
      Animated.timing(anim, {
        toValue: 1,
        duration: motion.slow,
        easing: motion.ease,
        useNativeDriver: true,
      }).start();
      return;
    }
    if (!mounted) return;
    Animated.timing(anim, {
      toValue: 0,
      duration: motion.base,
      easing: motion.easeOut,
      useNativeDriver: true,
    }).start(({ finished }) => {
      if (!finished) return;
      setMounted(false);
      onClosed?.();
    });
    // onClosed is only read when the exit finishes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  if (!mounted) return null;

  return (
    <Animated.View
      style={[
        StyleSheet.absoluteFill,
        styles.sheet,
        {
          opacity: anim,
          transform: [
            { translateY: anim.interpolate({ inputRange: [0, 1], outputRange: [28, 0] }) },
          ],
        },
      ]}>
      {children}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  sheet: { backgroundColor: color.bg, overflow: 'hidden' },
});
