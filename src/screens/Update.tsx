import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Animated, AppState, ScrollView, StyleSheet, Text, View } from 'react-native';

import { readableError } from '../services/api';
import { formatBytes } from '../services/engine';
import {
  updater,
  type DownloadProgress,
  type ReleaseInfo,
  type UpdateCheck,
} from '../services/updater';
import { color, motion, radius, space, type } from '../theme/theme';
import { Icon, type IconName } from '../components/Icon';
import { Button, Card, Meter, Row, Section, SheetHeader } from '../components/Primitives';

type Phase =
  | { kind: 'checking' }
  | { kind: 'available'; release: ReleaseInfo; current: string }
  | { kind: 'uptodate'; current: string; latest: string }
  | { kind: 'error'; message: string; current: string; release?: ReleaseInfo; path?: string }
  | { kind: 'downloading'; release: ReleaseInfo; current: string; progress: DownloadProgress }
  | { kind: 'verifying'; release: ReleaseInfo; current: string }
  | { kind: 'permission'; release: ReleaseInfo; current: string; path: string }
  | { kind: 'installing'; release: ReleaseInfo; current: string; path: string };

type BadgeTone = 'neutral' | 'accent' | 'danger';

const EMPTY_PROGRESS: DownloadProgress = { received: 0, total: 0, percent: 0 };

function releaseDate(iso: string): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  try {
    return date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  } catch {
    return '';
  }
}

/** `**bold**` inside a line becomes a heavier span; everything else is plain. */
function inline(text: string, keyPrefix: string): React.ReactNode[] {
  return text
    .split(/(\*\*[^*]+\*\*)/g)
    .filter(Boolean)
    .map((part, index) => {
      if (part.length > 4 && part.startsWith('**') && part.endsWith('**')) {
        return (
          <Text key={`${keyPrefix}-${index}`} style={styles.notesStrong}>
            {part.slice(2, -2)}
          </Text>
        );
      }
      return <Text key={`${keyPrefix}-${index}`}>{part}</Text>;
    });
}

/**
 * Release notes as the small markdown subset GitHub bodies actually use:
 * `- ` bullets, `#` headings and `**bold**`. Anything else stays a paragraph.
 */
function ReleaseNotes({ body }: { body: string }): React.JSX.Element {
  const blocks: React.ReactNode[] = [];
  let bullets: string[] = [];
  const flush = () => {
    if (!bullets.length) return;
    const key = blocks.length;
    blocks.push(
      <View key={`list-${key}`} style={styles.notesList}>
        {bullets.map((item, index) => (
          <View key={`item-${index}`} style={styles.notesItem}>
            <View style={styles.notesDot} />
            <Text style={styles.notesItemText}>{inline(item, `b${key}-${index}`)}</Text>
          </View>
        ))}
      </View>,
    );
    bullets = [];
  };
  for (const raw of body.replace(/\r\n/g, '\n').split('\n')) {
    const line = raw.trim();
    if (!line) {
      flush();
      continue;
    }
    const bullet = /^[-*]\s+(.*)$/.exec(line);
    if (bullet) {
      bullets.push(bullet[1]);
      continue;
    }
    flush();
    const heading = /^#{1,6}\s+(.*)$/.exec(line);
    const key = blocks.length;
    blocks.push(
      <Text key={`p-${key}`} style={heading ? styles.notesHeading : styles.notesText}>
        {inline(heading ? heading[1] : line, `p${key}`)}
      </Text>,
    );
  }
  flush();
  return <View style={styles.notesBody}>{blocks}</View>;
}

/**
 * The update sheet: checks GitHub Releases, shows the release notes, downloads
 * the APK with progress, verifies it and hands it to Android's installer.
 *
 * The check runs once when the sheet opens (or uses the result the launch
 * check already has). Nothing here installs silently: the last step is always
 * Android's own confirmation dialog.
 */
export function UpdateScreen({
  initial,
  onClose,
}: {
  initial?: UpdateCheck | null;
  onClose: () => void;
}): React.JSX.Element {
  const [phase, setPhase] = useState<Phase>(() => {
    if (!initial) return { kind: 'checking' };
    if (initial.status === 'available') {
      return { kind: 'available', release: initial.release, current: initial.current };
    }
    if (initial.status === 'uptodate') {
      return { kind: 'uptodate', current: initial.current, latest: initial.latest };
    }
    return { kind: 'error', message: initial.error, current: initial.current };
  });
  const alive = useRef(true);
  const spin = useRef(new Animated.Value(0)).current;
  const phaseRef = useRef(phase);
  phaseRef.current = phase;

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      // Closing the sheet mid-download stops the transfer instead of leaving
      // it running with nothing on screen to show it.
      if (phaseRef.current.kind === 'downloading') void updater.cancelDownload();
    };
  }, []);

  const apply = useCallback((result: UpdateCheck) => {
    if (result.status === 'available') {
      setPhase({ kind: 'available', release: result.release, current: result.current });
    } else if (result.status === 'uptodate') {
      setPhase({ kind: 'uptodate', current: result.current, latest: result.latest });
    } else {
      setPhase({ kind: 'error', message: result.error, current: result.current });
    }
  }, []);

  const runCheck = useCallback(async () => {
    setPhase({ kind: 'checking' });
    const result = await updater.check();
    if (alive.current) apply(result);
  }, [apply]);

  useEffect(() => {
    if (!initial) void runCheck();
    // The launch check's answer is only read once, when the sheet opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A slow turn on the badge while something is in flight: the check, the
  // verification. Stopped as soon as the state settles.
  const busy = phase.kind === 'checking' || phase.kind === 'verifying';
  useEffect(() => {
    if (!busy) {
      spin.stopAnimation();
      spin.setValue(0);
      return undefined;
    }
    const loop = Animated.loop(
      Animated.timing(spin, {
        toValue: 1,
        duration: 1400,
        easing: motion.ease,
        useNativeDriver: true,
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [busy, spin]);

  const openInstaller = useCallback(async (release: ReleaseInfo, current: string, path: string) => {
    try {
      const result = await updater.install(path);
      if (!alive.current) return;
      if (result.needsPermission) {
        setPhase({ kind: 'permission', release, current, path });
        return;
      }
      setPhase({ kind: 'installing', release, current, path });
    } catch (error) {
      if (!alive.current) return;
      setPhase({ kind: 'error', message: readableError(error), current, release, path });
    }
  }, []);

  const updateNow = useCallback(
    async (release: ReleaseInfo, current: string) => {
      setPhase({
        kind: 'downloading',
        release,
        current,
        progress: { ...EMPTY_PROGRESS, total: release.size },
      });
      try {
        const file = await updater.download(release, progress => {
          if (!alive.current) return;
          // A chunked response has no Content-Length; the release asset size
          // is the next best total so the bar still moves.
          const total = progress.total > 0 ? progress.total : release.size;
          const percent = total > 0 ? Math.min(100, (progress.received / total) * 100) : progress.percent;
          setPhase(previous =>
            previous.kind === 'downloading'
              ? { ...previous, progress: { ...progress, total, percent } }
              : previous,
          );
        });
        if (!alive.current) return;
        setPhase({ kind: 'verifying', release, current });
        const verified = await updater.verify(file.path, release.sha256);
        if (!alive.current) return;
        if (!verified.ok) {
          setPhase({
            kind: 'error',
            current,
            release,
            message: verified.reason || 'The update could not be verified.',
          });
          return;
        }
        await openInstaller(release, current, file.path);
      } catch (error) {
        if (!alive.current) return;
        const text = error instanceof Error ? error.message : String(error ?? '');
        if (/cancel/i.test(text)) {
          setPhase({ kind: 'available', release, current });
          return;
        }
        setPhase({ kind: 'error', current, release, message: readableError(error) });
      }
    },
    [openInstaller],
  );

  const cancelDownload = useCallback(() => {
    void updater.cancelDownload();
  }, []);

  const allowInstalls = useCallback(() => {
    void updater.openInstallSettings();
  }, []);

  // Coming back from the "install unknown apps" screen: if the permission was
  // granted, continue straight to the installer. Coming back from the
  // installer itself: if the app was updated, say so; otherwise offer to open
  // it again.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', next => {
      if (next !== 'active') return;
      const current = phaseRef.current;
      if (current.kind === 'permission') {
        void updater.canInstall().then(allowed => {
          if (allowed && alive.current) void openInstaller(current.release, current.current, current.path);
        });
      } else if (current.kind === 'installing') {
        void updater.installedVersion().then(installed => {
          if (!alive.current) return;
          if (installed.versionName && installed.versionName === current.release.version) {
            setPhase({ kind: 'uptodate', current: installed.versionName, latest: current.release.version });
          }
        });
      }
    });
    return () => subscription.remove();
  }, [openInstaller]);

  const release = 'release' in phase ? phase.release : null;
  const current = 'current' in phase ? phase.current : '';
  const latest = release?.version ?? ('latest' in phase ? phase.latest : '');

  const hero = heroFor(phase);
  const spinStyle = {
    transform: [
      {
        rotate: spin.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] }),
      },
    ],
  };

  return (
    <View style={styles.screen}>
      <SheetHeader title="UPDATE" onClose={onClose} />
      <ScrollView contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
        <View style={styles.hero}>
          <View
            style={[
              styles.badge,
              hero.tone === 'accent' && styles.badgeAccent,
              hero.tone === 'danger' && styles.badgeDanger,
            ]}>
            <Animated.View style={busy ? spinStyle : undefined}>
              <Icon name={hero.icon} size={32} strokeWidth={2} tint={hero.tint} />
            </Animated.View>
          </View>
          <Text style={styles.title} accessibilityRole="header" accessibilityLiveRegion="polite">
            {hero.title}
          </Text>
          <Text style={styles.subtitle}>{hero.subtitle}</Text>
        </View>

        {current || latest ? (
          <Card>
            <Row label="Installed version" value={current ? `v${current}` : '—'} />
            <Row label="Latest version" value={latest ? `v${latest}` : '—'} />
          </Card>
        ) : null}

        {phase.kind === 'downloading' ? (
          <Card>
            <View style={styles.progressHead}>
              <Text style={styles.progressPercent}>{`${Math.round(phase.progress.percent)}%`}</Text>
              <Text style={styles.progressBytes}>
                {phase.progress.total > 0
                  ? `${formatBytes(phase.progress.received)} of ${formatBytes(phase.progress.total)}`
                  : formatBytes(phase.progress.received)}
              </Text>
            </View>
            <View
              accessibilityRole="progressbar"
              accessibilityLabel="Update download progress"
              accessibilityValue={{ min: 0, max: 100, now: Math.round(phase.progress.percent) }}>
              <Meter value={phase.progress.percent / 100} height={6} />
            </View>
          </Card>
        ) : null}

        {phase.kind === 'error' ? (
          <View style={styles.errorBox}>
            <Text style={styles.errorText}>{phase.message}</Text>
          </View>
        ) : null}

        {release && release.notes ? (
          <Section title="WHAT'S NEW">
            <Card>
              <ReleaseNotes body={release.notes} />
              {releaseDate(release.publishedAt) ? (
                <Text style={styles.notesDate}>{`Released ${releaseDate(release.publishedAt)}`}</Text>
              ) : null}
            </Card>
          </Section>
        ) : null}

        {release && !release.notes && phase.kind === 'available' ? (
          <Section title="WHAT'S NEW">
            <Card>
              <Text style={styles.notesMuted}>No release notes were provided for this release.</Text>
            </Card>
          </Section>
        ) : null}

        {phase.kind === 'verifying' ? (
          <View style={styles.verifyRow}>
            <Icon name="shield-check" size={16} tint={color.success} />
            <Text style={styles.verifyText}>
              Checking the package name, signing certificate and checksum before installing.
            </Text>
          </View>
        ) : null}

        {phase.kind === 'permission' ? (
          <View style={styles.verifyRow}>
            <Icon name="shield-check" size={16} tint={color.inkMuted} />
            <Text style={styles.verifyText}>
              Android asks you to allow installs from Esmeringhoy once. The update is already
              downloaded and verified.
            </Text>
          </View>
        ) : null}

        {phase.kind === 'installing' ? (
          <View style={styles.verifyRow}>
            <Icon name="check" size={16} tint={color.success} />
            <Text style={styles.verifyText}>
              Confirm the install in the Android dialog. The app will restart on the new version
              when it finishes.
            </Text>
          </View>
        ) : null}
      </ScrollView>

      <View style={styles.footer}>
        {footerFor(phase, { updateNow, cancelDownload, allowInstalls, openInstaller, runCheck, onClose })}
      </View>
    </View>
  );
}

function heroFor(phase: Phase): {
  icon: IconName;
  tint: string;
  tone: BadgeTone;
  title: string;
  subtitle: string;
} {
  switch (phase.kind) {
    case 'checking':
      return {
        icon: 'refresh-cw',
        tint: color.inkMuted,
        tone: 'neutral',
        title: 'Checking for updates…',
        subtitle: 'Looking for the latest release on GitHub.',
      };
    case 'available':
      return {
        icon: 'cloud-download',
        tint: color.onAccent,
        tone: 'accent',
        title: 'A new update is available!',
        subtitle: `Version ${phase.release.version} is ready to download.`,
      };
    case 'uptodate':
      return {
        icon: 'check',
        tint: color.success,
        tone: 'neutral',
        title: "You're using the latest version.",
        subtitle: phase.current ? `Version ${phase.current} is up to date.` : 'Everything is up to date.',
      };
    case 'error':
      return {
        icon: 'x',
        tint: color.danger,
        tone: 'danger',
        title: "Couldn't check for updates",
        subtitle: 'You can keep using the app — try again in a moment.',
      };
    case 'downloading':
      return {
        icon: 'download',
        tint: color.ink,
        tone: 'neutral',
        title: 'Downloading update…',
        subtitle: `Version ${phase.release.version} from GitHub Releases.`,
      };
    case 'verifying':
      return {
        icon: 'shield-check',
        tint: color.ink,
        tone: 'neutral',
        title: 'Verifying the download…',
        subtitle: 'Making sure the update is genuine before installing.',
      };
    case 'permission':
      return {
        icon: 'shield-check',
        tint: color.ink,
        tone: 'neutral',
        title: 'Allow installs from Esmeringhoy',
        subtitle: 'Android needs your permission to install the update.',
      };
    case 'installing':
      return {
        icon: 'check',
        tint: color.success,
        tone: 'neutral',
        title: 'Ready to install',
        subtitle: `Version ${phase.release.version} is verified.`,
      };
  }
}

function footerFor(
  phase: Phase,
  actions: {
    updateNow: (release: ReleaseInfo, current: string) => void;
    cancelDownload: () => void;
    allowInstalls: () => void;
    openInstaller: (release: ReleaseInfo, current: string, path: string) => void;
    runCheck: () => void;
    onClose: () => void;
  },
): React.JSX.Element | null {
  switch (phase.kind) {
    case 'checking':
    case 'verifying':
      return null;
    case 'available':
      return (
        <>
          <Button
            label="Update Now"
            icon="download"
            tone="solid"
            full
            onPress={() => actions.updateNow(phase.release, phase.current)}
          />
          <Button label="Later" tone="quiet" full onPress={actions.onClose} />
        </>
      );
    case 'downloading':
      return <Button label="Cancel" tone="quiet" full onPress={actions.cancelDownload} />;
    case 'permission':
      return (
        <>
          <Button label="Allow installs" icon="shield-check" tone="solid" full onPress={actions.allowInstalls} />
          <Button label="Later" tone="quiet" full onPress={actions.onClose} />
        </>
      );
    case 'installing':
      return (
        <>
          <Button
            label="Open installer again"
            icon="download"
            tone="solid"
            full
            onPress={() => actions.openInstaller(phase.release, phase.current, phase.path)}
          />
          <Button label="Later" tone="quiet" full onPress={actions.onClose} />
        </>
      );
    case 'error': {
      const retry = () => {
        if (phase.release && phase.path) actions.openInstaller(phase.release, phase.current, phase.path);
        else if (phase.release) actions.updateNow(phase.release, phase.current);
        else actions.runCheck();
      };
      return (
        <>
          <Button label="Try again" icon="refresh-cw" tone="solid" full onPress={retry} />
          <Button label="Later" tone="quiet" full onPress={actions.onClose} />
        </>
      );
    }
    case 'uptodate':
      return (
        <>
          <Button label="Check again" icon="refresh-cw" tone="quiet" full onPress={actions.runCheck} />
          <Button label="Done" tone="solid" full onPress={actions.onClose} />
        </>
      );
  }
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  body: {
    paddingHorizontal: space.lg,
    paddingTop: space.xl,
    paddingBottom: space.xl,
    gap: space.xl,
  },
  hero: { alignItems: 'center', gap: space.sm, paddingHorizontal: space.md },
  badge: {
    width: 76,
    height: 76,
    borderRadius: radius.xl,
    backgroundColor: color.surfaceRaised,
    borderWidth: StyleSheet.hairlineWidth * 2,
    borderColor: color.lineStrong,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: space.sm,
  },
  badgeAccent: { backgroundColor: color.accent, borderColor: color.accent },
  badgeDanger: { borderColor: color.dangerLine, backgroundColor: color.dangerWash },
  title: { ...type.title, color: color.ink, textAlign: 'center' },
  subtitle: { ...type.small, color: color.inkMuted, textAlign: 'center' },

  progressHead: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: space.md },
  progressPercent: { ...type.title, color: color.ink, fontVariant: ['tabular-nums'] },
  progressBytes: { ...type.caption, color: color.inkDim, fontVariant: ['tabular-nums'] },

  errorBox: {
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: color.dangerWash,
  },
  errorText: { ...type.small, color: color.danger },

  notesBody: { gap: space.sm },
  notesText: { ...type.body, color: color.ink, lineHeight: 22 },
  notesStrong: { fontWeight: '700' },
  notesHeading: { ...type.headline, color: color.ink },
  notesList: { gap: space.sm },
  notesItem: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  notesDot: { width: 5, height: 5, borderRadius: 2.5, backgroundColor: color.inkDim, marginTop: 8 },
  notesItemText: { ...type.body, color: color.ink, lineHeight: 22, flex: 1 },
  notesMuted: { ...type.body, color: color.inkMuted },
  notesDate: { ...type.caption, color: color.inkDim, marginTop: space.md },

  verifyRow: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm, paddingHorizontal: space.xs },
  verifyText: { ...type.small, color: color.inkMuted, flex: 1 },

  footer: {
    paddingHorizontal: space.lg,
    paddingTop: space.md,
    paddingBottom: space.xxl,
    gap: space.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: color.line,
  },
});
