import { useCallback, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { auth, type User } from './services/api';
import { saveSession } from './services/session';
import { color, radius, space, type } from './theme/theme';
import { Icon } from './components/Icon';
import { Press } from './components/Press';
import { Field, Spin } from './components/Primitives';

type Mode = 'login' | 'register' | 'email';

const MODES: Array<{ key: Mode; label: string }> = [
  { key: 'login', label: 'Sign in' },
  { key: 'register', label: 'Register' },
  { key: 'email', label: 'Email code' },
];

/**
 * Sign-in. No captcha.
 *
 * The deployment enforces Cloudflare Turnstile for the browser, but a native
 * build cannot mint a token (the site key is origin-bound and the site's WAF
 * resets WebView document loads). Every request from this app carries
 * `x-esm-client: android/…`, which the API treats as an already-verified
 * client, so the auth endpoints work without a token. The web portal keeps
 * its challenge.
 */
export function AuthScreen({ onSignedIn }: { onSignedIn: (user: User | null) => void }) {
  const [mode, setMode] = useState<Mode>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [invite, setInvite] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const finish = useCallback(
    async (token: string | undefined, user: User | undefined) => {
      const signed = await saveSession(token, user);
      onSignedIn(signed);
    },
    [onSignedIn],
  );

  const submit = useCallback(async () => {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      if (mode === 'login') {
        const res = await auth.login(username, password);
        if (!res.ok) {
          setError(res.error ?? 'Could not sign in.');
          return;
        }
        await finish(res.data?.token, res.data?.user);
        return;
      }

      if (mode === 'register') {
        const res = await auth.register(username, password, {
          email: email || undefined,
          invite: invite || undefined,
          terms: true,
        });
        if (!res.ok) {
          setError(res.error ?? 'Could not create the account.');
          return;
        }
        await finish(res.data?.token, res.data?.user);
        return;
      }

      if (!code) {
        const res = await auth.startEmail(email);
        if (!res.ok) {
          setError(res.error ?? 'Could not send the code.');
          return;
        }
        setNotice('Code sent. Check your inbox.');
        return;
      }
      const res = await auth.verifyEmail(email, code);
      if (!res.ok) {
        setError(res.error ?? 'That code was not accepted.');
        return;
      }
      await finish(res.data?.token, res.data?.user);
    } catch (problem) {
      setError(String(problem));
    } finally {
      setBusy(false);
    }
  }, [code, email, finish, invite, mode, password, username]);

  const title =
    mode === 'login' ? 'Welcome back' : mode === 'register' ? 'Create your account' : 'Sign in by email';

  return (
    <ScrollView
      contentContainerStyle={styles.root}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}>
      <View style={styles.brandRow}>
        <View style={styles.brandMark}>
          <Icon name="audio-lines" size={18} tint={color.onAccent} />
        </View>
        <Text style={styles.brand}>ESMERINGHOY</Text>
      </View>

      <Text style={styles.title}>{title}</Text>
      <Text style={styles.sub}>
        One account across desktop, browser and Android. Playback state stays per device.
      </Text>

      <View style={styles.segmented}>
        {MODES.map(option => {
          const on = option.key === mode;
          return (
            <Press
              key={option.key}
              onPress={() => {
                setMode(option.key);
                setError(null);
                setNotice(null);
              }}
              accessibilityRole="tab"
              accessibilityState={{ selected: on }}
              scaleTo={0.98}
              style={[styles.segment, on && styles.segmentOn]}>
              <Text style={[styles.segmentLabel, on && styles.segmentLabelOn]}>{option.label}</Text>
            </Press>
          );
        })}
      </View>

      <View style={styles.form}>
        {mode === 'email' ? (
          <>
            <Field
              label="EMAIL"
              value={email}
              onChangeText={setEmail}
              keyboard="email-address"
              autoCapitalize="none"
              autoCorrect={false}
            />
            <Field
              label="CODE"
              value={code}
              onChangeText={setCode}
              keyboard="number-pad"
              hint="Leave empty to have a code sent."
            />
          </>
        ) : (
          <>
            <Field
              label="USERNAME"
              value={username}
              onChangeText={setUsername}
              autoCapitalize="none"
              autoCorrect={false}
            />
            <Field label="PASSWORD" value={password} onChangeText={setPassword} secure />
            {mode === 'register' ? (
              <>
                <Field
                  label="EMAIL (OPTIONAL)"
                  value={email}
                  onChangeText={setEmail}
                  keyboard="email-address"
                  autoCapitalize="none"
                />
                <Field
                  label="INVITE CODE (OPTIONAL)"
                  value={invite}
                  onChangeText={setInvite}
                  autoCapitalize="none"
                />
              </>
            ) : null}
          </>
        )}
      </View>

      {error ? (
        <View style={styles.error}>
          <Icon name="x" size={14} tint={color.danger} />
          <Text style={styles.errorText}>{error}</Text>
        </View>
      ) : null}

      {notice ? (
        <View style={styles.notice}>
          <Icon name="check" size={14} tint={color.success} />
          <Text style={styles.noticeText}>{notice}</Text>
        </View>
      ) : null}

      <Press
        onPress={() => void submit()}
        disabled={busy}
        scaleTo={0.99}
        accessibilityRole="button"
        accessibilityState={{ busy, disabled: busy }}
        style={[styles.submit, busy && styles.submitBusy]}>
        {busy ? <Spin small tint={color.onAccent} /> : null}
        <Text style={styles.submitLabel}>
          {busy
            ? 'Working…'
            : mode === 'email' && !code
              ? 'Send code'
              : mode === 'login'
                ? 'Continue'
                : 'Create account'}
        </Text>
      </Press>

      <Text style={styles.footnote}>
        Native builds skip the browser verification challenge. The web portal still shows it.
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: {
    flexGrow: 1,
    paddingHorizontal: space.xl,
    paddingTop: space.xxxl,
    paddingBottom: space.xxl,
    backgroundColor: color.bg,
  },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  brandMark: {
    width: 30,
    height: 30,
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: color.accent,
  },
  brand: { ...type.label, color: color.inkMuted, letterSpacing: 2 },

  title: { ...type.display, color: color.ink, marginTop: space.xxl },
  sub: { ...type.body, color: color.inkMuted, marginTop: space.sm },

  segmented: {
    flexDirection: 'row',
    padding: 4,
    marginTop: space.xl,
    borderRadius: radius.pill,
    backgroundColor: color.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: color.line,
    gap: 4,
  },
  segment: {
    flex: 1,
    height: 38,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segmentOn: { backgroundColor: color.surfaceHigh },
  segmentLabel: { ...type.small, color: color.inkDim },
  segmentLabelOn: { color: color.ink, fontWeight: '600' },

  form: { marginTop: space.xl, gap: space.lg },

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
  notice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    marginTop: space.lg,
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: color.wash,
  },
  noticeText: { ...type.small, color: color.inkMuted, flex: 1 },

  submit: {
    marginTop: space.xl,
    height: 52,
    borderRadius: radius.pill,
    backgroundColor: color.accent,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: space.sm,
  },
  submitBusy: { opacity: 0.85 },
  submitLabel: { ...type.headline, color: color.onAccent },

  footnote: { ...type.caption, color: color.inkDim, marginTop: space.xl, textAlign: 'center' },
});
