/**
 * Parser for the workout descriptions in Runna's private calendar feed.
 *
 * Format knowledge (step phrasing, repeat-block markers, header and footer
 * lines) comes from aidan-pf/runna-intervals (MIT); see THIRD_PARTY_NOTICES.md.
 * That tool feeds Intervals.icu and fills gaps with defaults. This parser is
 * stricter:
 *
 *   - Nothing is invented. No default easy pace, no walking pace for rests, no
 *     copying warm-up pace onto the cool-down.
 *   - Nothing is dropped. Pace ranges, "no faster than" limits and notes such as
 *     "(your target Half Marathon pace)" are kept. Every line is classified;
 *     lines that aren't understood are kept and reported.
 *   - Units stay as written (0.12mi stays 0.12mi, 6:45/mi stays 405 s/mi).
 */

import type { ImportIssue } from '../schema/import.ts';
import type { Goal, IntervalBlock, PaceAlert, Step, WorkoutStructure, WorkoutType } from '../schema/workout.ts';
import { icsDate, icsText, type IcsEvent } from '../ics/parse-ics.ts';
import { toMeters, type DistanceUnit } from '../units.ts';

export const ICS_PARSER_VERSION = 1;

export type LineKind = 'header' | 'footer' | 'step' | 'block-start' | 'block-delimiter' | 'instruction' | 'unparsed';

export interface ClassifiedLine {
  text: string;
  kind: LineKind;
}

export interface RunnaIcsWorkout {
  uid: string | null;
  date: string | null;
  /** SUMMARY as written, e.g. "🏃 Threshold Intervals • 5mi". */
  rawSummary: string;
  /** SUMMARY without the leading emoji and trailing distance. */
  title: string;
  /** DESCRIPTION exactly as written (unescaped). */
  rawDescription: string;
  /** The whole VEVENT, unfolded. */
  rawEvent: string;
  header: {
    label: string;
    type: WorkoutType | null;
    distance: { value: number; unit: DistanceUnit } | null;
    durationText: string | null;
    durationRange: { minSeconds: number; maxSeconds: number } | null;
  } | null;
  /** X-WORKOUT-ESTIMATED-DURATION, seconds. */
  estimatedDurationSeconds: number | null;
  structure: WorkoutStructure | null;
  /** Sum of distance goals across the structure (repeats expanded), meters. */
  stepDistanceMeters: number | null;
  lines: ClassifiedLine[];
  instructions: string[];
  unparsed: string[];
  issues: ImportIssue[];
}

// ---------------------------------------------------------------------------
// Line patterns
// ---------------------------------------------------------------------------

const NUM = String.raw`(\d+(?:\.\d+)?)`;
const PACE = String.raw`(\d{1,2}:\d{2})\s*\/\s*(mi|km)`;
const TIME_UNIT = String.raw`(s|secs?|seconds?|mins?|minutes?)`;

const HEADER_RE = new RegExp(String.raw`^(.+?)\s*•\s*${NUM}\s*(mi|km)\s*•\s*(.+)$`, 'i');
const FOOTER_RE = /^📲|view in the runna app/i;
const REPS_OF_RE = /^(\d+)\s+reps?\s+of:?$/i;
const REPEAT_NX_RE = /^repeat\s+the\s+following\s+(\d+)\s*x:?$/i;
const DELIMITER_RE = /^-{3,}$/;
const BULLET_RE = /^\s*(?:•|-(?!-)|\*|·)\s*/;

const RECOVERY_KIND = String.raw`(walking|walk|jogging|jog|easy\s+jog|standing|stand)?`;
const TRAILING_REST_RE = new RegExp(String.raw`,\s*${NUM}\s*${TIME_UNIT}\s+${RECOVERY_KIND}\s*(rest|recovery)\s*$`, 'i');
const TIME_REST_RE = new RegExp(String.raw`^${NUM}\s*${TIME_UNIT}\s+${RECOVERY_KIND}\s*(rest|recovery)\.?$`, 'i');
const DISTANCE_LEAD_RE = new RegExp(String.raw`^${NUM}\s*(mi|km|m)\b\s*(.*)$`, 'i');
const TIME_LEAD_RE = new RegExp(String.raw`^${NUM}\s*${TIME_UNIT}\b\s*(.*)$`, 'i');

const AT_PACE_RE = new RegExp(String.raw`(?:\bat|@)\s+${PACE}`, 'i');
const RANGE_RE = new RegExp(String.raw`\(\s*(\d{1,2}:\d{2})\s*[-–]\s*${PACE}\s*\)`, 'i');
const NO_FASTER_RE = new RegExp(String.raw`no\s+faster\s+than\s+${PACE}`, 'i');
const NO_SLOWER_RE = new RegExp(String.raw`no\s+slower\s+than\s+${PACE}`, 'i');
const CONVERSATIONAL_RE = /(?:at\s+)?(?:a\s+)?conversational\s+pace/i;
const WARMUP_RE = /\bwarm[\s-]?up\b/i;
const COOLDOWN_RE = /\bcool[\s-]?down\b/i;

const TYPE_LABELS: Record<string, WorkoutType> = {
  'easy run': 'easy',
  easy: 'easy',
  'recovery run': 'recovery',
  recovery: 'recovery',
  intervals: 'intervals',
  interval: 'intervals',
  tempo: 'tempo',
  hills: 'hills',
  'hill repeats': 'hills',
  'long run': 'long_run',
  'time trial': 'time_trial',
  race: 'race',
};

export function paceToSeconds(text: string): number {
  const [m, s] = text.split(':').map(Number) as [number, number];
  return m * 60 + s;
}

function timeToSeconds(value: number, unit: string): number {
  return /^m/i.test(unit) ? Math.round(value * 60) : Math.round(value);
}

function recoveryKind(text: string | undefined): Step['recovery'] {
  if (!text) return 'unspecified';
  const t = text.toLowerCase();
  if (t.startsWith('walk')) return 'walk';
  if (t.includes('jog')) return 'jog';
  if (t.startsWith('stand')) return 'stand';
  return 'unspecified';
}

/** "50m - 55m", "1h0m - 1h5m", "45m" -> seconds. */
export function parseDurationRange(text: string): { minSeconds: number; maxSeconds: number } | null {
  const one = (t: string): number | null => {
    const m = /^\s*(?:(\d+)\s*h)?\s*(?:(\d+)\s*m(?:in)?)?\s*$/i.exec(t);
    if (!m || (!m[1] && !m[2])) return null;
    return Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60;
  };
  const parts = text.split(/\s*[-–]\s*/);
  if (parts.length === 1) {
    const v = one(parts[0]!);
    return v === null ? null : { minSeconds: v, maxSeconds: v };
  }
  if (parts.length === 2) {
    const a = one(parts[0]!);
    const b = one(parts[1]!);
    return a === null || b === null ? null : { minSeconds: a, maxSeconds: b };
  }
  return null;
}

export function cleanSummary(summary: string): string {
  return summary
    .replace(/^[\p{Extended_Pictographic}\p{Emoji_Presentation}️‍\s]+/u, '')
    .replace(/\s*•\s*\d+(?:\.\d+)?\s*(?:mi|km)\s*$/i, '')
    .trim();
}

interface ParsedLine {
  steps: { purpose: 'work' | 'recovery'; step: Step; warmup: boolean; cooldown: boolean }[];
}

/** Removes the parts of `rest` that were understood and returns what is left as a note. */
function leftover(rest: string, consumed: RegExp[]): string | undefined {
  let s = rest;
  for (const re of consumed) s = s.replace(re, ' ');
  s = s
    .replace(/\(\s*\)/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\s+([.,;!?])/g, '$1')
    .replace(/^[\s,.;:-]+|[\s,;:-]+$/g, '')
    .trim();
  return s.length > 0 ? s : undefined;
}

/**
 * Parses one step line. Returns null if the line is not a step. A step with
 * a trailing ", 90s walking rest" yields two steps.
 */
export function parseStepLine(original: string): ParsedLine | null {
  const line = original.replace(BULLET_RE, '').replace(/\s+/g, ' ').trim();
  if (!line) return null;

  const restOnly = TIME_REST_RE.exec(line);
  if (restOnly) {
    return {
      steps: [
        {
          purpose: 'recovery',
          warmup: false,
          cooldown: false,
          step: {
            goal: { type: 'time', seconds: timeToSeconds(Number(restOnly[1]), restOnly[2]!) },
            recovery: recoveryKind(restOnly[3]),
            displayName: 'Rest',
            source: { origin: 'runna-ics', text: original.trim() },
          },
        },
      ],
    };
  }

  let body = line;
  let trailingRest: Step | null = null;
  const tr = TRAILING_REST_RE.exec(body);
  if (tr) {
    trailingRest = {
      goal: { type: 'time', seconds: timeToSeconds(Number(tr[1]), tr[2]!) },
      recovery: recoveryKind(tr[3]),
      displayName: 'Rest',
      source: { origin: 'runna-ics', text: original.trim() },
    };
    body = body.slice(0, tr.index).trim();
  }

  let goal: Goal;
  let rest: string;
  const dist = DISTANCE_LEAD_RE.exec(body);
  const time = dist ? null : TIME_LEAD_RE.exec(body);
  if (dist) {
    goal = { type: 'distance', value: Number(dist[1]), unit: dist[2]!.toLowerCase() as DistanceUnit };
    rest = dist[3] ?? '';
  } else if (time) {
    goal = { type: 'time', seconds: timeToSeconds(Number(time[1]), time[2]!) };
    rest = time[3] ?? '';
  } else {
    return null;
  }

  // A step needs a stated quantity plus some instruction. Effort-only wording
  // ("uphill at a hard effort") is kept verbatim as the step's note.
  const recoveryMatch = /^(walking|walk|jogging|jog|easy jog|standing)?\s*(rest|recovery)\b/i.exec(rest);
  const at = AT_PACE_RE.exec(rest);
  const range = RANGE_RE.exec(rest);
  const noFaster = NO_FASTER_RE.exec(rest);
  const noSlower = NO_SLOWER_RE.exec(rest);
  const conversational = CONVERSATIONAL_RE.exec(rest);
  const warmup = WARMUP_RE.test(rest);
  const cooldown = COOLDOWN_RE.test(rest);
  if (!/\p{L}{2,}/u.test(rest)) return null;

  let alert: PaceAlert | undefined;
  const unitOf = (u: string) => u.toLowerCase() as 'mi' | 'km';
  if (at || range || noFaster || noSlower) {
    const units = new Set([at?.[2], range?.[3], noFaster?.[2], noSlower?.[2]].filter(Boolean).map((u) => u!.toLowerCase()));
    if (units.size > 1) return null; // mixed pace units on one line: leave unparsed rather than guess
    const unit = unitOf([...units][0]!);
    alert = { type: 'pace', unit };
    if (at) alert.target = paceToSeconds(at[1]!);
    if (range) {
      const a = paceToSeconds(range[1]!);
      const b = paceToSeconds(range[2]!);
      alert.fastest = Math.min(a, b);
      alert.slowest = Math.max(a, b);
    }
    if (noFaster) alert.fastest = paceToSeconds(noFaster[1]!);
    if (noSlower) alert.slowest = paceToSeconds(noSlower[1]!);
  }

  const consumed: RegExp[] = [AT_PACE_RE, RANGE_RE, new RegExp(String.raw`\(?\s*${NO_FASTER_RE.source}\s*\)?`, 'i'), new RegExp(String.raw`\(?\s*${NO_SLOWER_RE.source}\s*\)?`, 'i'), CONVERSATIONAL_RE, WARMUP_RE, COOLDOWN_RE];
  const isRecovery = !!recoveryMatch && !at;
  if (isRecovery) consumed.push(/^(walking|walk|jogging|jog|easy jog|standing)?\s*(rest|recovery)\b/i);
  const notes = leftover(rest, consumed);

  const step: Step = {
    goal,
    ...(alert ? { alert } : {}),
    displayName: warmup ? 'Warm up' : cooldown ? 'Cool down' : isRecovery ? 'Rest' : undefined,
    ...(conversational ? { effort: 'Conversational pace' } : {}),
    ...(isRecovery ? { recovery: recoveryKind(recoveryMatch![1]) } : {}),
    ...(notes ? { notes } : {}),
    source: { origin: 'runna-ics', text: original.trim() },
  };
  if (step.displayName === undefined) delete step.displayName;

  const steps: ParsedLine['steps'] = [{ purpose: isRecovery ? 'recovery' : 'work', step, warmup, cooldown }];
  if (trailingRest) steps.push({ purpose: 'recovery', step: trailingRest, warmup: false, cooldown: false });
  return { steps };
}

// ---------------------------------------------------------------------------
// Description -> structure
// ---------------------------------------------------------------------------

type Item =
  | { kind: 'step'; purpose: 'work' | 'recovery'; step: Step; warmup: boolean; cooldown: boolean }
  | { kind: 'block'; iterations: number; steps: { purpose: 'work' | 'recovery'; step: Step }[]; text: string };

export function parseDescription(description: string): {
  header: RunnaIcsWorkout['header'];
  items: Item[];
  lines: ClassifiedLine[];
  instructions: string[];
  unparsed: string[];
} {
  const lines: ClassifiedLine[] = [];
  const items: Item[] = [];
  const instructions: string[] = [];
  const unparsed: string[] = [];
  let header: RunnaIcsWorkout['header'] = null;

  const paragraphs = description
    .replace(/\r\n?/g, '\n')
    .split(/\n\s*\n/)
    .map((p) => p.split('\n').map((l) => l.trim()).filter((l) => l.length > 0))
    .filter((p) => p.length > 0);

  const addStepLine = (text: string, target: Item[] | null) => {
    const parsed = parseStepLine(text);
    if (parsed) {
      lines.push({ text, kind: 'step' });
      for (const s of parsed.steps) {
        if (target) target.push({ kind: 'step', ...s });
      }
      return parsed;
    }
    // Prose without a leading quantity is an instruction; a line that starts
    // with a quantity but couldn't be read is reported as unparsed.
    if (/^\s*(?:•\s*)?\d/.test(text)) {
      lines.push({ text, kind: 'unparsed' });
      unparsed.push(text);
    } else {
      lines.push({ text, kind: 'instruction' });
      instructions.push(text);
    }
    return null;
  };

  paragraphs.forEach((para, pi) => {
    let i = 0;
    while (i < para.length) {
      const line = para[i]!;

      if (pi === 0 && i === 0 && !header) {
        const h = HEADER_RE.exec(line);
        if (h) {
          const label = h[1]!.trim();
          header = {
            label,
            type: TYPE_LABELS[label.toLowerCase()] ?? null,
            distance: { value: Number(h[2]), unit: h[3]!.toLowerCase() as DistanceUnit },
            durationText: h[4]!.trim(),
            durationRange: parseDurationRange(h[4]!),
          };
          lines.push({ text: line, kind: 'header' });
          i++;
          continue;
        }
      }

      if (FOOTER_RE.test(line)) {
        lines.push({ text: line, kind: 'footer' });
        i++;
        continue;
      }

      const repsOf = REPS_OF_RE.exec(line);
      const repeatNx = REPEAT_NX_RE.exec(line);
      if (repsOf || repeatNx) {
        lines.push({ text: line, kind: 'block-start' });
        const iterations = Number((repsOf ?? repeatNx)![1]);
        const blockSteps: Item[] = [];
        i++;
        if (repeatNx && para[i] && DELIMITER_RE.test(para[i]!)) {
          // "Repeat the following Nx:" wraps its steps in ---- lines.
          lines.push({ text: para[i]!, kind: 'block-delimiter' });
          i++;
          while (i < para.length && !DELIMITER_RE.test(para[i]!)) {
            addStepLine(para[i]!, blockSteps);
            i++;
          }
          if (i < para.length) {
            lines.push({ text: para[i]!, kind: 'block-delimiter' });
            i++;
          }
        } else {
          // "N reps of:" owns the rest of the paragraph.
          while (i < para.length) {
            addStepLine(para[i]!, blockSteps);
            i++;
          }
        }
        const steps = blockSteps.filter((s): s is Extract<Item, { kind: 'step' }> => s.kind === 'step').map((s) => ({ purpose: s.purpose, step: s.step }));
        if (steps.length > 0) items.push({ kind: 'block', iterations, steps, text: line });
        else {
          unparsed.push(line);
          lines[lines.length - 1] = { text: line, kind: 'unparsed' };
        }
        continue;
      }

      if (DELIMITER_RE.test(line)) {
        lines.push({ text: line, kind: 'unparsed' });
        unparsed.push(line);
        i++;
        continue;
      }

      addStepLine(line, items);
      i++;
    }
  });

  return { header, items, lines, instructions, unparsed };
}

/** Maps parsed items onto WorkoutKit's warmup / blocks / cooldown shape. */
export function itemsToStructure(items: Item[], displayName: string): WorkoutStructure | null {
  if (items.length === 0) return null;
  const rest = [...items];
  let warmup: Step | undefined;
  let cooldown: Step | undefined;
  const first = rest[0]!;
  if (first.kind === 'step' && first.warmup && first.purpose === 'work') {
    warmup = first.step;
    rest.shift();
  }
  const last = rest[rest.length - 1];
  if (last && last.kind === 'step' && last.cooldown && last.purpose === 'work') {
    cooldown = last.step;
    rest.pop();
  }
  const blocks: IntervalBlock[] = [];
  let run: IntervalBlock | null = null;
  for (const item of rest) {
    if (item.kind === 'block') {
      run = null;
      blocks.push({ iterations: item.iterations, steps: item.steps });
    } else {
      if (!run) {
        run = { iterations: 1, steps: [] };
        blocks.push(run);
      }
      run.steps.push({ purpose: item.purpose, step: item.step });
    }
  }
  return {
    kind: 'custom',
    activity: 'running',
    location: 'outdoor',
    displayName: displayName.slice(0, 80),
    ...(warmup ? { warmup } : {}),
    blocks,
    ...(cooldown ? { cooldown } : {}),
  };
}

function structureDistance(structure: WorkoutStructure | null): number | null {
  if (!structure || structure.kind !== 'custom') return null;
  const m = (s: Step | undefined) => (s && s.goal.type === 'distance' ? toMeters(s.goal.value, s.goal.unit) : 0);
  let total = m(structure.warmup) + m(structure.cooldown);
  for (const b of structure.blocks) total += b.iterations * b.steps.reduce((sum, s) => sum + m(s.step), 0);
  return total;
}

export function parseRunnaEvent(event: IcsEvent): RunnaIcsWorkout {
  const issues: ImportIssue[] = [];
  const uid = icsText(event.get('UID'))?.trim() || null;
  const date = icsDate(event.get('DTSTART'));
  const rawSummary = icsText(event.get('SUMMARY')) ?? '';
  const rawDescription = icsText(event.get('DESCRIPTION')) ?? '';
  const title = cleanSummary(rawSummary) || 'Untitled workout';
  const est = event.get('X-WORKOUT-ESTIMATED-DURATION')?.value.trim();
  const estimatedDurationSeconds = est && /^\d+$/.test(est) ? Number(est) : null;

  const parsed = parseDescription(rawDescription);
  const structure = itemsToStructure(parsed.items, title);
  const stepDistanceMeters = structureDistance(structure);

  const where = `${date ?? 'Undated'} "${title}"`;
  if (!date) issues.push({ severity: 'error', code: 'ics.no-date', message: `${where}: event has no date.` });
  if (!uid) issues.push({ severity: 'warning', code: 'ics.no-uid', message: `${where}: event has no UID.` });
  if (!structure) {
    issues.push({ severity: 'warning', code: 'ics.no-steps', message: `${where}: no workout steps could be read from the description.` });
  }
  for (const line of parsed.unparsed) {
    issues.push({ severity: 'warning', code: 'ics.unparsed-line', message: `${where}: line not understood and kept as text: "${line}"` });
  }
  if (parsed.header?.distance && stepDistanceMeters) {
    const stated = toMeters(parsed.header.distance.value, parsed.header.distance.unit);
    // Rests are time-based, so steps can legitimately sum to less than the total.
    if (stepDistanceMeters > stated * 1.05) {
      issues.push({
        severity: 'warning',
        code: 'ics.distance-exceeds-total',
        message: `${where}: steps add up to more than the stated ${parsed.header.distance.value}${parsed.header.distance.unit}.`,
      });
    }
  }

  return {
    uid,
    date,
    rawSummary,
    title,
    rawDescription,
    rawEvent: event.raw,
    header: parsed.header,
    estimatedDurationSeconds,
    structure,
    stepDistanceMeters,
    lines: parsed.lines,
    instructions: parsed.instructions,
    unparsed: parsed.unparsed,
    issues,
  };
}
