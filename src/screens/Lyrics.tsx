import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';

import { content, player, type AppSnapshot } from '../services/api';
import { engine } from '../services/engine';
import { useProgress } from '../playback';
import { color, motion, radius, space, type } from '../theme/theme';
import { artworkLadder } from '../components/Artwork';
import { Icon } from '../components/Icon';
import { Press } from '../components/Press';
import { EmptyState, SheetHeader } from '../components/Primitives';
import type { CommonProps } from './types';

const at = (line: { time?: number; t?: number } | undefined): number =>
  line?.time ?? line?.t ?? 0;

export function LyricsScreen({
  now,
  onClose,
}: CommonProps & { onClose: () => void }): React.JSX.Element {
  const [lyrics, setLyrics] = useState<AppSnapshot['lyrics'] | null>(null);
  const [pending, setPending] = useState(false);
  // A recording rarely starts where its lyric sheet says it does: the same
  // song uploaded twice runs a second or two apart. The shift is kept per
  // track by the server, so it survives a restart and follows the account.
  const [offset, setOffset] = useState(0);
  const scrollRef = useRef<ScrollView>(null);
  const offsets = useRef<Record<number, number>>({});
  const activeRef = useRef(-1);
  const { height } = useWindowDimensions();
  const offsetRef = useRef(0);
  // The value we last told the server, so a poll that predates the tap
  // cannot undo it; cleared once the server echoes it back.
  const sentOffset = useRef<number | null>(null);
  const sendTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let alive = true;
    const pull = async () => {
      const res = await content.state();
      if (!alive || !res.ok) return;
      setLyrics(res.data?.lyrics ?? null);
      setPending(Boolean(res.data?.lyricsPending));
      // A poll that lands mid-tap still carries the old value; only the
      // server agreeing with our last tap ends the standoff.
      const server = Number(res.data?.lyOffset) || 0;
      if (sentOffset.current === null && server !== offsetRef.current) {
        offsetRef.current = server;
        setOffset(server);
      }
    };
    void pull();
    const timer = setInterval(() => void pull(), 3000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);

  useEffect(
    () => () => {
      if (sendTimer.current) clearTimeout(sendTimer.current);
    },
    [],
  );

  const setShift = useCallback((next: number) => {
    offsetRef.current = next;
    setOffset(next);
    sentOffset.current = next;
    if (sendTimer.current) clearTimeout(sendTimer.current);
    // Coalesced: holding the button should be one write, not twenty.
    sendTimer.current = setTimeout(() => {
      void player
        .lyricsOffset(next)
        .then(res => {
          if (res.ok && sentOffset.current === next) sentOffset.current = null;
        })
        .catch(() => undefined);
    }, 350);
  }, []);

  const nudge = useCallback(
    (delta: number) => {
      const raw = offsetRef.current + delta;
      setShift(Math.max(-10, Math.min(10, Math.round(raw * 100) / 100)));
    },
    [setShift],
  );

  // The artwork behind the words drifts: a slow zoom and a slight rise, so the
  // screen is never a still black wall while a track plays.
  const drift = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(drift, {
          toValue: 1,
          duration: 18000,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
        Animated.timing(drift, {
          toValue: 0,
          duration: 18000,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [drift]);

  // Same ladder the thumbnails use: the backdrop steps down a rendition when
  // the largest one is not published for this upload.
  const ladder = useMemo(() => artworkLadder(now.track?.thumb), [now.track?.thumb]);
  const [backdropStep, setBackdropStep] = useState(0);
  useEffect(() => {
    setBackdropStep(0);
  }, [now.track?.thumb]);
  const backdrop = ladder[backdropStep];

  const zoom = drift.interpolate({ inputRange: [0, 1], outputRange: [1.12, 1.3] });
  const rise = drift.interpolate({ inputRange: [0, 1], outputRange: [-12, 12] });

  const lines = useMemo(() => lyrics?.lines ?? [], [lyrics]);
  const { pos } = useProgress();
  // The line switches on the same extrapolated clock as the karaoke fill.
  // Taking it straight from `pos` meant the highlight moved only when a
  // position report arrived — up to a second after the voice had moved on —
  // which reads as "the lyrics are late" even when the tones are right.
  const [active, setActive] = useState(-1);

  // Karaoke fill, in two parts.
  //
  // The playhead arrives a few times a second, so easing toward each report is
  // what made the highlight trail the voice: the sweep was always chasing a
  // value that was already up to half a second old. Instead the playhead is
  // extrapolated locally — last known position plus the time since it arrived,
  // while playing — and the fill is set from that clock every 70 ms. No easing
  // lag, no waits between reports.
  const fill = useRef(new Animated.Value(0)).current;
  const sync = useRef({ pos, at: Date.now() });
  const span = useRef({ start: 0, end: 1 });

  useEffect(() => {
    sync.current = { pos, at: Date.now() };
  }, [pos]);

  const lineStart = active >= 0 ? at(lines[active]) : 0;
  const lineEnd =
    active >= 0 ? (active + 1 < lines.length ? at(lines[active + 1]) : lineStart + 4) : 0;
  span.current = { start: lineStart, end: Math.max(lineStart + 0.6, lineEnd) };

  useEffect(() => {
    const playing = now.state === 'playing';
    const tick = (): void => {
      const base = sync.current;
      // Capped so a stalled update cannot run away with the sweep.
      const ahead = playing ? Math.min(1.5, (Date.now() - base.at) / 1000) : 0;
      // A positive shift means the sheet runs early and the words wait.
      const clock = base.pos + ahead - offsetRef.current;
      const { start, end } = span.current;
      fill.setValue(Math.min(1, Math.max(0, (clock - start) / (end - start))));

      let index = -1;
      for (let i = 0; i < lines.length; i += 1) {
        if (at(lines[i]) <= clock + 0.12) index = i;
        else break;
      }
      setActive(previous => (previous === index ? previous : index));
    };
    tick();
    const timer = setInterval(tick, 80);
    return () => clearInterval(timer);
  }, [fill, lines, now.state]);




  useEffect(() => {
    if (active < 0 || active === activeRef.current) return;
    activeRef.current = active;
    const y = offsets.current[active];
    if (y == null) return;
    scrollRef.current?.scrollTo({ y: Math.max(0, y - height * 0.32), animated: true });
  }, [active, height]);

  return (
    <View style={styles.screen}>
      {backdrop ? (
        <Animated.Image
          source={{ uri: backdrop }}
          resizeMode="cover"
          // Blurred so the words win: a sharp cover fights the text wherever it
          // is busy, and the motion still reads through the blur.
          blurRadius={18}
          onError={() => setBackdropStep(step => Math.min(step + 1, ladder.length - 1))}
          style={[StyleSheet.absoluteFill, { transform: [{ scale: zoom }, { translateY: rise }] }]}
        />
      ) : null}
      <View style={styles.scrim} />

      <SheetHeader
        title="LYRICS"
        onClose={onClose}
        // The two controls sit where a toolbar would: thumb height, no label,
        // nothing else competing with the words.
        trailing={
          lines.length > 0 ? (
            <View style={styles.offsetControl}>
              <Press
                onPress={() => nudge(-0.25)}
                onLongPress={() => setShift(0)}
                hitSlop={10}
                accessibilityRole="button"
                accessibilityLabel="Show the lyrics earlier"
                accessibilityHint="Press and hold to put the lyrics back in sync"
                style={styles.offsetButton}>
                <Icon
                  name="minus"
                  size={24}
                  strokeWidth={3.6}
                  tint={offset === 0 ? color.inkMuted : color.ink}
                />
              </Press>
              <Press
                onPress={() => nudge(0.25)}
                onLongPress={() => setShift(0)}
                hitSlop={10}
                accessibilityRole="button"
                accessibilityLabel="Show the lyrics later"
                accessibilityHint="Press and hold to put the lyrics back in sync"
                style={styles.offsetButton}>
                <Icon
                  name="plus"
                  size={24}
                  strokeWidth={3.6}
                  tint={offset === 0 ? color.inkMuted : color.ink}
                />
              </Press>
            </View>
          ) : null
        }
      />

      <ScrollView
        ref={scrollRef}
        contentContainerStyle={styles.body}
        showsVerticalScrollIndicator={false}>
        {lines.length > 0 ? (
          <>
            <Text style={styles.hint}>Tap a line to jump to it</Text>
            {lines.map((line, index) => {
              const current = index === active;
              return (
                <Press
                  key={`${index}-${at(line)}`}
                  onPress={() => void engine.seek(Math.max(0, at(line) + offset))}
                  scaleTo={0.99}
                  accessibilityRole="button"
                  accessibilityLabel={`Jump to ${line.text ?? 'line'}`}
                  onLayout={event => {
                    offsets.current[index] = event.nativeEvent.layout.y;
                  }}
                  style={styles.lineRow}>
                  {current ? (
                    <KaraokeLine text={line.text ?? ''} fill={fill} />
                  ) : (
                    <Text style={[styles.line, index < active && styles.linePast]}>
                      {line.text ?? ''}
                    </Text>
                  )}
                </Press>
              );
            })}
          </>
        ) : (
          <EmptyState
            icon="mic-vocal"
            title={pending ? 'Loading lyrics…' : 'No timed lyrics'}
            body={
              lyrics?.plain
                ? lyrics.plain
                : 'The backend looks up lyrics per track. Instrumentals and obscure releases come back empty.'
            }
          />
        )}
      </ScrollView>
    </View>
  );
}

/**
 * The line being sung, word by word.
 *
 * One animated value runs over the line's length; each word owns the slice of
 * it that matches its share of the characters, so the highlight crosses the
 * line like a karaoke bar instead of flipping the whole sentence at once.
 */
function KaraokeLine({ text, fill }: { text: string; fill: Animated.Value }): React.JSX.Element {
  const tokens = text.split(/(\s+)/).filter(token => token.length > 0);
  const total = Math.max(1, tokens.reduce((sum, token) => sum + token.length, 0));
  let offset = 0;
  return (
    <Animated.Text style={[styles.line, styles.lineActive]}>
      {tokens.map((token, index) => {
        const start = offset / total;
        offset += token.length;
        const end = Math.min(1, offset / total);
        const tint = fill.interpolate({
          inputRange: [start, Math.max(start + 0.002, end)],
          outputRange: ['rgba(247,247,248,0.3)', color.ink],
          extrapolate: 'clamp',
        });
        return (
          <Animated.Text key={`${index}-${token}`} style={{ color: tint }}>
            {token}
          </Animated.Text>
        );
      })}
    </Animated.Text>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, overflow: 'hidden' },
  // Kept dark enough for white text over any cover, light enough that the
  // artwork still reads as moving art rather than a black page.
  scrim: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0,0,0,0.6)' },
  body: {
    paddingHorizontal: space.xl,
    paddingTop: space.md,
    paddingBottom: space.xxxl * 2,
  },
  hint: {
    ...type.caption,
    color: color.inkDim,
    marginBottom: space.lg,
    letterSpacing: 0.6,
  },
  offsetControl: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
  },
  offsetButton: {
    width: 40,
    height: 40,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: color.lineStrong,
    backgroundColor: color.wash,
  },
  lineRow: { paddingVertical: space.xs },
  line: {
    ...type.body,
    fontSize: 21,
    lineHeight: 33,
    color: color.inkMuted,
  },
  lineActive: { fontSize: 26, lineHeight: 39, fontWeight: '800' },
  // Sung lines stay white at slightly lower opacity; only what is still coming
  // is grey. That way the page reads as a karaoke sheet, not a two-colour list.
  linePast: { color: color.ink, opacity: 0.72 },
});

/** Shared fade used by the sheet's secondary screens. */
export const FADE = { duration: motion.base, easing: motion.ease };
