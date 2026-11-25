import type { ActivityRow } from '../_shared/core/strava/map.ts';
import { handleStrava, readState, returnTarget, signState, stableId, webhookToken, type Connection, type StravaDeps } from './handler.ts';

const assert = (c: unknown, m: string) => {
  if (!c) throw new Error(m);
};
const NOW = new Date('2026-11-25T12:00:00Z');
const SECRET = 'client-secret';
const FN = 'https://ref.supabase.co/functions/v1/strava';

function memoryStore(initial: Connection[] = []) {
  const conns = new Map(initial.map((c) => [c.user_id, c]));
  const rows: ActivityRow[] = [];
  const store = {
    conns,
    rows,
    getByUser: async (u: string) => conns.get(u) ?? null,
    getByAthlete: async (a: number) => [...conns.values()].find((c) => c.athlete_id === a) ?? null,
    save: async (c: Connection) => {
      for (const [k, v] of conns) if (v.athlete_id === c.athlete_id && k !== c.user_id) conns.delete(k);
      conns.set(c.user_id, c);
    },
    remove: async (u: string) => void conns.delete(u),
    existingExternalIds: async (u: string, ids: string[]) => new Set(rows.filter((r) => r.user_id === u && ids.includes(r.external_id)).map((r) => r.external_id)),
    insertActivities: async (list: ActivityRow[]) => {
      let n = 0;
      for (const r of list) {
        if (rows.some((x) => x.user_id === r.user_id && x.external_id === r.external_id)) continue;
        rows.push(r);
        n++;
      }
      return n;
    },
    markSynced: async (u: string, at: string) => {
      const c = conns.get(u);
      if (c) conns.set(u, { ...c, last_synced_at: at });
    },
  };
  return store;
}

const conn = (o: Partial<Connection> = {}): Connection => ({
  user_id: 'u1',
  athlete_id: 42,
  athlete_name: 'Karan A',
  access_token: 'at',
  refresh_token: 'rt',
  expires_at: '2026-11-25T18:00:00Z',
  scope: 'read,activity:read_all',
  last_synced_at: null,
  ...o,
});

const run = (id: number, date: string, sport = 'Run') => ({
  id,
  name: `Run ${id}`,
  sport_type: sport,
  start_date: `${date}T07:00:00Z`,
  start_date_local: `${date}T07:00:00Z`,
  elapsed_time: 1900,
  moving_time: 1800,
  distance: 5000,
});

type Call = { url: string; init?: RequestInit };

function deps(store: ReturnType<typeof memoryStore>, o: Partial<StravaDeps> & { routes?: (url: string, init?: RequestInit) => Response | null } = {}) {
  const calls: Call[] = [];
  const pending: Promise<unknown>[] = [];
  const d: StravaDeps = {
    clientId: '123',
    clientSecret: SECRET,
    functionUrl: FN,
    getUserId: async (req) => (req.headers.get('Authorization') === 'Bearer good' ? 'u1' : null),
    store,
    now: () => NOW,
    background: (p) => void pending.push(p),
    fetch: async (url, init) => {
      calls.push({ url, init });
      const r = o.routes?.(url, init);
      if (r) return r;
      if (url.startsWith('https://www.strava.com/api/v3/athlete/activities')) return Response.json([run(1, '2026-11-24'), run(2, '2026-11-23', 'Ride')]);
      if (url.startsWith('https://www.strava.com/api/v3/activities/')) {
        const id = Number(url.split('/').pop());
        return Response.json({ ...run(id, '2026-11-24'), splits_metric: [{ distance: 1000, moving_time: 360, split: 1 }] });
      }
      if (url === 'https://www.strava.com/oauth/token') {
        return Response.json({ access_token: 'new-at', refresh_token: 'new-rt', expires_at: NOW.getTime() / 1000 + 21600, athlete: { id: 42, firstname: 'Karan', lastname: 'A' } });
      }
      if (url.startsWith('https://www.strava.com/api/v3/push_subscriptions')) return Response.json([]);
      return new Response('nope', { status: 404 });
    },
    ...o,
  };
  return { d, calls, pending };
}

const post = (path: string, body: unknown = {}, headers: Record<string, string> = { Authorization: 'Bearer good' }) =>
  new Request(`https://ref.supabase.co/strava/${path}`, { method: 'POST', body: JSON.stringify(body), headers });

Deno.test('every account route requires sign-in', async () => {
  const { d } = deps(memoryStore());
  for (const p of ['connect', 'status', 'sync', 'disconnect']) {
    const res = await handleStrava(post(p, {}, {}), d);
    assert(res.status === 401, `${p}: ${res.status}`);
  }
});

Deno.test('connect returns Strava consent URL with a signed, expiring state', async () => {
  const { d } = deps(memoryStore());
  const res = await handleStrava(post('connect', {}, { Authorization: 'Bearer good', Origin: 'https://cadence.vercel.app' }), d);
  assert(res.status === 200, `status ${res.status}`);
  const url = new URL((await res.json()).url);
  assert(url.origin + url.pathname === 'https://www.strava.com/oauth/authorize', url.toString());
  assert(url.searchParams.get('redirect_uri') === `${FN}/callback`, 'redirect');
  assert(url.searchParams.get('scope') === 'read,activity:read_all', 'scope');
  const state = await readState(SECRET, url.searchParams.get('state')!, NOW);
  assert(state?.u === 'u1' && state.r === 'https://cadence.vercel.app/strava-connected', JSON.stringify(state));
  assert((await readState(SECRET, url.searchParams.get('state')!, new Date(NOW.getTime() + 16 * 60_000))) === null, 'state should expire');
  assert(!JSON.stringify(await res.text().catch(() => '')).includes(SECRET), 'secret');
});

Deno.test('connect from the native app uses the mobile consent page', async () => {
  const { d } = deps(memoryStore());
  const res = await handleStrava(post('connect', { returnTo: 'cadence://strava-connected' }), d);
  assert(new URL((await res.json()).url).pathname === '/oauth/mobile/authorize', 'mobile');
});

Deno.test('return targets are limited to the app itself', () => {
  assert(returnTarget(undefined, 'https://a.vercel.app') === 'https://a.vercel.app/strava-connected', 'https');
  assert(returnTarget(undefined, 'http://localhost:8081') === 'http://localhost:8081/strava-connected', 'localhost');
  assert(returnTarget(undefined, 'http://evil.com') === null, 'http');
  assert(returnTarget('https://evil.com', null) === null, 'arbitrary');
  assert(returnTarget('cadence://strava-connected', null) === 'cadence://strava-connected', 'scheme');
  assert(returnTarget('cadence://x?next=https://evil.com', null) === null, 'scheme with query');
});

Deno.test('a tampered state is refused', async () => {
  const s = await signState(SECRET, { u: 'u1', r: 'https://a.app/strava-connected', e: NOW.getTime() + 60_000 });
  const forged = await signState('other', { u: 'attacker', r: 'https://evil.com', e: NOW.getTime() + 60_000 });
  assert((await readState(SECRET, s, NOW))?.u === 'u1', 'valid');
  assert((await readState(SECRET, forged, NOW)) === null, 'forged');
  const { d } = deps(memoryStore());
  const res = await handleStrava(new Request(`https://ref.supabase.co/strava/callback?code=c&scope=read,activity:read_all&state=${forged}`), d);
  assert(res.status === 400, `status ${res.status}`);
});

Deno.test('callback stores tokens, redirects to the app, then imports runs in the background', async () => {
  const store = memoryStore();
  const { d, pending, calls } = deps(store);
  const state = await signState(SECRET, { u: 'u1', r: 'https://a.app/strava-connected', e: NOW.getTime() + 60_000 });
  const res = await handleStrava(new Request(`https://ref.supabase.co/strava/callback?code=abc&scope=read,activity:read_all&state=${state}`), d);
  assert(res.status === 302, `status ${res.status}`);
  assert(res.headers.get('Location') === 'https://a.app/strava-connected?strava=connected', res.headers.get('Location')!);
  assert(store.conns.get('u1')?.access_token === 'new-at', 'token saved');
  await Promise.all(pending);
  assert(store.rows.length === 1 && store.rows[0]!.external_id === '1', `rows ${store.rows.length}`);
  assert(store.rows[0]!.splits.length === 1, 'detail fetched');
  const sub = calls.find((c) => c.url === 'https://www.strava.com/api/v3/push_subscriptions' && c.init?.method === 'POST');
  assert(sub && String(sub.init!.body).includes(encodeURIComponent(`${FN}/webhook`)), 'webhook registered');
  // The token request carries the secret; no redirect or response does.
  assert(!res.headers.get('Location')!.includes('new-at'), 'no token in redirect');
});

Deno.test('callback with a denied or read-only grant goes back with a reason', async () => {
  const { d } = deps(memoryStore());
  const state = await signState(SECRET, { u: 'u1', r: 'cadence://strava-connected', e: NOW.getTime() + 60_000 });
  const denied = await handleStrava(new Request(`https://x/strava/callback?error=access_denied&state=${state}`), d);
  assert(denied.headers.get('Location') === 'cadence://strava-connected?strava=denied', 'denied');
  const scope = await handleStrava(new Request(`https://x/strava/callback?code=c&scope=read&state=${state}`), d);
  assert(scope.headers.get('Location') === 'cadence://strava-connected?strava=scope', 'scope');
});

Deno.test('sync is idempotent, skips non-runs, and refreshes expired tokens', async () => {
  const store = memoryStore([conn({ expires_at: '2026-11-25T11:00:00Z' })]);
  const { d, calls } = deps(store);
  const first = await (await handleStrava(post('sync'), d)).json();
  assert(first.imported === 1 && first.seen === 1, JSON.stringify(first));
  assert(store.conns.get('u1')!.access_token === 'new-at', 'refreshed');
  const second = await (await handleStrava(post('sync'), d)).json();
  assert(second.imported === 0, JSON.stringify(second));
  const ids = new Set(store.rows.map((r) => r.id));
  assert(ids.size === 1 && [...ids][0] === (await stableId('u1', '1')), 'stable id');
  const list = calls.filter((c) => c.url.includes('/athlete/activities'));
  assert(list[1]!.url.includes(`after=${Math.floor((NOW.getTime() - 3 * 86400000) / 1000)}`), list[1]!.url);
});

Deno.test('a revoked token disconnects and asks to reconnect', async () => {
  const store = memoryStore([conn()]);
  const { d } = deps(store, { routes: (u) => (u.includes('/athlete/activities') ? new Response('', { status: 401 }) : null) });
  const res = await handleStrava(post('sync'), d);
  assert(res.status === 409, `status ${res.status}`);
  assert(!store.conns.has('u1'), 'removed');
});

Deno.test('status never exposes tokens', async () => {
  const { d } = deps(memoryStore([conn()]));
  const text = await (await handleStrava(post('status'), d)).text();
  assert(text.includes('"connected":true') && text.includes('Karan A'), text);
  assert(!text.includes('"at"') && !text.includes('rt'), text);
});

Deno.test('disconnect revokes at Strava and forgets tokens', async () => {
  const store = memoryStore([conn()]);
  const { d, calls } = deps(store);
  const res = await handleStrava(post('disconnect'), d);
  assert(res.status === 200, 'ok');
  assert(calls.some((c) => c.url === 'https://www.strava.com/oauth/deauthorize'), 'deauthorized');
  assert(!store.conns.has('u1'), 'removed');
});

Deno.test('webhook verification needs our token', async () => {
  const { d } = deps(memoryStore());
  const good = await webhookToken(SECRET);
  const ok = await handleStrava(new Request(`https://x/strava/webhook?hub.mode=subscribe&hub.verify_token=${good}&hub.challenge=xyz`), d);
  assert(ok.status === 200 && (await ok.json())['hub.challenge'] === 'xyz', 'challenge');
  const bad = await handleStrava(new Request('https://x/strava/webhook?hub.mode=subscribe&hub.verify_token=nope&hub.challenge=xyz'), d);
  assert(bad.status === 403, 'forbidden');
});

Deno.test('webhook imports a new run and handles deauthorization', async () => {
  const store = memoryStore([conn()]);
  const { d, pending } = deps(store);
  const ev = (body: unknown) => new Request('https://x/strava/webhook', { method: 'POST', body: JSON.stringify(body) });
  const res = await handleStrava(ev({ object_type: 'activity', aspect_type: 'create', object_id: 77, owner_id: 42 }), d);
  assert(res.status === 200, 'ack');
  await Promise.all(pending);
  assert(store.rows.some((r) => r.external_id === '77'), 'imported');
  await handleStrava(ev({ object_type: 'athlete', aspect_type: 'update', object_id: 42, owner_id: 42, updates: { authorized: 'false' } }), d);
  await Promise.all(pending);
  assert(!store.conns.has('u1'), 'deauthorized');
  // Unknown athletes are acknowledged and ignored.
  assert((await handleStrava(ev({ object_type: 'activity', aspect_type: 'create', object_id: 1, owner_id: 999 }), d)).status === 200, 'unknown');
});
