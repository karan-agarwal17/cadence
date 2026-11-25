import * as Location from 'expo-location';
import type { GeoFix } from '@cadence/core';

/** iPhone: Core Location through expo-location, best accuracy, every fix. */
export async function requestLocation(): Promise<boolean> {
  const { status } = await Location.requestForegroundPermissionsAsync();
  return status === 'granted';
}

export async function watchLocation(onFix: (fix: GeoFix) => void, onError: (message: string) => void): Promise<() => void> {
  try {
    const sub = await Location.watchPositionAsync(
      { accuracy: Location.Accuracy.BestForNavigation, distanceInterval: 0, timeInterval: 1000 },
      (p) => onFix({ lat: p.coords.latitude, lon: p.coords.longitude, accuracy: p.coords.accuracy, t: p.timestamp }),
    );
    return () => sub.remove();
  } catch {
    onError('GPS isn’t available.');
    return () => undefined;
  }
}
