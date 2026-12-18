import { useCallback, useEffect, useState } from 'react';
import { Linking, ScrollView, StyleSheet, Text, View } from 'react-native';

import { auth, readableError, type User } from './services/api';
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
 * The activation link arrives two ways: the https URL from the email, which
 * Verified App Links hands to the app instead of the browser, and the
 * `esmeringhoy://activate` scheme used for testing. Both carry the token in
 * the query string.
 */
function activationToken(url: string): string | null {
  if (!url.includes('activate')) return null;
  const found = /[?&]token=([^&#]+)/.exec(url);
  return found ? decodeURIComponent(found[1]) : null;
}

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
  // Set when the account exists but the mailbox is not activated yet. While it
  // is set the form is replaced by the activation panel: signing in before the
  // link is opened is refused by the server, so there is nothing to type.
  const [pendingFor, setPendingFor] = useState<string | null>(null);
  // Set when the emailed link opened inside the app: the account is live and
  // the only thing left is to sign in with the password.
  const [activated, setActivated] = useState<{ email?: string } | null>(null);

  const finish = useCallback(
    async (token: string | undefined, user: User | undefined) => {
      const signed = await saveSession(token, user);
      onSignedIn(signed);
    },
    [onSignedIn],
  );

  // The activation link lands here instead of in a browser. The token is
  // consumed by asking the API for it, and the redirect it follows says what
  // happened, so the screen can name the outcome instead of guessing.
  useEffect(() => {
    let alive = true;

    const open = async (url: string | null) => {
      if (!url) return;
      const token = activationToken(url);
      if (!token) return;
      setBusy(true);
      setError(null);
      setNotice(null);
      setPendingFor(null);
      const result = await auth.activate(token);
      if (!alive) return;
      setBusy(false);
      if (result.email) setEmail(result.email);
      if (result.status === 'activated') {
        setMode('login');
        setActivated({ email: result.email });
        return;
      }
      if (result.status === 'used') {
        setNotice('That link was already used. If the account is active, sign in below.');
        return;
      }
      if (result.status === 'expired' || result.status === 'invalid') {
        setError(
          result.status === 'expired'
            ? 'That activation link expired. Resend one from the Register tab.'
            : 'That activation link is not valid. Resend one from the Register tab.',
        );
        return;
      }
      setError('Could not confirm the activation. Sign in — if it still asks for activation, open the link again.');
    };

    void Linking.getInitialURL().then(open);
    const subscription = Linking.addEventListener('url', event => void open(event.url));
    return () => {
      alive = false;
      subscription.remove();
    };
  }, []);

  const submit = useCallback(async () => {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      if (mode === 'login') {
        const res = await auth.login(username, password);
        if (!res.ok) {
          if (res.data?.code === 'pending') {
            setPendingFor(res.data.email ?? null);
            setError(null);
            setNotice('That account is not activated yet — open the link we emailed you.');
            return;
          }
          setError(res.error ?? 'Could not sign in.');
          return;
        }
        await finish(res.data?.token, res.data?.user);
        return;
      }

      if (mode === 'register') {
        const address = email.trim();
        if (!address) {
          setError('An email address is required: the account is activated through a link we mail there.');
          return;
        }
        const res = await auth.register(username, password, {
          email: address,
          invite: invite || undefined,
          terms: true,
        });
        if (!res.ok) {
          setError(res.error ?? 'Could not create the account.');
          return;
        }
        // The server creates the row with status 'pending' and answers without
        // a token on purpose. Treating that as a sign-in is what dropped
        // people straight onto the home screen with a dead session.
        if (res.data?.pending) {
          setPendingFor(res.data.email ?? address);
          setNotice(res.data.message ?? 'Check your inbox for the activation link.');
          if (res.data.warning) setError(res.data.warning);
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
      setError(readableError(problem));
    } finally {
      setBusy(false);
    }
  }, [code, email, finish, invite, mode, password, username]);

  const resend = useCallback(async () => {
    if (!pendingFor) {
      setError('Enter the address you registered with, then resend.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await auth.resendActivation(pendingFor);
      if (!res.ok) {
        setError(res.error ?? 'Could not resend the link.');
        return;
      }
      setNotice(res.data?.message ?? 'If that address still needs activating, a new link is on its way.');
    } catch (problem) {
      setError(readableError(problem));
    } finally {
      setBusy(false);
    }
  }, [pendingFor]);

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

      {activated ? (
        <View style={styles.activatedCard}>
          <Icon name="check" size={18} tint={color.success} />
          <Text style={styles.pendingTitle}>Account activated</Text>
          <Text style={styles.pendingBody}>
            {activated.email ? `${activated.email} is confirmed. ` : 'Your mailbox is confirmed. '}
            Sign in with the username and password you registered.
          </Text>
        </View>
      ) : null}

      <View style={styles.form}>
        {pendingFor !== null ? (
          <View style={styles.pendingCard}>
            <Icon name="inbox" size={18} tint={color.ink} />
            <Text style={styles.pendingTitle}>Activate your account first</Text>
            <Text style={styles.pendingBody}>
              {pendingFor ? `We sent an activation link to ${pendingFor}. ` : 'We emailed you an activation link. '}
              The account stays locked until that link is opened — signing in before then is refused.
            </Text>
          </View>
        ) : mode === 'email' ? (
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
                  label="EMAIL"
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

      {pendingFor !== null ? (
        <>
          <Press
            onPress={() => void resend()}
            disabled={busy}
            scaleTo={0.99}
            accessibilityRole="button"
            accessibilityLabel="Resend activation link"
            style={[styles.submit, busy && styles.submitBusy]}>
            {busy ? <Spin small tint={color.onAccent} /> : null}
            <Text style={styles.submitLabel}>{busy ? 'Sending…' : 'Resend activation link'}</Text>
          </Press>
          <Press
            onPress={() => {
              setPendingFor(null);
              setError(null);
              setNotice(null);
            }}
            scaleTo={0.99}
            accessibilityRole="button"
            accessibilityLabel="Back to sign in"
            style={styles.secondary}>
            <Text style={styles.secondaryLabel}>Back to sign in</Text>
          </Press>
        </>
      ) : (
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
      )}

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
  pendingCard: {
    gap: space.sm,
    padding: space.lg,
    borderRadius: radius.md,
    backgroundColor: color.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: color.lineStrong,
  },
  pendingTitle: { ...type.headline, color: color.ink },
  pendingBody: { ...type.small, color: color.inkMuted },
  activatedCard: {
    gap: space.sm,
    marginTop: space.xl,
    padding: space.lg,
    borderRadius: radius.md,
    backgroundColor: color.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: color.lineStrong,
  },
  secondary: {
    marginTop: space.md,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryLabel: { ...type.small, color: color.inkMuted },
  submitLabel: { ...type.headline, color: color.onAccent },

  footnote: { ...type.caption, color: color.inkDim, marginTop: space.xl, textAlign: 'center' },
});
