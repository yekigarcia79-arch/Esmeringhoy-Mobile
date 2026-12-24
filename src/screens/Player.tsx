import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Image,
  Linking,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';

import { cmd, content, player, type Track } from '../services/api';
import { engine, formatTime } from '../services/engine';
import * as video from '../services/video';
import { useProgress } from '../playback';
import { artworkLadder } from '../components/Artwork';
import { VideoSurface } from '../components/VideoSurface';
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
  offset: number;
  refresh: () => void;
} {
  const [lines, setLines] = useState<Lyric[]>([]);
  const [shuffle, setShuffle] = useState(false);
  const [repeat, setRepeat] = useState(0);
  const [offset, setOffset] = useState(0);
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
      setOffset(Number(res.data?.lyOffset) || 0);
    };
    pullRef.current = () => void pull();
    void pull();
    const timer = setInterval(() => void pull(), 4000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [trackId]);

  return { lines, shuffle, repeat, offset, refresh: () => pullRef.current() };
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
  onPlay,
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
  const { height, width } = useWindowDimensions();
  const videoWidth = Math.max(200, width - space.xl * 2);
  const { pos, duration } = useProgress();
  // The position at the moment a lookup answers, not the one this render saw.
  const posRef = useRef(pos);
  posRef.current = pos;
  const track = now.track;
  const playing = now.state === 'playing' || now.state === 'loading';
  const { lines, shuffle, repeat, offset: lyricOffset, refresh } = useServerSide(track?.videoId);

  // The sheet fills the window, but the window is not always the container:
  // measuring it keeps the two pages exactly one screen each, which is what
  // makes the snap land on a section instead of between them.
  const [measured, setMeasured] = useState(0);
  const pageHeight = measured || height;
  const compact = pageHeight < 700;
  // The card has to leave the header, the words and the controls their own
  // room: a third of the screen is what fits without crowding them.
  const artSize = Math.min(videoWidth, Math.round(pageHeight * 0.33));
  const reducedMotion = useReducedMotion();

  const scroll = useRef<ScrollView>(null);
  const scrollY = useRef(new Animated.Value(0)).current;

  // Two pages, one screen each: the player, then the lyrics. A swipe moves
  // the page itself, the way the reference does, instead of lifting a card
  // over a player that stays put.
  const goToLyrics = useCallback(() => {
    scroll.current?.scrollTo({ y: pageHeight, animated: true });
  }, [pageHeight]);
  const artScale = scrollY.interpolate({
    inputRange: [0, pageHeight],
    outputRange: [1, 1.03],
    extrapolate: 'clamp',
  });
  // The bed is the view behind the page, not a wallpaper stuck to the glass:
  // it drifts up as the page scrolls, so the screen moves as one piece.
  const bedShift = scrollY.interpolate({
    inputRange: [0, pageHeight],
    outputRange: [0, -pageHeight * 0.22],
    extrapolate: 'clamp',
  });

  // The cover belongs to the song, not to the upload the picture comes from:
  // watching the video must not swap the artwork out from under the screen.
  const artRef = useRef<Track | null>(null);

  // The shift set on the lyrics sheet moves this line with it.
  const active = lines.reduce(
    (best, line, index) => (at(line) <= pos - lyricOffset + 0.2 ? index : best),
    -1,
  );
  const line = active >= 0 ? lines[active]?.text ?? '' : '';

  // Three lines, the way the reference card reads: the one before the voice,
  // the voice itself, the one after. A small card, not a second screen.
  const windowStart = Math.max(0, active - 1);
  const lyricWindow = lines
    .slice(windowStart, windowStart + 3)
    .map((entry, index) => ({ index: windowStart + index, text: entry.text ?? '' }))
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

  // Watching the music video instead of the art track. The video is a
  // different upload, so this is a track swap with the position carried
  // over — the same thing the desktop client does.
  const [videoMode, setVideoMode] = useState(false);
  const [videoBusy, setVideoBusy] = useState(false);
  const [videoFor, setVideoFor] = useState('');
  const videoForRef = useRef('');

  // Video mode has no lyrics page: a switch made while the lyric sheet
  // was open lands back on the player instead of on empty space.
  useEffect(() => {
    if (videoMode) scroll.current?.scrollTo({ y: 0, animated: false });
  }, [videoMode]);

  const art = videoMode && artRef.current ? artRef.current : track;
  const [artStep, setArtStep] = useState(0);
  useEffect(() => setArtStep(0), [art?.videoId]);
  const ladder = artworkLadder(art?.thumb);
  const backdrop = ladder[artStep];
  // The blurred bed is the small rendition: blurring a 320 px file looks the
  // same as blurring a 1280 px one and costs a fraction of the work.
  const blurSource = ladder[Math.min(2, Math.max(0, ladder.length - 1))];
  const [shownBackdrop, setShownBackdrop] = useState(backdrop);
  useEffect(() => {
    if (!backdrop) return undefined;
    let alive = true;
    Image.prefetch(backdrop)
      .catch(() => false)
      .then(() => {
        if (alive) setShownBackdrop(backdrop);
      });
    return () => {
      alive = false;
    };
  }, [backdrop]);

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
    if (!track || videoBusy) return;

    if (videoMode) {
      // Back to the song: the paired audio track when one is known, a
      // catalogue lookup when it is not.
      const back = video.pairedAudio(track.videoId) ?? (await video.findSong(track));
      if (!back) {
        say('No separate track for this video');
        return;
      }
      const at = pos;
      videoForRef.current = '';
      artRef.current = null;
      setVideoMode(false);
      onPlay(back);
      carryTo(at);
      return;
    }

    // A video upload is already the picture. Asking the catalogue for "the
    // video of this video" is how a sped-up lyric re-upload ends up on screen.
    const knownSong = video.pairedAudio(track.videoId) ?? null;
    const isVideo = knownSong !== null
      || track.video === true
      || /official\s+(music\s+)?video|music\s+video/i.test(track.title || '');
    if (isVideo) {
      artRef.current = knownSong;
      videoForRef.current = track.videoId;
      setVideoFor(track.videoId);
      setVideoMode(true);
      return;
    }

    setVideoBusy(true);
    say('Finding the video…');
    let found: Track | null = null;
    try {
      found = await video.findVideo(track);
    } finally {
      setVideoBusy(false);
    }
    if (!found) {
      say('Could not find a music video for this track');
      return;
    }
    video.rememberPair(found.videoId, track);
    void cmd('videoPair', { videoId: found.videoId, song: track });
    artRef.current = track;
    const at = pos;
    videoForRef.current = found.videoId;
    setVideoFor(found.videoId);
    setVideoMode(true);
    onPlay(found);
    carryTo(at);
  }, [onPlay, pos, say, track, videoBusy, videoMode]);

  // Closing the sheet does not stop the picture: the engine is still playing
  // the upload. Reopening on a track the pair map knows as a video has to come
  // back watching it, or the pill offers to find a video for a video and the
  // search comes back empty.
  const resumedVideo = useRef(false);
  useEffect(() => {
    if (resumedVideo.current) return;
    const id = track?.videoId;
    if (!id) return;

    // The pair is a cache, and a cache can be older than the catalogue's
    // answer: a wrong video found before the lookup got better would
    // otherwise be resumed forever. So the pair is shown at once and then
    // checked, and a different answer replaces it.
    const resume = (song: Track) => {
      resumedVideo.current = true;
      artRef.current = song;
      videoForRef.current = id;
      setVideoFor(id);
      setVideoMode(true);
      void video.findVideo(song).then(fresh => {
        if (!fresh || fresh.videoId === id) return;
        video.rememberPair(fresh.videoId, song);
        void cmd('videoPair', { videoId: fresh.videoId, song });
        const at = posRef.current;
        videoForRef.current = fresh.videoId;
        setVideoFor(fresh.videoId);
        onPlay(fresh);
        carryTo(at);
      });
    };

    const known = video.pairedAudio(id);
    if (known) {
      resume(known);
      return;
    }
    // A restart empties the map; the account still knows the pair.
    let alive = true;
    void content.state().then(res => {
      const song = res.ok ? res.data?.videoOf ?? null : null;
      if (!alive || !song || resumedVideo.current) return;
      video.rememberPair(id, song);
      resume(song);
    });
    return () => {
      alive = false;
    };
  }, [track?.videoId]);

  // A new track is a new picture: the video belongs to the upload it was
  // found for, so anything else ends watching. The id is held in a ref
  // because it is set a beat before the player's own track catches up —
  // comparing against the live track on the next render would end watching
  // the moment it began.
  useEffect(() => {
    const id = track?.videoId;
    if (!id) return;
    if (videoForRef.current && id !== videoForRef.current) {
      videoForRef.current = '';
      artRef.current = null;
      setVideoFor('');
      setVideoMode(false);
    }
  }, [track?.videoId]);

  // The engine opens the new upload at zero; the song was somewhere else.
  // A second attempt lands after the stream is prepared, which is when a
  // seek to a cold player would otherwise be dropped.
  const carryTo = useCallback((at: number) => {
    if (at <= 1) return;
    void engine.seek(at);
    const timer = setTimeout(() => void engine.seek(at), 900);
    return () => clearTimeout(timer);
  }, []);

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
            transform: reducedMotion
              ? undefined
              : [{ translateY: bedShift }, { scale: artScale }],
          },
        ]}>
        {blurSource ? (
          <Animated.Image
            key={blurSource}
            source={{ uri: blurSource }}
            resizeMode="cover"
            blurRadius={44}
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
        contentContainerStyle={videoMode ? undefined : { paddingBottom: space.xl }}
        showsVerticalScrollIndicator={false}
        scrollEventThrottle={16}
        bounces={false}
        overScrollMode="never"
        onScroll={Animated.event([{ nativeEvent: { contentOffset: { y: scrollY } } }], {
          useNativeDriver: true,
        })}>
        {/* ---------------------------------------------------------- player
            The page is counter-translated by the scroll offset, so the player
            holds still while the card slides over it. */}
        <View style={[styles.page, { height: pageHeight }]}>
          <View style={styles.pageFill}>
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
            {/* Empty on purpose: it holds the title in the middle now that the
                mic is gone — the lyrics live in the card below. */}
            <View style={styles.topSpacer} />
          </View>

          <View
            style={[
              styles.middle,
              compact && styles.middleCompact,
              videoMode && styles.middleVideo,
            ]}>
            {!videoMode && shownBackdrop ? (
              <View style={[styles.artCard, { width: artSize, height: artSize }]}>
                <Image
                  source={{ uri: shownBackdrop }}
                  resizeMode="cover"
                  style={StyleSheet.absoluteFill}
                />
              </View>
            ) : null}

            {videoMode ? (
              // The picture takes the top of the queue, the way a video does in
              // every player: one 16:9 frame, its own edges, the words below it
              // rather than over it.
              <View
                style={[
                  styles.videoPanel,
                  { width: videoWidth, height: Math.round((videoWidth * 9) / 16) },
                ]}>
                {shownBackdrop ? (
                  <Image
                    source={{ uri: shownBackdrop }}
                    resizeMode="cover"
                    style={StyleSheet.absoluteFill}
                  />
                ) : null}
                <VideoSurface videoId={videoFor} position={pos} paused={!playing} />
              </View>
            ) : line ? (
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
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel={videoMode ? 'Switch to the audio track' : 'Switch to the music video'}
                style={styles.videoPill}>
                <Icon name={videoMode ? 'music-4' : 'video'} size={15} tint={color.ink} />
                <Text style={styles.videoPillText}>
                  {videoMode ? 'Switch to audio' : 'Switch to video'}
                </Text>
              </Press>
            ) : null}
          </View>

          <View style={styles.bottom}>
            <View style={styles.trackRow}>
              <View style={styles.trackArt}>
                <ArtworkSquare uri={shownBackdrop} label={track?.title} />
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
                <Icon name="x" size={21} strokeWidth={2.9} tint={color.ink} />
              </Press>
              <Press
                onPress={() => track && onMenu(track)}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel="Add or save this track"
                style={[styles.trackAction, styles.trackAdd]}>
                <Icon name="plus" size={17} strokeWidth={2.9} tint={color.ink} />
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
                instead of leaving the gesture to be discovered. Video
                mode has no lyric panel, so the hint goes with it. */}
            {!videoMode ? (
              <Press
                onPress={goToLyrics}
                accessibilityRole="button"
                accessibilityLabel="Show the lyrics"
                hitSlop={8}
                style={styles.hint}>
                <Text style={styles.hintText}>Lyrics</Text>
                <Icon name="arrow-down" size={15} tint="rgba(255,255,255,0.7)" />
              </Press>
            ) : null}
          </View>
          </View>
        </View>

        {/* ---------------------------------------------------------- lyrics
            A box under the player, in the flow: scrolling down brings it into
            view and leaves it there, instead of a card that slides over a
            player pinned in place. Video mode turns lyrics off entirely —
            silently, with no note explaining why. */}
        {!videoMode ? (
          <View style={styles.lyricsBox}>
            <View style={styles.lyricsHead}>
              <Text style={styles.lyricsTitle}>Lyrics</Text>
              <Press
                onPress={onLyrics}
                hitSlop={12}
                accessibilityRole="button"
                accessibilityLabel="Open the full lyric screen"
                style={styles.lyricsButton}>
                <Icon name="expand" size={18} tint={color.ink} />
              </Press>
            </View>

            <View style={styles.lyricsBody}>
              {lyricWindow.length > 0 ? (
                lyricWindow.map(entry => (
                  <Text
                    key={`${entry.index}-${entry.text}`}
                    numberOfLines={2}
                    style={[
                      styles.lyricRow,
                      entry.index === active && styles.lyricRowActive,
                      entry.index < active && styles.lyricRowPast,
                    ]}>
                    {entry.text}
                  </Text>
                ))
              ) : (
                <Text style={styles.lyricRowPast}>
                  {track ? 'No timed lyrics for this track' : 'Nothing playing'}
                </Text>
              )}
            </View>
          </View>
        ) : null}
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
  // One framed picture, its own corners, black behind it so letterboxing is
  // the frame rather than the wallpaper.
  videoPanel: {
    alignSelf: 'center',
    borderRadius: radius.md,
    overflow: 'hidden',
    backgroundColor: '#000',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.12)',
  },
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
  pageFill: { flex: 1 },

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
  topSpacer: { width: 40, height: 40 },
  topTitle: { color: color.ink, fontSize: 12, fontWeight: '700', letterSpacing: 1.6 },

  middle: {
    flex: 1,
    justifyContent: 'flex-end',
    paddingHorizontal: space.xl,
    paddingBottom: space.lg,
    gap: space.lg,
  },
  middleCompact: { paddingBottom: space.md },
  middleVideo: { justifyContent: 'center' },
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
    height: 44,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(0,0,0,0.55)',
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
    width: 32,
    height: 32,
    borderRadius: 16,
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

  // The cover as a card on the blurred bed, the way the reference reads:
  // the picture keeps its own edges instead of being stretched to the screen.
  artCard: {
    alignSelf: 'center',
    borderRadius: radius.md,
    overflow: 'hidden',
    backgroundColor: color.surfaceRaised,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.12)',
  },

  lyricsBox: {
    marginHorizontal: space.lg,
    marginTop: space.md,
    backgroundColor: '#1b1b1f',
    borderRadius: radius.lg,
    paddingHorizontal: space.lg,
    paddingTop: space.md,
    paddingBottom: space.lg,
  },
  lyricsHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  lyricsTitle: { color: color.ink, fontSize: 20, fontWeight: '800', letterSpacing: -0.2 },
  lyricsButton: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.09)',
  },
  // The card sizes to its three lines: in the flow there is no snap distance
  // to keep constant, so a wrapped line may grow it instead of being cut.
  lyricsBody: { marginTop: space.sm, gap: 4 },
  lyricRow: { color: 'rgba(255,255,255,0.55)', fontSize: 16, lineHeight: 22, fontWeight: '700' },
  lyricRowPast: { color: 'rgba(255,255,255,0.3)' },
  lyricRowActive: { color: '#fff', fontSize: 19, lineHeight: 26, fontWeight: '800' },
});
