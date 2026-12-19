import React, { useCallback, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';

import { importOps, playlistOps, readableError, type Track } from '../services/api';
import { color, radius, space, type } from '../theme/theme';
import { Button, SheetHeader } from '../components/Primitives';
import { trackLabel } from '../components/TrackRow';

/**
 * Spotify playlist import.
 *
 * Spotify's own audio is not available, so the link is used for its metadata
 * only: the embed page supplies titles and artists, and each row is matched to
 * a playable track on this account before the playlist is created.
 */
interface ImportRow {
  title?: string;
  artist?: string;
  dur?: number;
}

/** /api/import/match caps a request at twelve rows. */
const MATCH_BATCH = 12;

export function ImportScreen({ onDone }: { onDone: () => void }): React.JSX.Element {
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ name: string; count: number } | null>(null);

  const run = useCallback(async () => {
    const link = url.trim();
    if (!link) return;
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const found = await importOps.spotify(link);
      if (!found.ok) {
        setError(found.error ?? 'Could not read that playlist.');
        return;
      }
      const rows = (found.data?.rows ?? []) as ImportRow[];
      if (!rows.length) {
        setError('That playlist came back empty.');
        return;
      }
      // The matcher reads the short keys the CSV loader uses, and answers at
      // most twelve rows per call, so a long playlist is matched in batches.
      const tracks: Track[] = [];
      const seen = new Set<string>();
      for (let i = 0; i < rows.length; i += MATCH_BATCH) {
        const chunk = rows.slice(i, i + MATCH_BATCH).map(row => ({
          t: row.title,
          a: row.artist,
          d: row.dur,
        }));
        const matched = await importOps.match(chunk);
        if (!matched.ok) {
          setError(matched.error ?? 'Could not match those tracks.');
          return;
        }
        for (const track of matched.data?.tracks ?? []) {
          if (!track.videoId || seen.has(track.videoId)) continue;
          seen.add(track.videoId);
          tracks.push(track);
        }
      }
      if (!tracks.length) {
        setError('No playable matches for that playlist.');
        return;
      }
      const name = (found.data?.name ?? '').trim() || 'Spotify playlist';
      const created = await playlistOps.importTracks(name, tracks, String(found.data?.cover ?? ''));
      if (!created.ok) {
        setError(created.error ?? 'Could not save the playlist.');
        return;
      }
      setResult({ name, count: tracks.length });
      setUrl('');
    } catch (problem) {
      setError(readableError(problem));
    } finally {
      setBusy(false);
    }
  }, [url]);

  return (
    <View style={styles.screen}>
      <SheetHeader title="IMPORT PLAYLIST" onClose={onDone} />
      <View style={styles.body}>
        <Text style={styles.hint}>
          Paste a public Spotify playlist link. The playlist is read for its titles and artists, each
          one is matched to a playable version, and the result is saved to your Library.
        </Text>

        <TextInput
          style={styles.input}
          value={url}
          onChangeText={setUrl}
          placeholder="https://open.spotify.com/playlist/…"
          placeholderTextColor={color.inkDim}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          selectionColor={color.ink}
          onSubmitEditing={() => void run()}
          returnKeyType="go"
        />

        <View style={styles.actions}>
          <Button
            label={busy ? 'Importing…' : 'Import playlist'}
            tone="solid"
            busy={busy}
            disabled={!url.trim()}
            onPress={() => void run()}
          />
          <Button label="Done" tone="ghost" onPress={onDone} />
        </View>

        {error ? (
          <View style={styles.error}>
            <Text style={styles.errorText}>{error}</Text>
          </View>
        ) : null}

        {result ? (
          <View style={styles.result}>
            <Text style={styles.resultTitle}>{result.name}</Text>
            <Text style={styles.resultBody}>
              {`${trackLabel(result.count)} matched and saved to your Library. Private, `}
              {'region-locked or empty playlists cannot be read.'}
            </Text>
          </View>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  body: { flex: 1, paddingHorizontal: space.lg, gap: space.md, paddingBottom: space.xxl },
  hint: { ...type.small, color: color.inkMuted },
  input: {
    height: 50,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: color.lineStrong,
    backgroundColor: color.surface,
    color: color.ink,
    paddingHorizontal: space.md,
    ...type.body,
  },
  actions: { flexDirection: 'row', gap: space.sm },
  error: {
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: color.dangerWash,
  },
  errorText: { ...type.small, color: color.danger },
  result: {
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: color.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: color.line,
    gap: space.xs,
  },
  resultTitle: { ...type.headline, color: color.ink },
  resultBody: { ...type.small, color: color.inkMuted },
});
