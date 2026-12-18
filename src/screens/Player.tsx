import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Animated,
  Linking,
  Share,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';

import { content, player, type Track } from '../services/api';
import { formatTime } from '../services/engine';
import { useProgress } from '../playback';
import { artworkLadder } from '../components/Artwork';
import { shareUrl } from '../services/share';
import { Icon } from '../components/Icon';
import { Press } from '../components/Press';
import { SeekBar } from '../components/SeekBar';
import { color, HIT, MONO_TABULAR, radius, space } from '../theme/theme';
import type { CommonProps } from './types';

type Lyric = { time?: number; t?: number; text?: string };

const at = (line: Lyric | undefined): number => line?.time ?? line?.t ?? 0;

/**
 * What the server knows about the current track that the engine does not: its
 * timed lyrics and the shuffle/repeat modes. Polled gently — the position comes
 * from the engine, which ticks far faster.
 */
function useServerSide(trackId: string | undefined): {
  lines: Lyric[];
  shuffle: boolean;
  repeat: number;
  refresh: () => void;
} {
  const [lines, setLines] = useState<Lyric[]>([]);
  const [shuffle, setShuffle] = useState(false);
  const [repeat, setRepeat] = useState(0);
  const pullRef = useRef<() => void>(() => undefined);

  useEffect(() => {
    let alive = true;
    setLines([]);
    // Short poll after a command so the icon settles on what the server did,
    // without waiting for the slow background poll.
    const pull = async () => {
      const res = await content.state();
      if (!alive || !res.ok) return;
      const next = (res.data?.lyrics?.lines ?? []) as Lyric[];
      setLines(current => (current.length === next.length && at(current[0]) === at(next[0]) ? current : next));
      setShuffle(Boolean(res.data?.shuffle));
      const mode = res.data?.repeat;
      setRepeat(typeof mode === 'number' ? mode : mode === true ? 1 : 0);
    };
    pullRef.current = () => void pull();
    void pull();
    const timer = setInterval(() => void pull(), 4000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [trackId]);

  return { lines, shuffle, repeat, refresh: () => pullRef.current() };
}

export function PlayerScreen({
  now,
  onToggle,
  onNext,
  onPrevious,
  onSeek,
  onLyrics,
  onQueue,
  onClose,
  onMenu,
}: CommonProps & {
  onNext: () => void;
  onPrevious: () => void;
  onSeek: (ratio: number) => void;
  onLyrics: () => void;
  onQueue: () => void;
  onClose: () => void;
  onMenu: (track: Track) => void;
}): React.JSX.Element {
  const { height } = useWindowDimensions();
  const { pos, duration } = useProgress();
  const track = now.track;
  const playing = now.state === 'playing';
  const { lines, shuffle, repeat, refresh } = useServerSide(track?.videoId);

  // Commands go to the server, whose answer arrives a beat later than the tap.
  // The icon flips immediately and a label says what changed, then the server's
  // own state is read back so the two cannot drift apart.
  const [shuffleOn, setShuffleOn] = useState(false);
  const [repeatMode, setRepeatMode] = useState(0);
  const [note, setNote] = useState<string | null>(null);
  const noteTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setShuffleOn(shuffle);
    setRepeatMode(repeat);
  }, [shuffle, repeat]);

  const say = useCallback((text: string) => {
    setNote(text);
    if (noteTimer.current) clearTimeout(noteTimer.current);
    noteTimer.current = setTimeout(() => setNote(null), 1600);
  }, []);

  const toggleShuffle = useCallback(async () => {
    const next = !shuffleOn;
    setShuffleOn(next);
    say(next ? 'Shuffle on' : 'Shuffle off');
    const res = await player.shuffle();
    if (!res.ok) say(res.error ?? 'Could not change shuffle');
    setTimeout(refresh, 600);
  }, [refresh, say, shuffleOn]);

  const cycleRepeat = useCallback(async () => {
    const next = (repeatMode + 1) % 3;
    setRepeatMode(next);
    say(['Repeat off', 'Repeat all', 'Repeat one'][next] ?? 'Repeat off');
    const res = await player.repeat();
    if (!res.ok) say(res.error ?? 'Could not change repeat');
    setTimeout(refresh, 600);
  }, [refresh, repeatMode, say]);

  const compact = height < 700;
  const [artStep, setArtStep] = useState(0);
  useEffect(() => setArtStep(0), [track?.videoId]);
  const backdrop = artworkLadder(track?.thumb)[artStep];

  const active = lines.reduce((best, line, index) => (at(line) <= pos + 0.2 ? index : best), -1);
  const line = active >= 0 ? lines[active]?.text ?? '' : '';

  // Two lines on each side of the voice, so the bottom sheet reads like the
  // lyric is passing through it.
  const peekStart = Math.max(0, active - 1);
  const peekLines = lines
    .slice(peekStart, peekStart + 3)
    .map((entry, index) => ({ index: peekStart + index, text: entry.text ?? '' }))
    .filter(entry => entry.text);

  // The artwork slides in with the sheet instead of appearing already there.
  const enter = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(enter, {
      toValue: 1,
      duration: 420,
      useNativeDriver: true,
    }).start();
  }, [enter]);

  const share = useCallback(async () => {
    if (!track) return;
    await Share.share({
      message: `${track.title} — ${track.artist ?? 'Esmeringhoy'}\n${shareUrl(track)}`,
    }).catch(() => undefined);
  }, [track]);

  // There is no in-app video renderer: the engine decodes audio only, so the
  // switch hands the same video to YouTube rather than pretending.
  const switchToVideo = useCallback(async () => {
    if (!track) return;
    await Linking.openURL(`https://www.youtube.com/watch?v=${track.videoId}`).catch(() => undefined);
  }, [track]);

  // Android has no public API for an output-device picker, so this opens the
  // system's own audio settings, which is where the route lives.
  const audioSettings = useCallback(async () => {
    await Linking.sendIntent('android.settings.SOUND_SETTINGS').catch(() =>
      Linking.openSettings().catch(() => undefined),
    );
  }, []);

  return (
    <View style={styles.screen}>
      {backdrop ? (
        <Animated.Image
          key={backdrop}
          source={{ uri: backdrop }}
          resizeMode="cover"
          onError={() => setArtStep(step => Math.min(step + 1, artworkLadder(track?.thumb).length - 1))}
          style={[StyleSheet.absoluteFill, { opacity: enter }]}
        />
      ) : null}
      <View style={styles.scrim} />
      <View style={styles.bottomFade}>
        {Array.from({ length: 22 }, (_, index) => (
          <View
            key={index}
            style={{ flex: 1, backgroundColor: `rgba(0,0,0,${(index / 21) ** 1.7 * 0.96})` }}
          />
        ))}
      </View>

      <View style={styles.topBar}>
        <Press
          onPress={onClose}
          hitSlop={12}
          accessibilityRole="button"
          accessibilityLabel="Close player"
          style={styles.topButton}>
          <Icon name="chevron-down" size={22} tint={color.ink} />
        </Press>
        <Text style={styles.topTitle}>NOW PLAYING</Text>
        <Press
          onPress={onLyrics}
          hitSlop={12}
          accessibilityRole="button"
          accessibilityLabel="Open lyrics"
          style={styles.topButton}>
          <Icon name="mic-vocal" size={18} tint={color.ink} />
        </Press>
      </View>

      <View style={[styles.middle, compact && styles.middleCompact]}>
        {line ? (
          <Text style={[styles.lyricLine, compact && styles.lyricLineCompact]} numberOfLines={3}>
            {line}
          </Text>
        ) : (
          <Text style={styles.lyricPlaceholder} numberOfLines={2}>
            {track ? (now.state === 'idle' ? 'Tap play to start' : 'No timed lyrics for this track') : 'Nothing playing'}
          </Text>
        )}

        {track ? (
          <Press
            onPress={() => void switchToVideo()}
            accessibilityRole="button"
            accessibilityLabel="Switch to video on YouTube"
            style={styles.videoPill}>
            <Icon name="video" size={15} tint={color.ink} />
            <Text style={styles.videoPillText}>Switch to video</Text>
          </Press>
        ) : null}
      </View>

      <View style={styles.bottom}>
        <View style={styles.trackRow}>
          <View style={styles.trackArt}>
            <ArtworkSquare uri={backdrop} label={track?.title} />
          </View>
          <View style={styles.trackText}>
            <Text style={styles.trackTitle} numberOfLines={1}>
              {track?.title ?? 'Nothing playing'}
            </Text>
            <Text style={styles.trackArtist} numberOfLines={1}>
              {track?.artist || '—'}
            </Text>
          </View>
          <Press
            onPress={onClose}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Dismiss player"
            style={styles.trackAction}>
            <Icon name="x" size={22} tint={color.ink} />
          </Press>
          <Press
            onPress={() => track && onMenu(track)}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Add or save this track"
            style={[styles.trackAction, styles.trackAdd]}>
            <Icon name="plus" size={20} tint={color.ink} />
          </Press>
        </View>

        <SeekBar pos={pos} duration={duration} onSeek={onSeek} />
        <View style={styles.timeRow}>
          <Text style={styles.time}>{formatTime(pos)}</Text>
          <Text style={styles.time}>{duration > 0 ? formatTime(duration) : '--:--'}</Text>
        </View>

        {note ? (
          <View style={styles.notePill} pointerEvents="none">
            <Text style={styles.noteText}>{note}</Text>
          </View>
        ) : null}

        <View style={styles.controls}>
          <Press
            onPress={() => void toggleShuffle()}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel={shuffleOn ? 'Shuffle on' : 'Shuffle off'}
            accessibilityState={{ selected: shuffleOn }}
            style={styles.side}>
            <Icon
              name="shuffle"
              size={29}
              strokeWidth={2.4}
              tint={shuffleOn ? '#fff' : 'rgba(255,255,255,0.55)'}
            />
          </Press>
          <Press
            onPress={onPrevious}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel="Previous track"
            style={styles.side}>
            <Icon name="skip-back" size={36} strokeWidth={2.4} tint="#fff" />
          </Press>
          <Press
            onPress={onToggle}
            accessibilityRole="button"
            accessibilityLabel={playing ? 'Pause' : 'Play'}
            accessibilityState={{ disabled: !track }}
            scaleTo={0.94}
            style={styles.play}>
            <Icon name={playing ? 'pause' : 'play'} size={38} tint={color.onAccent} />
          </Press>
          <Press
            onPress={onNext}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel="Next track"
            style={styles.side}>
            <Icon name="skip-forward" size={36} strokeWidth={2.4} tint="#fff" />
          </Press>
          <Press
            onPress={() => void cycleRepeat()}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel={`Repeat ${['off', 'all', 'one'][repeatMode] ?? 'off'}`}
            accessibilityState={{ selected: repeatMode > 0 }}
            style={styles.side}>
            <Icon
              name="repeat"
              size={29}
              strokeWidth={2.4}
              tint={repeatMode > 0 ? '#fff' : 'rgba(255,255,255,0.55)'}
            />
            {repeatMode === 2 ? <View style={styles.repeatOnce} /> : null}
          </Press>
        </View>

        <View style={styles.secondary}>
          <Press
            onPress={() => void audioSettings()}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel="Audio settings"
            style={styles.secondaryButton}>
            <Icon name="cast" size={25} strokeWidth={2.2} tint="rgba(255,255,255,0.9)" />
          </Press>
          <Press
            onPress={() => void share()}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel="Share this track"
            style={styles.secondaryButton}>
            <Icon name="share" size={25} strokeWidth={2.2} tint="rgba(255,255,255,0.9)" />
          </Press>
          <Press
            onPress={onQueue}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel="Open the queue"
            style={styles.secondaryButton}>
            <Icon name="list-music" size={25} strokeWidth={2.2} tint="rgba(255,255,255,0.9)" />
          </Press>
        </View>
      </View>

      <Press
        onPress={onLyrics}
        accessibilityRole="button"
        accessibilityLabel="Expand lyrics"
        style={styles.peek}>
        <View style={styles.peekHandle} />
        <View style={styles.peekRow}>
          <Text style={styles.peekTitle}>Lyrics</Text>
          <View style={styles.peekActions}>
            <Press
              onPress={() => void share()}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel="Share this track"
              style={styles.peekButton}>
              <Icon name="share" size={17} tint={color.ink} />
            </Press>
            <Press
              onPress={onLyrics}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel="Expand lyrics"
              style={styles.peekButton}>
              <Icon name="expand" size={17} tint={color.ink} />
            </Press>
          </View>
        </View>

        {/* The sheet carries the words, not just a label: the line being sung
            in bold, the one before and after it dim, so the panel is useful
            without opening it. */}
        <View style={styles.peekBody}>
          {peekLines.length > 0 ? (
            peekLines.map(entry => (
              <Text
                key={`${entry.index}-${entry.text}`}
                numberOfLines={2}
                style={[styles.peekLine, entry.index === active && styles.peekLineActive]}>
                {entry.text}
              </Text>
            ))
          ) : (
            <Text style={styles.peekEmpty}>
              {track ? 'No timed lyrics for this track' : 'Nothing playing'}
            </Text>
          )}
        </View>
      </Press>
    </View>
  );
}

function ArtworkSquare({ uri, label }: { uri?: string; label?: string }): React.JSX.Element {
  const [failed, setFailed] = useState(false);
  // The row shows the rendition the backdrop settled on, so the URL changes
  // as the ladder steps. A 404 on the first one must not condemn the next.
  useEffect(() => setFailed(false), [uri]);
  const letter = (label ?? '?').trim().charAt(0).toUpperCase() || '?';
  return (
    <View style={styles.thumb}>
      {uri && !failed ? (
        <Animated.Image
          source={{ uri }}
          resizeMode="cover"
          onError={() => setFailed(true)}
          style={StyleSheet.absoluteFill}
        />
      ) : (
        <Text style={styles.thumbLetter}>{letter}</Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#000' },
  scrim: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0,0,0,0.42)' },
  bottomFade: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: '52%',
    flexDirection: 'column',
    justifyContent: 'flex-end',
  },

  topBar: {
    marginTop: space.sm,
    paddingHorizontal: space.lg,
    height: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  topButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.35)',
  },
  topTitle: { color: color.ink, fontSize: 12, fontWeight: '700', letterSpacing: 1.6 },

  middle: {
    flex: 1,
    justifyContent: 'flex-end',
    paddingHorizontal: space.xl,
    paddingBottom: space.lg,
    gap: space.lg,
  },
  middleCompact: { paddingBottom: space.md },
  lyricLine: {
    color: '#fff',
    fontSize: 27,
    lineHeight: 35,
    fontWeight: '800',
    textShadowColor: 'rgba(0,0,0,0.55)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 12,
  },
  lyricLineCompact: { fontSize: 22, lineHeight: 29 },
  lyricPlaceholder: { color: 'rgba(255,255,255,0.55)', fontSize: 17, fontWeight: '600' },

  videoPill: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingHorizontal: space.md,
    height: 38,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(0,0,0,0.45)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.14)',
  },
  videoPillText: { color: color.ink, fontSize: 14, fontWeight: '700' },

  bottom: { paddingHorizontal: space.lg, paddingTop: space.md },
  trackRow: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  trackArt: {
    width: 52,
    height: 52,
    borderRadius: radius.sm,
    overflow: 'hidden',
    backgroundColor: color.surfaceRaised,
  },
  thumb: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  thumbLetter: { color: color.inkDim, fontSize: 20, fontWeight: '800' },
  trackText: { flex: 1, gap: 2 },
  trackTitle: { color: '#fff', fontSize: 17, fontWeight: '700' },
  trackArtist: { color: 'rgba(255,255,255,0.6)', fontSize: 13 },
  trackAction: { width: 34, height: 34, alignItems: 'center', justifyContent: 'center' },
  trackAdd: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth * 2,
    borderColor: 'rgba(255,255,255,0.5)',
  },

  timeRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: space.xxs },
  time: { ...MONO_TABULAR, color: 'rgba(255,255,255,0.55)', fontSize: 12 },

  controls: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: space.lg,
    paddingHorizontal: space.xs,
  },
  side: { width: HIT, height: HIT, alignItems: 'center', justifyContent: 'center' },
  play: {
    width: 78,
    height: 78,
    borderRadius: radius.pill,
    backgroundColor: color.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  notePill: {
    alignSelf: 'center',
    marginTop: space.sm,
    paddingHorizontal: space.md,
    height: 30,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(255,255,255,0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  noteText: { color: '#fff', fontSize: 12, fontWeight: '600', letterSpacing: 0.3 },
  repeatOnce: {
    position: 'absolute',
    bottom: 4,
    width: 5,
    height: 5,
    borderRadius: 2.5,
    backgroundColor: '#fff',
  },

  secondary: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: space.md,
    paddingHorizontal: space.md,
  },
  secondaryButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },

  peek: {
    marginTop: space.md,
    backgroundColor: 'rgba(18,17,20,0.86)',
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    // The gesture bar sits over the last few dp of a full-screen sheet.
    paddingBottom: 34,
  },
  peekHandle: {
    alignSelf: 'center',
    marginTop: space.sm,
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.3)',
  },
  peekRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: space.lg,
    paddingTop: space.sm,
  },
  peekTitle: { color: color.ink, fontSize: 20, fontWeight: '800' },
  peekBody: {
    paddingHorizontal: space.lg,
    paddingTop: space.md,
    minHeight: 96,
    gap: space.xs,
  },
  peekLine: { color: 'rgba(255,255,255,0.45)', fontSize: 17, lineHeight: 23, fontWeight: '600' },
  peekLineActive: { color: '#fff', fontSize: 21, lineHeight: 27, fontWeight: '800' },
  peekEmpty: { color: 'rgba(255,255,255,0.4)', fontSize: 15 },
  peekActions: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  peekButton: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
});
