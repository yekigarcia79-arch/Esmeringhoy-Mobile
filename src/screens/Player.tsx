import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Linking,
  ScrollView,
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

/** The system's own switch for people who get motion sick from movement. */
function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    let alive = true;
    void AccessibilityInfo.isReduceMotionEnabled()
      .then(value => {
        if (alive) setReduced(value);
      })
      .catch(() => undefined);
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduced);
    return () => {
      alive = false;
      subscription.remove();
    };
  }, []);
  return reduced;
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

  // The sheet fills the window, but the window is not always the container:
  // measuring it keeps the two pages exactly one screen each, which is what
  // makes the snap land on a section instead of between them.
  const [measured, setMeasured] = useState(0);
  const pageHeight = measured || height;
  const compact = pageHeight < 700;
  const reducedMotion = useReducedMotion();

  const scroll = useRef<ScrollView>(null);
  const scrollY = useRef(new Animated.Value(0)).current;

  const goToLyrics = useCallback(() => {
    scroll.current?.scrollTo({ y: pageHeight, animated: true });
  }, [pageHeight]);

  const goToPlayer = useCallback(() => {
    scroll.current?.scrollTo({ y: 0, animated: true });
  }, []);

  // Everything below is a function of the scroll position, so the two pages
  // hand over to each other instead of cutting: the player lifts and fades as
  // the lyric panel rises into place.
  const playerFade = scrollY.interpolate({
    inputRange: [0, pageHeight * 0.62],
    outputRange: [1, 0],
    extrapolate: 'clamp',
  });
  const playerLift = scrollY.interpolate({
    inputRange: [0, pageHeight],
    outputRange: [0, -pageHeight * 0.1],
    extrapolate: 'clamp',
  });
  const lyricsFade = scrollY.interpolate({
    inputRange: [pageHeight * 0.38, pageHeight * 0.86],
    outputRange: [0, 1],
    extrapolate: 'clamp',
  });
  const lyricsLift = scrollY.interpolate({
    inputRange: [pageHeight * 0.38, pageHeight],
    outputRange: [64, 0],
    extrapolate: 'clamp',
  });
  const artScale = scrollY.interpolate({
    inputRange: [0, pageHeight],
    outputRange: [1, 1.07],
    extrapolate: 'clamp',
  });

  const [artStep, setArtStep] = useState(0);
  useEffect(() => setArtStep(0), [track?.videoId]);
  const backdrop = artworkLadder(track?.thumb)[artStep];

  const active = lines.reduce((best, line, index) => (at(line) <= pos + 0.2 ? index : best), -1);
  const line = active >= 0 ? lines[active]?.text ?? '' : '';

  // The panel reads like a lyric sheet: two lines behind the voice, two ahead.
  const panelStart = Math.max(0, active - 2);
  const panelLines = lines
    .slice(panelStart, panelStart + 5)
    .map((entry, index) => ({ index: panelStart + index, text: entry.text ?? '' }))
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
    <View
      style={styles.screen}
      onLayout={event => setMeasured(event.nativeEvent.layout.height)}>
      {/* The fade and the parallax live on a wrapper, not on the image: the
          image is remounted every time the rendition ladder steps, and an
          animation started on a node that is replaced mid-flight leaves the
          replacement stuck at its first frame. */}
      <Animated.View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          {
            opacity: enter,
            transform: reducedMotion ? undefined : [{ scale: artScale }],
          },
        ]}>
        {backdrop ? (
          <Animated.Image
            key={backdrop}
            source={{ uri: backdrop }}
            resizeMode="cover"
            onError={() => setArtStep(step => Math.min(step + 1, artworkLadder(track?.thumb).length - 1))}
            style={StyleSheet.absoluteFill}
          />
        ) : null}
      </Animated.View>
      <View style={styles.scrim} />
      <View style={styles.bottomFade}>
        {Array.from({ length: 22 }, (_, index) => (
          <View
            key={index}
            style={{ flex: 1, backgroundColor: `rgba(0,0,0,${(index / 21) ** 1.7 * 0.96})` }}
          />
        ))}
      </View>

      <Animated.ScrollView
        ref={scroll}
        style={StyleSheet.absoluteFill}
        contentContainerStyle={{ height: pageHeight * 2 }}
        snapToInterval={pageHeight}
        snapToAlignment="start"
        decelerationRate="fast"
        disableIntervalMomentum
        showsVerticalScrollIndicator={false}
        scrollEventThrottle={16}
        bounces={false}
        overScrollMode="never"
        onScroll={Animated.event([{ nativeEvent: { contentOffset: { y: scrollY } } }], {
          useNativeDriver: true,
        })}>
        {/* ---------------------------------------------------------- player */}
        <Animated.View
          style={[
            styles.page,
            { height: pageHeight },
            { opacity: playerFade },
            reducedMotion ? null : { transform: [{ translateY: playerLift }] },
          ]}>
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

            {/* The lyric panel is one screen down, so the player says so
                instead of leaving the gesture to be discovered. */}
            <Press
              onPress={goToLyrics}
              accessibilityRole="button"
              accessibilityLabel="Show the lyrics"
              hitSlop={8}
              style={styles.hint}>
              <Text style={styles.hintText}>Lyrics</Text>
              <Icon name="arrow-down" size={15} tint="rgba(255,255,255,0.7)" />
            </Press>
          </View>
        </Animated.View>

        {/* ---------------------------------------------------------- lyrics */}
        <Animated.View
          style={[
            styles.page,
            { height: pageHeight },
            { opacity: lyricsFade },
            reducedMotion ? null : { transform: [{ translateY: lyricsLift }] },
          ]}>
          <Press
            onPress={onLyrics}
            accessibilityRole="button"
            accessibilityLabel="Open the full lyric screen"
            style={[styles.panel, { height: pageHeight - space.md }]}>
            <Press
              onPress={goToPlayer}
              hitSlop={14}
              accessibilityRole="button"
              accessibilityLabel="Back to the player"
              style={styles.grabberHit}>
              <View style={styles.grabber} />
            </Press>

            <View style={styles.panelHead}>
              <Text style={styles.panelTitle}>Lyrics</Text>
              <View style={styles.panelActions}>
                <Press
                  onPress={() => void share()}
                  hitSlop={10}
                  accessibilityRole="button"
                  accessibilityLabel="Share this track"
                  style={styles.panelButton}>
                  <Icon name="share" size={19} tint={color.ink} />
                </Press>
                <Press
                  onPress={onLyrics}
                  hitSlop={10}
                  accessibilityRole="button"
                  accessibilityLabel="Expand lyrics"
                  style={styles.panelButton}>
                  <Icon name="expand" size={19} tint={color.ink} />
                </Press>
              </View>
            </View>

            <View style={styles.panelBody}>
              {panelLines.length > 0 ? (
                panelLines.map(entry => (
                  <Text
                    key={`${entry.index}-${entry.text}`}
                    numberOfLines={2}
                    style={[
                      styles.panelLine,
                      entry.index === active && styles.panelLineActive,
                      entry.index < active && styles.panelLinePast,
                    ]}>
                    {entry.text}
                  </Text>
                ))
              ) : (
                <Text style={styles.panelEmpty}>
                  {track ? 'No timed lyrics for this track' : 'Nothing playing'}
                </Text>
              )}
            </View>

            <Text style={styles.panelFoot}>Tap for the full lyric</Text>
          </Press>
        </Animated.View>
      </Animated.ScrollView>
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
  page: { width: '100%' },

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

  hint: {
    alignSelf: 'center',
    marginTop: space.xs,
    // The gesture bar sits over the last few dp of a full-screen sheet.
    marginBottom: 26,
    height: 34,
    paddingHorizontal: space.md,
    borderRadius: radius.pill,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  hintText: { color: 'rgba(255,255,255,0.75)', fontSize: 12, fontWeight: '700', letterSpacing: 0.6 },

  panel: {
    marginTop: space.md,
    backgroundColor: 'rgba(18,17,20,0.94)',
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    paddingBottom: space.xl,
  },
  grabberHit: { alignSelf: 'center', paddingTop: space.sm, paddingBottom: space.xs, paddingHorizontal: space.xl },
  grabber: {
    width: 44,
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.32)',
  },
  panelHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: space.lg,
    paddingTop: space.sm,
  },
  panelTitle: { color: color.ink, fontSize: 26, fontWeight: '800', letterSpacing: -0.4 },
  panelActions: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  panelButton: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  panelBody: {
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: space.lg,
    paddingVertical: space.lg,
    gap: space.md,
  },
  panelLine: { color: 'rgba(255,255,255,0.5)', fontSize: 20, lineHeight: 27, fontWeight: '700' },
  panelLinePast: { color: 'rgba(255,255,255,0.34)' },
  panelLineActive: { color: '#fff', fontSize: 24, lineHeight: 32, fontWeight: '800' },
  panelEmpty: { color: 'rgba(255,255,255,0.45)', fontSize: 16, fontWeight: '600' },
  panelFoot: {
    textAlign: 'center',
    color: 'rgba(255,255,255,0.32)',
    fontSize: 12,
    fontWeight: '600',
    letterSpacing: 0.4,
  },
});
