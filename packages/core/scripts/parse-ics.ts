/**
 * Proof of concept: parse a Runna .ics file into structured workout JSON.
 *   pnpm --filter @cadence/core parse-ics path/to/runna.ics [--json]
 * Reads a local file only; it never fetches a URL.
 */
import { readFileSync } from 'node:fs';
import { parseRunnaCalendar } from '../src/runna/merge.ts';
import { buildTimeline } from '../src/engine/timeline.ts';

const file = process.argv[2];
if (!file) {
  console.error('Usage: parse-ics <file.ics> [--json]');
  process.exit(1);
}
const { workouts, issues } = parseRunnaCalendar(readFileSync(file, 'utf8'));
if (process.argv.includes('--json')) {
  console.log(JSON.stringify(workouts.map(({ rawEvent: _r, ...w }) => w), null, 2));
  process.exit(0);
}
const pace = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
for (const w of workouts) {
  console.log(`\n${w.date}  ${w.title}  [${w.header?.label ?? 'no header'}${w.header?.distance ? ` · ${w.header.distance.value}${w.header.distance.unit}` : ''}]  uid=${w.uid}`);
  if (!w.structure) console.log('  (no steps)');
  else
    for (const t of buildTimeline(w.structure)) {
      const g = t.step.goal;
      const goal = g.type === 'distance' ? `${g.value}${g.unit}` : g.type === 'time' ? `${g.seconds}s` : 'open';
      const a = t.step.alert && t.step.alert.type === 'pace' ? t.step.alert : null;
      const p = a ? [a.target && `target ${pace(a.target)}`, a.fastest && `fastest ${pace(a.fastest)}`, a.slowest && `slowest ${pace(a.slowest)}`].filter(Boolean).join(', ') + `/${a.unit}` : '';
      console.log(`  ${t.phase.padEnd(8)} ${t.label.padEnd(18)} ${goal.padEnd(7)} ${p}${t.step.effort ? `  (${t.step.effort})` : ''}${t.step.recovery ? `  [${t.step.recovery}]` : ''}${t.step.notes ? `  note: ${t.step.notes}` : ''}`);
    }
  for (const l of w.instructions) console.log(`  instruction: ${l}`);
  for (const l of w.unparsed) console.log(`  UNPARSED: ${l}`);
}
console.log(`\n${workouts.length} events, ${issues.length} issues`);
for (const i of issues) console.log(`  [${i.severity}] ${i.message}`);
