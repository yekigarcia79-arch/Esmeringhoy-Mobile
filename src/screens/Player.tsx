import React from 'react';
import { StyleSheet, Text, View, useWindowDimensions } from 'react-native';

import { formatTime } from '../services/engine';
import { player } from '../services/api';
import { useProgress } from '../playback';
import { color, HIT, MONO_TABULAR, radius, space, type } from '../theme/theme';
import { Artwork } from '../components/Artwork';
import { Icon, type IconName } from '../components/Icon';
import { Press } from '../components/Press';
import { Chip, SheetHeader } from '../components/Primitives';
import { SeekBar } from '../components/SeekBar';
import { Equalizer } from '../components/TrackRow';
import type { CommonProps } from './types';

export function PlayerScreen({
  now,
  onToggle,
  onNext,
  onPrevious,
  onSeek,
  onLyrics,
  onQueue,
  onClose,
}: CommonProps & {
  onNext: () => void;
  onPrevious: () => void;
  onSeek: (ratio: number) => void;
  onLyrics: () => void;
  onQueue: () => void;
  onClose: () => void;
}): React.JSX.Element {
  const { width } = useWindowDimensions();
  const { pos, duration } = useProgress();
  const playing = now.state === 'playing';
  const track = now.track;
  const artSize = Math.min(Math.max(width - space.lg * 2 - space.xl, 200), 380);

  return (
    <View style={styles.screen}>
      <SheetHeader
        title="NOW PLAYING"
        onClose={onClose}
        trailing={
          <Press
            onPress={onLyrics}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel="Lyrics"
            style={styles.trailing}>
            <Icon name="mic-vocal" size={18} tint={color.inkMuted} />
          </Press>
        }
      />

      <View style={styles.artWrap}>
        <Artwork
          uri={track?.thumb}
          size={artSize}
          label={track?.title}
          style={styles.art}
        />
        {!track ? (
          <View style={styles.artFallback}>
            <Icon name="disc-3" size={28} tint={color.inkDim} />
            <Text style={styles.artFallbackText}>Nothing playing</Text>
          </View>
        ) : null}
      </View>

      <View style={styles.meta}>
        <View style={styles.titleRow}>
          <Text style={styles.title} numberOfLines={2}>
            {track?.title ?? 'Nothing playing'}
          </Text>
          {track ? <Equalizer playing={playing} /> : null}
        </View>
        <Text style={styles.artist} numberOfLines={1}>
          {track?.artist || '—'}
        </Text>
      </View>

      <SeekBar pos={pos} duration={duration} onSeek={onSeek} />
      <View style={styles.timeRow}>
        <Text style={styles.time}>{formatTime(pos)}</Text>
        <Text style={styles.time}>{duration > 0 ? formatTime(duration) : '--:--'}</Text>
      </View>

      <View style={styles.controls}>
        <Press
          onPress={onPrevious}
          hitSlop={12}
          accessibilityRole="button"
          accessibilityLabel="Previous track"
          style={styles.side}>
          <Icon name="skip-back" size={30} tint={color.ink} />
        </Press>
        <Press
          onPress={onToggle}
          accessibilityRole="button"
          accessibilityLabel={playing ? 'Pause' : 'Play'}
          scaleTo={0.94}
          style={styles.play}>
          <Icon name={playing ? 'pause' : 'play'} size={30} tint={color.onAccent} />
        </Press>
        <Press
          onPress={onNext}
          hitSlop={12}
          accessibilityRole="button"
          accessibilityLabel="Next track"
          style={styles.side}>
          <Icon name="skip-forward" size={30} tint={color.ink} />
        </Press>
      </View>

      <View style={styles.modes}>
        <ModeChip icon="shuffle" label="Shuffle" onPress={() => void player.shuffle()} />
        <ModeChip icon="repeat" label="Repeat" onPress={() => void player.repeat()} />
        <ModeChip icon="sparkles" label="Build mix" onPress={() => void player.buildMix()} />
        <ModeChip icon="list-music" label="Queue" onPress={onQueue} />
      </View>
    </View>
  );
}

function ModeChip({
  icon,
  label,
  onPress,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
}): React.JSX.Element {
  return <Chip label={label} icon={icon} onPress={onPress} />;
}

const styles = StyleSheet.create({
  screen: { flex: 1, paddingHorizontal: space.lg, paddingBottom: space.lg },
  trailing: {
    width: 36,
    height: 36,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: color.wash,
  },
  artWrap: { alignItems: 'center', justifyContent: 'center', marginTop: space.xl },
  art: { borderWidth: StyleSheet.hairlineWidth, borderColor: color.line },
  artFallback: {
    position: 'absolute',
    alignItems: 'center',
    gap: space.sm,
  },
  artFallbackText: { ...type.caption, color: color.inkDim },

  meta: { marginTop: space.xl, gap: space.xs },
  titleRow: { flexDirection: 'row', alignItems: 'flex-end', gap: space.md },
  title: { ...type.title, color: color.ink, flex: 1 },
  artist: { ...type.body, color: color.inkMuted },

  timeRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: space.xxs },
  time: { ...type.mono, ...MONO_TABULAR, color: color.inkDim },

  controls: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.xxl,
    marginTop: space.lg,
  },
  side: { width: HIT, height: HIT, alignItems: 'center', justifyContent: 'center' },
  play: {
    width: 74,
    height: 74,
    borderRadius: radius.pill,
    backgroundColor: color.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modes: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: space.sm,
    marginTop: space.xl,
  },
});
