// Produces the parse-plan response for the e2e test from the real PDF fixture.
import { readFileSync, writeFileSync } from 'node:fs';
import { importPdf } from '../../../packages/core/src/pdf/import-pdf.ts';

const out = process.argv[2]!;
const draft = await importPdf(new Uint8Array(readFileSync(new URL('../../../packages/core/fixtures/half-marathon-16wk.pdf', import.meta.url))), {
  fileName: 'Half_Marathon_Plan_Overview.pdf',
  sha256: 'a'.repeat(64),
  referenceDate: new Date('2026-11-24T00:00:00Z'),
});
writeFileSync(out, JSON.stringify(draft));
