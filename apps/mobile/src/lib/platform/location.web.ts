import type { GeoFix } from '@cadence/core';

/**
 * Web: the Geolocation API. In an iPhone home-screen app this works while the
 * screen is on and Cadence is in front, so the run screen keeps the screen awake.
 */
export async function requestLocation(): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.geolocation) return false;
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      () => resolve(true),
      (e) => resolve(e.code !== e.PERMISSION_DENIED),
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 0 },
    );
  });
}

export async function watchLocation(onFix: (fix: GeoFix) => void, onError: (message: string) => void): Promise<() => void> {
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    onError('This browser has no GPS.');
    return () => undefined;
  }
  const id = navigator.geolocation.watchPosition(
    (p) => onFix({ lat: p.coords.latitude, lon: p.coords.longitude, accuracy: p.coords.accuracy, t: p.timestamp || Date.now() }),
    (e) => onError(e.code === e.PERMISSION_DENIED ? 'Location is off for Cadence.' : 'Waiting for GPS…'),
    { enableHighAccuracy: true, maximumAge: 0, timeout: 30_000 },
  );
  return () => navigator.geolocation.clearWatch(id);
}
