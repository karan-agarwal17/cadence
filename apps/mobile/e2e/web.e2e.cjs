/* global __dirname, Buffer */
/**
 * End-to-end test of the web build on an emulated iPhone 15.
 *
 *   pnpm --filter @cadence/mobile test:e2e
 *
 * Supabase is replaced by an in-memory fake whose auth responses match the
 * real GoTrue API (status codes, error_code values), so sign-up, duplicate
 * accounts and wrong passwords behave as they do in production. Requires
 * Playwright with Chromium (`require('playwright')`).
 */
const { spawn, execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

let playwright;
try {
  playwright = require('playwright');
} catch {
  console.error('Playwright is not installed; skipping web e2e.');
  process.exit(1);
}
const { chromium, devices } = playwright;

const ROOT = path.join(__dirname, '..');
const FIXTURES = path.join(ROOT, '..', '..', 'packages', 'core', 'fixtures');
const SB = 'https://test-project.supabase.co';
const PORT = 8091;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cadence-e2e-'));
const shots = process.env.E2E_SCREENSHOTS;

execFileSync(process.execPath, ['--experimental-strip-types', '--no-warnings', path.join(__dirname, 'make-draft.ts'), path.join(tmp, 'draft.json')]);
const draft = JSON.parse(fs.readFileSync(path.join(tmp, 'draft.json'), 'utf8'));
const ics = fs.readFileSync(path.join(FIXTURES, 'synthetic-runna-half.ics'), 'utf8');

// ---------------------------------------------------------------------------
// Fake Supabase
// ---------------------------------------------------------------------------
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const users = new Map(); // email -> { id, password }
const db = { profiles: [], plans: [], workouts: [], activities: [], plan_imports: [] };
const calls = [];
let currentUser = null;
// Fake `strava` edge function: connecting "succeeds" at once; sync delivers queued runs.
const strava = { connected: false, pending: [], lastSyncedAt: null };

function sessionFor(u) {
  const now = Math.floor(Date.now() / 1000);
  const user = { id: u.id, aud: 'authenticated', role: 'authenticated', email: u.email, app_metadata: { provider: 'email' }, user_metadata: {}, identities: [{ id: u.id, provider: 'email' }], created_at: new Date().toISOString() };
  const token = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: u.id, aud: 'authenticated', role: 'authenticated', email: u.email, exp: now + 3600, iat: now })}.sig`;
  return { access_token: token, token_type: 'bearer', expires_in: 3600, expires_at: now + 3600, refresh_token: `r-${u.id}`, user };
}
const goTrueError = (status, error_code, msg) => ({ status, body: { code: status, error_code, msg } });

async function handle(route) {
  const req = route.request();
  const url = new URL(req.url());
  const p = url.pathname;
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'cross-origin-resource-policy': 'cross-origin' };
  const reply = (status, body) => route.fulfill({ status, headers: { ...cors, 'content-type': 'application/json' }, body: body === null ? '' : JSON.stringify(body) });
  if (req.method() === 'OPTIONS') return route.fulfill({ status: 200, headers: cors });
  calls.push(`${req.method()} ${p}`);
  let body = {};
  if (/json/.test(req.headers()['content-type'] ?? '')) {
    try {
      body = JSON.parse(req.postData() || '{}');
    } catch {
      body = {};
    }
  }

  if (p === '/auth/v1/signup') {
    if (users.has(body.email)) {
      const e = goTrueError(422, 'user_already_exists', 'User already registered');
      return reply(e.status, e.body);
    }
    const u = { id: crypto.randomUUID(), email: body.email, password: body.password };
    users.set(body.email, u);
    db.profiles.push({ id: u.id, user_id: u.id, display_name: null, distance_unit: 'mi', week_starts_on: 1, voice_cues: true, haptics: true, created_at: new Date().toISOString(), updated_at: new Date().toISOString(), server_updated_at: new Date().toISOString(), deleted_at: null });
    currentUser = u;
    return reply(200, sessionFor(u));
  }
  if (p === '/auth/v1/token') {
    if (url.searchParams.get('grant_type') === 'password') {
      const u = users.get(body.email);
      if (!u || u.password !== body.password) {
        const e = goTrueError(400, 'invalid_credentials', 'Invalid login credentials');
        return reply(e.status, e.body);
      }
      currentUser = u;
      return reply(200, sessionFor(u));
    }
    return reply(200, sessionFor(currentUser));
  }
  if (p === '/auth/v1/logout') return reply(204, null);
  if (p === '/auth/v1/user') return reply(200, sessionFor(currentUser).user);
  if (p.startsWith('/storage/v1/object/')) return reply(200, { Key: p, Id: 'x' });
  if (p === '/functions/v1/parse-plan') return reply(200, { importId: crypto.randomUUID(), draft, previousImport: null });
  if (p === '/functions/v1/fetch-calendar') return reply(200, { ics });
  if (p === '/functions/v1/strava/status') return reply(200, { connected: strava.connected, athleteName: strava.connected ? 'Test Runner' : null, lastSyncedAt: strava.lastSyncedAt });
  if (p === '/functions/v1/strava/connect') {
    strava.connected = true;
    // Stands in for Strava's consent page + our callback, which redirect here.
    return reply(200, { url: `http://localhost:${PORT}/strava-connected?strava=connected` });
  }
  if (p === '/functions/v1/strava/sync') {
    if (!strava.connected) return reply(404, { error: 'not_connected' });
    const n = strava.pending.length;
    for (const a of strava.pending.splice(0)) db.activities.push({ ...a, user_id: currentUser.id, server_updated_at: new Date().toISOString() });
    strava.lastSyncedAt = new Date().toISOString();
    return reply(200, { imported: n, seen: n });
  }
  const m = /^\/rest\/v1\/(\w+)$/.exec(p);
  if (m) {
    const t = m[1];
    if (req.method() === 'GET') return reply(200, (db[t] ?? []).filter((r) => (t === 'profiles' ? r.id : r.user_id) === currentUser?.id));
    if (req.method() === 'POST') {
      for (const r of [].concat(body)) {
        const list = db[t];
        const i = list.findIndex((x) => x.id === r.id);
        const row = { ...r, user_id: t === 'profiles' ? r.id : r.user_id ?? currentUser.id, server_updated_at: new Date().toISOString() };
        if (i >= 0) list[i] = { ...list[i], ...row };
        else list.push(row);
      }
      return reply(201, []);
    }
    return reply(204, null);
  }
  return reply(404, { message: `not mocked: ${p}` });
}

// ---------------------------------------------------------------------------
// Steps
// ---------------------------------------------------------------------------
const results = [];
async function step(name, fn) {
  try {
    await fn();
    results.push(`  ✓ ${name}`);
  } catch (e) {
    results.push(`  ✗ ${name}\n      ${String(e.message).split('\n')[0]}`);
    throw e;
  }
}

(async () => {
  const server = spawn(process.execPath, [path.join(ROOT, 'scripts', 'serve-web.mjs'), String(PORT)], { stdio: 'ignore' });
  await new Promise((r) => setTimeout(r, 600));
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ ...devices['iPhone 15'], colorScheme: 'dark' });
  // The sample plan has fixed dates, so pin "today" to three weeks before week 1.
  // Without this the Plan tab opens on a different week depending on the real date.
  const today = new Date('2026-11-24T09:00:00Z');
  await ctx.clock.setSystemTime(today);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await ctx.route(`${SB}/**`, handle);
  const text = (t) => page.getByText(t, { exact: true }).first();
  const shot = async (n) => shots && (await page.waitForTimeout(500), await page.screenshot({ path: path.join(shots, `${n}.png`) }));
  const email = 'runner@example.com';
  const password = 'correct-horse-battery';
  let failed = false;

  try {
    await page.goto(`http://localhost:${PORT}/`);
    await step('sign-in screen loads, cross-origin isolated (SQLite)', async () => {
      await text('Train with intent.').waitFor({ timeout: 30000 });
      if (!(await page.evaluate(() => self.crossOriginIsolated))) throw new Error('not cross-origin isolated');
      if (await page.getByText('Email me a code').count()) throw new Error('email-code option should not be offered');
      await shot('01-sign-in');
    });

    await step('create account signs straight in', async () => {
      await text('Create an account').click();
      await page.getByPlaceholder('you@example.com').fill(email);
      await page.getByPlaceholder('Choose a password (8+ characters)').fill(password);
      await text('Create account').click();
      await text('No plan yet').waitFor({ timeout: 20000 });
    });

    await step('sign out returns to sign-in', async () => {
      await text('You').click();
      page.once('dialog', (d) => d.accept());
      await text('Sign out').click();
      await text('Train with intent.').waitFor({ timeout: 20000 });
    });

    await step('creating an account with an existing email switches to sign-in', async () => {
      await text('Create an account').click();
      await page.getByPlaceholder('you@example.com').fill(email);
      await page.getByPlaceholder('Choose a password (8+ characters)').fill('another-password');
      await text('Create account').click();
      await page.getByText('An account with this email already exists').waitFor({ timeout: 10000 });
      await text('Sign in').waitFor();
      await shot('02-account-exists');
    });

    await step('wrong password shows a clear error', async () => {
      await page.getByPlaceholder('Password').fill('wrong-password');
      await text('Sign in').click();
      await page.getByText('Wrong email or password.').waitFor({ timeout: 10000 });
    });

    await step('correct password signs in', async () => {
      await page.getByPlaceholder('Password').fill(password);
      await text('Sign in').click();
      await text('No plan yet').waitFor({ timeout: 20000 });
    });

    await step('PDF import reaches review', async () => {
      await text('Import a plan').click();
      const [chooser] = await Promise.all([page.waitForEvent('filechooser'), text('Choose PDF').click()]);
      await chooser.setFiles(path.join(FIXTURES, 'half-marathon-16wk.pdf'));
      await text('Review import').waitFor({ timeout: 30000 });
      // A clean import needs no ticking: it can be saved straight away.
      await page.getByText('All 32 sessions imported cleanly').waitFor({ timeout: 10000 });
      await text('Save plan').waitFor();
    });

    await step('calendar file merges steps and paces', async () => {
      const [chooser] = await Promise.all([page.waitForEvent('filechooser'), text('Choose .ics file').click()]);
      await chooser.setFiles(path.join(FIXTURES, 'synthetic-runna-half.ics'));
      await text('With steps').waitFor({ timeout: 15000 });
      await text('Tempo 2 Miles').click();
      await text('Repeat 2×').waitFor();
      await page.getByText('1.25mi').first().waitFor(); // exact distance, not rounded
      await page.getByText('6:55/mi · range 6:45–7:05/mi').first().waitFor();
    });

    await step('only flagged sessions need a tick, then the plan saves', async () => {
      await page.getByText(/flagged sessions? checked/).waitFor();
      await text('Strength Session').click();
      await text('Remove from plan').click();
      await text('Check all').click();
      await text('Save plan').click();
      await text('Week 1').waitFor({ timeout: 20000 });
      await shot('10-plan');
      if (shots) {
        await page.mouse.move(196, 500);
        await page.mouse.wheel(0, 700);
        await page.waitForTimeout(600);
        await shot('10b-plan-scrolled');
        await page.mouse.wheel(0, -2000);
        await page.waitForTimeout(400);
      }
    });

    await step('workout shows Runna steps', async () => {
      await page.getByText('Tempo 2 Miles').first().click();
      await text('From Runna calendar').waitFor({ timeout: 10000 });
      await shot('11-workout');
    });

    await step('data survives a reload (offline database) and syncs', async () => {
      await page.waitForTimeout(2500);
      await page.goto(`http://localhost:${PORT}/`);
      await page.getByText('Easy Run').first().waitFor({ timeout: 30000 });
      await shot('12-today');
      const tempo = db.workouts.find((w) => w.title === 'Tempo 2 Miles');
      if (db.plans.length !== 1 || db.workouts.length !== 32) throw new Error(`synced ${db.plans.length} plans / ${db.workouts.length} workouts`);
      if (tempo?.structure_origin !== 'runna-ics' || tempo?.structure?.kind !== 'custom') throw new Error('tempo structure not synced');
    });

    await step('Strava: one tap on Today connects, and a watch run ticks off its session', async () => {
      const target = db.workouts.filter((w) => w.status === 'planned' && w.distance_m && w.type === 'easy').sort((a, b) => a.scheduled_date.localeCompare(b.scheduled_date))[0];
      const ts = new Date().toISOString();
      strava.pending.push({
        id: crypto.randomUUID(), workout_id: null, started_at: `${target.scheduled_date}T07:00:00Z`, ended_at: `${target.scheduled_date}T07:45:00Z`,
        moving_seconds: 2580, distance_m: target.distance_m * 1.02, source: 'strava', external_id: '987654321', name: 'Morning Run', sport: 'Run',
        local_date: target.scheduled_date, elevation_gain_m: 31, average_heartrate: 148.2, max_heartrate: 171, step_results: [],
        splits: [1, 2, 3].map((i) => ({ unit: 'mi', index: i, distanceM: 1609, movingSeconds: 560 - i * 6, avgHr: 140 + i * 4 })),
        laps: [], route_polyline: '_p~iF~ps|U_ulLnnqC_mqNvxq`@', match_checked_at: null, perceived_effort: null, notes: null,
        created_at: ts, updated_at: ts, deleted_at: null,
      });
      await text('Track with your watch?').waitFor({ timeout: 20000 });
      await shot('13-strava-nudge');
      await text('Connect with Strava').click();
      await text('Strava connected').waitFor({ timeout: 20000 });
      await shot('14-strava-connected');
      // Back to the app by itself; the run is imported, matched and pushed.
      await page.getByText(/^Good (morning|afternoon|evening)/).first().waitFor({ timeout: 20000 });
      const deadline = Date.now() + 20000;
      while (Date.now() < deadline) {
        const a = db.activities.find((x) => x.external_id === '987654321');
        const w = db.workouts.find((x) => x.id === target.id);
        if (a?.workout_id === target.id && w?.status === 'completed') break;
        await page.waitForTimeout(500);
      }
      const a = db.activities.find((x) => x.external_id === '987654321');
      if (a?.workout_id !== target.id) throw new Error(`run not linked (workout_id ${a?.workout_id})`);
      if (db.workouts.find((x) => x.id === target.id)?.status !== 'completed') throw new Error('session not marked done');
      if (await page.getByText('Track with your watch?').count()) throw new Error('nudge should disappear once connected');
      await page.goto(`http://localhost:${PORT}/workout/${target.id}`);
      await text('Your run').waitFor({ timeout: 20000 });
      await text('View on Strava').waitFor();
      await page.getByText('avg heart rate', { exact: true }).waitFor();
      await shot('15-workout-run');
    });

    await step('guided run: countdown, live step, pause, hold to end, save', async () => {
      const target = db.workouts.find((w) => w.title === 'Tempo 2 Miles');
      await ctx.grantPermissions(['geolocation'], { origin: `http://localhost:${PORT}` });
      let lat = 51.5;
      await ctx.setGeolocation({ latitude: lat, longitude: -0.12, accuracy: 5 });
      await page.goto(`http://localhost:${PORT}/workout/${target.id}`);
      await text('Start run').click();
      await text('Start').waitFor({ timeout: 15000 });
      await shot('16-run-ready');
      await text('Start').click();
      await page.getByText(/^Step 1 of \d+$/).waitFor({ timeout: 10000 });
      // Run north at ~4 m/s for 12 s.
      for (let i = 0; i < 12; i++) {
        lat += 4 / 111195;
        await ctx.setGeolocation({ latitude: lat, longitude: -0.12, accuracy: 5 });
        await page.waitForTimeout(1000);
      }
      await shot('17-run-live');
      await text('Warm up · 1.25mi').waitFor({ timeout: 5000 });
      const dist = await page.getByText(/^\d+\.\d\d$/).first().textContent();
      if (!(Number(dist) > 0)) throw new Error(`distance not counting (${dist})`);
      await shot('17-run-live');
      await page.getByRole('button', { name: 'Pause' }).click();
      await page.getByText(/^Paused · Step 1 of/).waitFor();
      const hold = page.getByRole('button', { name: 'Hold to end run' });
      await hold.waitFor();
      await shot('18-run-paused');
      // A tap doesn't end the run; holding does.
      await hold.click();
      await page.waitForTimeout(400);
      if (await text('Save run').count()) throw new Error('a tap ended the run');
      const box = await hold.boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.waitForTimeout(1200);
      await page.mouse.up();
      await text('Save run').waitFor({ timeout: 5000 });
      await shot('19-run-summary');
      await text('Save run').click();
      // The workout screen underneath updates too, so look only at what's visible.
      await page.getByText(/recorded in Cadence/).filter({ visible: true }).first().waitFor({ timeout: 15000 });
      const deadline = Date.now() + 15000;
      while (Date.now() < deadline && !db.activities.some((x) => x.source === 'app')) await page.waitForTimeout(500);
      const run = db.activities.find((x) => x.source === 'app');
      if (!run || run.workout_id !== target.id) throw new Error('recorded run not synced');
      if (!(run.distance_m > 30)) throw new Error(`recorded distance ${run.distance_m}`);
      if (!Array.isArray(run.step_results) || run.step_results.length < 2) throw new Error('step results missing');
      await shot('20-workout-after-run');
    });

    await step('home-screen mode: header clears the status bar, tab bar sits on the bottom edge', async () => {
      // An installed web app: full 393x852 screen, navigator.standalone, and (as on
      // iOS) env(safe-area-inset-*) reported as 0.
      const homeCtx = await browser.newContext({
        ...devices['iPhone 15'],
        viewport: { width: 393, height: 852 },
        screen: { width: 393, height: 852 },
        colorScheme: 'dark',
      });
      await homeCtx.clock.setSystemTime(today);
      await homeCtx.addInitScript(() => Object.defineProperty(navigator, 'standalone', { get: () => true }));
      await homeCtx.route(`${SB}/**`, handle);
      const home = await homeCtx.newPage();
      home.on('pageerror', (e) => errors.push(e.message));
      await home.goto(`http://localhost:${PORT}/`);
      await home.getByText('Train with intent.', { exact: true }).waitFor({ timeout: 30000 });
      if (!(await home.evaluate(() => document.documentElement.classList.contains('standalone')))) throw new Error('standalone mode not detected');
      const rootHeight = await home.evaluate(() => document.getElementById('root').getBoundingClientRect().height);
      if (Math.round(rootHeight) !== 852) throw new Error(`root height ${rootHeight}, expected full screen 852`);
      await home.getByPlaceholder('you@example.com').fill(email);
      await home.getByPlaceholder('Password').fill(password);
      await home.getByText('Sign in', { exact: true }).click();
      const greeting = home.getByText(/^Good (morning|afternoon|evening)/).first();
      await greeting.waitFor({ timeout: 30000 });
      const g = await greeting.boundingBox();
      // Status bar (59) + iOS's blur band below it (32): nothing should sit in either at rest.
      if (!g || g.y < 91) throw new Error(`header top at ${g?.y}, inside the status bar or its blur band (needs >= 91)`);
      const date = await home.getByText(/^(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday), /).first().boundingBox();
      if (!date || date.y <= g.y) throw new Error('date should sit under the title');
      const tab = await home.getByRole('tab', { name: 'Today' }).boundingBox();
      if (!tab || tab.y + tab.height > 852 - 34 + 1) throw new Error(`tab bar content at ${tab && tab.y + tab.height}, overlaps the home indicator`);
      if (tab.y + tab.height < 852 - 34 - 12) throw new Error(`tab bar floats ${852 - 34 - (tab.y + tab.height)}px above the home indicator`);
      if (shots) await home.screenshot({ path: path.join(shots, '03-home-screen-today.png') });
      await home.getByText('Plan', { exact: true }).click();
      await home.getByText('Half Marathon Plan').first().waitFor({ timeout: 20000 });
      const ph = await home.getByText('Half Marathon Plan').first().boundingBox();
      if (!ph || ph.y < 91) throw new Error(`plan header top at ${ph?.y}, inside the status bar or its blur band`);
      await home.getByRole('button', { name: 'Import a plan' }).filter({ visible: true }).first().click();
      const title = home.getByText('Import a plan', { exact: true }).last();
      await title.waitFor();
      const t = await title.boundingBox();
      if (!t || t.y < 91) throw new Error(`import sheet title at ${t?.y}, inside the status bar or its blur band`);
      if (shots) await home.screenshot({ path: path.join(shots, '04-home-screen-import.png') });
      await homeCtx.close();
    });

    await step('no runtime errors', async () => {
      // The duplicate sign-up (422) and wrong password (400) are triggered on purpose above.
      const expected = /Failed to load resource: the server responded with a status of (422|400)/;
      const real = errors.filter((e) => !expected.test(e));
      if (real.length) throw new Error(real.join(' | '));
      if (errors.length !== 2) throw new Error(`expected exactly 2 deliberate auth errors, saw ${errors.length}`);
    });
  } catch {
    failed = true;
  } finally {
    await browser.close();
    server.kill();
  }
  console.log(`Web e2e (iPhone 15, Chromium)\n${results.join('\n')}`);
  process.exit(failed ? 1 : 0);
})();
