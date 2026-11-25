import {
  addFix,
  breakTrack,
  computeSplits,
  createSession,
  emptyTrack,
  encodePolyline,
  goalMeters,
  paceFeedback,
  paceStatus,
  reduceSession,
  splitCue,
  stepCue,
  stepRemaining,
  thinPoints,
  METERS_PER_KM,
  METERS_PER_MILE,
  type GeoFix,
  type PaceStatus,
  type ProgressSample,
  type SessionAction,
  type SessionEvent,
  type SessionState,
  type Split,
  type TrackState,
  type WorkoutStructure,
} from '@cadence/core';

/**
 * The guided-run controller: clock + GPS in, voice cues out.
 *
 * Platform-free (no React, no sensors) so it is unit tested. The screen feeds
 * it GPS fixes and a clock tick a few times a second, speaks the cues it
 * returns, and draws its state.
 */

export interface Cue {
  kind: 'step' | 'split' | 'pace' | 'remaining' | 'done';
  text: string;
}

export interface RunSummary {
  startedAt: string;
  endedAt: string;
  movingSeconds: number;
  distanceM: number;
  splits: Split[];
  routePolyline: string | null;
  stepResults: SessionState['results'];
}

const PACE_WINDOW_S = 20;
const PACE_GRACE_S = 40;
const PACE_REPEAT_S = 40;
const SAMPLE_EVERY_S = 2;

export class RunRecorder {
  session: SessionState;
  track: TrackState = emptyTrack();
  samples: ProgressSample[] = [{ elapsedSeconds: 0, distanceMeters: 0 }];
  status: 'ready' | 'running' | 'paused' | 'completed' = 'ready';
  startedAt: number | null = null;
  endedAt: number | null = null;
  private movingMs = 0;
  private runningSince: number | null = null;
  private stepStartElapsed = 0;
  private saidRemaining = false;
  private lastPaceCue = -Infinity;
  private splitsSaid = 0;
  lastFix: GeoFix | null = null;

  constructor(
    structure: WorkoutStructure,
    private unit: 'km' | 'mi',
    private now: () => number = Date.now,
  ) {
    this.session = createSession(structure);
  }

  get current() {
    return this.session.timeline[this.session.current] ?? null;
  }

  get next() {
    return this.session.timeline[this.session.current + 1] ?? null;
  }

  elapsedSeconds(): number {
    const live = this.runningSince !== null ? this.now() - this.runningSince : 0;
    return (this.movingMs + live) / 1000;
  }

  distanceMeters(): number {
    return this.track.distanceMeters;
  }

  /** Seconds since the current step began. */
  stepElapsed(): number {
    return this.elapsedSeconds() - this.stepStartElapsed;
  }

  /** Average pace over the last few seconds, in seconds per `unit`. Infinity when standing still or without GPS. */
  currentPace(unit: 'km' | 'mi' = this.unit): number {
    const now = this.elapsedSeconds();
    const last = this.samples[this.samples.length - 1]!;
    const from = [...this.samples].reverse().find((s) => now - s.elapsedSeconds >= PACE_WINDOW_S) ?? this.samples[0]!;
    const dd = this.distanceMeters() - from.distanceMeters;
    const dt = now - from.elapsedSeconds;
    if (dd < 10 || dt < 5 || now - last.elapsedSeconds > 30) return Number.POSITIVE_INFINITY;
    return (dt / dd) * (unit === 'km' ? METERS_PER_KM : METERS_PER_MILE);
  }

  averagePace(unit: 'km' | 'mi' = this.unit): number {
    const d = this.distanceMeters();
    return d < 10 ? Number.POSITIVE_INFINITY : (this.elapsedSeconds() / d) * (unit === 'km' ? METERS_PER_KM : METERS_PER_MILE);
  }

  /** How the runner is doing against the current step's stated pace, or null if it has none. */
  paceState(): PaceStatus | null {
    const a = this.current?.step.alert;
    if (!a || a.type !== 'pace') return null;
    return paceStatus(a, this.currentPace(a.unit));
  }

  remaining() {
    return stepRemaining(this.session);
  }

  private dispatch(action: SessionAction): Cue[] {
    const { state, events } = reduceSession(this.session, action);
    this.session = state;
    return this.cuesFor(events);
  }

  private cuesFor(events: SessionEvent[]): Cue[] {
    const out: Cue[] = [];
    for (const e of events) {
      if (e.type === 'stepStarted') {
        this.stepStartElapsed = this.session.stepStart.elapsedSeconds;
        this.saidRemaining = false;
        this.lastPaceCue = -Infinity;
        out.push({ kind: 'step', text: stepCue(e.step) });
      }
      if (e.type === 'workoutCompleted') {
        this.stop();
        out.push({ kind: 'done', text: 'Workout complete. Nice work.' });
      }
    }
    // A finished workout says only that.
    return out.some((c) => c.kind === 'done') ? out.filter((c) => c.kind === 'done') : out;
  }

  private stop() {
    if (this.runningSince !== null) this.movingMs += this.now() - this.runningSince;
    this.runningSince = null;
    this.status = 'completed';
    this.endedAt = this.now();
  }

  start(): Cue[] {
    if (this.status !== 'ready') return [];
    this.startedAt = this.now();
    this.runningSince = this.startedAt;
    this.status = 'running';
    return this.dispatch({ type: 'start' });
  }

  pause(): void {
    if (this.status !== 'running') return;
    this.tick();
    this.movingMs += this.now() - this.runningSince!;
    this.runningSince = null;
    this.status = 'paused';
    this.track = breakTrack(this.track);
    this.dispatch({ type: 'pause' });
  }

  resume(): void {
    if (this.status !== 'paused') return;
    this.runningSince = this.now();
    this.status = 'running';
    this.dispatch({ type: 'resume' });
  }

  fix(f: GeoFix): void {
    this.lastFix = f;
    this.track = addFix(this.track, f, this.status === 'running');
  }

  /** Call a few times a second while running. */
  tick(): Cue[] {
    if (this.status !== 'running') return [];
    const t = this.elapsedSeconds();
    const d = this.distanceMeters();
    const last = this.samples[this.samples.length - 1]!;
    if (t - last.elapsedSeconds >= SAMPLE_EVERY_S || d - last.distanceMeters >= 25) this.samples.push({ elapsedSeconds: t, distanceMeters: d });
    const cues = this.dispatch({ type: 'sample', sample: { elapsedSeconds: t, distanceMeters: d } });
    if (this.status !== 'running') return cues;
    return [...cues, ...this.splitCues(d), ...this.remainingCue(), ...this.paceCue()];
  }

  private splitCues(d: number): Cue[] {
    const size = this.unit === 'km' ? METERS_PER_KM : METERS_PER_MILE;
    if (Math.floor(d / size) <= this.splitsSaid) return [];
    this.splitsSaid = Math.floor(d / size);
    const splits = computeSplits([...this.samples, { elapsedSeconds: this.elapsedSeconds(), distanceMeters: d }], this.unit).filter((s) => s.distanceM >= size - 1);
    const s = splits[this.splitsSaid - 1];
    return s ? [{ kind: 'split', text: splitCue(s.index, this.unit, s.movingSeconds) }] : [];
  }

  private remainingCue(): Cue[] {
    const step = this.current;
    if (!step || this.saidRemaining || step.phase === 'recovery') return [];
    const goal = step.step.goal;
    const r = this.remaining();
    if (goal.type === 'time' && goal.seconds >= 90 && r?.seconds !== undefined && r.seconds <= 30) {
      this.saidRemaining = true;
      return [{ kind: 'remaining', text: '30 seconds left.' }];
    }
    if (goal.type === 'distance' && (goalMeters(goal) ?? 0) >= 400 && r?.meters !== undefined && r.meters <= 100) {
      this.saidRemaining = true;
      return [{ kind: 'remaining', text: '100 meters left.' }];
    }
    return [];
  }

  private paceCue(): Cue[] {
    const step = this.current;
    if (!step || step.phase === 'recovery') return [];
    const se = this.stepElapsed();
    if (se < PACE_GRACE_S || se - this.lastPaceCue < PACE_REPEAT_S) return [];
    const status = this.paceState();
    const text = status ? paceFeedback(status) : null;
    if (!text) return [];
    this.lastPaceCue = se;
    return [{ kind: 'pace', text }];
  }

  /** Lap button: ends the current step now (open steps) or skips it. */
  advance(): Cue[] {
    if (this.status !== 'running' && this.status !== 'paused') return [];
    const goal = this.current?.step.goal;
    return this.dispatch({ type: 'advance', skipped: goal?.type !== 'open' });
  }

  /** Ends the run early: the current step ends here, the rest are marked skipped. */
  finish(): Cue[] {
    if (this.status === 'ready' || this.status === 'completed') return [];
    if (this.status === 'running') this.tick();
    const cues = this.dispatch({ type: 'finish' });
    if (this.endedAt === null) this.stop();
    return cues.length ? cues : [{ kind: 'done', text: 'Run saved.' }];
  }

  summary(): RunSummary {
    const end = this.endedAt ?? this.now();
    const all = [...this.samples, { elapsedSeconds: this.elapsedSeconds(), distanceMeters: this.distanceMeters() }];
    const points = thinPoints(this.track.points, 1500);
    return {
      startedAt: new Date(this.startedAt ?? end).toISOString(),
      endedAt: new Date(end).toISOString(),
      movingSeconds: Math.round(this.elapsedSeconds()),
      distanceM: Math.round(this.distanceMeters()),
      splits: [...computeSplits(all, 'km'), ...computeSplits(all, 'mi')],
      routePolyline: points.length >= 2 ? encodePolyline(points) : null,
      stepResults: this.session.results,
    };
  }
}
