/**
 * POST /fetch-calendar  { url: "https://…/calendar.ics" }  ->  { ics: "BEGIN:VCALENDAR…" }
 *
 * Used only by the web app: browsers can't download Runna's feed directly
 * because of cross-origin restrictions. The link is a secret, so this function:
 *   - requires a signed-in user;
 *   - never logs, stores or echoes the link (errors are generic);
 *   - accepts https only and refuses internal hosts;
 *   - returns only calendar data, under a size and time limit.
 */

export interface FetchDeps {
  getUserId(): Promise<string | null>;
  fetch(url: string, init: RequestInit): Promise<Response>;
}

export const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

const MAX_BYTES = 5 * 1024 * 1024;
const TIMEOUT_MS = 20_000;

export function isAllowedUrl(raw: string): URL | null {
  let u: URL;
  try {
    u = new URL(raw.trim().replace(/^webcal:\/\//i, 'https://'));
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || u.username || u.password) return null;
  const host = u.hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.internal') || host.endsWith('.local')) return null;
  // IP literals: only allow public IPv4; refuse IPv6 literals outright.
  if (host.startsWith('[') || host.includes(':')) return null;
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    if (a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224) return null;
  }
  if (!host.includes('.')) return null;
  return u;
}

async function readCapped(res: Response): Promise<string | null> {
  const reader = res.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const all = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    all.set(c, off);
    off += c.byteLength;
  }
  return new TextDecoder().decode(all);
}

export async function handleFetch(req: Request, deps: FetchDeps): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json(405, { error: 'method_not_allowed' });
  if (!(await deps.getUserId())) return json(401, { error: 'unauthorized', message: 'Sign in again.' });

  let body: { url?: unknown };
  try {
    body = await req.json();
  } catch {
    return json(400, { error: 'invalid_body', message: 'Expected a JSON body.' });
  }
  const target = typeof body.url === 'string' ? isAllowedUrl(body.url) : null;
  if (!target) return json(400, { error: 'invalid_url', message: 'The calendar link must be a public https:// or webcal:// link.' });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let res: Response;
  try {
    // redirect: 'manual' so a redirect can't send us to a host we haven't checked.
    res = await deps.fetch(target.toString(), { signal: controller.signal, redirect: 'manual', headers: { Accept: 'text/calendar, text/plain;q=0.9' } });
    if (res.status >= 300 && res.status < 400) {
      const next = res.headers.get('location');
      const hop = next ? isAllowedUrl(new URL(next, target).toString()) : null;
      if (!hop) return json(502, { error: 'redirect', message: 'Runna redirected the link somewhere unexpected.' });
      res = await deps.fetch(hop.toString(), { signal: controller.signal, redirect: 'manual', headers: { Accept: 'text/calendar, text/plain;q=0.9' } });
    }
  } catch {
    return json(502, { error: 'unreachable', message: "Couldn't reach the calendar. Check the link." });
  } finally {
    clearTimeout(timer);
  }

  if (res.status === 403 || res.status === 404) {
    return json(502, { error: 'refused', message: 'Runna refused the link. It may have been reset, or your subscription may have ended.' });
  }
  if (!res.ok) return json(502, { error: 'upstream', message: `The calendar server returned an error (${res.status}).` });
  const text = await readCapped(res);
  if (text === null) return json(413, { error: 'too_large', message: 'The calendar is unexpectedly large.' });
  if (!/BEGIN:VCALENDAR/i.test(text.slice(0, 2048))) return json(422, { error: 'not_calendar', message: "That link didn't return a calendar." });
  return json(200, { ics: text });
}
