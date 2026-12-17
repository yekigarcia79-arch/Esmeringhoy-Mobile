import React, { useEffect, useRef, useState } from 'react';
import { Animated, ScrollView, StyleSheet, View } from 'react-native';

import { content, type AppSnapshot } from '../services/api';
import { useProgress } from '../playback';
import { color, motion, space, type } from '../theme/theme';
import { EmptyState, SheetHeader } from '../components/Primitives';
import type { CommonProps } from './types';

export function LyricsScreen({
  onClose,
}: CommonProps & { onClose: () => void }): React.JSX.Element {
  const [lyrics, setLyrics] = useState<AppSnapshot['lyrics'] | null>(null);
  const [pending, setPending] = useState(false);
  const scrollRef = useRef<ScrollView>(null);
  const offsets = useRef<Record<number, number>>({});
  const activeRef = useRef(-1);

  useEffect(() => {
    let alive = true;
    const pull = async () => {
      const res = await content.state();
      if (!alive || !res.ok) return;
      setLyrics(res.data?.lyrics ?? null);
      setPending(Boolean(res.data?.lyricsPending));
    };
    void pull();
    const timer = setInterval(() => void pull(), 3000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);

  const lines = lyrics?.lines ?? [];
  const { pos } = useProgress();
  const active = lines.reduce(
    (best, line, index) => {
      const at = line.time ?? line.t ?? 0;
      return at <= pos + 0.15 ? index : best;
    },
    -1,
  );

  useEffect(() => {
    if (active < 0 || active === activeRef.current) return;
    activeRef.current = active;
    const y = offsets.current[active];
    if (y == null) return;
    scrollRef.current?.scrollTo({ y: Math.max(0, y - 120), animated: true });
  }, [active]);

  return (
    <View style={styles.screen}>
      <SheetHeader title="LYRICS" onClose={onClose} />
      <ScrollView
        ref={scrollRef}
        contentContainerStyle={styles.body}
        showsVerticalScrollIndicator={false}>
        {lines.length > 0 ? (
          lines.map((line, index) => (
            <Animated.Text
              key={`${index}-${line.time ?? line.t ?? 0}`}
              onLayout={event => {
                offsets.current[index] = event.nativeEvent.layout.y;
              }}
              style={[styles.line, index === active && styles.lineActive]}>
              {line.text ?? ''}
            </Animated.Text>
          ))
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

const styles = StyleSheet.create({
  screen: { flex: 1 },
  body: { paddingHorizontal: space.xl, paddingTop: space.lg, paddingBottom: space.xxxl },
  line: {
    ...type.body,
    fontSize: 17,
    lineHeight: 27,
    color: color.inkDim,
    marginBottom: space.md,
  },
  lineActive: { color: color.ink, fontWeight: '700' },
});

/** Shared fade used by the sheet's secondary screens. */
export const FADE = { duration: motion.base, easing: motion.ease };
