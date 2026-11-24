import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { buildTimeline } from '../src/engine/timeline.ts';
import { toWorkoutKit } from '../src/engine/workoutkit.ts';
import { parseIcs, unescapeText, unfold } from '../src/ics/parse-ics.ts';
import { confirmDraft, needsAttention, reviewProblems, updateStep } from '../src/import/review.ts';
import { importPdf } from '../src/pdf/import-pdf.ts';
import { cleanSummary, parseDescription, parseDurationRange, parseStepLine } from '../src/runna/ics-workout-parser.ts';
import { calendarCoverage, mergeCalendar, parseRunnaCalendar, removeCalendar, resolveMatch } from '../src/runna/merge.ts';
import { importDraftSchema, type ImportDraft } from '../src/schema/import.ts';
import { workoutStructureSchema, type Step } from '../src/schema/workout.ts';

const fixture = (name: string) => fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url));
const ics = readFileSync(fixture('synthetic-runna-half.ics'), 'utf8');

const one = (line: string): Step[] => {
  const r = parseStepLine(line);
  if (!r) throw new Error(`not parsed: ${line}`);
  return r.steps.map((s) => s.step);
};

describe('iCalendar reader', () => {
  it('unfolds continuation lines and unescapes text', () => {
    expect(unfold('A:abc\r\n def\r\n\tghi\r\nB:x')).toEqual(['A:abcdefghi', 'B:x']);
    expect(unescapeText('a\\, b\; c\\nd\\\\e\\N')).toBe('a, b; c\nd\\e\n');
  });

  it('reads parameters, quoted values and nested components', () => {
    const { events } = parseIcs(
      'BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:x\nDTSTART;TZID="Europe/London":20270101T070000\nSUMMARY:Run\nBEGIN:VALARM\nSUMMARY:Alarm\nEND:VALARM\nEND:VEVENT\nEND:VCALENDAR',
    );
    expect(events).toHaveLength(1);
    expect(events[0]!.get('DTSTART')).toEqual({ name: 'DTSTART', params: { TZID: 'Europe/London' }, value: '20270101T070000' });
    expect(events[0]!.get('SUMMARY')!.value).toBe('Run'); // the VALARM's SUMMARY is not mixed in
  });

  it('rejects non-calendar text', () => {
    expect(() => parseIcs('hello')).toThrow(/VCALENDAR/);
  });
});

describe('Runna step lines (formats documented by runna-intervals)', () => {
  it('paced step with walking rest', () => {
    expect(one('0.25mi at 6:25/mi, 90s walking rest')).toEqual([
      { goal: { type: 'distance', value: 0.25, unit: 'mi' }, alert: { type: 'pace', unit: 'mi', target: 385 }, source: { origin: 'runna-ics', text: '0.25mi at 6:25/mi, 90s walking rest' } },
      { goal: { type: 'time', seconds: 90 }, recovery: 'walk', displayName: 'Rest', source: { origin: 'runna-ics', text: '0.25mi at 6:25/mi, 90s walking rest' } },
    ]);
  });

  it('keeps a stated pace range instead of discarding it', () => {
    expect(one('0.5mi at 6:45/mi (6:30-7:00/mi), 90s walking rest')[0]!.alert).toEqual({ type: 'pace', unit: 'mi', target: 405, fastest: 390, slowest: 420 });
  });

  it('keeps race-pace notes', () => {
    const [s] = one('6mi at 7:15/mi (your target Half Marathon pace)');
    expect(s).toMatchObject({ alert: { target: 435 }, notes: '(your target Half Marathon pace)' });
  });

  it('treats "no faster than" as a limit, not a target', () => {
    const [warm, rest] = one('1.25mi warm up at a conversational pace (no faster than 8:40/mi), 90s walking rest');
    expect(warm).toMatchObject({ displayName: 'Warm up', effort: 'Conversational pace', alert: { type: 'pace', unit: 'mi', fastest: 520 } });
    expect(warm!.alert).not.toHaveProperty('target');
    expect(rest).toMatchObject({ goal: { type: 'time', seconds: 90 }, recovery: 'walk' });
  });

  it('never invents a pace for conversational steps or rests', () => {
    const [cool] = one('1.1mi cool down at a conversational pace (or slower!)');
    expect(cool).not.toHaveProperty('alert');
    expect(cool).toMatchObject({ displayName: 'Cool down', notes: '(or slower!)' });
    const [rest] = one('60s walking rest');
    expect(rest).not.toHaveProperty('alert');
  });

  it('reads km units and bullets', () => {
    expect(one('• 0.8km at 4:12/km, 90s walking rest')[0]).toMatchObject({ goal: { value: 0.8, unit: 'km' }, alert: { unit: 'km', target: 252 } });
  });

  it('reads time-based steps and minute rests', () => {
    expect(one('3 min at 6:30/mi, 2 min jog recovery')).toMatchObject([
      { goal: { type: 'time', seconds: 180 }, alert: { target: 390 } },
      { goal: { type: 'time', seconds: 120 }, recovery: 'jog' },
    ]);
  });

  it('returns null for lines that are not steps', () => {
    expect(parseStepLine('4 x 20s strides')).toBeNull();
    expect(parseStepLine('Stay relaxed.')).toBeNull();
  });

  it('parses header durations and summaries', () => {
    expect(parseDurationRange('50m - 55m')).toEqual({ minSeconds: 3000, maxSeconds: 3300 });
    expect(parseDurationRange('1h5m - 1h10m')).toEqual({ minSeconds: 3900, maxSeconds: 4200 });
    expect(cleanSummary('🏃 Threshold Intervals • 5mi')).toBe('Threshold Intervals');
    expect(cleanSummary('🏋️ Strength Session')).toBe('Strength Session');
  });
});

describe('Runna descriptions -> WorkoutKit-shaped structure', () => {
  it('"N reps of:" with several steps per rep', () => {
    const { items, header } = parseDescription(
      'Intervals • 5mi • 45m - 50m\n\n1mi warm up at a conversational pace (no faster than 8:40/mi), 90s walking rest\n\n3 reps of:\n• 0.75mi at 6:50/mi, 120s walking rest\n• 0.25mi at 6:20/mi, 60s walking rest\n\n1mi cool down at a conversational pace (or slower!)\n\n📲 View in the Runna app: https://example.com',
    );
    expect(header).toMatchObject({ label: 'Intervals', type: 'intervals', distance: { value: 5, unit: 'mi' }, durationRange: { minSeconds: 2700, maxSeconds: 3000 } });
    const block = items.find((i) => i.kind === 'block');
    expect(block).toMatchObject({ iterations: 3 });
    expect(block!.kind === 'block' && block!.steps.map((s) => s.purpose)).toEqual(['work', 'recovery', 'work', 'recovery']);
  });

  it('"Repeat the following Nx:" with a standalone rest after the block', () => {
    const { items, lines } = parseDescription(
      'Tempo • 6.5mi • 50m - 55m\n\n1.25mi warm up at a conversational pace (no faster than 8:40/mi)\n\nRepeat the following 4x:\n----------\n0.5mi at 6:55/mi\n0.5mi at 8:05/mi\n----------\n\n90s walking rest\n\n1.25mi cool down at a conversational pace (or slower!)',
    );
    expect(items.map((i) => i.kind)).toEqual(['step', 'block', 'step', 'step']);
    expect(lines.filter((l) => l.kind === 'block-delimiter')).toHaveLength(2);
    expect(lines.every((l) => l.kind !== 'unparsed')).toBe(true);
  });

  it('classifies every line and keeps unknown ones', () => {
    const desc = 'Long Run • 8.5mi • 1h15m - 1h20m\n\n8.5mi at a conversational pace\n\n4 x 20s strides\n\nEnjoy it!\n\n📲 View in the Runna app: x';
    const { lines, unparsed, instructions } = parseDescription(desc);
    expect(lines.map((l) => l.kind)).toEqual(['header', 'step', 'unparsed', 'instruction', 'footer']);
    expect(unparsed).toEqual(['4 x 20s strides']);
    expect(instructions).toEqual(['Enjoy it!']);
  });
});

describe('synthetic Runna calendar', () => {
  const cal = parseRunnaCalendar(ics);

  it('parses every event and validates against the workout schema', () => {
    expect(cal.workouts).toHaveLength(7);
    for (const w of cal.workouts) if (w.structure) expect(workoutStructureSchema.parse(w.structure)).toEqual(w.structure);
  });

  it('builds the tempo session exactly', () => {
    const tempo = cal.workouts.find((w) => w.title === 'Tempo 2 Miles')!;
    expect(tempo.estimatedDurationSeconds).toBe(2900);
    expect(tempo.instructions).toEqual(['Stay relaxed through the first rep.']);
    const t = buildTimeline(tempo.structure!);
    expect(t.map((s) => s.phase)).toEqual(['warmup', 'work', 'recovery', 'work', 'recovery', 'cooldown']);
    expect(t[1]!.step.alert).toEqual({ type: 'pace', unit: 'mi', target: 415, fastest: 405, slowest: 425 });
    const wk = toWorkoutKit(tempo.structure!, tempo.title);
    expect(wk.workout.type === 'custom' && wk.workout.blocks[0]!.steps[0]!.step.alert).toEqual({ kind: 'speedRange', minMetersPerSecond: 1609.344 / 425, maxMetersPerSecond: 1609.344 / 405 });
    expect(wk.omitted).toEqual(['warm-up: one-sided pace limit has no WorkoutKit equivalent']);
  });

  it('keeps the raw event for every workout', () => {
    for (const w of cal.workouts) {
      expect(w.rawEvent.startsWith('BEGIN:VEVENT')).toBe(true);
      expect(w.rawDescription.length).toBeGreaterThan(0);
    }
  });
});

describe('PDF + calendar merge', () => {
  let pdf: ImportDraft;
  let merged: ImportDraft;
  beforeAll(async () => {
    pdf = await importPdf(new Uint8Array(readFileSync(fixture('half-marathon-16wk.pdf'))), { fileName: 'h.pdf', sha256: null, referenceDate: new Date('2026-11-24T00:00:00Z') });
    merged = importDraftSchema.parse(mergeCalendar(pdf, parseRunnaCalendar(ics), { label: 'test.ics', importedAt: '2026-11-24T00:00:00Z' }));
  });
  const w = (key: string) => merged.workouts.find((x) => x.key === key)!;

  it('matches on date, title and distance', () => {
    expect(w('w01-d1').match).toMatchObject({ status: 'matched', reasons: ['same date', 'same title', 'same distance'] });
    expect(w('w01-d1').structureOrigin).toBe('runna-ics');
    expect(w('w01-d6').details!.uid).toBe('UPCOMING_PLAN_WORKOUT-hm-w01-d6');
    expect(w('w03-d3').structure!.kind).toBe('custom');
  });

  it('flags a moved workout as probable, with the reason', () => {
    expect(w('w02-d3').match!.status).toBe('probable');
    expect(w('w02-d3').match!.reasons.join(' ')).toMatch(/date differs by \+1 day/);
    expect(w('w02-d3').date).toBe('2026-12-23'); // the PDF date is kept; the user decides
  });

  it('adds calendar-only events in range and reports events outside it', () => {
    const extra = merged.workouts.filter((x) => x.match?.status === 'ics-only');
    expect(extra.map((x) => x.title)).toEqual(['Strength Session']);
    expect(extra[0]!.structure).toBeNull();
    expect(merged.calendar!.eventsOutsideRange).toEqual([{ date: '2026-11-30', title: '3mi Easy Run' }]);
  });

  it('reports coverage, including weeks without details', () => {
    const c = calendarCoverage(merged);
    expect(c).toMatchObject({ matched: 4, probable: 1, ambiguous: 0, pdfOnly: 27, icsOnly: 1, withSteps: 5 });
    expect(c.weeksWithoutDetails).toEqual([4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]);
  });

  it('only disagreements need a tick; calendar notes do not', () => {
    // Matched, with an unparsed "4 x 20s strides" line: shown, but no decision needed.
    expect(needsAttention(merged, w('w02-d6'))).toBe(false);
    expect(needsAttention(merged, w('w01-d1'))).toBe(false);
    // Calendar date differs from the PDF: needs a decision.
    expect(needsAttention(merged, w('w02-d3'))).toBe(true);
    // In the calendar but not on the PDF: needs a decision.
    expect(needsAttention(merged, merged.workouts.find((x) => x.match?.status === 'ics-only')!)).toBe(true);
  });

  it('keeps PDF-only workouts as distance summaries', () => {
    expect(w('w04-d3')).toMatchObject({ structureOrigin: 'runna-pdf', match: { status: 'pdf-only' }, structure: { kind: 'goal' } });
  });

  it('marks ambiguous matches and blocks saving until resolved', () => {
    const dup = ics.replace(
      'END:VCALENDAR',
      'BEGIN:VEVENT\r\nUID:dup-1\r\nDTSTART;VALUE=DATE:20261214\r\nSUMMARY:🏃 4.5mi Easy Run • 4.5mi\r\nDESCRIPTION:Easy Run • 4.5mi • 40m - 45m\\n\\n4.5mi easy run at 9:00/mi\r\nEND:VEVENT\r\nEND:VCALENDAR',
    );
    const d = mergeCalendar(pdf, parseRunnaCalendar(dup), { label: 'dup' });
    const amb = d.workouts.find((x) => x.key === 'w01-d1')!;
    expect(amb.match!.status).toBe('ambiguous');
    expect(amb.match!.candidates).toHaveLength(2);
    const all = new Set(d.workouts.map((x) => x.key));
    expect(reviewProblems(d, all).some((p) => p.workoutKey === 'w01-d1' && /calendar event/.test(p.message))).toBe(true);
    const resolved = resolveMatch(d, 'w01-d1', 1);
    expect(resolved.workouts.find((x) => x.key === 'w01-d1')!.details!.uid).toBe('dup-1');
    expect(reviewProblems(resolved, all).some((p) => p.workoutKey === 'w01-d1' && /calendar event/.test(p.message))).toBe(false);
  });

  it('re-merging reuses UID links and undoes the previous merge cleanly', () => {
    const again = mergeCalendar(merged, parseRunnaCalendar(ics), { label: 'again' });
    expect(again.workouts.filter((x) => x.match?.status === 'ics-only')).toHaveLength(1);
    expect(again.workouts.find((x) => x.key === 'w02-d3')!.match!.reasons).toEqual(['same calendar UID as before']);
    const removed = removeCalendar(merged);
    expect(removed.workouts.every((x) => x.details === null && x.structureOrigin === 'runna-pdf')).toBe(true);
    expect(removed.workouts).toHaveLength(32);
  });

  it('records user edits on steps and keeps the original text', () => {
    const edited = updateStep(merged, 'w03-d3', { section: 'block', block: 0, step: 0 }, { alert: { type: 'pace', unit: 'mi', target: 410 } });
    const st = edited.workouts.find((x) => x.key === 'w03-d3')!.structure!;
    if (st.kind !== 'custom') throw new Error();
    expect(st.blocks[0]!.steps[0]!.step.source).toEqual({ origin: 'user', text: '1mi at 6:55/mi (6:45-7:05/mi)' });
    expect(st.blocks[0]!.steps[0]!.step.alert).toEqual({ type: 'pace', unit: 'mi', target: 410 });
  });

  it('a fully reviewed merged plan confirms with detailed structures intact', () => {
    const resolved = merged.workouts.filter((x) => x.key !== 'ics-UPCOMING_PLAN_WORKOUT-hm-w01-x');
    const d: ImportDraft = { ...merged, workouts: resolved };
    const res = confirmDraft(d, new Set(resolved.map((x) => x.key)));
    if (!res.ok) throw new Error(JSON.stringify(res.problems));
    expect(res.plan.workouts.find((x) => x.key === 'w03-d3')!.structure.kind).toBe('custom');
  });
});
