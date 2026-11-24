import { useEffect } from 'react';
import { View } from 'react-native';
import { Text } from '@/ui/text';
import { Card, Screen } from '@/ui/primitives';
import { space } from '@/ui/theme';

/** Shown in development builds that have no Supabase keys yet. */
export function MissingConfig({ onReady }: { onReady: () => void }) {
  useEffect(() => {
    onReady();
  }, [onReady]);
  return (
    <Screen title="Almost there" subtitle="Setup">
      <Card>
        <View style={{ gap: space.sm }}>
          <Text variant="bodyMedium">Supabase is not configured.</Text>
          <Text tone="muted">
            Copy apps/mobile/.env.example to apps/mobile/.env, add your project URL and anon key, then restart the bundler.
          </Text>
        </View>
      </Card>
    </Screen>
  );
}
