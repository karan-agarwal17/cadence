import * as Haptics from 'expo-haptics';
import { Platform } from 'react-native';

/** Haptic feedback on iPhone; silently does nothing on the web. */
const enabled = Platform.OS === 'ios' || Platform.OS === 'android';
const run = (p: () => Promise<void>) => {
  if (enabled) p().catch(() => undefined);
};

export const haptics = {
  light: () => run(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)),
  select: () => run(() => Haptics.selectionAsync()),
  success: () => run(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)),
};
