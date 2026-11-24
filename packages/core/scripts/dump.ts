import { readFileSync } from 'node:fs';
import { extractDocument } from '../src/pdf/extract.ts';
const d = await extractDocument(new Uint8Array(readFileSync(process.argv[2]!)));
const p = d.pages[Number(process.argv[3] ?? 1) - 1]!;
console.log(d.title, p.width, p.height);
console.log(p.bars.map(b => `${b.color} ${b.x0.toFixed(1)},${b.y0.toFixed(1)},${b.x1.toFixed(1)},${b.y1.toFixed(1)}`).join('\n'));
console.log(p.texts.map(t => `${JSON.stringify(t.text)} ${t.x.toFixed(1)},${t.y.toFixed(1)} s${t.size} ${t.font}`).join('\n'));
