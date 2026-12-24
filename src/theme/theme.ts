/**
 * Design tokens.
 *
 * The palette stays where the desktop app left it — near-black canvas, one
 * near-white ink, red reserved for destructive actions — so the phone reads as
 * the same product. What this file adds is the part the old build never had:
 * a layered surface scale, a real type ramp, a 4 pt spacing scale, and motion
 * constants, so every screen composes from the same numbers instead of
 * inventing its own.
 */
import { Easing } from 'react-native';

export const color = {
  /** App canvas. Slightly above true black so OLED smearing stays hidden. */
  bg: '#050506',
  /** Cards and rows that sit directly on the canvas. */
  surface: '#0D0D10',
  /** Pressed rows, inputs, the Now Playing sheet. */
  surfaceRaised: '#16161A',
  /** Chips and buttons that need to read one step brighter than a card. */
  surfaceHigh: '#1F1F25',

  line: 'rgba(255,255,255,0.07)',
  lineStrong: 'rgba(255,255,255,0.16)',

  ink: '#F7F7F8',
  inkMuted: 'rgba(247,247,248,0.66)',
  inkDim: 'rgba(247,247,248,0.42)',

  /** Primary action fill (the same near-white the desktop uses). */
  accent: '#F7F7F8',
  onAccent: '#08080A',

  /** A 6% wash used for the now-playing row and the artwork halo. */
  wash: 'rgba(255,255,255,0.06)',

  danger: '#F2706A',
  dangerWash: 'rgba(242,112,106,0.12)',
  dangerLine: 'rgba(242,112,106,0.35)',
  success: '#5CC98D',
} as const;

/** 4 pt scale. */
export const space = {
  xxs: 2,
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
  xxxl: 48,
} as const;

export const radius = {
  xs: 6,
  sm: 10,
  md: 14,
  lg: 18,
  xl: 26,
  pill: 999,
} as const;

type Weight =
  | '400'
  | '500'
  | '600'
  | '700'
  | '800'
  | '900';

export const type: Record<
  'display' | 'title' | 'headline' | 'body' | 'small' | 'caption' | 'label' | 'mono',
  { fontSize: number; fontWeight: Weight; letterSpacing?: number; lineHeight?: number }
> = {
  display: { fontSize: 34, fontWeight: '800', letterSpacing: -1.3, lineHeight: 38 },
  title: { fontSize: 24, fontWeight: '800', letterSpacing: -0.7, lineHeight: 28 },
  headline: { fontSize: 16.5, fontWeight: '600', letterSpacing: -0.25, lineHeight: 22 },
  body: { fontSize: 14.5, fontWeight: '400', letterSpacing: -0.1, lineHeight: 21 },
  small: { fontSize: 12.5, fontWeight: '500', letterSpacing: -0.05, lineHeight: 17 },
  caption: { fontSize: 11.5, fontWeight: '500', letterSpacing: 0, lineHeight: 15 },
  label: { fontSize: 10.5, fontWeight: '700', letterSpacing: 1.5, lineHeight: 13 },
  mono: { fontSize: 11.5, fontWeight: '600', letterSpacing: 0.2, lineHeight: 15 },
};

/** `tabular-nums` keeps the running time from shifting the layout as it ticks. */
export const MONO_TABULAR: { fontVariant: Array<'tabular-nums'> } = { fontVariant: ['tabular-nums'] };

export const motion = {
  fast: 140,
  base: 220,
  slow: 320,
  /** Mirrors the desktop's cubic-bezier(.22,.61,.36,1). */
  ease: Easing.bezier(0.22, 0.61, 0.36, 1),
  /** Exit is quicker than enter so dismissing never feels laggy. */
  easeOut: Easing.bezier(0.4, 0, 1, 1),
} as const;

/** Touch target floor from the accessibility rules. */
export const HIT = 44;
