import { router, useLocalSearchParams } from 'expo-router';
import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { ZoomIn, FadeInDown } from 'react-native-reanimated';
import { useAuth } from '@/lib/auth';
import { noteStravaReturn, STRAVA_ORANGE } from '@/lib/strava';
import { Button, Icon } from '@/ui/primitives';
import { Text } from '@/ui/text';
import { space, useColors } from '@/ui/theme';

const MESSAGES: Record<string, { title: string; body: string; ok: boolean }> = {
  connected: { title: 'Strava connected', body: 'Your runs will mark sessions done on their own. Importing your recent runs now.', ok: true },
  denied: { title: 'Not connected', body: 'You cancelled on Strava. You can connect any time from the You tab.', ok: false },
  scope: {
    title: 'Cadence needs to see your runs',
    body: 'Strava didn’t share your activities. Connect again and leave “View data about your activities” ticked.',
    ok: false,
  },
  error: { title: 'Couldn’t connect', body: 'Something went wrong talking to Strava. Try again from the You tab.', ok: false },
};

/** Where Strava sends the runner back to (web). Works signed in or not, in any browser context. */
export default function StravaConnected() {
  const { strava } = useLocalSearchParams<{ strava?: string }>();
  const { session } = useAuth();
  const c = useColors();
  const m = MESSAGES[strava ?? ''] ?? MESSAGES.error!;

  useEffect(() => {
    if (m.ok) noteStravaReturn();
  }, [m.ok]);

  useEffect(() => {
    if (!m.ok || !session) return;
    const t = setTimeout(() => router.replace('/'), 1800);
    return () => clearTimeout(t);
  }, [m.ok, session]);

  return (
    <View style={[styles.root, { backgroundColor: c.bg }]}>
      <Animated.View entering={ZoomIn.springify().damping(13)} style={[styles.badge, { backgroundColor: m.ok ? STRAVA_ORANGE : c.surfaceRaised }]}>
        <Icon name={m.ok ? 'checkmark' : 'exclamationmark.triangle'} size={30} color={m.ok ? '#fff' : c.warning} weight="bold" />
      </Animated.View>
      <Animated.View entering={FadeInDown.delay(150).duration(400)} style={{ alignItems: 'center', gap: space.sm }}>
        <Text variant="title" align="center">
          {m.title}
        </Text>
        <Text tone="muted" align="center" style={{ maxWidth: 320 }}>
          {m.body}
        </Text>
      </Animated.View>
      <Button title="Back to Cadence" onPress={() => router.replace('/')} style={{ alignSelf: 'stretch', marginTop: space.xl }} />
      {!session ? (
        <Text variant="caption" tone="subtle" align="center">
          If Cadence is open on your home screen, switch back to it. It picks up the connection by itself.
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: space.xxl, gap: space.lg },
  badge: { width: 72, height: 72, borderRadius: 36, alignItems: 'center', justifyContent: 'center', marginBottom: space.sm },
});
