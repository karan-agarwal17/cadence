import { handleParse, type ParseDeps } from './handler.ts';

const UID = '11111111-1111-1111-1111-111111111111';
const PATH = `${UID}/22222222-2222-2222-2222-222222222222.pdf`;
const fixture = await Deno.readFile(new URL('../../../packages/core/fixtures/half-marathon-16wk.pdf', import.meta.url));

function deps(overrides: Partial<ParseDeps> = {}): ParseDeps & { recorded: unknown[] } {
  const recorded: unknown[] = [];
  return {
    recorded,
    getUserId: async () => UID,
    download: async () => fixture,
    findPreviousImport: async () => null,
    recordImport: async (row) => {
      recorded.push(row);
      return 'import-1';
    },
    now: () => new Date('2026-11-24T00:00:00Z'),
    ...overrides,
  };
}
const post = (body: unknown) => new Request('http://x/parse-plan', { method: 'POST', body: JSON.stringify(body) });

Deno.test('parses a Runna PDF under Deno and records the draft', async () => {
  const d = deps();
  const res = await handleParse(post({ storagePath: PATH, fileName: 'Half.pdf' }), d);
  if (res.status !== 200) throw new Error(`status ${res.status}: ${await res.text()}`);
  const body = await res.json();
  if (body.draft.workouts.length !== 32) throw new Error('expected 32 workouts');
  if (body.draft.plan.raceDate !== '2027-04-03') throw new Error('race date');
  if (!/^[0-9a-f]{64}$/.test(body.draft.source.sha256)) throw new Error('sha');
  if (d.recorded.length !== 1) throw new Error('not recorded');
});

Deno.test('rejects paths outside the caller folder', async () => {
  const res = await handleParse(post({ storagePath: `33333333-3333-3333-3333-333333333333/22222222-2222-2222-2222-222222222222.pdf` }), deps());
  if (res.status !== 400) throw new Error(`status ${res.status}`);
});

Deno.test('requires auth', async () => {
  const res = await handleParse(post({ storagePath: PATH }), deps({ getUserId: async () => null }));
  if (res.status !== 401) throw new Error(`status ${res.status}`);
});

Deno.test('rejects non-PDF bytes', async () => {
  const res = await handleParse(post({ storagePath: PATH }), deps({ download: async () => new TextEncoder().encode('hello') }));
  if (res.status !== 415) throw new Error(`status ${res.status}`);
});

Deno.test('returns 422 for PDFs that are not a Runna overview', async () => {
  // A minimal one-page PDF with no plan content.
  const pdf = new TextEncoder().encode(
    '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF',
  );
  const res = await handleParse(post({ storagePath: PATH }), deps({ download: async () => pdf }));
  if (res.status !== 422) throw new Error(`status ${res.status}: ${await res.text()}`);
});
