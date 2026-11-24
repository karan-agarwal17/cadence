import { handleFetch, isAllowedUrl, type FetchDeps } from './handler.ts';

const ICS = 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR\r\n';
const SECRET = 'https://cal.example.com/feeds/s3cr3t-token/runna.ics';
const post = (body: unknown) => new Request('http://x/fetch-calendar', { method: 'POST', body: JSON.stringify(body) });
const deps = (o: Partial<FetchDeps> = {}): FetchDeps => ({
  getUserId: async () => 'u1',
  fetch: async () => new Response(ICS, { status: 200 }),
  ...o,
});
const assert = (c: unknown, m: string) => {
  if (!c) throw new Error(m);
};

Deno.test('returns calendar text for a valid link', async () => {
  const res = await handleFetch(post({ url: SECRET }), deps());
  assert(res.status === 200, `status ${res.status}`);
  assert((await res.json()).ics === ICS, 'body');
});

Deno.test('accepts webcal:// links', () => {
  assert(isAllowedUrl('webcal://cal.example.com/x.ics')?.protocol === 'https:', 'webcal');
});

Deno.test('requires sign-in', async () => {
  const res = await handleFetch(post({ url: SECRET }), deps({ getUserId: async () => null }));
  assert(res.status === 401, `status ${res.status}`);
});

Deno.test('refuses http, internal hosts and credentials in URLs', () => {
  for (const bad of ['http://cal.example.com/x', 'https://localhost/x', 'https://127.0.0.1/x', 'https://10.1.2.3/x', 'https://192.168.1.1/x', 'https://169.254.169.254/latest', 'https://[::1]/x', 'https://u:p@cal.example.com/x', 'https://intranet/x', 'https://db.internal/x']) {
    assert(isAllowedUrl(bad) === null, `should refuse ${bad}`);
  }
});

Deno.test('does not follow redirects to internal hosts', async () => {
  const res = await handleFetch(post({ url: SECRET }), deps({ fetch: async () => new Response(null, { status: 302, headers: { location: 'https://169.254.169.254/' } }) }));
  assert(res.status === 502, `status ${res.status}`);
});

Deno.test('rejects responses that are not calendars', async () => {
  const res = await handleFetch(post({ url: SECRET }), deps({ fetch: async () => new Response('<html>login</html>') }));
  assert(res.status === 422, `status ${res.status}`);
});

Deno.test('never echoes the link in any error', async () => {
  const cases: Partial<FetchDeps>[] = [
    { fetch: async () => new Response('nope', { status: 404 }) },
    { fetch: async () => new Response('nope', { status: 500 }) },
    { fetch: async () => { throw new Error(`connect failed: ${SECRET}`); } },
    { fetch: async () => new Response('<html/>') },
  ];
  for (const c of cases) {
    const text = await (await handleFetch(post({ url: SECRET }), deps(c))).text();
    assert(!text.includes('s3cr3t-token'), `leaked: ${text}`);
  }
});
