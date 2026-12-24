import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  BackHandler,
  PanResponder,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';

import { readableError } from '../services/api';
import { imagePicker, type PickedImage } from '../services/imagePicker';
import { color, radius, space, type } from '../theme/theme';
import { Icon } from './Icon';
import { Press } from './Press';
import { Button, SheetHeader } from './Primitives';
import { Sheet } from './Sheet';

const MIN_ZOOM = 1;
const MAX_ZOOM = 4;
const OUTPUT_PX = 256;
const THUMB = 22;
const ZOOM_STEP = 0.5;

const clamp = (value: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, value));

interface Touch {
  pageX: number;
  pageY: number;
}

function distance(a: Touch, b: Touch): number {
  return Math.hypot(a.pageX - b.pageX, a.pageY - b.pageY);
}

function midpoint(a: Touch, b: Touch, origin: { x: number; y: number }): { x: number; y: number } {
  return { x: (a.pageX + b.pageX) / 2 - origin.x, y: (a.pageY + b.pageY) / 2 - origin.y };
}

/**
 * The square crop, framed as the circle the avatar is shown in.
 *
 * The viewport is the crop: the image is scaled to cover it, dragged and
 * pinched underneath, and the circle masks the corners the avatar never
 * shows. "Use photo" hands the visible square — in preview pixels — to the
 * native crop, which cuts it out of the original and answers the 256 px JPEG
 * the profile uploads.
 */
export function CropSheet({
  visible,
  photo,
  onCancel,
  onCropped,
  onClosed,
}: {
  visible: boolean;
  photo: PickedImage | null;
  onCancel: () => void;
  onCropped: (dataUrl: string) => void;
  onClosed?: () => void;
}): React.JSX.Element {
  const screen = useWindowDimensions();
  const rowWidth = Math.min(screen.width - space.xl * 2, 320);
  const viewport = rowWidth;
  const trackWidth = rowWidth - 2 * (36 + space.sm);

  // The sheet plays its exit animation after `visible` drops, so the last
  // photo stays on screen until it has finished.
  const [shown, setShown] = useState<PickedImage | null>(photo);
  const [zoom, setZoom] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const txAnim = useRef(new Animated.Value(0)).current;
  const tyAnim = useRef(new Animated.Value(0)).current;
  const txRef = useRef(0);
  const tyRef = useRef(0);
  const zoomRef = useRef(1);
  const baseRef = useRef(1);
  const viewportRef = useRef(viewport);
  const shownRef = useRef<PickedImage | null>(photo);
  const originRef = useRef({ x: 0, y: 0 });
  const trackOriginRef = useRef({ x: 0, y: 0 });
  const viewportView = useRef<View>(null);
  const trackView = useRef<View>(null);
  const gesture = useRef({
    startTx: 0,
    startTy: 0,
    startZoom: 1,
    startDist: 0,
    startMid: { x: 0, y: 0 },
    startPage: { x: 0, y: 0 },
    pinching: false,
  });

  const base = shown ? viewport / Math.min(shown.width, shown.height) : 1;
  baseRef.current = base;
  viewportRef.current = viewport;
  shownRef.current = shown;

  /** Moves the image to (tx, ty) at zoom z, clamped so it always covers the crop. */
  const place = useCallback(
    (tx: number, ty: number, z: number) => {
      const current = shownRef.current;
      const v = viewportRef.current;
      const s = baseRef.current * z;
      const w = (current?.width ?? 1) * s;
      const h = (current?.height ?? 1) * s;
      const nx = clamp(tx, v - w, 0);
      const ny = clamp(ty, v - h, 0);
      txRef.current = nx;
      tyRef.current = ny;
      txAnim.setValue(nx);
      tyAnim.setValue(ny);
    },
    [txAnim, tyAnim],
  );

  /** Zooms to `next` keeping the image point under (ax, ay) where it is. */
  const zoomTo = useCallback(
    (next: number, ax: number, ay: number) => {
      const z0 = zoomRef.current;
      const z1 = clamp(next, MIN_ZOOM, MAX_ZOOM);
      if (Math.abs(z1 - z0) < 0.001) return;
      const s0 = baseRef.current * z0;
      const s1 = baseRef.current * z1;
      const ix = (ax - txRef.current) / s0;
      const iy = (ay - tyRef.current) / s0;
      zoomRef.current = z1;
      setZoom(z1);
      place(ax - ix * s1, ay - iy * s1, z1);
    },
    [place],
  );

  // A new photo starts centred at 1×.
  useEffect(() => {
    if (!photo) return;
    setShown(photo);
    setError(null);
    setBusy(false);
    const v = viewportRef.current;
    const s = v / Math.min(photo.width, photo.height);
    shownRef.current = photo;
    baseRef.current = s;
    zoomRef.current = 1;
    setZoom(1);
    place((v - photo.width * s) / 2, (v - photo.height * s) / 2, 1);
  }, [photo, place]);

  const measure = useCallback(() => {
    viewportView.current?.measureInWindow((x, y) => {
      originRef.current = { x, y };
    });
    trackView.current?.measureInWindow((x, y) => {
      trackOriginRef.current = { x, y };
    });
  }, []);

  // The sheet slides up over 320 ms; measuring after it settles gives the
  // pinch midpoint the right origin.
  useEffect(() => {
    if (!visible) return undefined;
    const timer = setTimeout(measure, 380);
    return () => clearTimeout(timer);
  }, [measure, visible]);

  // Back closes the crop, not the edit sheet underneath it. The listener is
  // added after the app's own, so Android's back gesture reaches this first.
  useEffect(() => {
    if (!visible) return undefined;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      onCancel();
      return true;
    });
    return () => subscription.remove();
  }, [onCancel, visible]);

  const pan = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: event => {
          const g = gesture.current;
          const touches = event.nativeEvent.touches;
          g.startTx = txRef.current;
          g.startTy = tyRef.current;
          g.startZoom = zoomRef.current;
          g.pinching = false;
          g.startDist = 0;
          if (touches.length >= 2) {
            g.pinching = true;
            g.startDist = distance(touches[0], touches[1]);
            g.startMid = midpoint(touches[0], touches[1], originRef.current);
          } else if (touches.length === 1) {
            g.startPage = { x: touches[0].pageX, y: touches[0].pageY };
          }
        },
        onPanResponderMove: event => {
          const g = gesture.current;
          const touches = event.nativeEvent.touches;
          if (touches.length >= 2) {
            const dist = distance(touches[0], touches[1]);
            const mid = midpoint(touches[0], touches[1], originRef.current);
            if (!g.pinching || g.startDist <= 0) {
              g.pinching = true;
              g.startDist = dist;
              g.startMid = mid;
              g.startTx = txRef.current;
              g.startTy = tyRef.current;
              g.startZoom = zoomRef.current;
              return;
            }
            const next = clamp(g.startZoom * (dist / g.startDist), MIN_ZOOM, MAX_ZOOM);
            const s0 = baseRef.current * g.startZoom;
            const s1 = baseRef.current * next;
            const ix = (g.startMid.x - g.startTx) / s0;
            const iy = (g.startMid.y - g.startTy) / s0;
            zoomRef.current = next;
            setZoom(next);
            place(mid.x - ix * s1, mid.y - iy * s1, next);
            return;
          }
          if (touches.length === 1) {
            if (g.pinching) {
              // One finger lifted: carry on as a drag from where it is.
              g.pinching = false;
              g.startPage = { x: touches[0].pageX, y: touches[0].pageY };
              g.startTx = txRef.current;
              g.startTy = tyRef.current;
              g.startZoom = zoomRef.current;
              return;
            }
            place(
              g.startTx + (touches[0].pageX - g.startPage.x),
              g.startTy + (touches[0].pageY - g.startPage.y),
              zoomRef.current,
            );
          }
        },
        onPanResponderRelease: () => {
          gesture.current.pinching = false;
        },
        onPanResponderTerminate: () => {
          gesture.current.pinching = false;
        },
      }),
    [place],
  );

  const slideTo = useCallback(
    (pageX: number) => {
      const ratio = clamp((pageX - trackOriginRef.current.x) / trackWidth, 0, 1);
      const v = viewportRef.current;
      zoomTo(MIN_ZOOM + (MAX_ZOOM - MIN_ZOOM) * ratio, v / 2, v / 2);
    },
    [trackWidth, zoomTo],
  );

  const slider = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: event => slideTo(event.nativeEvent.pageX),
        onPanResponderMove: event => slideTo(event.nativeEvent.pageX),
      }),
    [slideTo],
  );

  const applyCrop = useCallback(async () => {
    const current = shownRef.current;
    if (!current || busy) return;
    setBusy(true);
    setError(null);
    try {
      const v = viewportRef.current;
      const s = baseRef.current * zoomRef.current;
      const result = await imagePicker.crop(-txRef.current / s, -tyRef.current / s, v / s, OUTPUT_PX);
      onCropped(result.dataUrl);
    } catch (problem) {
      setError(readableError(problem));
    } finally {
      setBusy(false);
    }
  }, [busy, onCropped]);

  const progress = (zoom - MIN_ZOOM) / (MAX_ZOOM - MIN_ZOOM);
  const nudge = (delta: number): void => {
    const v = viewportRef.current;
    zoomTo(zoomRef.current + delta, v / 2, v / 2);
  };

  return (
    <Sheet visible={visible} onClosed={onClosed}>
      <SheetHeader title="CROP PHOTO" onClose={onCancel} />
      <View style={styles.body}>
        <View
          ref={viewportView}
          onLayout={measure}
          collapsable={false}
          style={[styles.viewport, { width: viewport, height: viewport, borderRadius: viewport / 2 }]}
          {...pan.panHandlers}>
          {shown ? (
            <Animated.Image
              source={{ uri: shown.dataUrl }}
              resizeMode="cover"
              style={{
                position: 'absolute',
                left: 0,
                top: 0,
                width: shown.width * base * zoom,
                height: shown.height * base * zoom,
                transform: [{ translateX: txAnim }, { translateY: tyAnim }],
              }}
            />
          ) : null}
        </View>

        <Text style={styles.hint}>Drag to move. Pinch or slide to zoom.</Text>

        <View style={[styles.zoomRow, { width: rowWidth }]}>
          <Press
            onPress={() => nudge(-ZOOM_STEP)}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Zoom out"
            accessibilityState={{ disabled: zoom <= MIN_ZOOM }}
            style={styles.zoomButton}>
            <Icon name="minus" size={18} tint={zoom <= MIN_ZOOM ? color.inkDim : color.ink} />
          </Press>
          <View
            ref={trackView}
            onLayout={measure}
            collapsable={false}
            style={[styles.track, { width: trackWidth }]}
            accessibilityRole="adjustable"
            accessibilityLabel="Zoom"
            accessibilityValue={{ min: MIN_ZOOM, max: MAX_ZOOM, now: Math.round(zoom * 10) / 10 }}
            {...slider.panHandlers}>
            <View style={styles.trackBar} />
            <View style={[styles.trackFill, { width: progress * trackWidth }]} />
            <View style={[styles.thumb, { left: progress * (trackWidth - THUMB) }]} />
          </View>
          <Press
            onPress={() => nudge(ZOOM_STEP)}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Zoom in"
            accessibilityState={{ disabled: zoom >= MAX_ZOOM }}
            style={styles.zoomButton}>
            <Icon name="plus" size={18} tint={zoom >= MAX_ZOOM ? color.inkDim : color.ink} />
          </Press>
        </View>

        {error ? (
          <View style={styles.error}>
            <Icon name="x" size={14} tint={color.danger} />
            <Text style={styles.errorText}>{error}</Text>
          </View>
        ) : null}

        <View style={[styles.actions, { width: rowWidth }]}>
          <Button
            label={busy ? 'Cropping…' : 'Use photo'}
            tone="solid"
            full
            busy={busy}
            onPress={() => void applyCrop()}
          />
        </View>
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: {
    flex: 1,
    alignItems: 'center',
    paddingTop: space.lg,
    paddingHorizontal: space.xl,
    gap: space.lg,
  },
  viewport: {
    overflow: 'hidden',
    backgroundColor: color.surface,
    borderWidth: 1,
    borderColor: color.lineStrong,
  },
  hint: { ...type.small, color: color.inkMuted, textAlign: 'center' },
  zoomRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  zoomButton: {
    width: 36,
    height: 36,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: color.surfaceHigh,
  },
  track: { height: 36, justifyContent: 'center' },
  trackBar: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: 4,
    borderRadius: radius.pill,
    backgroundColor: color.surfaceHigh,
  },
  trackFill: { position: 'absolute', left: 0, height: 4, borderRadius: radius.pill, backgroundColor: color.inkMuted },
  thumb: {
    position: 'absolute',
    width: THUMB,
    height: THUMB,
    borderRadius: THUMB / 2,
    backgroundColor: color.ink,
  },
  error: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: color.dangerWash,
  },
  errorText: { ...type.small, color: color.danger, flex: 1 },
  actions: { marginTop: 'auto', paddingBottom: space.xxl },
});
