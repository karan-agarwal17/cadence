import { fromStravaActivity, isStravaRun, type ActivityRow, type StravaActivity } from '../_shared/core/strava/map.ts';

/**
 * /strava/*: connects a Cadence account to Strava and imports runs.
 *
 *   POST /connect     (signed in)  -> { url }  Strava's consent page
 *   GET  /callback    (Strava)     -> stores tokens, redirects back to the app
 *   POST /sync        (signed in)  -> imports new runs since the last sync
 *   POST /status      (signed in)  -> { connected, athleteName, lastSyncedAt }
 *   POST /disconnect  (signed in)  -> revokes access and forgets the tokens
 *   GET|POST /webhook (Strava)     -> new runs arrive without opening the app
 *
 * Tokens never leave the server: they live in `strava_connections`, which only
 * the service role can read. The OAuth `state` is signed and expires, so a
 * callback can only complete a connection this server started.
 */

export interface Connection {
  user_id: string;
  athlete_id: number;
  athlete_name: string | null;
  access_token: string;
  refresh_token: string;
  expires_at: string;
  scope: string;
  last_synced_at: string | null;
}

export interface Store {
  getByUser(userId: string): Promise<Connection | null>;
  getByAthlete(athleteId: number): Promise<Connection | null>;
  /** Upserts by user. An athlete already linked to another account is moved to this one. */
  save(conn: Connection): Promise<void>;
  remove(userId: string): Promise<void>;
  existingExternalIds(userId: string, ids: string[]): Promise<Set<string>>;
  /** Inserts rows, skipping any that already exist. Returns how many were new. */
  insertActivities(rows: ActivityRow[]): Promise<number>;
  markSynced(userId: string, at: string): Promise<void>;
}

export interface StravaDeps {
  clientId: string;
  clientSecret: string;
  /** Public URL of this function, e.g. https://<ref>.supabase.co/functions/v1/strava */
  functionUrl: string;
  getUserId(req: Request): Promise<string | null>;
  store: Store;
  fetch(url: string, init?: RequestInit): Promise<Response>;
  now(): Date;
  /** Keeps work running after the response is sent (EdgeRuntime.waitUntil). */
  background(p: Promise<unknown>): void;
}

const API = 'https://www.strava.com/api/v3';
const OAUTH = 'https://www.strava.com/oauth';
const SCOPE = 'read,activity:read_all';
const STATE_TTL_MS = 15 * 60 * 1000;
const FIRST_SYNC_DAYS = 120;
const OVERLAP_DAYS = 3;
const MAX_PAGES = 5;
const MAX_DETAILS = 25;

export const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

// ---------------------------------------------------------------------------
// Crypto helpers
// ---------------------------------------------------------------------------

const enc = new TextEncoder();

function b64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromB64url(s: string): string {
  const pad = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4);
  return atob(pad);
}

async function hmac(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64url(new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(data))));
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Same Strava run -> same row id, so imports are idempotent. */
export async function stableId(userId: string, externalId: string): Promise<string> {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(`strava:${userId}:${externalId}`)));
  h[6] = (h[6]! & 0x0f) | 0x50;
  h[8] = (h[8]! & 0x3f) | 0x80;
  const hex = [...h.slice(0, 16)].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export const webhookToken = (secret: string) => hmac(secret, 'cadence-strava-webhook').then((s) => s.slice(0, 32));

interface StatePayload {
  u: string;
  r: string;
  e: number;
}

export async function signState(secret: string, p: StatePayload): Promise<string> {
  const body = b64url(enc.encode(JSON.stringify(p)));
  return `${body}.${await hmac(secret, body)}`;
}

export async function readState(secret: string, state: string, now: Date): Promise<StatePayload | null> {
  const [body, sig] = state.split('.');
  if (!body || !sig) return null;
  if (!safeEqual(sig, await hmac(secret, body))) return null;
  try {
    const p = JSON.parse(fromB64url(body)) as StatePayload;
    if (typeof p.u !== 'string' || typeof p.r !== 'string' || typeof p.e !== 'number' || p.e < now.getTime()) return null;
    return p;
  } catch {
    return null;
  }
}

/**
 * Where to send the runner after Strava. Only the app itself: the native
 * scheme, or the web origin the connect request came from.
 */
export function returnTarget(requested: unknown, origin: string | null): string | null {
  if (typeof requested === 'string' && /^cadence:\/\/[\w/-]*$/.test(requested)) return requested;
  if (!origin) return null;
  let o: URL;
  try {
    o = new URL(origin);
  } catch {
    return null;
  }
  const local = o.protocol === 'http:' && (o.hostname === 'localhost' || o.hostname === '127.0.0.1');
  if (o.protocol !== 'https:' && !local) return null;
  return `${o.origin}/strava-connected`;
}

function withQuery(target: string, params: Record<string, string>): string {
  const q = new URLSearchParams(params).toString();
  return `${target}${target.includes('?') ? '&' : '?'}${q}`;
}

const redirect = (to: string) => new Response(null, { status: 302, headers: { Location: to, 'Cache-Control': 'no-store' } });

// ---------------------------------------------------------------------------
// Strava calls
// ---------------------------------------------------------------------------

class StravaError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function tokenRequest(deps: StravaDeps, params: Record<string, string>) {
  const res = await deps.fetch(`${OAUTH}/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: deps.clientId, client_secret: deps.clientSecret, ...params }).toString(),
  });
  if (!res.ok) throw new StravaError(res.status, 'token');
  return (await res.json()) as {
    access_token: string;
    refresh_token: string;
    expires_at: number;
    athlete?: { id: number; firstname?: string; lastname?: string };
  };
}

async function freshToken(deps: StravaDeps, conn: Connection): Promise<Connection> {
  if (Date.parse(conn.expires_at) - 120_000 > deps.now().getTime()) return conn;
  const t = await tokenRequest(deps, { grant_type: 'refresh_token', refresh_token: conn.refresh_token });
  const next = { ...conn, access_token: t.access_token, refresh_token: t.refresh_token, expires_at: new Date(t.expires_at * 1000).toISOString() };
  await deps.store.save(next);
  return next;
}

async function api<T>(deps: StravaDeps, token: string, path: string): Promise<T> {
  const res = await deps.fetch(`${API}${path}`, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new StravaError(res.status, path.split('?')[0]!);
  return (await res.json()) as T;
}

async function toRows(userId: string, list: StravaActivity[], now: Date): Promise<ActivityRow[]> {
  return Promise.all(list.map(async (a) => fromStravaActivity(a, { id: await stableId(userId, String(a.id)), userId }, now)));
}

/** Imports runs since the last sync (or the last few months on first connect). */
export async function syncConnection(deps: StravaDeps, conn: Connection): Promise<{ imported: number; seen: number }> {
  const c = await freshToken(deps, conn);
  const now = deps.now();
  const sinceMs = c.last_synced_at ? Date.parse(c.last_synced_at) - OVERLAP_DAYS * 86_400_000 : now.getTime() - FIRST_SYNC_DAYS * 86_400_000;
  const after = Math.floor(sinceMs / 1000);
  const runs: StravaActivity[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const list = await api<StravaActivity[]>(deps, c.access_token, `/athlete/activities?after=${after}&per_page=100&page=${page}`);
    runs.push(...list.filter(isStravaRun));
    if (list.length < 100) break;
  }
  const existing = await deps.store.existingExternalIds(c.user_id, runs.map((r) => String(r.id)));
  const fresh = runs.filter((r) => !existing.has(String(r.id))).sort((a, b) => b.start_date.localeCompare(a.start_date));
  // Full detail (splits, laps, full route) for the newest; the rest keep their summary.
  const detailed: StravaActivity[] = [];
  for (const [i, r] of fresh.entries()) {
    if (i < MAX_DETAILS) {
      try {
        detailed.push(await api<StravaActivity>(deps, c.access_token, `/activities/${r.id}`));
        continue;
      } catch (e) {
        if (e instanceof StravaError && e.status === 429) {
          detailed.push(...fresh.slice(i));
          break;
        }
        if (e instanceof StravaError && e.status === 401) throw e;
      }
    }
    detailed.push(r);
  }
  const imported = detailed.length ? await deps.store.insertActivities(await toRows(c.user_id, detailed, now)) : 0;
  await deps.store.markSynced(c.user_id, now.toISOString());
  return { imported, seen: runs.length };
}

/** Makes sure Strava pushes new activities to us. One subscription per app; safe to call repeatedly. */
export async function ensureWebhook(deps: StravaDeps): Promise<void> {
  const q = new URLSearchParams({ client_id: deps.clientId, client_secret: deps.clientSecret });
  const res = await deps.fetch(`${API}/push_subscriptions?${q}`);
  if (!res.ok) return;
  const subs = (await res.json()) as { id: number; callback_url: string }[];
  const callback = `${deps.functionUrl}/webhook`;
  if (subs.some((s) => s.callback_url === callback)) return;
  for (const s of subs) {
    // Strava allows one subscription per app; replace a stale one.
    await deps.fetch(`${API}/push_subscriptions/${s.id}?${q}`, { method: 'DELETE' });
  }
  await deps.fetch(`${API}/push_subscriptions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: deps.clientId, client_secret: deps.clientSecret, callback_url: callback, verify_token: await webhookToken(deps.clientSecret) }).toString(),
  });
}

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

function route(req: Request): string {
  const parts = new URL(req.url).pathname.split('/').filter(Boolean);
  const i = parts.lastIndexOf('strava');
  return parts[i + 1] ?? '';
}

async function connect(req: Request, deps: StravaDeps, userId: string): Promise<Response> {
  let body: { returnTo?: unknown } = {};
  try {
    body = await req.json();
  } catch {
    // empty body is fine
  }
  const target = returnTarget(body.returnTo, req.headers.get('Origin'));
  if (!target) return json(400, { error: 'bad_return', message: 'Open Cadence from its own address to connect Strava.' });
  const state = await signState(deps.clientSecret, { u: userId, r: target, e: deps.now().getTime() + STATE_TTL_MS });
  const native = target.startsWith('cadence://');
  const url = new URL(`${OAUTH}/${native ? 'mobile/' : ''}authorize`);
  url.search = new URLSearchParams({
    client_id: deps.clientId,
    redirect_uri: `${deps.functionUrl}/callback`,
    response_type: 'code',
    approval_prompt: 'auto',
    scope: SCOPE,
    state,
  }).toString();
  return json(200, { url: url.toString() });
}

async function callback(req: Request, deps: StravaDeps): Promise<Response> {
  const q = new URL(req.url).searchParams;
  const state = await readState(deps.clientSecret, q.get('state') ?? '', deps.now());
  if (!state) return json(400, { error: 'bad_state', message: 'This Strava link has expired. Start again from Cadence.' });
  if (q.get('error')) return redirect(withQuery(state.r, { strava: 'denied' }));
  const scope = q.get('scope') ?? '';
  if (!/activity:read(_all)?/.test(scope)) return redirect(withQuery(state.r, { strava: 'scope' }));
  const code = q.get('code');
  if (!code) return redirect(withQuery(state.r, { strava: 'error' }));
  let t;
  try {
    t = await tokenRequest(deps, { grant_type: 'authorization_code', code });
  } catch {
    return redirect(withQuery(state.r, { strava: 'error' }));
  }
  if (!t.athlete?.id) return redirect(withQuery(state.r, { strava: 'error' }));
  const conn: Connection = {
    user_id: state.u,
    athlete_id: t.athlete.id,
    athlete_name: [t.athlete.firstname, t.athlete.lastname].filter(Boolean).join(' ') || null,
    access_token: t.access_token,
    refresh_token: t.refresh_token,
    expires_at: new Date(t.expires_at * 1000).toISOString(),
    scope,
    last_synced_at: null,
  };
  await deps.store.save(conn);
  // First import and webhook set-up happen after the redirect, so the runner isn't kept waiting.
  deps.background(
    Promise.allSettled([syncConnection(deps, conn), ensureWebhook(deps)]),
  );
  return redirect(withQuery(state.r, { strava: 'connected' }));
}

async function webhook(req: Request, deps: StravaDeps): Promise<Response> {
  if (req.method === 'GET') {
    const q = new URL(req.url).searchParams;
    const token = q.get('hub.verify_token') ?? '';
    if (q.get('hub.mode') !== 'subscribe' || !safeEqual(token, await webhookToken(deps.clientSecret))) return json(403, { error: 'forbidden' });
    return json(200, { 'hub.challenge': q.get('hub.challenge') ?? '' });
  }
  let ev: { object_type?: string; aspect_type?: string; object_id?: number; owner_id?: number; updates?: Record<string, string> };
  try {
    ev = await req.json();
  } catch {
    return json(400, { error: 'bad_request' });
  }
  if (typeof ev.owner_id !== 'number') return json(200, { ok: true });
  const ownerId = ev.owner_id;
  // Strava wants a reply within 2 seconds; do the work afterwards.
  deps.background(
    (async () => {
      const conn = await deps.store.getByAthlete(ownerId);
      if (!conn) return;
      if (ev.object_type === 'athlete' && ev.updates?.authorized === 'false') {
        await deps.store.remove(conn.user_id);
        return;
      }
      if (ev.object_type === 'activity' && ev.aspect_type === 'create' && typeof ev.object_id === 'number') {
        const c = await freshToken(deps, conn);
        const a = await api<StravaActivity>(deps, c.access_token, `/activities/${ev.object_id}`);
        if (isStravaRun(a)) await deps.store.insertActivities(await toRows(c.user_id, [a], deps.now()));
      }
    })().catch(() => undefined),
  );
  return json(200, { ok: true });
}

export async function handleStrava(req: Request, deps: StravaDeps): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  const r = route(req);
  if (r === 'callback' && req.method === 'GET') return callback(req, deps);
  if (r === 'webhook') return webhook(req, deps);
  if (req.method !== 'POST') return json(405, { error: 'method_not_allowed' });

  const userId = await deps.getUserId(req);
  if (!userId) return json(401, { error: 'unauthorized', message: 'Sign in again.' });

  switch (r) {
    case 'connect':
      return connect(req, deps, userId);
    case 'status': {
      const c = await deps.store.getByUser(userId);
      return json(200, { connected: !!c, athleteName: c?.athlete_name ?? null, lastSyncedAt: c?.last_synced_at ?? null });
    }
    case 'sync': {
      const c = await deps.store.getByUser(userId);
      if (!c) return json(404, { error: 'not_connected' });
      try {
        return json(200, await syncConnection(deps, c));
      } catch (e) {
        if (e instanceof StravaError && e.status === 401) {
          await deps.store.remove(userId);
          return json(409, { error: 'reconnect', message: 'Strava access was revoked. Connect again.' });
        }
        if (e instanceof StravaError && e.status === 429) return json(503, { error: 'rate_limited', message: 'Strava is busy. Try again in a few minutes.' });
        return json(502, { error: 'strava_unavailable', message: 'Couldn’t reach Strava.' });
      }
    }
    case 'disconnect': {
      const c = await deps.store.getByUser(userId);
      if (c) {
        await deps
          .fetch(`${OAUTH}/deauthorize`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({ access_token: c.access_token }).toString(),
          })
          .catch(() => undefined);
        await deps.store.remove(userId);
      }
      return json(200, { ok: true });
    }
    default:
      return json(404, { error: 'not_found' });
  }
}
