import React, { useEffect, useRef, useState } from 'react';
import {
  Animated,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type StyleProp,
  type TextInputProps,
  type ViewStyle,
} from 'react-native';

import { color, HIT, motion, radius, space, type } from '../theme/theme';
import { Icon, type IconName } from './Icon';
import { Press } from './Press';

// --------------------------------------------------------------- structure

/** Scrollable screen body with the app's page gutters. */
export function ScreenScroll({
  children,
  contentStyle,
  ...rest
}: React.ComponentProps<typeof ScrollView> & { contentStyle?: StyleProp<ViewStyle> }): React.JSX.Element {
  return (
    <ScrollView
      showsVerticalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      contentContainerStyle={[styles.page, contentStyle]}
      {...rest}>
      {children}
    </ScrollView>
  );
}

export function Header({
  title,
  eyebrow,
  subtitle,
  right,
  large = true,
}: {
  title: string;
  eyebrow?: string;
  subtitle?: string;
  right?: React.ReactNode;
  large?: boolean;
}): React.JSX.Element {
  return (
    <View style={styles.header}>
      <View style={styles.headerText}>
        {eyebrow ? <Text style={styles.eyebrow}>{eyebrow}</Text> : null}
        <Text style={large ? styles.wordmark : styles.wordmarkSmall} numberOfLines={1}>
          {title}
        </Text>
        {subtitle ? (
          <Text style={styles.subtitle} numberOfLines={2}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {right ? <View style={styles.headerRight}>{right}</View> : null}
    </View>
  );
}

/** Sheet header: centred title, leading and trailing actions. */
export function SheetHeader({
  title,
  leading,
  trailing,
  onClose,
}: {
  title: string;
  leading?: React.ReactNode;
  trailing?: React.ReactNode;
  onClose: () => void;
}): React.JSX.Element {
  return (
    <View style={styles.sheetHeader}>
      <View style={styles.sheetSide}>
        {leading ?? (
          <Press
            onPress={onClose}
            hitSlop={12}
            accessibilityRole="button"
            accessibilityLabel="Close"
            style={styles.sheetIconButton}>
            <Icon name="chevron-down" size={22} tint={color.inkMuted} />
          </Press>
        )}
      </View>
      <Text style={styles.sheetTitle} numberOfLines={1}>
        {title}
      </Text>
      <View style={[styles.sheetSide, styles.sheetSideEnd]}>{trailing}</View>
    </View>
  );
}

export function Section({
  title,
  action,
  onAction,
  children,
  style,
}: {
  title: string;
  action?: string;
  onAction?: () => void;
  children?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}): React.JSX.Element {
  return (
    <View style={[styles.section, style]}>
      <View style={styles.sectionHead}>
        <Text style={styles.sectionLabel}>{title}</Text>
        {action && onAction ? (
          <Press onPress={onAction} hitSlop={10} accessibilityRole="button">
            <Text style={styles.sectionAction}>{action}</Text>
          </Press>
        ) : null}
      </View>
      {children}
    </View>
  );
}

export function Card({
  children,
  style,
}: {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}): React.JSX.Element {
  return <View style={[styles.card, style]}>{children}</View>;
}

export function Row({
  label,
  value,
  children,
}: {
  label: string;
  value?: string;
  children?: React.ReactNode;
}): React.JSX.Element {
  return (
    <View style={styles.kvRow}>
      <Text style={styles.kvLabel}>{label}</Text>
      {children ?? <Text style={styles.kvValue}>{value}</Text>}
    </View>
  );
}

// ---------------------------------------------------------------- actions

type ButtonTone = 'solid' | 'quiet' | 'ghost' | 'danger';

export function Button({
  label,
  onPress,
  tone = 'quiet',
  icon,
  busy,
  disabled,
  full,
}: {
  label: string;
  onPress: () => void;
  tone?: ButtonTone;
  icon?: IconName;
  busy?: boolean;
  disabled?: boolean;
  full?: boolean;
}): React.JSX.Element {
  const solid = tone === 'solid';
  const danger = tone === 'danger';
  return (
    <Press
      onPress={onPress}
      disabled={disabled || busy}
      accessibilityRole="button"
      accessibilityState={{ disabled: Boolean(disabled || busy), busy: Boolean(busy) }}
      style={[
        styles.button,
        solid && styles.buttonSolid,
        danger && styles.buttonDanger,
        tone === 'ghost' && styles.buttonGhost,
        full && styles.buttonFull,
      ]}>
      {busy ? (
        <Spin small tint={solid ? color.onAccent : color.inkMuted} />
      ) : icon ? (
        <Icon name={icon} size={16} tint={solid ? color.onAccent : danger ? color.danger : color.ink} />
      ) : null}
      <Text
        style={[
          styles.buttonText,
          solid && styles.buttonTextSolid,
          danger && styles.buttonTextDanger,
        ]}>
        {label}
      </Text>
    </Press>
  );
}

export function Chip({
  label,
  onPress,
  active,
  icon,
}: {
  label: string;
  onPress: () => void;
  active?: boolean;
  icon?: IconName;
}): React.JSX.Element {
  return (
    <Press
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: Boolean(active) }}
      style={[styles.chip, active && styles.chipActive]}>
      {icon ? <Icon name={icon} size={14} tint={active ? color.ink : color.inkMuted} /> : null}
      <Text style={[styles.chipText, active && styles.chipTextActive]}>{label}</Text>
    </Press>
  );
}

export function IconButton({
  name,
  onPress,
  label,
  size = 20,
  tint = color.ink,
  bordered,
}: {
  name: IconName;
  onPress: () => void;
  label: string;
  size?: number;
  tint?: string;
  bordered?: boolean;
}): React.JSX.Element {
  return (
    <Press
      onPress={onPress}
      hitSlop={10}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={[styles.iconButton, bordered && styles.iconButtonBordered]}>
      <Icon name={name} size={size} tint={tint} />
    </Press>
  );
}

// ----------------------------------------------------------------- states

export function EmptyState({
  icon = 'inbox',
  title,
  body,
  action,
  onAction,
}: {
  icon?: IconName;
  title: string;
  body: string;
  action?: string;
  onAction?: () => void;
}): React.JSX.Element {
  return (
    <View style={styles.empty}>
      <View style={styles.emptyIcon}>
        <Icon name={icon} size={20} tint={color.inkDim} />
      </View>
      <Text style={styles.emptyTitle}>{title}</Text>
      <Text style={styles.emptyBody}>{body}</Text>
      {action && onAction ? <Button label={action} onPress={onAction} /> : null}
    </View>
  );
}

/** Pulsing placeholder for content that is still loading. */
export function Skeleton({
  width,
  height,
  round,
  style,
}: {
  width?: number | `${number}%`;
  height: number;
  round?: number;
  style?: StyleProp<ViewStyle>;
}): React.JSX.Element {
  const pulse = useRef(new Animated.Value(0.35)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 0.8,
          duration: 780,
          easing: motion.ease,
          useNativeDriver: true,
        }),
        Animated.timing(pulse, {
          toValue: 0.35,
          duration: 780,
          easing: motion.ease,
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [pulse]);

  return (
    <Animated.View
      style={[
        {
          width: width ?? '100%',
          height,
          borderRadius: round ?? radius.sm,
          backgroundColor: color.surfaceHigh,
          opacity: pulse,
        },
        style,
      ]}
    />
  );
}

export function TrackSkeletons({ count = 5 }: { count?: number }): React.JSX.Element {
  return (
    <View>
      {Array.from({ length: count }).map((_, index) => (
        <View key={index} style={styles.skeletonRow}>
          <Skeleton width={48} height={48} round={10} />
          <View style={styles.skeletonLines}>
            <Skeleton width="62%" height={12} />
            <Skeleton width="38%" height={10} />
          </View>
        </View>
      ))}
    </View>
  );
}

export function Spin({ small, tint = color.ink }: { small?: boolean; tint?: string }): React.JSX.Element {
  const turn = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.timing(turn, {
        toValue: 1,
        duration: 900,
        easing: motion.easeOut,
        useNativeDriver: true,
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [turn]);

  const size = small ? 14 : 20;
  return (
    <Animated.View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        borderWidth: 1.6,
        borderColor: tint,
        borderRightColor: 'transparent',
        transform: [{ rotate: turn.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] }) }],
      }}
    />
  );
}

// ------------------------------------------------------------------ input

export function Field({
  label,
  secure,
  keyboard,
  hint,
  ...rest
}: TextInputProps & {
  label: string;
  secure?: boolean;
  keyboard?: TextInputProps['keyboardType'];
  hint?: string;
}): React.JSX.Element {
  const [focused, setFocused] = useState(false);
  return (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <TextInput
        {...rest}
        secureTextEntry={secure}
        keyboardType={keyboard}
        placeholderTextColor={color.inkDim}
        selectionColor={color.ink}
        onFocus={event => {
          setFocused(true);
          rest.onFocus?.(event);
        }}
        onBlur={event => {
          setFocused(false);
          rest.onBlur?.(event);
        }}
        style={[styles.fieldInput, focused && styles.fieldInputFocused]}
      />
      {hint ? <Text style={styles.fieldHint}>{hint}</Text> : null}
    </View>
  );
}

export function Meter({
  value,
  height = 4,
  tint = color.ink,
}: {
  value: number;
  height?: number;
  tint?: string;
}): React.JSX.Element {
  const clamped = Math.max(0, Math.min(1, value));
  return (
    <View style={[styles.meterTrack, { height, borderRadius: height / 2 }]}>
      <View
        style={{
          width: `${clamped * 100}%`,
          height: '100%',
          borderRadius: height / 2,
          backgroundColor: tint,
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  page: {
    paddingHorizontal: space.lg,
    // The status bar already separates the content from the clock; the extra
    // 16pt on top of it (and the 64pt header box under it) was the black band
    // above every title.
    paddingTop: space.sm,
    // Clears the mini player dock, which sits on top of the list's last row.
    paddingBottom: space.xxxl + space.xl,
  },

  header: { flexDirection: 'row', alignItems: 'flex-end', gap: space.md, minHeight: 40 },
  headerText: { flex: 1 },
  headerRight: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingBottom: 4 },
  eyebrow: { ...type.label, color: color.inkDim, marginBottom: space.xs },
  wordmark: { ...type.display, color: color.ink },
  wordmarkSmall: { ...type.title, color: color.ink },
  subtitle: { ...type.small, color: color.inkMuted, marginTop: space.xs },

  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
    gap: space.sm,
  },
  sheetSide: { minWidth: HIT, flexDirection: 'row', alignItems: 'center' },
  sheetSideEnd: { justifyContent: 'flex-end' },
  sheetIconButton: {
    width: 36,
    height: 36,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: color.wash,
  },
  sheetTitle: { ...type.label, color: color.inkMuted, flex: 1, textAlign: 'center' },

  section: { marginTop: space.xl },
  sectionHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: space.sm,
  },
  sectionLabel: { ...type.label, color: color.inkMuted },
  sectionAction: { ...type.small, color: color.inkMuted },

  card: {
    borderRadius: radius.lg,
    backgroundColor: color.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: color.line,
    padding: space.lg,
    gap: space.md,
  },
  kvRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: space.md },
  kvLabel: { ...type.body, color: color.inkMuted },
  kvValue: { ...type.small, color: color.ink },

  button: {
    minHeight: HIT,
    paddingHorizontal: space.xl,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: space.sm,
    backgroundColor: color.surfaceHigh,
  },
  buttonSolid: { backgroundColor: color.accent },
  buttonDanger: { backgroundColor: color.dangerWash },
  buttonGhost: { backgroundColor: 'transparent' },
  buttonFull: { alignSelf: 'stretch' },
  buttonText: { ...type.small, color: color.ink, fontWeight: '600' },
  buttonTextSolid: { color: color.onAccent },
  buttonTextDanger: { color: color.danger },

  chip: {
    minHeight: 34,
    paddingHorizontal: space.md,
    borderRadius: radius.pill,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: color.lineStrong,
    backgroundColor: 'transparent',
  },
  chipActive: { backgroundColor: color.ink, borderColor: color.ink },
  chipText: { ...type.small, color: color.inkMuted },
  chipTextActive: { color: color.onAccent, fontWeight: '700' },

  iconButton: {
    width: 36,
    height: 36,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconButtonBordered: {
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: color.lineStrong,
    backgroundColor: color.wash,
  },

  empty: {
    alignItems: 'flex-start',
    gap: space.sm,
    padding: space.lg,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: color.line,
    backgroundColor: color.surface,
  },
  emptyIcon: {
    width: 34,
    height: 34,
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: color.wash,
    marginBottom: space.xs,
  },
  emptyTitle: { ...type.headline, color: color.ink },
  emptyBody: { ...type.small, color: color.inkMuted, marginBottom: space.sm },

  skeletonRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.sm },
  skeletonLines: { flex: 1, gap: space.sm },

  field: { gap: 6 },
  fieldLabel: { ...type.label, color: color.inkDim },
  fieldInput: {
    minHeight: 48,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: color.lineStrong,
    backgroundColor: color.surface,
    color: color.ink,
    paddingHorizontal: space.md,
    ...type.body,
  },
  fieldInputFocused: { borderColor: 'rgba(255,255,255,0.4)', backgroundColor: color.surfaceRaised },
  fieldHint: { ...type.caption, color: color.inkDim },

  meterTrack: { width: '100%', backgroundColor: color.wash, overflow: 'hidden' },
});
