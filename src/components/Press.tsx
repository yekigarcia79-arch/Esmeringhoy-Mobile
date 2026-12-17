import React, { useRef } from 'react';
import {
  Animated,
  Pressable,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

import { motion } from '../theme/theme';

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

/**
 * Pressable with tactile feedback: a small scale-down that springs back.
 *
 * Runs on the native driver so the feedback keeps up even while JS is busy
 * (which it is right after a tap: the tap usually kicks off a network call).
 */
export function Press({
  scaleTo = 0.97,
  dimTo = 0.72,
  style,
  children,
  disabled,
  ...rest
}: Omit<PressableProps, 'style'> & {
  scaleTo?: number;
  dimTo?: number;
  style?: StyleProp<ViewStyle>;
}): React.JSX.Element {
  const value = useRef(new Animated.Value(0)).current;

  const animate = (to: number): void => {
    Animated.timing(value, {
      toValue: to,
      duration: to ? 90 : motion.fast,
      easing: to ? motion.ease : motion.easeOut,
      useNativeDriver: true,
    }).start();
  };

  return (
    <AnimatedPressable
      {...rest}
      disabled={disabled}
      // Android paints a white focus rectangle over any focused view; on a
      // touch-first list that highlight lands on whatever was last tapped and
      // never goes away. Labels still describe every control.
      focusable={false}
      onPressIn={event => {
        animate(1);
        rest.onPressIn?.(event);
      }}
      onPressOut={event => {
        animate(0);
        rest.onPressOut?.(event);
      }}
      style={[
        style,
        {
          transform: [
            { scale: value.interpolate({ inputRange: [0, 1], outputRange: [1, scaleTo] }) },
          ],
          opacity: value.interpolate({ inputRange: [0, 1], outputRange: [1, dimTo] }),
        },
        disabled ? { opacity: 0.38 } : null,
      ]}>
      {children}
    </AnimatedPressable>
  );
}
