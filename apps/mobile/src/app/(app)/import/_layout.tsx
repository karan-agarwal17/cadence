import { Stack } from 'expo-router';
import { useColors } from '@/ui/theme';

export default function ImportLayout() {
  const c = useColors();
  return <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: c.bg } }} />;
}
