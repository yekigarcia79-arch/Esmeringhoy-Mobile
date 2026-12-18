import React, { useCallback, useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { cmd, content, queueOps, type Track } from '../services/api';
import { color, MONO_TABULAR, radius, space, type } from '../theme/theme';
import { Icon } from '../components/Icon';
import { Press } from '../components/Press';
import { EmptyState, SheetHeader, TrackSkeletons } from '../components/Primitives';
import { TrackRow } from '../components/TrackRow';
import type { CommonProps } from './types';

export function QueueScreen({
  now,
  onClose,
  onPlay,
}: CommonProps & { onClose: () => void }): React.JSX.Element {
  const [queue, setQueue] = useState<Track[] | null>(null);
  const [busy, setBusy] = useState(false);

  const pull = useCallback(async () => {
    // The server only fills `queue` when the view is 'queue' — the desktop
    // does the same handshake before rendering the panel.
    const res = await content.state();
    if (res.ok) setQueue(res.data?.queue ?? []);
  }, []);

  useEffect(() => {
    // The handshake once, then a read: a playlist fills the queue with its own
    // tracks, and the list has to follow next/prev while the panel is open.
    void cmd('setView', { view: 'queue' }).then(() => void pull());
    const timer = setInterval(() => void pull(), 2000);
    return () => clearInterval(timer);
  }, [pull]);

  const act = useCallback(
    async (run: () => Promise<unknown>) => {
      setBusy(true);
      try {
        await run();
        await pull();
      } finally {
        setBusy(false);
      }
    },
    [pull],
  );

  return (
    <View style={styles.screen}>
      <SheetHeader
        title="QUEUE"
        onClose={onClose}
        trailing={
          <Press
            onPress={() => void act(() => queueOps.clear())}
            disabled={busy}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel="Clear queue">
            <Text style={styles.clear}>Clear</Text>
          </Press>
        }
      />

      <ScrollView
        contentContainerStyle={styles.body}
        showsVerticalScrollIndicator={false}>
        {now.track ? (
          <View style={styles.nowSection}>
            <Text style={styles.nowLabel}>PLAYING</Text>
            <TrackRow track={now.track} onPlay={() => undefined} active playing={now.state === 'playing'} />
          </View>
        ) : null}

        {queue && queue.length > 0 ? (
          <View style={styles.list}>
            <Text style={styles.nowLabel}>NEXT UP</Text>
            {queue.map((track, index) => (
              <View key={`${track.videoId}-${index}`} style={styles.row}>
                <Press
                  onPress={() =>
                    void act(async () => {
                      const res = await queueOps.playAt(index);
                      // keepContext: the server already made this the current
                      // track, and a play command here would drop the playlist
                      // the queue belongs to.
                      if (res.ok && res.data?.current) onPlay(res.data.current, { keepContext: true });
                    })
                  }
                  accessibilityRole="button"
                  accessibilityLabel={`Play ${track.title}`}
                  style={styles.rowMain}>
                  <Text style={styles.index}>{String(index + 1).padStart(2, '0')}</Text>
                  <View style={styles.rowText}>
                    <Text style={styles.title} numberOfLines={1}>
                      {track.title}
                    </Text>
                    <Text style={styles.sub} numberOfLines={1}>
                      {track.artist}
                    </Text>
                  </View>
                </Press>
                <Press
                  onPress={() => void act(() => queueOps.remove(index))}
                  disabled={busy}
                  hitSlop={10}
                  accessibilityRole="button"
                  accessibilityLabel={`Remove ${track.title} from the queue`}
                  style={styles.remove}>
                  <Icon name="x" size={14} tint={color.inkDim} />
                </Press>
              </View>
            ))}
          </View>
        ) : queue ? (
          <EmptyState
            icon="list-music"
            title="Queue is empty"
            body="The server builds it as you play. Add a track from Search or start a playlist."
          />
        ) : (
          <TrackSkeletons count={4} />
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  clear: { ...type.small, color: color.inkMuted },
  body: { paddingHorizontal: space.lg, paddingBottom: space.xxxl },
  nowSection: { marginBottom: space.xl },
  nowLabel: { ...type.label, color: color.inkDim, marginBottom: space.sm },
  list: { gap: 2 },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  rowMain: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingVertical: space.sm,
  },
  index: { ...type.mono, ...MONO_TABULAR, color: color.inkDim, width: 22 },
  rowText: { flex: 1, gap: 1 },
  title: { ...type.headline, color: color.ink },
  sub: { ...type.small, color: color.inkMuted },
  remove: {
    width: 30,
    height: 30,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: color.wash,
  },
});
