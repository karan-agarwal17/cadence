import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';

const TAG = 'cadence-run';

export async function keepAwake(): Promise<() => void> {
  await activateKeepAwakeAsync(TAG).catch(() => undefined);
  return () => void deactivateKeepAwake(TAG);
}
