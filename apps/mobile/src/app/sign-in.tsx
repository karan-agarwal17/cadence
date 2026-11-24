import { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, StyleSheet, View } from 'react-native';
import Animated, { FadeIn, FadeInDown, FadeOut } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AccountExists, AuthCancelled, useAuth } from '@/lib/auth';
import { AppleButton, isAppleSignInAvailable } from '@/lib/platform/apple';
import { Logo } from '@/features/logo';
import { Banner, Button, Field, Touchable } from '@/ui/primitives';
import { Text } from '@/ui/text';
import { space, useColors, useIsDark } from '@/ui/theme';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function SignIn() {
  const { signInWithApple, signInWithPassword, signUpWithPassword } = useAuth();
  const c = useColors();
  const dark = useIsDark();
  const insets = useSafeAreaInsets();
  const [appleAvailable, setAppleAvailable] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState<'apple' | 'password' | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void isAppleSignInAvailable().then(setAppleAvailable);
  }, []);

  const run = async (kind: 'apple' | 'password', fn: () => Promise<void>) => {
    setBusy(kind);
    setError(null);
    setNotice(null);
    try {
      await fn();
    } catch (e) {
      if (e instanceof AccountExists) {
        // Switch to sign-in with the same email instead of leaving the user stuck.
        setCreating(false);
        setNotice('An account with this email already exists. Enter its password to sign in.');
      } else if (!(e instanceof AuthCancelled)) setError(e instanceof Error ? e.message : 'Something went wrong.');
    } finally {
      setBusy(null);
    }
  };

  const submitPassword = () => {
    if (!EMAIL_RE.test(email.trim()) || password.length < (creating ? 8 : 1)) return;
    void run('password', () => (creating ? signUpWithPassword(email, password) : signInWithPassword(email, password)));
  };

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, backgroundColor: c.bg }}>
      <View style={[styles.container, { paddingTop: insets.top + 64, paddingBottom: insets.bottom + space.xl }]}>
        <Animated.View entering={FadeInDown.duration(500)} style={{ gap: space.lg }}>
          <Logo size={44} />
          <View style={{ gap: space.sm }}>
            <Text variant="display">Train with intent.</Text>
            <Text variant="body" tone="muted" style={{ maxWidth: 300 }}>
              Import your plan, check every session, and run it day by day — on your phone and your wrist.
            </Text>
          </View>
        </Animated.View>

        <View style={{ flex: 1 }} />

        <Animated.View entering={FadeInDown.delay(120).duration(500)} style={{ gap: space.md }}>
          {error ? <Banner tone="danger" title="Couldn't sign in" message={error} /> : null}

          {appleAvailable ? (
            <AppleButton dark={dark} disabled={!!busy} onPress={() => void run('apple', signInWithApple)} />
          ) : null}

          {appleAvailable ? (
            <View style={styles.dividerRow}>
              <View style={[styles.rule, { backgroundColor: c.border }]} />
              <Text variant="caption" tone="subtle">
                or
              </Text>
              <View style={[styles.rule, { backgroundColor: c.border }]} />
            </View>
          ) : null}

          {notice ? <Banner tone="info" title={notice} /> : null}
            <Animated.View key="password" entering={FadeIn} exiting={FadeOut} style={{ gap: space.md }}>
              <Field
                value={email}
                onChangeText={setEmail}
                placeholder="you@example.com"
                autoCapitalize="none"
                autoComplete="email"
                keyboardType="email-address"
                textContentType="username"
              />
              <Field
                value={password}
                onChangeText={setPassword}
                placeholder={creating ? 'Choose a password (8+ characters)' : 'Password'}
                secureTextEntry
                autoCapitalize="none"
                autoComplete={creating ? 'new-password' : 'current-password'}
                textContentType={creating ? 'newPassword' : 'password'}
                returnKeyType="go"
                onSubmitEditing={() => submitPassword()}
              />
              <Button
                title={creating ? 'Create account' : 'Sign in'}
                variant={appleAvailable ? 'secondary' : 'primary'}
                disabled={!EMAIL_RE.test(email.trim()) || password.length < (creating ? 8 : 1)}
                loading={busy === 'password'}
                onPress={() => submitPassword()}
              />
              <View style={styles.links}>
                <Touchable
                  haptic="selection"
                  onPress={() => {
                    setCreating(!creating);
                    setError(null);
                    setNotice(null);
                  }}
                  style={{ padding: space.sm }}
                >
                  <Text variant="label" tone="muted">
                    {creating ? 'I have an account' : 'Create an account'}
                  </Text>
                </Touchable>
              </View>
            </Animated.View>

          <Text variant="caption" tone="subtle" align="center" style={{ marginTop: space.sm }}>
            Your plans and runs are private to your account.
          </Text>
        </Animated.View>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, paddingHorizontal: space.xl },
  dividerRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, marginVertical: space.xs },
  rule: { flex: 1, height: StyleSheet.hairlineWidth },
  links: { flexDirection: 'row', justifyContent: 'space-between' },
});
