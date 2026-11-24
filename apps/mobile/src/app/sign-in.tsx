import { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, StyleSheet, View } from 'react-native';
import Animated, { FadeIn, FadeInDown, FadeOut } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AuthCancelled, useAuth } from '@/lib/auth';
import { AppleButton, isAppleSignInAvailable } from '@/lib/platform/apple';
import { Logo } from '@/features/logo';
import { Banner, Button, Field, Touchable } from '@/ui/primitives';
import { Text } from '@/ui/text';
import { space, useColors, useIsDark } from '@/ui/theme';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function SignIn() {
  const { signInWithApple, signInWithPassword, signUpWithPassword, sendEmailCode, verifyEmailCode } = useAuth();
  const c = useColors();
  const dark = useIsDark();
  const insets = useSafeAreaInsets();
  const [appleAvailable, setAppleAvailable] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [step, setStep] = useState<'password' | 'email' | 'code'>('password');
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState<'apple' | 'password' | 'email' | 'code' | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void isAppleSignInAvailable().then(setAppleAvailable);
  }, []);

  const run = async (kind: 'apple' | 'password' | 'email' | 'code', fn: () => Promise<void>) => {
    setBusy(kind);
    setError(null);
    try {
      await fn();
    } catch (e) {
      if (!(e instanceof AuthCancelled)) setError(e instanceof Error ? e.message : 'Something went wrong.');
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

          {step === 'password' ? (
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
                <Touchable haptic="selection" onPress={() => setCreating(!creating)} style={{ padding: space.sm }}>
                  <Text variant="label" tone="muted">
                    {creating ? 'I have an account' : 'Create an account'}
                  </Text>
                </Touchable>
                <Touchable haptic="selection" onPress={() => setStep('email')} style={{ padding: space.sm }}>
                  <Text variant="label" tone="subtle">
                    Email me a code
                  </Text>
                </Touchable>
              </View>
            </Animated.View>
          ) : step === 'email' ? (
            <Animated.View key="email" entering={FadeIn} exiting={FadeOut} style={{ gap: space.md }}>
              <Field
                value={email}
                onChangeText={setEmail}
                placeholder="you@example.com"
                autoCapitalize="none"
                autoComplete="email"
                keyboardType="email-address"
                textContentType="emailAddress"
                returnKeyType="send"
                onSubmitEditing={() => EMAIL_RE.test(email.trim()) && run('email', async () => { await sendEmailCode(email); setStep('code'); })}
              />
              <Button
                title="Continue with email"
                variant={appleAvailable ? 'secondary' : 'primary'}
                disabled={!EMAIL_RE.test(email.trim())}
                loading={busy === 'email'}
                onPress={() =>
                  run('email', async () => {
                    await sendEmailCode(email);
                    setStep('code');
                  })
                }
              />
              <Touchable haptic="selection" onPress={() => setStep('password')} style={{ alignSelf: 'center', padding: space.sm }}>
                <Text variant="label" tone="muted">
                  Use a password instead
                </Text>
              </Touchable>
            </Animated.View>
          ) : (
            <Animated.View key="code" entering={FadeIn} exiting={FadeOut} style={{ gap: space.md }}>
              <Text variant="label" tone="muted">
                Enter the 6-digit code sent to {email.trim()}
              </Text>
              <Field
                value={code}
                onChangeText={(t) => setCode(t.replace(/\D/g, '').slice(0, 6))}
                placeholder="000000"
                keyboardType="number-pad"
                textContentType="oneTimeCode"
                autoComplete="one-time-code"
                autoFocus
                maxLength={6}
                style={{ letterSpacing: 8, fontSize: 20 }}
              />
              <Button title="Sign in" disabled={code.length !== 6} loading={busy === 'code'} onPress={() => run('code', () => verifyEmailCode(email, code))} />
              <Touchable
                haptic="selection"
                onPress={() => {
                  setStep('email');
                  setCode('');
                }}
                style={{ alignSelf: 'center', padding: space.sm }}
              >
                <Text variant="label" tone="muted">
                  Use a different email
                </Text>
              </Touchable>
            </Animated.View>
          )}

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
