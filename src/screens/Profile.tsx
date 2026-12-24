import React, { useCallback, useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { avatarUri, readableError, type User } from '../services/api';
import { engine, formatBytes } from '../services/engine';
import { updater } from '../services/updater';
import { color, radius, space, type } from '../theme/theme';
import { Avatar } from '../components/Avatar';
import {
  Button,
  Card,
  Chip,
  Header,
  Meter,
  Row,
  ScreenScroll,
  Section,
} from '../components/Primitives';
import type { CommonProps } from './types';

/** The cache ceilings the phone can be held to. */
const LIMITS: Array<{ gb: number; label: string }> = [
  { gb: 1.5, label: '1.5 GB' },
  { gb: 5, label: '5 GB' },
  { gb: 10, label: '10 GB' },
];

export function ProfileScreen({
  now,
  user,
  onEditProfile,
  onCheckUpdates,
  onSignOut,
  onRefresh,
}: CommonProps & {
  user: User | null;
  onEditProfile: () => void;
  onCheckUpdates: () => void;
  onSignOut: () => void;
  onRefresh: () => void;
}): React.JSX.Element {
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [version, setVersion] = useState('');

  useEffect(() => {
    let alive = true;
    void updater
      .installedVersion()
      .then(info => {
        if (alive) setVersion(info.versionName || '');
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  const run = useCallback(
    async (label: string, action: () => Promise<unknown>) => {
      setBusy(label);
      try {
        await action();
        setNote(null);
      } catch (error) {
        setNote(readableError(error));
      } finally {
        setBusy(null);
        onRefresh();
      }
    },
    [onRefresh],
  );

  const cacheRatio = now.cache.cap > 0 ? now.cache.bytes / now.cache.cap : 0;
  const username = user?.username ?? '';
  const displayName = user?.displayName || username || 'Signed in';
  const sub = user?.displayName ? `@${username}` : 'One account, every device';

  return (
    <ScreenScroll>
      <Header title="You" />

      <View style={styles.account}>
        <View style={styles.accountTop}>
          <Avatar uri={avatarUri(user)} name={displayName} size={64} style={styles.avatarRing} />
          <View style={styles.accountBody}>
            <Text style={styles.accountName} numberOfLines={1}>
              {displayName}
            </Text>
            <Text style={styles.accountSub} numberOfLines={1}>
              {sub}
            </Text>
          </View>
        </View>
        <Button label="Edit profile" icon="pencil" tone="quiet" full onPress={onEditProfile} />
      </View>

      <Section title="STORAGE">
        <Card>
          <Row label="Cache used" value={`${formatBytes(now.cache.bytes)} / ${formatBytes(now.cache.cap)}`} />
          <Meter value={cacheRatio} />
          <Row label="Cached tracks" value={String(now.cache.entries)} />
          <View style={styles.limit}>
            <Text style={styles.limitLabel}>Keep up to</Text>
            <View style={styles.chipRow}>
              {LIMITS.map(limit => (
                <Chip
                  key={limit.gb}
                  label={limit.label}
                  // The engine's own default is 1500 MiB, not 1.5 GiB, so
                  // the match is by percentage rather than by exact bytes.
                  active={Math.abs(now.cache.cap / (limit.gb * 1024 ** 3) - 1) < 0.05}
                  onPress={() => void run(`cap-${limit.gb}`, () => engine.setCacheLimit(limit.gb))}
                />
              ))}
            </View>
          </View>
          <Button
            label={busy === 'clear' ? 'Clearing…' : 'Clear the cache'}
            icon="trash-2"
            tone="quiet"
            busy={busy === 'clear'}
            full
            onPress={() => void run('clear', () => engine.clearCache())}
          />
        </Card>
      </Section>

      {note ? <Text style={styles.note}>{note}</Text> : null}

      <Section title="APP">
        <Card>
          <Row label="Version" value={version ? `v${version}` : '—'} />
          <Button
            label="Check for updates"
            icon="cloud-download"
            tone="quiet"
            full
            onPress={onCheckUpdates}
          />
        </Card>
      </Section>

      <Section title="SESSION">
        <Button label="Sign out" icon="log-out" tone="danger" full onPress={onSignOut} />
      </Section>
    </ScreenScroll>
  );
}

const styles = StyleSheet.create({
  account: {
    gap: space.md,
    marginTop: space.xl,
    padding: space.md,
    borderRadius: radius.lg,
    backgroundColor: color.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: color.line,
  },
  accountTop: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  avatarRing: { borderWidth: 1, borderColor: color.lineStrong },
  accountBody: { flex: 1, gap: 2 },
  accountName: { ...type.headline, color: color.ink },
  accountSub: { ...type.caption, color: color.inkDim },

  limit: { gap: space.sm, marginTop: space.sm },
  limitLabel: { ...type.body, color: color.inkMuted },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },

  note: { ...type.small, color: color.danger, marginTop: space.md },
});
