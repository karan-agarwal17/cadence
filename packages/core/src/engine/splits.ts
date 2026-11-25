import { METERS_PER_KM, METERS_PER_MILE } from '../units.ts';

/** One kilometre or mile of a run. The last split may be partial. */
export interface Split {
  unit: 'km' | 'mi';
  /** 1-based. */
  index: number;
  distanceM: number;
  movingSeconds: number;
  elevationM?: number;
  avgHr?: number;
}

export interface ProgressSample {
  elapsedSeconds: number;
  distanceMeters: number;
}

/**
 * Splits from a series of (time, distance) samples, interpolating the moment
 * each kilometre or mile boundary was crossed. A trailing partial split is
 * kept if it is at least 10% of a full one.
 */
export function computeSplits(samples: ProgressSample[], unit: 'km' | 'mi'): Split[] {
  const size = unit === 'km' ? METERS_PER_KM : METERS_PER_MILE;
  const out: Split[] = [];
  if (samples.length < 2) return out;
  let prev = samples[0]!;
  let boundary = size;
  let lastTime = prev.elapsedSeconds;
  let lastDist = 0;
  for (let i = 1; i < samples.length; i++) {
    const s = samples[i]!;
    while (s.distanceMeters >= boundary && s.distanceMeters > prev.distanceMeters) {
      const f = (boundary - prev.distanceMeters) / (s.distanceMeters - prev.distanceMeters);
      const t = prev.elapsedSeconds + f * (s.elapsedSeconds - prev.elapsedSeconds);
      out.push({ unit, index: out.length + 1, distanceM: size, movingSeconds: Math.round(t - lastTime) });
      lastTime = t;
      lastDist = boundary;
      boundary += size;
    }
    prev = s;
  }
  const rest = prev.distanceMeters - lastDist;
  if (rest >= size * 0.1) {
    out.push({ unit, index: out.length + 1, distanceM: Math.round(rest), movingSeconds: Math.round(prev.elapsedSeconds - lastTime) });
  }
  return out;
}

/** Seconds per unit for a split (partial splits are scaled). */
export function splitPace(split: Split): number {
  const size = split.unit === 'km' ? METERS_PER_KM : METERS_PER_MILE;
  return split.distanceM > 0 ? (split.movingSeconds * size) / split.distanceM : 0;
}
