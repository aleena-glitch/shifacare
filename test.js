const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
process.env.DB_FILE = ':memory:';
process.env.SESSION_SECRET = randomUUID();
process.env.DEMO_PASSWORD = randomUUID();
const app = require('./server');
const { db } = require('./db');
const config = require('./config');
const { validate, makeRules } = require('./rules');
test('clinic boundaries and nearest slots', () => {
  const [n, k, a] = db.prepare('SELECT * FROM doctors ORDER BY id').all();
  const now = config.now();
  const rules = makeRules(now, () => new Set(['2026-12-17T11:00']));
  for (const [doctor, date, last] of [
    [n, '2026-12-15', '12:30'],
    [k, '2026-12-16', '17:30'],
    [a, '2026-12-15', '13:30'],
  ]) {
    const slots = rules.getAvailableSlots(doctor, date);
    assert.equal(slots.length, 6);
    assert.equal(slots.at(-1), date + 'T' + last);
    for (const weekend of ['2026-12-19', '2026-12-20'])
      assert.deepEqual(rules.getAvailableSlots(doctor, weekend), []);
  }
  assert.deepEqual(rules.getAvailableSlots(k, '2026-12-15'), []);
  assert.deepEqual(rules.getAvailableSlots(a, '2026-12-16'), []);
  for (const t of [
    '2026-12-14T10:00',
    '2026-12-15T09:30',
    '2026-12-15T13:00',
    '2026-12-15T10:15',
    '2026-02-30T10:00',
  ])
    assert.ok(validate(n, t, now, new Set()));
  assert.deepEqual(rules.nearestFreeSlots(n, '2026-12-17T11:00', 2), [
    '2026-12-17T10:30',
    '2026-12-17T11:30',
  ]);
});
test('session scope, proposals, collisions, audit and reset', async (t) => {
  const server = app.listen(0);
  t.after(() => server.close());
  const base = 'http://localhost:' + server.address().port;
  assert.equal((await fetch(base)).status, 200);
  function client() {
    let cookie = '';
    return async (path, body, status = 200) => {
      const r = await fetch(base + '/api/' + path, {
        method: body ? 'POST' : 'GET',
        headers: { cookie, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      const cookies = r.headers.getSetCookie();
      if (cookies.length) cookie = cookies.map((x) => x.split(';')[0]).join('; ');
      const text = await r.text();
      assert.equal(r.status, status, path + ' ' + text);
      if (r.ok && text) return JSON.parse(text);
    };
  }
  await client()('appointments', undefined, 401);
  const clients = {};
  for (const [name, count] of Object.entries({
    reception: 3,
    bilal: 1,
    usama: 1,
    rabia: 1,
    hira: 0,
    nadia: 1,
    kashif: 1,
    amna: 1,
  })) {
    const call = (clients[name] = client());
    await call('login', { email: name + '@shifacare.example', password: config.password });
    assert.equal((await call('appointments')).length, count);
  }
  const { reception: r, hira: h, bilal: b } = clients;
  const seed = await r('appointments');
  assert.deepEqual(
    seed.map((x) => [x.patient, x.doctor_id, x.start, x.status, x.for_child]),
    [
      ['Usama Tariq', 2, '2026-12-16T16:00', 'BOOKED', 0],
      ['Bilal Hassan', 1, '2026-12-17T11:00', 'BOOKED', 0],
      ['Rabia Anwar', 3, '2026-12-17T11:00', 'BOOKED', 1],
    ],
  );
  assert.equal((await r('appointments?doctor_id=1&date=2026-12-17')).length, 1);
  assert.equal((await b('appointments?doctor_id=2')).length, 0);
  await h('reset', {}, 403);
  const propose = 'appointments/propose',
    confirm = 'appointments/confirm';
  await h(propose, { action: 'cancel', appointment_id: 1 }, 403);
  const input = { action: 'create', doctor_id: 1, start: '2026-12-17T10:00' };
  const p = await h(propose, input, 201),
    competitor = await b(propose, input, 201);
  assert.deepEqual(await h('appointments'), []);
  await h(confirm, input, 400);
  await b(confirm, { proposal_id: p.id }, 409);
  const saved = await h(confirm, { proposal_id: p.id });
  await h(confirm, { proposal_id: p.id }, 409);
  await b(confirm, { proposal_id: competitor.id }, 409);
  assert.throws(
    () =>
      db
        .prepare('INSERT INTO appointments(patient_id,doctor_id,start) VALUES(?,?,?)')
        .run(saved.patient_id, 1, input.start),
    /UNIQUE/,
  );
  const cancel = { action: 'cancel', appointment_id: saved.id };
  const stale = await h(propose, cancel, 201);
  const move = await h(propose, { ...cancel, action: 'reschedule', start: '2026-12-17T12:30' }, 201);
  assert.equal((await h(confirm, { proposal_id: move.id })).start, '2026-12-17T12:30');
  await h(confirm, { proposal_id: stale.id }, 409);
  const end = await h(propose, cancel, 201);
  assert.equal((await h(confirm, { proposal_id: end.id })).status, 'CANCELLED');
  assert.equal(db.prepare('SELECT count(*) FROM change_log').pluck().get(), 3);
  db.prepare('INSERT INTO chats(user_id,message) VALUES(?,?)').run(saved.patient_id, 'test');
  await r('reset', {});
  assert.deepEqual(await r('appointments'), seed);
  for (const table of ['proposals', 'chats', 'change_log'])
    assert.equal(
      db
        .prepare('SELECT count(*) FROM ' + table)
        .pluck()
        .get(),
      0,
    );
  await r('logout', {}, 204);
  await r('appointments', undefined, 401);
});
