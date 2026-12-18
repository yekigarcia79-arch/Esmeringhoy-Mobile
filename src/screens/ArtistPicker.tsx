import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { cmd, content, readableError, type Artist } from '../services/api';
import { color, radius, space, type } from '../theme/theme';
import { Artwork } from '../components/Artwork';
import { Icon } from '../components/Icon';
import { Press } from '../components/Press';
import { Button, Header, ScreenScroll, Section, Spin } from '../components/Primitives';

/**
 * The gate a new account lands on before the tabs exist.
 *
 * A fresh account follows nobody, so the server flags it `artistGate` and has
 * nothing to build a mix from. Following here is the same act as following
 * from a profile: the list closes the gate and seeds the mix.
 */
export function ArtistPicker({
  onDone,
  onSignOut,
}: {
  onDone: () => void;
  onSignOut: () => void;
}): React.JSX.Element {
  const [catalog, setCatalog] = useState<{
    country: Artist[];
    global: Artist[];
    countryName?: string;
  } | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    void content.catalog().then(res => {
      if (!alive) return;
      if (!res.ok) {
        setError(res.error ?? 'Could not load the artists.');
        return;
      }
      setCatalog({
        country: res.data?.country ?? [],
        global: res.data?.global ?? [],
        countryName: res.data?.countryName,
      });
    });
    return () => {
      alive = false;
    };
  }, []);

  const toggle = useCallback((name: string) => {
    setPicked(previous =>
      previous.includes(name) ? previous.filter(other => other !== name) : [...previous, name],
    );
  }, []);

  const start = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      for (const name of picked) await cmd('followArtist', { name, on: true });
      // Building the mix takes seconds; the tabs can open while it runs.
      void cmd('buildMix', { force: true });
      onDone();
    } catch (problem) {
      setError(readableError(problem));
    } finally {
      setBusy(false);
    }
  }, [onDone, picked]);

  const grid = (artists: Artist[]) => (
    <View style={styles.grid}>
      {artists.map(artist => {
        const on = picked.includes(artist.name);
        return (
          <Press
            key={artist.name}
            onPress={() => toggle(artist.name)}
            accessibilityRole="button"
            accessibilityState={{ selected: on }}
            accessibilityLabel={`${on ? 'Remove' : 'Add'} ${artist.name}`}
            style={styles.card}>
            <View style={[styles.face, on && styles.faceOn]}>
              <Artwork uri={artist.thumb} size={84} label={artist.name} square={false} />
              {on ? (
                <View style={styles.tick}>
                  <Icon name="check" size={12} tint={color.onAccent} />
                </View>
              ) : null}
            </View>
            <Text style={[styles.name, on && styles.nameOn]} numberOfLines={2}>
              {artist.name}
            </Text>
          </Press>
        );
      })}
    </View>
  );

  return (
    <View style={styles.root}>
      <ScreenScroll>
        <Header
          eyebrow="WELCOME"
          title="Pick your artists"
          subtitle="Pick who you listen to. Your home and mix come from them."
        />

        {error ? (
          <View style={styles.error}>
            <Icon name="x" size={14} tint={color.danger} />
            <Text style={styles.errorText}>{error}</Text>
          </View>
        ) : null}

        {catalog === null ? (
          <View style={styles.loading}>
            <Spin small tint={color.inkMuted} />
            <Text style={styles.loadingText}>Loading artists…</Text>
          </View>
        ) : (
          <>
            {catalog.country.length > 0 ? (
              <Section title={catalog.countryName ?? 'YOUR COUNTRY'}>
                {grid(catalog.country.slice(0, 12))}
              </Section>
            ) : null}
            {catalog.global.length > 0 ? (
              <Section title="GLOBAL ARTISTS">{grid(catalog.global.slice(0, 12))}</Section>
            ) : null}
          </>
        )}
      </ScreenScroll>

      <View style={styles.footer}>
        <Button
          label={
            picked.length
              ? `Continue with ${picked.length} artist${picked.length === 1 ? '' : 's'}`
              : 'Choose at least one artist'
          }
          tone="solid"
          full
          busy={busy}
          disabled={picked.length === 0}
          onPress={() => void start()}
        />
        <Press
          onPress={onSignOut}
          accessibilityRole="button"
          accessibilityLabel="Sign out"
          style={styles.signOut}>
          <Text style={styles.signOutLabel}>Sign out</Text>
        </Press>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md },
  card: { width: 96, gap: space.xs },
  face: {
    borderRadius: 44,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  faceOn: { borderColor: color.accent },
  tick: {
    position: 'absolute',
    right: -2,
    bottom: -2,
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: color.accent,
    borderWidth: 2,
    borderColor: color.bg,
  },
  name: { ...type.caption, color: color.inkMuted },
  nameOn: { color: color.ink, fontWeight: '600' },
  loading: { flexDirection: 'row', alignItems: 'center', gap: space.sm, marginTop: space.xl },
  loadingText: { ...type.small, color: color.inkMuted },
  error: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    marginTop: space.lg,
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: color.dangerWash,
  },
  errorText: { ...type.small, color: color.danger, flex: 1 },
  footer: {
    paddingHorizontal: space.lg,
    paddingTop: space.md,
    paddingBottom: space.lg,
    gap: space.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: color.line,
    backgroundColor: color.bg,
  },
  signOut: { alignItems: 'center', paddingVertical: space.sm },
  signOutLabel: { ...type.small, color: color.inkMuted },
});
