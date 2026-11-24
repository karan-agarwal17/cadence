import { diffDays, isoWeekday } from '../dates.ts';
import { parseIcs } from '../ics/parse-ics.ts';
import type { IcsDetails, ImportDraft, ImportedWorkout, ImportIssue, MatchCandidate, WorkoutMatch } from '../schema/import.ts';
import type { WorkoutStructure } from '../schema/workout.ts';
import { toMeters } from '../units.ts';
import { ICS_PARSER_VERSION, parseRunnaEvent, type RunnaIcsWorkout } from './ics-workout-parser.ts';

/**
 * Combines the two Runna sources:
 *   PDF overview  -> the schedule: every date, rest day, title and distance.
 *   Calendar feed -> the detail: steps, paces, repetitions and recoveries.
 *
 * Each PDF workout is matched to at most one calendar event, and every match
 * records why it was made. Nothing is merged on a weak signal: anything
 * uncertain is marked `probable` (shown for checking) or `ambiguous`
 * (blocks saving until the user chooses).
 */

export interface ParsedCalendar {
  workouts: RunnaIcsWorkout[];
  issues: ImportIssue[];
}

/** Parses a Runna .ics file. Non-workout events are kept and reported like any other. */
export function parseRunnaCalendar(text: string): ParsedCalendar {
  const { events } = parseIcs(text);
  const workouts = events.map(parseRunnaEvent);
  const issues = workouts.flatMap((w) => w.issues);
  if (events.length === 0) issues.push({ severity: 'error', code: 'ics.empty', message: 'The calendar contains no events.' });
  return { workouts, issues };
}

export function toDetails(w: RunnaIcsWorkout): IcsDetails {
  return {
    uid: w.uid,
    date: w.date,
    rawSummary: w.rawSummary,
    title: w.title,
    rawDescription: w.rawDescription,
    rawEvent: w.rawEvent,
    header: w.header,
    estimatedDurationSeconds: w.estimatedDurationSeconds,
    instructions: w.instructions,
    unparsed: w.unparsed,
    parserVersion: ICS_PARSER_VERSION,
  };
}

/** Lower-case words only, without a leading distance ("4.5mi Easy Run" -> "easy run"). */
export function normalizeTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/^\s*\d+(?:\.\d+)?\s*(?:mi|km|m)\s+/, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function sameDistance(w: ImportedWorkout, e: RunnaIcsWorkout): boolean | null {
  const d = e.header?.distance;
  if (!w.distance || !d) return null;
  // Compare as printed when units agree; otherwise within 1% after conversion.
  if (d.unit === w.distance.unit) return Math.abs(d.value - w.distance.value) < 0.005;
  return Math.abs(toMeters(d.value, d.unit) - w.distance.meters) / w.distance.meters < 0.01;
}

function sameTitle(w: ImportedWorkout, e: RunnaIcsWorkout): boolean {
  const t = normalizeTitle(e.title);
  return t.length > 0 && (t === normalizeTitle(w.title) || t === normalizeTitle(w.rawTitle));
}

function goalOnly(w: ImportedWorkout): WorkoutStructure | null {
  return w.distance
    ? { kind: 'goal', activity: 'running', location: 'outdoor', goal: { type: 'distance', value: w.distance.value, unit: w.distance.unit } }
    : null;
}

function describe(e: RunnaIcsWorkout): string {
  const d = e.header?.distance;
  return `"${e.title}"${d ? ` (${d.value}${d.unit})` : ''} on ${e.date}`;
}

function attach(w: ImportedWorkout, e: RunnaIcsWorkout, match: WorkoutMatch, issues: ImportIssue[]): ImportedWorkout {
  const where = `Week ${w.weekNumber}, ${w.date}`;
  if (e.header?.type && w.type && e.header.type !== w.type) {
    issues.push({
      severity: 'warning',
      code: 'merge.type-differs',
      message: `${where}: the PDF colour says ${w.type.replace('_', ' ')} but the calendar says "${e.header.label}". The PDF type was kept.`,
      workoutKey: w.key,
      weekNumber: w.weekNumber,
    });
  }
  const dist = sameDistance(w, e);
  if (dist === false) {
    issues.push({
      severity: 'warning',
      code: 'merge.distance-differs',
      message: `${where}: the PDF says ${w.distance!.value}${w.distance!.unit} but the calendar says ${e.header!.distance!.value}${e.header!.distance!.unit}.`,
      workoutKey: w.key,
      weekNumber: w.weekNumber,
    });
  }
  for (const i of e.issues) issues.push({ ...i, workoutKey: w.key, weekNumber: w.weekNumber });
  return {
    ...w,
    details: toDetails(e),
    match,
    structure: e.structure ?? w.structure,
    structureOrigin: e.structure ? 'runna-ics' : w.structureOrigin,
  };
}

/** Undoes a previous merge so a newer calendar file can be applied cleanly. */
export function removeCalendar(draft: ImportDraft): ImportDraft {
  return {
    ...draft,
    workouts: draft.workouts
      .filter((w) => w.match?.status !== 'ics-only')
      .map((w) =>
        w.structureOrigin === 'user'
          ? { ...w, details: null, match: null }
          : { ...w, details: null, match: null, structure: goalOnly(w), structureOrigin: 'runna-pdf' as const },
      ),
    issues: draft.issues.filter((i) => !i.code.startsWith('merge.') && !i.code.startsWith('ics.')),
    calendar: null,
  };
}

export interface MergeOptions {
  label: string;
  importedAt?: string;
  /** How far a date may differ for a unique title+distance match to be offered as probable. */
  dateToleranceDays?: number;
}

export function mergeCalendar(input: ImportDraft, calendar: ParsedCalendar, options: MergeOptions): ImportDraft {
  const draft = removeCalendar(input);
  const tolerance = options.dateToleranceDays ?? 3;
  const issues: ImportIssue[] = [];
  const start = draft.plan.startDate;
  const end = draft.plan.endDate;

  const inRange = (e: RunnaIcsWorkout) => !!e.date && !!start && !!end && e.date >= start && e.date <= end;
  const events = calendar.workouts.filter((e) => e.date);
  const relevant = events.filter(inRange);
  const outside = calendar.workouts.filter((e) => !inRange(e));
  const claimed = new Set<RunnaIcsWorkout>();
  const result = new Map<string, ImportedWorkout>();

  // Stable identifiers: a workout already linked to a UID (from an earlier merge) keeps it.
  for (const w of input.workouts) {
    const uid = w.details?.uid;
    if (!uid || w.match?.status === 'ics-only') continue;
    const e = relevant.find((x) => x.uid === uid && !claimed.has(x));
    if (e) {
      claimed.add(e);
      const base = draft.workouts.find((x) => x.key === w.key)!;
      result.set(w.key, attach(base, e, { status: 'matched', reasons: ['same calendar UID as before'], candidates: [] }, issues));
    }
  }

  const pending = () => draft.workouts.filter((w) => w.date && !result.has(w.key));

  // Pass 1: same date, title and distance.
  for (const w of pending()) {
    const strong = relevant.filter((e) => !claimed.has(e) && e.date === w.date && sameTitle(w, e) && sameDistance(w, e) !== false);
    if (strong.length === 1) {
      claimed.add(strong[0]!);
      const reasons = ['same date', 'same title', sameDistance(w, strong[0]!) ? 'same distance' : 'distance not stated in both'];
      result.set(w.key, attach(w, strong[0]!, { status: 'matched', reasons, candidates: [] }, issues));
    } else if (strong.length > 1) {
      result.set(w.key, {
        ...w,
        match: {
          status: 'ambiguous',
          reasons: [`${strong.length} calendar events on ${w.date} have the same title and distance`],
          candidates: strong.map((e) => ({ details: toDetails(e), structure: e.structure })),
        },
      });
      strong.forEach((e) => claimed.add(e));
    }
  }

  // Pass 2: same date, and either title or distance agrees.
  for (const w of pending()) {
    const sameDay = relevant.filter((e) => !claimed.has(e) && e.date === w.date);
    const partial = sameDay.filter((e) => sameTitle(w, e) || sameDistance(w, e) === true);
    if (partial.length === 1) {
      const e = partial[0]!;
      claimed.add(e);
      const reasons = ['same date', sameTitle(w, e) ? 'same title' : `title differs (PDF "${w.title}", calendar "${e.title}")`, sameDistance(w, e) ? 'same distance' : 'distance differs or missing'];
      result.set(w.key, attach(w, e, { status: 'probable', reasons, candidates: [] }, issues));
    } else if (partial.length > 1 || sameDay.length > 1) {
      const options = partial.length > 1 ? partial : sameDay;
      result.set(w.key, {
        ...w,
        match: {
          status: 'ambiguous',
          reasons: [`${options.length} calendar events on ${w.date} could be this workout`],
          candidates: options.map((e) => ({ details: toDetails(e), structure: e.structure })),
        },
      });
    }
  }

  // Pass 3: same title and distance within a few days (moved in Runna).
  for (const w of pending()) {
    const near = relevant.filter(
      (e) => !claimed.has(e) && Math.abs(diffDays(w.date!, e.date!)) <= tolerance && sameTitle(w, e) && sameDistance(w, e) === true,
    );
    if (near.length === 1) {
      const e = near[0]!;
      claimed.add(e);
      const days = diffDays(w.date!, e.date!);
      result.set(
        w.key,
        attach(w, e, { status: 'probable', reasons: ['same title', 'same distance', `date differs by ${days > 0 ? '+' : ''}${days} day${Math.abs(days) === 1 ? '' : 's'} (PDF ${w.date}, calendar ${e.date})`], candidates: [] }, issues),
      );
    } else if (near.length > 1) {
      result.set(w.key, {
        ...w,
        match: { status: 'ambiguous', reasons: [`${near.length} nearby calendar events match "${w.title}"`], candidates: near.map((e) => ({ details: toDetails(e), structure: e.structure })) },
      });
    }
  }

  const workouts: ImportedWorkout[] = draft.workouts.map((w) => {
    const r = result.get(w.key);
    if (r) {
      if (r.match?.status === 'ambiguous') {
        issues.push({ severity: 'error', code: 'merge.ambiguous', message: `Week ${w.weekNumber}, ${w.date}: ${r.match.reasons[0]}. Choose the right one.`, workoutKey: w.key, weekNumber: w.weekNumber });
      }
      return r;
    }
    return { ...w, match: { status: 'pdf-only', reasons: ['no calendar event matched'], candidates: [] } };
  });

  // Calendar events inside the plan's dates that the PDF doesn't show.
  let extra = 0;
  for (const e of relevant) {
    if (claimed.has(e)) continue;
    extra++;
    const offset = diffDays(start!, e.date!);
    const weekNumber = Math.floor(offset / 7) + 1;
    const key = `ics-${e.uid ?? `${e.date}-${extra}`}`;
    const d = e.header?.distance ?? null;
    workouts.push({
      key,
      weekNumber,
      dayOfWeek: isoWeekday(e.date!),
      date: e.date,
      type: e.header?.type ?? null,
      rawTitle: e.rawSummary,
      title: e.title,
      distance: d ? { value: d.value, unit: d.unit, meters: toMeters(d.value, d.unit) } : null,
      printedDate: null,
      structure: e.structure,
      structureOrigin: 'runna-ics',
      source: { page: 1, bbox: [0, 0, 0, 0], lines: [], color: null },
      details: toDetails(e),
      match: { status: 'ics-only', reasons: ['in the calendar feed but not on the PDF'], candidates: [] },
    });
    issues.push({
      severity: 'warning',
      code: 'merge.ics-only',
      message: `${e.date}: "${e.title}" is in the calendar but not on the PDF. Keep it or remove it.`,
      workoutKey: key,
      weekNumber,
    });
    for (const i of e.issues) issues.push({ ...i, workoutKey: key, weekNumber });
  }
  workouts.sort((a, b) => (a.date ?? '').localeCompare(b.date ?? '') || a.dayOfWeek - b.dayOfWeek);

  const dates = events.map((e) => e.date!).sort();
  return {
    ...draft,
    workouts,
    issues: [...draft.issues, ...issues],
    calendar: {
      label: options.label,
      importedAt: options.importedAt ?? new Date().toISOString(),
      eventCount: calendar.workouts.length,
      eventsInPlanRange: relevant.length,
      eventsOutsideRange: outside.map((e) => ({ date: e.date, title: e.title })),
      firstDate: dates[0] ?? null,
      lastDate: dates[dates.length - 1] ?? null,
      issues: calendar.issues.filter((i) => i.code === 'ics.empty'),
    },
  };
}

/** Resolves an ambiguous match: pick a candidate, or keep the PDF summary only. */
export function resolveMatch(draft: ImportDraft, key: string, candidateIndex: number | null): ImportDraft {
  return {
    ...draft,
    issues: draft.issues.filter((i) => !(i.workoutKey === key && i.code === 'merge.ambiguous')),
    workouts: draft.workouts.map((w) => {
      if (w.key !== key || !w.match) return w;
      if (candidateIndex === null) {
        return { ...w, details: null, structure: goalOnly(w), structureOrigin: 'runna-pdf', match: { status: 'user-resolved', reasons: ['kept the PDF summary only'], candidates: [] } };
      }
      const c: MatchCandidate | undefined = w.match.candidates[candidateIndex];
      if (!c) return w;
      return {
        ...w,
        details: c.details,
        structure: c.structure ?? w.structure,
        structureOrigin: c.structure ? 'runna-ics' : w.structureOrigin,
        match: { status: 'user-resolved', reasons: [`chosen by you: "${c.details.title}" (${c.details.uid ?? 'no UID'})`], candidates: [] },
      };
    }),
  };
}

export interface CalendarCoverage {
  matched: number;
  probable: number;
  ambiguous: number;
  pdfOnly: number;
  icsOnly: number;
  /** PDF weeks where no workout received calendar details. */
  weeksWithoutDetails: number[];
  /** Workouts whose steps came from the calendar. */
  withSteps: number;
}

export function calendarCoverage(draft: ImportDraft): CalendarCoverage {
  const by = (s: string) => draft.workouts.filter((w) => w.match?.status === s).length;
  const weeks = new Set(draft.weeks.map((w) => w.number));
  for (const w of draft.workouts) if (w.details) weeks.delete(w.weekNumber);
  for (const wk of draft.weeks) if (!draft.workouts.some((w) => w.weekNumber === wk.number)) weeks.delete(wk.number);
  return {
    matched: by('matched') + by('user-resolved'),
    probable: by('probable'),
    ambiguous: by('ambiguous'),
    pdfOnly: by('pdf-only'),
    icsOnly: by('ics-only'),
    weeksWithoutDetails: [...weeks].sort((a, b) => a - b),
    withSteps: draft.workouts.filter((w) => w.structureOrigin !== 'runna-pdf' && w.structure?.kind === 'custom').length,
  };
}
