import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { makeDb, makeEnv, seedWorld, PASSWORD } from './helpers.js';
import { createApp } from '../src/app.js';

let db, env, world, server, base;
const SECRET = 'x'.repeat(40);

before(async () => {
  db = await makeDb();
  env = makeEnv(db, '2026-11-04T15:00:00Z'); // Wednesday 10am EST
  world = await seedWorld(db);
  const app = createApp({ db, messenger: env.messenger, now: env.now, config: { sessionSecret: SECRET, production: false } });
  server = app.listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

async function call(path, { method = 'GET', body, cookie, form } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: {
      'X-Requested-With': 'totty',
      ...(form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : { 'Content-Type': 'application/json' }),
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: method === 'GET' ? undefined : form ? new URLSearchParams(form).toString() : body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* xml or empty */ }
  return { status: res.status, json, text, cookie: res.headers.get('set-cookie')?.split(';')[0] };
}

// Clients are created only by the online intake form (SPEC 5.1a), so tests that need one insert it directly.
async function mk(f) {
  const { rows: [row] } = await db.query(
    `INSERT INTO client (clinician_id, first_name, last_name, admission_date, latitude, longitude, timezone, notes, dob)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
    [world.clinician.id, f.first_name, f.last_name, f.admission_date, f.latitude, f.longitude, f.timezone, f.notes ?? null, f.dob ?? null]);
  return { status: 201, json: row };
}
const login = async (email = 'totty@example.test', password = PASSWORD) => (await call('/api/login', { method: 'POST', body: { email, password } }));

test('API requires a login', async () => {
  assert.equal((await call('/api/dashboard')).status, 401);
  assert.equal((await call('/api/clients')).status, 401);
});

test('login rejects a wrong password and sets an HttpOnly cookie on success', async () => {
  assert.equal((await login('totty@example.test', 'wrong password!!')).status, 401);
  const ok = await login();
  assert.equal(ok.status, 200);
  assert.ok(ok.cookie?.startsWith('totty_session='));
});

test('forged or tampered session cookies are rejected', async () => {
  const { cookie } = await login();
  assert.equal((await call('/api/dashboard', { cookie: cookie.slice(0, -3) + 'abc' })).status, 401);
  assert.equal((await call('/api/dashboard', { cookie: 'totty_session=e30.e30' })).status, 401);
});

test('state-changing requests need the X-Requested-With header', async () => {
  const { cookie } = await login();
  const res = await fetch(`${base}/api/clients`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: '{}' });
  assert.equal(res.status, 403);
});

test('client, contact, goal and reinforcement round trip; dashboard shows reinforcements on the card', async () => {
  const { cookie } = await login();
  const c = await mk({ first_name: 'Miri', last_name: 'Adler', admission_date: '2026-10-01', timezone: 'America/New_York', latitude: 40.6, longitude: -73.9 });
  assert.equal(c.status, 201);
  const id = c.json.id;
  const contact = await call(`/api/clients/${id}/contacts`, { method: 'POST', cookie, body: { name: 'Mrs. Adler', phone: '+15555550111' } });
  assert.equal(contact.status, 201);
  const goal = await call(`/api/clients/${id}/goals`, { method: 'POST', cookie, body: { contact_id: contact.json.id, title: 'Waves hello', response_type: 'yes_no', channel: 'sms', schedule_json: { days: [1, 3], time: '17:00' }, start_date: '2026-10-05' } });
  assert.equal(goal.status, 201);
  const badGoal = await call(`/api/clients/${id}/goals`, { method: 'POST', cookie, body: { contact_id: contact.json.id, title: 'x', response_type: 'both', channel: 'sms', schedule_json: { days: [9], time: '25:00' }, start_date: '2026-10-05' } });
  assert.equal(badGoal.status, 400);
  assert.equal((await call(`/api/clients/${id}/reinforcements`, { method: 'POST', cookie, body: { name: 'bubbles' } })).status, 201);

  const dash = await call('/api/dashboard', { cookie });
  const card = dash.json.clients.find((x) => x.id === id);
  assert.deepEqual(card.reinforcements.map((i) => i.name), ['bubbles']);

  const detail = await call(`/api/clients/${id}`, { cookie });
  assert.equal(detail.json.goals.length, 1);
  assert.equal(detail.json.contacts.length, 1);
});

test('archiving removes a client from the dashboard', async () => {
  const { cookie } = await login();
  const c = await mk({ first_name: 'Temp', last_name: 'Zed', admission_date: '2026-10-01', timezone: 'America/New_York', latitude: 40.6, longitude: -73.9 });
  await call(`/api/clients/${c.json.id}/archive`, { method: 'POST', cookie, body: {} });
  const dash = await call('/api/dashboard', { cookie });
  assert.ok(!dash.json.clients.some((x) => x.id === c.json.id));
});

test("one clinician cannot read or change another's data", async () => {
  const other = await seedWorld(db, { email: 'other@example.test' });
  const { cookie } = await login();
  assert.equal((await call(`/api/clients/${other.client.id}`, { cookie })).status, 404);
  assert.equal((await call(`/api/clients/${other.client.id}`, { method: 'PATCH', cookie, body: { notes: 'x' } })).status, 404);
  assert.equal((await call(`/api/clients/${other.client.id}/reinforcements`, { method: 'POST', cookie, body: { name: 'x' } })).status, 404);
  assert.equal((await call('/api/clients/not-a-uuid', { cookie })).status, 404);
});

test('PATCH ignores unknown fields instead of letting them reach SQL', async () => {
  const { cookie } = await login();
  const r = await call(`/api/clients/${world.client.id}`, { method: 'PATCH', cookie, body: { 'notes = 1; DROP TABLE client; --': 'x' } });
  assert.equal(r.status, 400); // nothing allowed to update
  assert.equal((await call(`/api/clients/${world.client.id}`, { cookie })).status, 200);
});

test('manual data entry and resolving an unparsed reply take minutes with no note, and the dashboard carries no reply text', async () => {
  const { cookie } = await login();
  const goal = await world.addGoal('Bedtime', { type: 'duration' });
  const p = await world.one(`INSERT INTO prompt (goal_id, scheduled_for, prompt_date, channel, status) VALUES ($1, now(), current_date, 'sms', 'no_response') RETURNING id`, [goal.id]);
  assert.equal((await call(`/api/prompts/${p.id}/response`, { method: 'POST', cookie, body: { value_minutes: 2000 } })).status, 400);
  const ok = await call(`/api/prompts/${p.id}/response`, { method: 'POST', cookie, body: { value_minutes: 40 } });
  assert.equal(ok.status, 201);
  assert.equal(ok.json.source, 'manual');

  const u = await world.one(`INSERT INTO response (prompt_id, raw_text, source, parse_status) VALUES ($1, 'huh', 'sms', 'unparsed') RETURNING id`, [p.id]);
  const dash = await call('/api/dashboard', { cookie });
  assert.ok(!('unparsed' in dash.json));
  const fixed = await call(`/api/responses/${u.id}`, { method: 'PATCH', cookie, body: { value_minutes: 25 } });
  assert.equal(fixed.json.parse_status, 'reviewed');
});

test('dashboard flags a client with missed responses and shows the next Shabbos window', async () => {
  const { cookie } = await login();
  const g = await world.addGoal('Missed goal');
  for (let i = 1; i <= 3; i++) {
    await db.query(`INSERT INTO prompt (goal_id, scheduled_for, prompt_date, channel, status) VALUES ($1, $2, $3, 'sms', 'no_response')`,
      [g.id, `2026-11-0${i}T23:30:00Z`, `2026-11-0${i}`]);
  }
  const d = (await call('/api/dashboard', { cookie })).json;
  assert.ok(d.attention.some((c) => c.id === world.client.id));
  assert.equal(d.shabbos.active, false);
  assert.equal(d.shabbos.start.slice(0, 10), '2026-11-06');
});

test('AC9: during Shabbos login and every action are refused with the reopen time', async () => {
  const { cookie } = await login(); // logged in Wednesday
  env.at('2026-11-06T21:35:00Z'); // Friday, just after candle lighting
  try {
    for (const [path, method] of [['/api/dashboard', 'GET'], ['/api/clients', 'POST'], ['/api/login', 'POST'], ['/api/logout', 'POST']]) {
      const r = await call(path, { method, cookie, body: { email: 'totty@example.test', password: PASSWORD } });
      assert.equal(r.status, 423, path);
      assert.equal(r.json.error, 'shabbos');
      // Totty's own lock uses his location (Brooklyn), a couple of minutes off Lakewood's nightfall
      assert.equal(r.json.reopensAt.slice(0, 16), '2026-11-07T22:57');
    }
    const status = await call('/api/status', { cookie });
    assert.equal(status.status, 200);
    assert.equal(status.json.locked, true);
  } finally {
    env.at('2026-11-04T15:00:00Z');
  }
});

test('AC9: a parent reply arriving during Shabbos is still recorded through the webhook', async () => {
  const goal = await world.addGoal('Spoon');
  await world.one(`INSERT INTO prompt (goal_id, scheduled_for, prompt_date, short_code, sent_at, channel, status) VALUES ($1, '2026-11-06T20:00:00Z', '2026-11-06', 1, '2026-11-06T20:00:00Z', 'sms', 'sent') RETURNING id`, [goal.id]);
  env.at('2026-11-07T15:00:00Z');
  try {
    const r = await call('/webhooks/telnyx/sms', { method: 'POST', body: { data: { event_type: 'message.received', payload: { id: 'msg-xyz', direction: 'inbound', from: { phone_number: '+15555550100' }, text: 'Y' } } } });
    assert.equal(r.status, 200);
    const { rows } = await db.query(`SELECT r.value_bool FROM response r JOIN prompt p ON p.id = r.prompt_id WHERE p.goal_id = $1`, [goal.id]);
    assert.deepEqual(rows, [{ value_bool: true }]);
  } finally {
    env.at('2026-11-04T15:00:00Z');
  }
});

test('webhook refuses unsigned requests in production', async () => {
  const app = createApp({ db, messenger: env.messenger, now: env.now, config: { sessionSecret: SECRET, production: true, telnyx: null } });
  const s = app.listen(0);
  try {
    const res = await fetch(`http://127.0.0.1:${s.address().port}/webhooks/telnyx/sms`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(res.status, 503);
  } finally {
    s.close();
  }
});

test('static dashboard is served', async () => {
  const res = await fetch(`${base}/`);
  assert.equal(res.status, 200);
  assert.match(await res.text(), /BTB - Behavior Treating Behavior/);
});

test('goal series: missing replies are not counted as No; trend and annotations are returned', async () => {
  const { cookie } = await login();
  const g = await world.addGoal('Series goal');
  let i = 0;
  for (const v of [false, false, true, true, null, true, true, true]) {
    const day = `2026-10-${String(10 + i++).padStart(2, '0')}`;
    const p = await world.one(
      `INSERT INTO prompt (goal_id, scheduled_for, prompt_date, channel, status) VALUES ($1, $2, $3, 'sms', $4) RETURNING id`,
      [g.id, `${day}T22:30:00Z`, day, v === null ? 'no_response' : 'answered'],
    );
    if (v !== null) await db.query(`INSERT INTO response (prompt_id, value_bool, source) VALUES ($1, $2, 'sms')`, [p.id, v]);
  }
  const a = await call(`/api/goals/${g.id}/annotations`, { method: 'POST', cookie, body: { date: '2026-10-14', text: 'new intervention' } });
  assert.equal(a.status, 201);
  assert.equal((await call(`/api/goals/${g.id}/annotations`, { method: 'POST', cookie, body: { date: 'nope', text: 'x' } })).status, 400);
  const s = await call(`/api/goals/${g.id}/series?range=all`, { cookie });
  assert.equal(s.status, 200);
  assert.equal(s.json.points.length, 8);
  const missing = s.json.points.find((p) => p.status === 'no_response');
  assert.equal(missing.answered, false);
  assert.equal(missing.value_bool, null);
  assert.equal(s.json.trend, 'improving');
  assert.equal(s.json.annotations[0].text, 'new intervention');

  const stranger = await seedWorld(db, { email: 'stranger@example.test' });
  const theirs = await stranger.one(`INSERT INTO annotation (goal_id, date, text) VALUES ($1, '2026-10-01', 'x') RETURNING id`, [(await stranger.addGoal('Theirs')).id]);
  assert.equal((await call(`/api/annotations/${theirs.id}`, { method: 'DELETE', cookie })).status, 404);
  assert.equal((await call(`/api/annotations/${a.json.id}`, { method: 'DELETE', cookie })).status, 204);
  assert.equal((await call(`/api/annotations/${a.json.id}`, { method: 'DELETE', cookie })).status, 404);
  assert.equal((await call(`/api/goals/${g.id}/series?range=all`, { cookie })).json.annotations.length, 0);
});

test("another clinician's goal series and annotations are 404", async () => {
  const other = await seedWorld(db, { email: 'third@example.test' });
  const g = await other.addGoal('Private');
  const { cookie } = await login();
  assert.equal((await call(`/api/goals/${g.id}/series`, { cookie })).status, 404);
  assert.equal((await call(`/api/goals/${g.id}/annotations`, { method: 'POST', cookie, body: { date: '2026-10-01', text: 'x' } })).status, 404);
});

test('editing a client can change and clear optional fields; invalid edits are refused; audit is written', async () => {
  const { cookie } = await login();
  const c = await mk({ first_name: 'Edit', last_name: 'Me', admission_date: '2026-10-01', timezone: 'America/New_York', latitude: 40.6, longitude: -73.9, notes: 'old', dob: '2020-01-01' });
  const id = c.json.id;
  const ok = await call(`/api/clients/${id}`, { method: 'PATCH', cookie, body: { first_name: 'Edited', notes: null, dob: null, candle_lighting_minutes: 25, in_israel: true } });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.first_name, 'Edited');
  assert.equal(ok.json.notes, null);
  assert.equal(ok.json.dob, null);
  assert.equal(ok.json.candle_lighting_minutes, 25);
  assert.equal((await call(`/api/clients/${id}`, { method: 'PATCH', cookie, body: { latitude: 120 } })).status, 400);
  assert.equal((await call(`/api/clients/${id}`, { method: 'PATCH', cookie, body: { timezone: 'Mars/Base' } })).status, 400);
  const { rows } = await db.query(`SELECT detail FROM audit_log WHERE entity = 'client' AND entity_id = $1 AND action = 'update'`, [id]);
  assert.equal(rows.length, 1);
});

test('Start baseline works from information submitted and is refused from any other status', async () => {
  const { cookie } = await login();
  const c = await mk({ first_name: 'Go', last_name: 'Test', admission_date: '2026-10-01', timezone: 'America/New_York', latitude: 40.6, longitude: -73.9 });
  assert.equal(c.json.intake_status, 'inquiry');
  assert.equal((await call(`/api/clients/${c.json.id}/go`, { method: 'POST', cookie, body: {} })).status, 400);
  await db.query(`UPDATE client SET intake_status = 'information_submitted' WHERE id = $1`, [c.json.id]);
  const go = await call(`/api/clients/${c.json.id}/go`, { method: 'POST', cookie, body: {} });
  assert.equal(go.status, 200);
  assert.equal(go.json.intake_status, 'baseline');
  assert.ok(go.json.baseline_started_at);
  assert.equal((await call(`/api/clients/${c.json.id}/go`, { method: 'POST', cookie, body: {} })).status, 400);
  assert.equal((await call('/api/clients/999999/go', { method: 'POST', cookie, body: {} })).status, 404);
});

test('status can be moved by hand; and an active client can be moved back', async () => {
  const { cookie } = await login();
  const c = await mk({ first_name: 'In', last_name: 'Take', admission_date: '2026-10-01', timezone: 'America/New_York', latitude: 40.6, longitude: -73.9 });
  const set = (v) => call(`/api/clients/${c.json.id}/intake-status`, { method: 'POST', cookie, body: { intake_status: v } });
  assert.equal((await set('information_submitted')).json.intake_status, 'information_submitted');
  assert.equal((await set('bogus')).status, 400);
  assert.equal((await set('baseline')).json.intake_status, 'baseline');
  const act = await set('active');
  assert.equal(act.json.intake_status, 'active');
  assert.ok(act.json.activated_at);
  assert.equal((await set('inquiry')).json.intake_status, 'inquiry');
  assert.equal((await call('/api/clients/999999/intake-status', { method: 'POST', cookie, body: { intake_status: 'baseline' } })).status, 404);
});

test('archived clients are listed separately and can be restored', async () => {
  const { cookie } = await login();
  const c = await mk({ first_name: 'Arch', last_name: 'Ived', admission_date: '2026-10-01', timezone: 'America/New_York', latitude: 40.6, longitude: -73.9 });
  await call(`/api/clients/${c.json.id}/archive`, { method: 'POST', cookie, body: {} });
  assert.ok((await call('/api/clients?status=archived', { cookie })).json.some((x) => x.id === c.json.id));
  assert.ok(!(await call('/api/clients', { cookie })).json.some((x) => x.id === c.json.id));
  await call(`/api/clients/${c.json.id}/archive`, { method: 'POST', cookie, body: { restore: true } });
  assert.ok((await call('/api/clients', { cookie })).json.some((x) => x.id === c.json.id));
});

test('a client can be permanently deleted', async () => {
  const { cookie } = await login();
  const c = await mk({ first_name: 'Del', last_name: 'Ete', admission_date: '2026-10-01', timezone: 'America/New_York', latitude: 40.6, longitude: -73.9 });
  assert.equal((await call(`/api/clients/${c.json.id}`, { method: 'DELETE', cookie })).status, 204);
  assert.ok(!(await call('/api/clients', { cookie })).json.some((x) => x.id === c.json.id));
  assert.equal((await call(`/api/clients/${c.json.id}`, { method: 'DELETE', cookie })).status, 404);
});

test('goals cannot be edited, only paused/resumed or archived; archived goals stop prompting but keep history', async () => {
  const { cookie } = await login();
  const g = await world.addGoal('Locked goal');
  const edit = await call(`/api/goals/${g.id}`, { method: 'PATCH', cookie, body: { title: 'changed' } });
  assert.equal(edit.status, 400);
  assert.equal((await call(`/api/goals/${g.id}`, { method: 'PATCH', cookie, body: { status: 'active', title: 'sneaky' } })).status, 400);
  assert.equal((await call(`/api/goals/${g.id}`, { method: 'PATCH', cookie, body: { status: 'achieved' } })).status, 400);
  const { rows } = await db.query('SELECT title FROM goal WHERE id = $1', [g.id]);
  assert.equal(rows[0].title, 'Locked goal');
  assert.equal((await call(`/api/goals/${g.id}`, { method: 'PATCH', cookie, body: { status: 'paused' } })).json.status, 'paused');
  const arch = await call(`/api/goals/${g.id}`, { method: 'PATCH', cookie, body: { status: 'archived' } });
  assert.equal(arch.json.status, 'archived');
  assert.equal((await call(`/api/goals/${g.id}/series`, { cookie })).status, 200); // history still readable
  const { rows: ch } = await db.query('SELECT from_status, to_status, change_made_datetime FROM goal_status_change WHERE goal_id = $1 ORDER BY change_made_datetime', [g.id]);
  assert.deepEqual(ch.map((c) => `${c.from_status}>${c.to_status}`), ['active>paused', 'paused>archived']);
  assert.ok(ch.every((c) => c.change_made_datetime));
});

test('contact details can be edited and cleared; name cannot be blanked', async () => {
  const { cookie } = await login();
  const r = await call(`/api/contacts/${world.contact.id}`, { method: 'PATCH', cookie, body: { name: 'Mrs. C', email: 'c@example.test', relationship: 'mother' } });
  assert.equal(r.status, 200);
  assert.equal(r.json.name, 'Mrs. C');
  const cleared = await call(`/api/contacts/${world.contact.id}`, { method: 'PATCH', cookie, body: { email: null, consent_given_at: null } });
  assert.equal(cleared.json.email, null);
  assert.equal((await call(`/api/contacts/${world.contact.id}`, { method: 'PATCH', cookie, body: { name: '  ' } })).status, 400);
  assert.equal((await call(`/api/contacts/${world.contact.id}`, { method: 'PATCH', cookie, body: { phone: '555-1234' } })).status, 400);
});

test('settings store, normalise and clear booking links, and reject non-web addresses', async () => {
  const { cookie } = await login();
  assert.equal((await call('/api/settings')).status, 401);
  const put = (body) => call('/api/settings', { method: 'PUT', body, cookie });
  const ok = await put({ consult_booking_url: ' https://calendar.google.com/book/abc ', checkin_booking_url: 'https://example.test/x' });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.consult_booking_url, 'https://calendar.google.com/book/abc');
  assert.equal((await call('/api/settings', { cookie })).json.checkin_booking_url, 'https://example.test/x');
  assert.equal((await put({ consult_booking_url: 'javascript:alert(1)' })).status, 400);
  assert.equal((await put({ consult_booking_url: 'not a url' })).status, 400);
  const cleared = await put({ checkin_booking_url: '' });
  assert.equal(cleared.json.checkin_booking_url, '');
  assert.equal(cleared.json.consult_booking_url, 'https://calendar.google.com/book/abc'); // untouched fields stay
  const { rows: [c] } = await db.query('SELECT settings_json FROM clinician WHERE id = $1', [world.clinician.id]);
  assert.equal(c.settings_json.deferred_prompt_policy, 'send_latest_only'); // other settings survive
});

test('response log: dated timeline of sends, follow-ups, re-prompts, replies and non-responses', async () => {
  const { cookie } = await login();
  const g = await world.addGoal('Log goal');
  const mk = (day, status) => world.one(
    `INSERT INTO prompt (goal_id, scheduled_for, prompt_date, sent_at, channel, status) VALUES ($1, $2, $3, $2, 'sms', $4) RETURNING id`,
    [g.id, `${day}T22:30:00Z`, day, status]);
  const a = await mk('2026-10-20', 'answered');
  const ins = (pid, dir, body, status, at) => db.query(
    `INSERT INTO message_log (direction, to_from, body, status, prompt_id, created_at) VALUES ($1, '+15550000', $2, $3, $4, $5)`, [dir, body, status, pid, at]);
  await ins(a.id, 'outbound', 'Did Sam use words?', 'sent', '2026-10-20T22:30:00Z');
  await ins(a.id, 'outbound', 'Reminder: did Sam use words?', 'sent', '2026-10-21T00:30:00Z');
  await ins(a.id, 'inbound', 'maybe??', 'unparsed', '2026-10-21T00:40:00Z');
  await ins(a.id, 'outbound', "Sorry, I couldn't read that reply. Please reply Y or N.", 'sent', '2026-10-21T00:40:05Z');
  await db.query(`INSERT INTO response (prompt_id, received_at, value_bool, source) VALUES ($1, '2026-10-21T01:00:00Z', true, 'sms')`, [a.id]);
  const n = await mk('2026-10-21', 'no_response');
  await ins(n.id, 'outbound', 'Did Sam use words?', 'sent', '2026-10-21T22:30:00Z');

  const r = await call(`/api/clients/${g.client_id}/response-log?range=all`, { cookie });
  assert.equal(r.status, 200);
  const ea = r.json.entries.find((e) => e.prompt_id === a.id);
  assert.deepEqual(ea.events.map((e) => e.kind), ['prompt', 'followup', 'unreadable', 'reprompt', 'reply']);
  assert.equal(ea.followups, 1);
  assert.equal(ea.reprompts, 1);
  assert.equal(ea.reply_minutes, 150);
  const en = r.json.entries.find((e) => e.prompt_id === n.id);
  assert.equal(en.replied_at, null);
  assert.equal(r.json.summary.no_response >= 1, true);
  const other = await seedWorld(db, { email: 'logother@example.test' });
  const og = await other.addGoal('Private');
  assert.equal((await call(`/api/clients/${og.client_id}/response-log`, { cookie })).status, 404);
});
