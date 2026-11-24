import * as AppleAuthentication from 'expo-apple-authentication';
import { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, StyleSheet, View } from 'react-native';
import Animated, { FadeIn, FadeInDown, FadeOut } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AuthCancelled, useAuth } from '@/lib/auth';
import { Logo } from '@/features/logo';
import { Banner, Button, Field, Touchable } from '@/ui/primitives';
import { Text } from '@/ui/text';
import { radius, space, useColors, useIsDark } from '@/ui/theme';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function SignIn() {
  const { signInWithApple, sendEmailCode, verifyEmailCode } = useAuth();
  const c = useColors();
  const dark = useIsDark();
  const insets = useSafeAreaInsets();
  const [appleAvailable, setAppleAvailable] = useState(false);
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [step, setStep] = useState<'email' | 'code'>('email');
  const [busy, setBusy] = useState<'apple' | 'email' | 'code' | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (Platform.OS === 'ios') void AppleAuthentication.isAvailableAsync().then(setAppleAvailable);
  }, []);

  const run = async (kind: 'apple' | 'email' | 'code', fn: () => Promise<void>) => {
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
            <AppleAuthentication.AppleAuthenticationButton
              buttonType={AppleAuthentication.AppleAuthenticationButtonType.CONTINUE}
              buttonStyle={dark ? AppleAuthentication.AppleAuthenticationButtonStyle.WHITE : AppleAuthentication.AppleAuthenticationButtonStyle.BLACK}
              cornerRadius={radius.md}
              style={{ height: 50, opacity: busy ? 0.5 : 1 }}
              onPress={() => {
                if (!busy) void run('apple', signInWithApple);
              }}
            />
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

          {step === 'email' ? (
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
});
