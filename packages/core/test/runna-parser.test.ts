import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { extractDocument } from '../src/pdf/extract.ts';
import type { DocumentData } from '../src/pdf/primitives.ts';
import { importPdf } from '../src/pdf/import-pdf.ts';
import { parseRunnaOverview, UnsupportedLayoutError } from '../src/runna/overview-parser.ts';
import { importDraftSchema, type ImportDraft } from '../src/schema/import.ts';

const fixture = (name: string) => new Uint8Array(readFileSync(fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url))));
const opts = { fileName: 'x.pdf', sha256: null, referenceDate: new Date('2026-11-24T00:00:00Z') };

describe('Runna Plan Overview: half marathon (16 weeks)', () => {
  let draft: ImportDraft;
  beforeAll(async () => {
    draft = await importPdf(fixture('half-marathon-16wk.pdf'), opts);
  });

  it('reads plan metadata and anchors the year to the printed race date', () => {
    expect(draft.plan).toMatchObject({
      athleteName: 'Karan',
      goal: 'half_marathon',
      title: 'Half Marathon Plan',
      distanceUnit: 'mi',
      startDate: '2026-12-14',
      endDate: '2027-04-04',
      raceDate: '2027-04-03',
      weekCount: 16,
      yearSource: 'race-date',
    });
    expect(draft.legend).toEqual(['Easy Run', 'Intervals', 'Tempo', 'Hills', 'Long Run', 'Time Trial', 'Race']);
  });

  it('extracts every workout with no issues', () => {
    expect(draft.workouts).toHaveLength(32);
    expect(draft.issues).toEqual([]);
    expect(draft.weeks.every((w) => w.restDays.length + draft.workouts.filter((x) => x.weekNumber === w.number).length === 7)).toBe(true);
  });

  it('reads specific cards exactly', () => {
    const byKey = Object.fromEntries(draft.workouts.map((w) => [w.key, w]));
    expect(byKey['w01-d1']).toMatchObject({ date: '2026-12-14', type: 'easy', title: 'Easy Run', rawTitle: '4.5mi Easy Run', distance: { value: 4.5, unit: 'mi' } });
    expect(byKey['w03-d6']).toMatchObject({ date: '2027-01-02', type: 'long_run', title: 'Hilly Progressive Long Run', distance: { value: 9, unit: 'mi' } });
    expect(byKey['w05-d3']).toMatchObject({ type: 'intervals', title: '1km Repeats', distance: { value: 6.5, unit: 'mi' } });
    expect(byKey['w08-d3']).toMatchObject({ type: 'time_trial', title: '5km Time Trial', distance: { value: 4.6, unit: 'mi' } });
    expect(byKey['w11-d3']).toMatchObject({ type: 'hills', title: 'Drop Set Hill Reps', distance: { value: 6.1, unit: 'mi' } });
    expect(byKey['w16-d3']).toMatchObject({ type: 'intervals', title: 'Race Pace Practice Half Miles' });
    expect(byKey['w16-d6']).toMatchObject({ type: 'race', date: '2027-04-03', printedDate: '2027-04-03', distance: { value: 13.1, unit: 'mi' } });
  });

  it('never invents structure beyond a single distance goal', () => {
    for (const w of draft.workouts) {
      expect(w.structure).toEqual({ kind: 'goal', activity: 'running', location: 'outdoor', goal: { type: 'distance', value: w.distance!.value, unit: 'mi' } });
    }
  });
});

describe('Runna Plan Overview: marathon (21 weeks, 3 pages)', () => {
  let draft: ImportDraft;
  beforeAll(async () => {
    draft = await importPdf(fixture('marathon-21wk.pdf'), opts);
  });

  it('parses all pages', () => {
    expect(draft.plan).toMatchObject({ goal: 'marathon', startDate: '2026-11-23', raceDate: '2027-04-12', weekCount: 21 });
    expect(draft.source.pageCount).toBe(3);
    expect(draft.workouts).toHaveLength(40);
    expect(draft.issues).toEqual([]);
  });

  it('handles a week with a single workout and a race on Monday', () => {
    const w20 = draft.workouts.filter((w) => w.weekNumber === 20);
    expect(w20.map((w) => w.title)).toEqual(['Taper Fartlek']);
    expect(draft.weeks[19]!.restDays).toEqual([1, 2, 4, 5, 6, 7]);
    const race = draft.workouts.find((w) => w.type === 'race')!;
    expect(race).toMatchObject({ key: 'w21-d1', date: '2027-04-12', title: 'Marathon Race', distance: { value: 26.2, unit: 'mi' } });
  });

  it('joins multi-line titles in reading order', () => {
    const w6 = draft.workouts.find((w) => w.key === 'w06-d3')!;
    expect(w6.source.lines).toEqual(['5.5mi', 'Over and Unders', '1km']);
    expect(w6.title).toBe('Over and Unders 1km');
  });
});

describe('date resolution without a printed race date', () => {
  let doc: DocumentData;
  beforeAll(async () => {
    doc = await extractDocument(fixture('half-marathon-16wk.pdf'));
  });

  const withoutRaceDate = (d: DocumentData): DocumentData => ({
    ...d,
    pages: d.pages.map((p) => ({ ...p, texts: p.texts.filter((t) => t.text.trim() !== '4/3/27') })),
  });

  it('accepts the single nearby year where week 1 starts on a Monday, with a warning', () => {
    const draft = importDraftSchema.parse(parseRunnaOverview(withoutRaceDate(doc), opts));
    expect(draft.plan.startDate).toBe('2026-12-14');
    expect(draft.plan.yearSource).toBe('weekday-alignment');
    expect(draft.issues.map((i) => i.code)).toEqual(['dates.year-inferred']);
  });

  it('refuses to choose when the week labels are not Mondays in any nearby year', () => {
    const broken: DocumentData = {
      ...withoutRaceDate(doc),
      pages: withoutRaceDate(doc).pages.map((p) => ({
        ...p,
        texts: p.texts.map((t) => (t.text === 'DEC 14TH' ? { ...t, text: 'DEC 15TH' } : t)),
      })),
    };
    const draft = parseRunnaOverview(broken, opts);
    expect(draft.plan.startDate).toBeNull();
    expect(draft.workouts.every((w) => w.date === null)).toBe(true);
    expect(draft.issues.some((i) => i.code === 'dates.year-unresolved' && i.severity === 'error')).toBe(true);
  });

  it('flags an unknown card colour instead of guessing the type', () => {
    const recoloured: DocumentData = {
      ...doc,
      pages: doc.pages.map((p, i) => (i === 0 ? { ...p, bars: p.bars.map((b, j) => (j === 0 ? { ...b, color: '#123456' } : b)) } : p)),
    };
    const draft = parseRunnaOverview(recoloured, opts);
    expect(draft.workouts[0]!.type).toBeNull();
    expect(draft.issues).toContainEqual(expect.objectContaining({ code: 'workout.type-unknown', severity: 'error', workoutKey: 'w01-d1' }));
  });

  it('rejects documents that are not a Runna overview', () => {
    const blank: DocumentData = { pageCount: 1, title: null, pages: [{ pageNumber: 1, width: 600, height: 800, texts: [], bars: [] }] };
    expect(() => parseRunnaOverview(blank, opts)).toThrow(UnsupportedLayoutError);
  });
});
