import { Stack } from 'expo-router';
import { useUserId } from '@/lib/auth';
import { DatabaseProvider } from '@/lib/db/provider';
import { SyncProvider } from '@/lib/sync/provider';

export default function AppLayout() {
  const userId = useUserId();
  return (
    <DatabaseProvider key={userId} userId={userId}>
      <SyncProvider userId={userId}>
        <Stack screenOptions={{ headerShown: false }}>
          <Stack.Screen name="(tabs)" />
          <Stack.Screen name="workout/[id]" options={{ headerShown: false }} />
          <Stack.Screen name="import" options={{ presentation: 'modal' }} />
          <Stack.Screen name="run/[id]" options={{ presentation: 'fullScreenModal', gestureEnabled: false, animation: 'slide_from_bottom' }} />
        </Stack>
      </SyncProvider>
    </DatabaseProvider>
  );
}
