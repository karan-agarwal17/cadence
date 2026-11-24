import { addDays, isoWeekday, makeIsoDate, MONTHS, type IsoDate } from '../dates.ts';
import type { ColoredBar, DocumentData, PageData, TextRun } from '../pdf/primitives.ts';
import type { ImportDraft, ImportedWeek, ImportedWorkout, ImportIssue } from '../schema/import.ts';
import type { PlanGoal, WorkoutType } from '../schema/workout.ts';
import { parseDistanceToken, toMeters, type DistanceUnit } from '../units.ts';

/**
 * Deterministic parser for Runna's "Plan Overview" PDF export.
 *
 * Layout (A4 landscape, one row per week, Monday–Sunday columns):
 *   - Heading "<NAME>: YOUR <GOAL> PLAN", plus a legend of workout types.
 *   - Left column: "WEEK n" with the week's Monday date ("DEC 14TH", no year).
 *   - Each workout is a card with a coloured accent bar. The colour encodes
 *     the workout type. Inside: a distance line, a title, and on race cards a
 *     printed date (M/D/YY).
 *   - Days without a workout say "Rest".
 *
 * The export only summarises each workout (type, distance, title). It has no
 * warm-up, interval or pace detail, so this parser never produces structure
 * beyond a single distance goal.
 */

export const PARSER_ID = 'runna-plan-overview' as const;
export const PARSER_VERSION = 1;

/** Card colours checked against the legend of the sample exports. */
export const RUNNA_TYPE_COLORS: Record<string, WorkoutType> = {
  '#45ba28': 'easy',
  '#e58021': 'intervals',
  '#edc30d': 'tempo',
  '#2a5b2f': 'hills',
  '#562e87': 'long_run',
  '#b6333f': 'time_trial',
  '#931513': 'race',
};

const LEGEND_LABELS: Record<string, WorkoutType> = {
  'easy run': 'easy',
  intervals: 'intervals',
  tempo: 'tempo',
  hills: 'hills',
  'long run': 'long_run',
  'time trial': 'time_trial',
  race: 'race',
};

const DAY_HEADERS = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'];
const WEEK_RE = /^WEEK\s+(\d{1,3})$/;
const WEEK_DATE_RE = /^([A-Z]{3,4})\s+(\d{1,2})(?:ST|ND|RD|TH)?$/;
const HEADING_RE = /^(?:(.+?):\s*)?YOUR\s+(.+?)\s+PLAN$/i;
const PRINTED_DATE_RE = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/;

export class UnsupportedLayoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnsupportedLayoutError';
  }
}

interface Column {
  day: number; // 1..7
  center: number;
  left: number;
  right: number;
}

interface WeekRow {
  number: number;
  label: string;
  month: number | null;
  day: number | null;
  page: number;
  y: number; // baseline of "WEEK n"
}

interface RawCard {
  page: number;
  bar: ColoredBar;
  column: Column;
  week: WeekRow;
  lines: string[];
  bbox: [number, number, number, number];
}

export interface ParseOptions {
  fileName: string;
  sha256: string | null;
  /** Date used to settle a year when the PDF prints none. Defaults to today. */
  referenceDate?: Date;
}

const meaningful = (t: TextRun) => t.text.trim().length > 0;

function hexDistance(a: string, b: string): number {
  const pa = [1, 3, 5].map((i) => parseInt(a.slice(i, i + 2), 16));
  const pb = [1, 3, 5].map((i) => parseInt(b.slice(i, i + 2), 16));
  return Math.sqrt(pa.reduce((sum, v, i) => sum + (v - pb[i]!) ** 2, 0));
}

function classifyColor(color: string | null): { type: WorkoutType | null; exact: boolean } {
  if (!color) return { type: null, exact: false };
  const exact = RUNNA_TYPE_COLORS[color];
  if (exact) return { type: exact, exact: true };
  // Tolerate tiny colour drift between export versions, but never cross over to a
  // different type: the nearest colour must be close AND clearly closer than any other.
  const ranked = Object.entries(RUNNA_TYPE_COLORS)
    .map(([hex, type]) => ({ type, d: hexDistance(hex, color) }))
    .sort((a, b) => a.d - b.d);
  const [best, second] = ranked;
  if (best && best.d <= 12 && (!second || second.d - best.d >= 40)) return { type: best.type, exact: false };
  return { type: null, exact: false };
}

function findColumns(page: PageData): Column[] | null {
  const headers = DAY_HEADERS.map((name) => page.texts.find((t) => t.text.trim() === name));
  if (headers.some((h) => !h)) return null;
  const centers = headers.map((h) => h!.x + h!.width / 2);
  const spacing = (centers[6]! - centers[0]!) / 6;
  return centers.map((center, i) => ({
    day: i + 1,
    center,
    left: i === 0 ? center - spacing / 2 : (centers[i - 1]! + center) / 2,
    right: i === 6 ? center + spacing / 2 : (center + centers[i + 1]!) / 2,
  }));
}

function findWeeks(page: PageData): WeekRow[] {
  const rows: WeekRow[] = [];
  for (const t of page.texts) {
    const m = WEEK_RE.exec(t.text.trim());
    if (!m) continue;
    // The date label sits just below the week label, roughly centred on it.
    const label = page.texts.find(
      (d) => d !== t && d.y > t.y && d.y - t.y < 14 && Math.abs(d.x + d.width / 2 - (t.x + t.width / 2)) < 20 && meaningful(d),
    );
    const labelText = label?.text.trim() ?? '';
    const dm = WEEK_DATE_RE.exec(labelText);
    const month = dm ? (MONTHS[dm[1]!] ?? null) : null;
    rows.push({
      number: Number(m[1]),
      label: labelText,
      month,
      day: dm ? Number(dm[2]) : null,
      page: page.pageNumber,
      y: t.y,
    });
  }
  return rows.sort((a, b) => a.y - b.y);
}

function goalFromHeading(goalText: string): PlanGoal {
  const g = goalText.trim().toUpperCase().replace(/\s+/g, ' ');
  if (g === 'HALF MARATHON') return 'half_marathon';
  if (g === 'MARATHON') return 'marathon';
  if (g === '5K' || g === '5 K') return '5k';
  if (g === '10K' || g === '10 K') return '10k';
  return 'other';
}

function titleCase(s: string): string {
  return s.toLowerCase().replace(/(^|[\s-])(\p{L})/gu, (_, p: string, c: string) => p + c.toUpperCase());
}

/** Groups text runs into lines (same baseline) and returns them top to bottom. */
function toLines(runs: TextRun[]): string[] {
  const sorted = runs.filter(meaningful).sort((a, b) => a.y - b.y || a.x - b.x);
  const lines: TextRun[][] = [];
  for (const run of sorted) {
    const last = lines[lines.length - 1];
    if (last && Math.abs(last[0]!.y - run.y) < 2) last.push(run);
    else lines.push([run]);
  }
  return lines.map((l) =>
    l
      .sort((a, b) => a.x - b.x)
      .map((r) => r.text.trim())
      .join(' ')
      .replace(/\s+/g, ' '),
  );
}

export function parseRunnaOverview(doc: DocumentData, options: ParseOptions): ImportDraft {
  const issues: ImportIssue[] = [];
  const first = doc.pages[0];
  if (!first) throw new UnsupportedLayoutError('The PDF has no pages.');

  // ---- Heading & legend -------------------------------------------------
  const headingRun = first.texts
    .filter((t) => meaningful(t) && HEADING_RE.test(t.text.trim()))
    .sort((a, b) => b.size - a.size)[0];
  if (!headingRun) throw new UnsupportedLayoutError('No "YOUR … PLAN" heading found. This is not a Runna Plan Overview export.');
  const rawHeading = headingRun.text.trim();
  const hm = HEADING_RE.exec(rawHeading)!;
  const athleteName = hm[1] ? titleCase(hm[1].trim()) : null;
  const goal = goalFromHeading(hm[2]!);
  const planTitle = `${titleCase(hm[2]!.trim())} Plan`;
  if (goal === 'other') {
    issues.push({ severity: 'info', code: 'goal.unrecognized', message: `Plan goal "${hm[2]}" is not a standard race distance.` });
  }

  const legend = first.texts
    .filter((t) => meaningful(t) && Math.abs(t.y - headingRun.y) < 6 && t !== headingRun)
    .sort((a, b) => a.x - b.x)
    .map((t) => t.text.trim());
  const legendTypes = new Set(legend.map((l) => LEGEND_LABELS[l.toLowerCase()]).filter(Boolean));
  for (const label of legend) {
    if (!LEGEND_LABELS[label.toLowerCase()]) {
      issues.push({ severity: 'warning', code: 'legend.unknown', message: `Legend lists an unrecognised workout type "${label}".` });
    }
  }

  // ---- Grid --------------------------------------------------------------
  const weeks: WeekRow[] = [];
  const cards: RawCard[] = [];
  const restCells = new Map<string, true>(); // `${week}-${day}`
  const unassignedText: string[] = [];

  for (const page of doc.pages) {
    const columns = findColumns(page);
    if (!columns) throw new UnsupportedLayoutError(`Page ${page.pageNumber}: weekday header row not found.`);
    const pageWeeks = findWeeks(page);
    if (pageWeeks.length === 0) throw new UnsupportedLayoutError(`Page ${page.pageNumber}: no week rows found.`);
    weeks.push(...pageWeeks);

    const headerY = page.texts.find((t) => t.text.trim() === 'MONDAY')!.y;
    // Row bands: each week's band spans halfway to its neighbours.
    const bands = pageWeeks.map((w, i) => {
      const prev = pageWeeks[i - 1];
      const next = pageWeeks[i + 1];
      const half = next ? (next.y - w.y) / 2 : prev ? (w.y - prev.y) / 2 : 30;
      return { week: w, top: prev ? (prev.y + w.y) / 2 : w.y - half, bottom: next ? (w.y + next.y) / 2 : w.y + half };
    });
    const bandFor = (y: number) => bands.find((b) => y >= b.top && y < b.bottom);
    const columnFor = (x: number) => columns.find((c) => x >= c.left && x < c.right);

    // Workout cards: tall, narrow accent bars inside the grid.
    const accentBars = page.bars.filter((b) => {
      const w = b.x1 - b.x0;
      const h = b.y1 - b.y0;
      return w > 1 && w < 15 && h > 20 && h / w > 4 && b.y0 > headerY;
    });

    const consumed = new Set<TextRun>();
    for (const bar of accentBars) {
      const column = columnFor(bar.x0 + 1);
      const band = bandFor((bar.y0 + bar.y1) / 2);
      if (!column || !band) {
        issues.push({
          severity: 'error',
          code: 'card.unplaced',
          message: `Page ${page.pageNumber}: a workout card could not be matched to a day and week.`,
        });
        continue;
      }
      const inCard = page.texts.filter(
        (t) =>
          meaningful(t) &&
          t.x + t.width / 2 >= column.left &&
          t.x + t.width / 2 < column.right &&
          t.y >= bar.y0 - 1 &&
          t.y <= bar.y1 + 1,
      );
      inCard.forEach((t) => consumed.add(t));
      cards.push({
        page: page.pageNumber,
        bar,
        column,
        week: band.week,
        lines: toLines(inCard),
        bbox: [bar.x0, bar.y0, column.right, bar.y1],
      });
    }

    // Everything else in the grid should be "Rest" or a week label.
    const weekLabelRuns = new Set<TextRun>();
    for (const t of page.texts) {
      if (WEEK_RE.test(t.text.trim())) weekLabelRuns.add(t);
    }
    for (const w of pageWeeks) {
      const lbl = page.texts.find((t) => t.text.trim() === w.label && Math.abs(t.y - w.y) < 14);
      if (lbl) weekLabelRuns.add(lbl);
    }
    for (const t of page.texts) {
      if (!meaningful(t) || consumed.has(t) || weekLabelRuns.has(t) || t.y <= headerY + 2) continue;
      const band = bandFor(t.y);
      const column = columnFor(t.x + t.width / 2);
      if (!band || !column) continue; // footer, margins
      if (t.text.trim() === 'Rest') {
        restCells.set(`${band.week.number}-${column.day}`, true);
      } else {
        unassignedText.push(`Week ${band.week.number}, ${DAY_HEADERS[column.day - 1]}: "${t.text.trim()}"`);
      }
    }
  }

  for (const text of unassignedText) {
    issues.push({ severity: 'warning', code: 'text.unassigned', message: `Text outside any workout card was ignored: ${text}.` });
  }

  // ---- Week sequence -------------------------------------------------------
  weeks.sort((a, b) => a.number - b.number);
  for (let i = 0; i < weeks.length; i++) {
    if (weeks[i]!.number !== i + 1) {
      throw new UnsupportedLayoutError(`Week numbers are not consecutive (found week ${weeks[i]!.number} at position ${i + 1}).`);
    }
  }
  for (const w of weeks) {
    if (w.month === null || w.day === null) {
      issues.push({
        severity: 'error',
        code: 'week.date-unreadable',
        message: `Week ${w.number}: start date "${w.label}" could not be read.`,
        weekNumber: w.number,
      });
    }
  }

  // ---- Card contents -------------------------------------------------------
  interface CardInfo {
    card: RawCard;
    distance: { value: number; unit: DistanceUnit } | null;
    titleLines: string[];
    printed: { a: number; b: number; year: number } | null;
  }
  const infos: CardInfo[] = cards.map((card) => {
    let distance: CardInfo['distance'] = null;
    let printed: CardInfo['printed'] = null;
    const titleLines: string[] = [];
    card.lines.forEach((line, idx) => {
      const d = parseDistanceToken(line);
      if (idx === 0 && d) {
        distance = d;
        return;
      }
      const pm = PRINTED_DATE_RE.exec(line);
      if (pm) {
        const yy = Number(pm[3]);
        printed = { a: Number(pm[1]), b: Number(pm[2]), year: yy < 100 ? 2000 + yy : yy };
        return;
      }
      titleLines.push(line);
    });
    return { card, distance, titleLines, printed };
  });

  // ---- Calendar year -------------------------------------------------------
  // Week labels have no year. Prefer the race date printed on a card; otherwise
  // accept a year only if it is the single year near the reference date in
  // which every label falls on a Monday.
  const week1 = weeks[0]!;
  const weekDatesFor = (year: number): IsoDate[] | null => {
    if (week1.month === null || week1.day === null) return null;
    const start = makeIsoDate(year, week1.month, week1.day);
    if (!start || isoWeekday(start) !== 1) return null;
    const dates: IsoDate[] = [];
    for (const w of weeks) {
      const expected = addDays(start, (w.number - 1) * 7);
      const [, mm, dd] = expected.split('-').map(Number);
      if (w.month !== null && w.day !== null && (w.month !== mm || w.day !== dd)) return null;
      dates.push(expected);
    }
    return dates;
  };

  let weekStarts: IsoDate[] | null = null;
  let yearSource: ImportDraft['plan']['yearSource'] = 'unresolved';
  let raceDate: IsoDate | null = null;
  let dateOrder: 'mdy' | 'dmy' | null = null;

  const printedCards = infos.filter((i) => i.printed);
  if (printedCards.length > 0) {
    const pc = printedCards[0]!;
    const p = pc.printed!;
    for (const year of [p.year - 1, p.year]) {
      const dates = weekDatesFor(year);
      if (!dates) continue;
      const cardDate = addDays(dates[pc.card.week.number - 1]!, pc.card.column.day - 1);
      const mdy = makeIsoDate(p.year, p.a, p.b);
      const dmy = makeIsoDate(p.year, p.b, p.a);
      if (mdy === cardDate) dateOrder = 'mdy';
      else if (dmy === cardDate) dateOrder = 'dmy';
      if (dateOrder) {
        weekStarts = dates;
        yearSource = 'race-date';
        raceDate = cardDate;
        break;
      }
    }
    if (!weekStarts) {
      issues.push({
        severity: 'error',
        code: 'dates.race-mismatch',
        message: `The printed date "${pc.card.lines.find((l) => PRINTED_DATE_RE.test(l))}" does not match the week grid. Set the plan start date manually.`,
      });
    }
  }

  if (!weekStarts && issues.every((i) => i.code !== 'dates.race-mismatch')) {
    const ref = options.referenceDate ?? new Date();
    const refYear = ref.getUTCFullYear();
    const candidates = [refYear - 1, refYear, refYear + 1, refYear + 2]
      .map((y) => ({ y, dates: weekDatesFor(y) }))
      .filter((c): c is { y: number; dates: IsoDate[] } => c.dates !== null);
    if (candidates.length === 1) {
      weekStarts = candidates[0]!.dates;
      yearSource = 'weekday-alignment';
      issues.push({
        severity: 'warning',
        code: 'dates.year-inferred',
        message: `The PDF prints no year. ${candidates[0]!.y} is the only nearby year in which week 1 (${week1.label}) starts on a Monday. Confirm the start date.`,
      });
    } else {
      issues.push({
        severity: 'error',
        code: 'dates.year-unresolved',
        message: 'The PDF prints no year and it could not be determined. Set the plan start date manually.',
      });
    }
  }

  // ---- Assemble workouts ---------------------------------------------------
  const workouts: ImportedWorkout[] = [];
  const seenCells = new Set<string>();
  const units = new Set<DistanceUnit>();

  for (const info of infos.sort(
    (a, b) => a.card.week.number - b.card.week.number || a.card.column.day - b.card.column.day,
  )) {
    const { card } = info;
    const weekNumber = card.week.number;
    const dayOfWeek = card.column.day;
    const key = `w${String(weekNumber).padStart(2, '0')}-d${dayOfWeek}`;
    const cell = `${weekNumber}-${dayOfWeek}`;
    if (seenCells.has(cell)) {
      issues.push({
        severity: 'warning',
        code: 'card.multiple-per-day',
        message: `Week ${weekNumber}, ${DAY_HEADERS[dayOfWeek - 1]} has more than one workout.`,
        workoutKey: key,
        weekNumber,
      });
    }
    seenCells.add(cell);
    if (restCells.has(cell)) {
      issues.push({
        severity: 'warning',
        code: 'card.overlaps-rest',
        message: `Week ${weekNumber}, ${DAY_HEADERS[dayOfWeek - 1]} has both a workout and "Rest".`,
        workoutKey: key,
        weekNumber,
      });
    }

    const date = weekStarts ? addDays(weekStarts[weekNumber - 1]!, dayOfWeek - 1) : null;

    const { type, exact } = classifyColor(card.bar.color);
    if (!type) {
      issues.push({
        severity: 'error',
        code: 'workout.type-unknown',
        message: `Week ${weekNumber}, ${DAY_HEADERS[dayOfWeek - 1]}: workout type could not be read from the card colour (${card.bar.color ?? 'none'}). Choose one.`,
        workoutKey: key,
        weekNumber,
      });
    } else if (!exact) {
      issues.push({
        severity: 'warning',
        code: 'workout.type-approximate',
        message: `Week ${weekNumber}, ${DAY_HEADERS[dayOfWeek - 1]}: card colour ${card.bar.color} is close to, but not exactly, the ${type.replace('_', ' ')} colour.`,
        workoutKey: key,
        weekNumber,
      });
    }
    if (type && legendTypes.size > 0 && !legendTypes.has(type)) {
      issues.push({
        severity: 'warning',
        code: 'workout.type-not-in-legend',
        message: `Week ${weekNumber}: type "${type}" is not in this PDF's legend.`,
        workoutKey: key,
        weekNumber,
      });
    }

    const rawTitle = info.titleLines.join(' ').trim();
    let distance: ImportedWorkout['distance'] = null;
    if (info.distance) {
      const d = info.distance as { value: number; unit: DistanceUnit };
      units.add(d.unit);
      distance = { value: d.value, unit: d.unit, meters: toMeters(d.value, d.unit) };
    } else {
      issues.push({
        severity: 'error',
        code: 'workout.distance-missing',
        message: `Week ${weekNumber}, ${DAY_HEADERS[dayOfWeek - 1]}: no distance on the card. Enter it, or mark the workout as untimed.`,
        workoutKey: key,
        weekNumber,
      });
    }

    // Many titles repeat the distance ("4.5mi Easy Run"). Strip only an exact repeat.
    let title = rawTitle;
    const prefix = /^(\d+(?:\.\d+)?\s*(?:mi|km|m))\s+(.+)$/i.exec(rawTitle);
    if (prefix && info.distance) {
      const p = parseDistanceToken(prefix[1]!);
      const d = info.distance as { value: number; unit: DistanceUnit };
      // A different leading distance ("1km Repeats") describes the session, not the total.
      if (p && p.value === d.value && p.unit === d.unit) title = prefix[2]!;
    }
    if (!title) {
      issues.push({
        severity: 'error',
        code: 'workout.title-missing',
        message: `Week ${weekNumber}, ${DAY_HEADERS[dayOfWeek - 1]}: the card has no title.`,
        workoutKey: key,
        weekNumber,
      });
    }

    let printedDate: IsoDate | null = null;
    if (info.printed) {
      const p = info.printed as { a: number; b: number; year: number };
      printedDate =
        dateOrder === 'dmy' ? makeIsoDate(p.year, p.b, p.a) : dateOrder === 'mdy' ? makeIsoDate(p.year, p.a, p.b) : null;
      if (printedDate && date && printedDate !== date) {
        issues.push({
          severity: 'error',
          code: 'workout.printed-date-mismatch',
          message: `Week ${weekNumber}: the card prints ${printedDate} but sits on ${date}.`,
          workoutKey: key,
          weekNumber,
        });
      }
    }

    workouts.push({
      key,
      weekNumber,
      dayOfWeek,
      date,
      type,
      rawTitle,
      title: title || rawTitle,
      distance,
      printedDate,
      structure: distance
        ? {
            kind: 'goal',
            activity: 'running',
            location: 'outdoor',
            goal: { type: 'distance', value: distance.value, unit: distance.unit },
          }
        : null,
      structureOrigin: 'runna-pdf',
      details: null,
      match: null,
      source: {
        page: card.page,
        bbox: card.bbox.map((n) => Math.round(n * 10) / 10) as [number, number, number, number],
        lines: card.lines,
        color: card.bar.color,
      },
    });
  }

  // Every cell should be a workout or "Rest".
  const importedWeeks: ImportedWeek[] = weeks.map((w, i) => {
    const restDays: number[] = [];
    for (let day = 1; day <= 7; day++) {
      const cell = `${w.number}-${day}`;
      if (seenCells.has(cell)) continue;
      if (restCells.has(cell)) restDays.push(day);
      else
        issues.push({
          severity: 'warning',
          code: 'cell.empty',
          message: `Week ${w.number}, ${DAY_HEADERS[day - 1]} is empty (no workout and no "Rest").`,
          weekNumber: w.number,
        });
    }
    return { number: w.number, label: w.label, startDate: weekStarts ? weekStarts[i]! : null, restDays };
  });

  const raceWorkouts = workouts.filter((w) => w.type === 'race');
  if (!raceDate && raceWorkouts.length === 1) raceDate = raceWorkouts[0]!.date;
  if (raceWorkouts.length === 0) {
    issues.push({ severity: 'info', code: 'plan.no-race', message: 'This plan has no race day.' });
  }

  if (workouts.length === 0) {
    throw new UnsupportedLayoutError('No workout cards were found.');
  }
  if (units.size > 1) {
    issues.push({ severity: 'warning', code: 'plan.mixed-units', message: 'The plan mixes kilometres and miles.' });
  }

  const startDate = weekStarts ? weekStarts[0]! : null;
  const endDate = weekStarts ? addDays(weekStarts[weekStarts.length - 1]!, 6) : null;

  return {
    schemaVersion: 1,
    parser: { id: PARSER_ID, version: PARSER_VERSION },
    source: { fileName: options.fileName, sha256: options.sha256, pageCount: doc.pageCount },
    plan: {
      rawHeading,
      athleteName,
      title: planTitle,
      goal,
      distanceUnit: units.size === 1 ? [...units][0]! : null,
      startDate,
      endDate,
      raceDate,
      weekCount: weeks.length,
      yearSource,
    },
    weeks: importedWeeks,
    workouts,
    legend,
    issues,
    calendar: null,
  };
}
