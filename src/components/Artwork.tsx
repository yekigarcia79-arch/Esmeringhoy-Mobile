import React, { useRef, useState } from 'react';
import {
  Animated,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

import { color, motion, radius } from '../theme/theme';

/**
 * The renditions to try for one thumbnail, best first.
 *
 * The API sends whatever YouTube's result carried — usually `hqdefault`
 * (480×360), which turns to mush the moment a row scales it or the player
 * fills a screen with it. The large renditions live at the same path under
 * another name, so the URL is rebuilt and the smaller file is only the last
 * resort. Many uploads have no maxres at all, which is why it is a ladder and
 * not a single guess.
 */
export function artworkLadder(uri?: string): string[] {
  if (!uri) return [];
  if (/ytimg\.com|youtube\.com\/vi_webp/.test(uri)) {
    // The path is rebuilt without its query: YouTube signs some renditions
    // with ?sqp=, and a signature only matches the file it was minted for.
    // The unsigned large renditions are public, so they need no signature.
    const path = uri.split('?')[0];
    const base = path.replace(
      /\/(default|mqdefault|hqdefault|sddefault|maxresdefault)\.(jpg|jpeg|webp|png)/i,
      '/',
    );
    if (base === path) return [uri];
    // 16:9 renditions only. sddefault and hqdefault are 4:3 files with the
    // 16:9 frame letterboxed inside them, and on a full-screen backdrop those
    // baked-in black bars read as a band across the top of the player.
    return [`${base}maxresdefault.jpg`, `${base}hq720.jpg`, `${base}mqdefault.jpg`, uri];
  }
  if (/lh3\.googleusercontent\.com|lh4\.googleusercontent\.com|googleusercontent\.com/.test(uri)) {
    return [
      uri.replace(/=w\d+-h\d+/, '=w1600-h1600'),
      uri.replace(/=w\d+-h\d+/, '=w900-h900'),
      uri,
    ];
  }
  return [uri];
}

/** Kept for callers that only need the best single guess. */
export function hdArtwork(uri?: string): string | undefined {
  return artworkLadder(uri)[0];
}

/**
 * Album art with a deterministic letter tile behind it.
 *
 * The image fades in over the tile instead of popping the row's height or
 * flashing white, and it steps down the rendition ladder when a larger file
 * does not exist.
 */
export function Artwork({
  uri,
  size,
  label,
  square = true,
  style,
}: {
  uri?: string;
  size: number;
  label?: string;
  square?: boolean;
  style?: StyleProp<ViewStyle>;
}): React.JSX.Element {
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [step, setStep] = useState(0);
  const fade = useRef(new Animated.Value(0)).current;

  const letter = (label ?? '?').trim().charAt(0).toUpperCase() || '?';
  const radiusFor = square ? Math.max(radius.xs, size * 0.09) : size / 2;
  // Rows are 48 px: the file the API sent is already more than enough, and
  // stepping a ladder there would cost three extra requests per row.
  const ladder = size >= 96 ? artworkLadder(uri) : [uri];
  const shown = ladder[step];

  return (
    <View
      style={[
        styles.wrap,
        { width: size, height: size, borderRadius: radiusFor },
        style,
      ]}>
      <Text style={[styles.letter, { fontSize: size * 0.36, opacity: loaded ? 0 : 1 }]}>
        {letter}
      </Text>
      {shown && !failed ? (
        <Animated.Image
          source={{ uri: shown }}
          resizeMode="cover"
          onLoad={() => {
            setLoaded(true);
            Animated.timing(fade, {
              toValue: 1,
              duration: motion.base,
              easing: motion.ease,
              useNativeDriver: true,
            }).start();
          }}
          onError={() => {
            if (step + 1 < ladder.length) {
              setStep(step + 1);
              return;
            }
            setFailed(true);
          }}
          style={[StyleSheet.absoluteFill, { opacity: fade }]}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    backgroundColor: color.surfaceRaised,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  letter: { color: color.inkDim, fontWeight: '800' },
});
