/**
 * GPS track accumulation for phone-recorded runs. Pure: the platform layer
 * feeds raw fixes, this decides which ones count.
 *
 * Fixes are dropped when they are too inaccurate, or when reaching them would
 * need an impossible running speed (a GPS jump). Small wobbles while standing
 * still are not counted as distance.
 */

export interface GeoFix {
  lat: number;
  lon: number;
  /** Horizontal accuracy in meters (68% radius), if the device reports it. */
  accuracy?: number | null;
  /** Epoch milliseconds. */
  t: number;
}

export interface TrackState {
  /** Accepted fixes, for the route line. */
  points: GeoFix[];
  distanceMeters: number;
  /** Last fix that distance was measured from. */
  anchor: GeoFix | null;
}

export interface TrackOptions {
  /** Fixes worse than this are ignored. */
  maxAccuracy: number;
  /** Faster than this (m/s) is treated as a GPS jump. ~2:40/km. */
  maxSpeed: number;
  /** Movement smaller than this (m) is treated as jitter. */
  minStep: number;
}

export const DEFAULT_TRACK_OPTIONS: TrackOptions = { maxAccuracy: 35, maxSpeed: 7, minStep: 3 };

export function emptyTrack(): TrackState {
  return { points: [], distanceMeters: 0, anchor: null };
}

const R = 6_371_008.8;
const rad = (d: number) => (d * Math.PI) / 180;

/** Great-circle distance in meters. */
export function haversine(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Adds a fix. `counting` is false while paused: the route still follows, but distance does not grow. */
export function addFix(state: TrackState, fix: GeoFix, counting = true, opts: TrackOptions = DEFAULT_TRACK_OPTIONS): TrackState {
  if (!Number.isFinite(fix.lat) || !Number.isFinite(fix.lon)) return state;
  if (fix.accuracy != null && fix.accuracy > opts.maxAccuracy) return state;
  const anchor = state.anchor;
  if (!anchor) return { points: [...state.points, fix], distanceMeters: state.distanceMeters, anchor: fix };
  const d = haversine(anchor, fix);
  const dt = (fix.t - anchor.t) / 1000;
  if (dt <= 0) return state;
  if (d / dt > opts.maxSpeed) return state;
  const jitter = Math.max(opts.minStep, Math.min(fix.accuracy ?? 0, 15) * 0.5);
  if (d < jitter) return state;
  return {
    points: [...state.points, fix],
    distanceMeters: state.distanceMeters + (counting ? d : 0),
    anchor: fix,
  };
}

/** Restarts distance measurement from the next fix (after a pause, so the gap isn't counted). */
export function breakTrack(state: TrackState): TrackState {
  return { ...state, anchor: null };
}

// ---------------------------------------------------------------------------
// Google encoded polyline (precision 5), the format Strava uses.
// ---------------------------------------------------------------------------

function encodeValue(v: number): string {
  let n = v < 0 ? ~(v << 1) : v << 1;
  let out = '';
  while (n >= 0x20) {
    out += String.fromCharCode((0x20 | (n & 0x1f)) + 63);
    n >>= 5;
  }
  return out + String.fromCharCode(n + 63);
}

export function encodePolyline(points: { lat: number; lon: number }[]): string {
  let lastLat = 0;
  let lastLon = 0;
  let out = '';
  for (const p of points) {
    const lat = Math.round(p.lat * 1e5);
    const lon = Math.round(p.lon * 1e5);
    out += encodeValue(lat - lastLat) + encodeValue(lon - lastLon);
    lastLat = lat;
    lastLon = lon;
  }
  return out;
}

export function decodePolyline(encoded: string): { lat: number; lon: number }[] {
  const out: { lat: number; lon: number }[] = [];
  let i = 0;
  let lat = 0;
  let lon = 0;
  const next = (): number | null => {
    let result = 0;
    let shift = 0;
    let b: number;
    do {
      if (i >= encoded.length) return null;
      b = encoded.charCodeAt(i++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  while (i < encoded.length) {
    const dLat = next();
    const dLon = next();
    if (dLat === null || dLon === null) break;
    lat += dLat;
    lon += dLon;
    out.push({ lat: lat / 1e5, lon: lon / 1e5 });
  }
  return out;
}

/** Keeps at most `max` points, evenly spaced, always including the ends. */
export function thinPoints<T>(points: T[], max: number): T[] {
  if (points.length <= max || max < 2) return points;
  const out: T[] = [];
  const stride = (points.length - 1) / (max - 1);
  for (let k = 0; k < max; k++) out.push(points[Math.round(k * stride)]!);
  return out;
}
