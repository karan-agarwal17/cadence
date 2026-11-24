import { readFileSync } from 'node:fs';
import { importPdf } from '../src/pdf/import-pdf.ts';
const draft = await importPdf(new Uint8Array(readFileSync(process.argv[2]!)), { fileName: process.argv[2]!, sha256: null, });
console.log(JSON.stringify(draft.plan, null, 1));
console.log(draft.legend.join(', '));
console.log(draft.issues);
for (const w of draft.workouts) console.log(w.key, w.date, w.type?.padEnd(10), String(w.distance?.value)+w.distance?.unit, '|', w.title, '|', w.rawTitle);
console.log(draft.weeks.map(w=>`${w.number}:${w.startDate}:${w.restDays.join('')}`).join(' '));
