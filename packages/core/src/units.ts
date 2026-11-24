/** Distance and time helpers. Distances are stored canonically in meters. */

export const METERS_PER_MILE = 1609.344;
export const METERS_PER_KM = 1000;

export type DistanceUnit = 'm' | 'km' | 'mi';

export function toMeters(value: number, unit: DistanceUnit): number {
  switch (unit) {
    case 'm':
      return value;
    case 'km':
      return value * METERS_PER_KM;
    case 'mi':
      return value * METERS_PER_MILE;
  }
}

export function fromMeters(meters: number, unit: DistanceUnit): number {
  switch (unit) {
    case 'm':
      return meters;
    case 'km':
      return meters / METERS_PER_KM;
    case 'mi':
      return meters / METERS_PER_MILE;
  }
}

const DISTANCE_RE = /^(\d+(?:\.\d+)?)\s*(mi|km|m)$/i;

/** Parses an exact distance token such as "4.5mi", "10km" or "800m". Returns null if the string is anything else. */
export function parseDistanceToken(text: string): { value: number; unit: DistanceUnit } | null {
  const match = DISTANCE_RE.exec(text.trim());
  if (!match) return null;
  const value = Number(match[1]);
  if (!Number.isFinite(value)) return null;
  return { value, unit: match[2]!.toLowerCase() as DistanceUnit };
}

export function formatDistance(meters: number, unit: Exclude<DistanceUnit, 'm'>, digits = 1): string {
  const value = fromMeters(meters, unit);
  const rounded = Number(value.toFixed(digits));
  return `${rounded}${unit}`;
}

/** Formats seconds per unit distance as m:ss. */
export function formatPace(secondsPerUnit: number): string {
  if (!Number.isFinite(secondsPerUnit) || secondsPerUnit <= 0) return '–:––';
  const total = Math.round(secondsPerUnit);
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

export function formatDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.round(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = h > 0 ? String(m).padStart(2, '0') : String(m);
  return `${h > 0 ? `${h}:` : ''}${mm}:${String(sec).padStart(2, '0')}`;
}
