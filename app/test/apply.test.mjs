// Pros apply to join Serv at /join; staff approve or decline. Run with `npm test`.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { createApp, readConfig } from '../server.mjs';
import { createStore, migrate, seed, CODE_ALPHABET } from '../store.mjs';

const tmpFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'serv-apply-')), 'db.json');
const triageAnswer = { summary: 'Kitchen faucet in 2F drips.', urgency: 'routine', trade: 'plumbing', price_item_id: 'faucet-leak', confidence: 0.9, questions: [], file_entry_ids: [], tenant_reply: 'Thanks, we are on it.' };
const fakeClaude = (result) => async () => ({ code: 0, stderr: '', stdout: JSON.stringify({ type: 'result', is_error: false, result: JSON.stringify(result), total_cost_usd: 0.03, usage: {}, modelUsage: {} }) });
const CODE_SHAPE = new RegExp(`^[${CODE_ALPHABET}]{3}-[${CODE_ALPHABET}]{3}$`);

async function start(t, env = {}) {
  const config = readConfig({ SERV_DATA_FILE: tmpFile(), ...env });
  const store = createStore(config.dataFile, { demo: !config.hosted });
  const server = createApp(config, { store, runImpl: fakeClaude(triageAnswer) });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const send = (p, body, headers = {}) => fetch(base + p, body === undefined ? { headers } : { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  return { base, store, send, building: store.db.buildings[0] };
}

const GOOD = {
  name: 'Marisol Quintero', trade: 'plumbing', phone: '(718) 555-0142', email: 'marisol.q@example.com', license: 'LMP 12345',
  neighborhoods: 'Jackson Heights, Elmhurst', years: '12', note: 'Steam heat and old cast iron.', consent: true, website: '',
};

async function staffLogin(s) {
  return (await s.send('/api/staff/login', { password: 'correct horse' })).headers.get('set-cookie').split(';')[0];
}

test('apply: a good application is stored as new with its fields; the form gets the price-list trades', async (t) => {
  const s = await start(t);
  assert.deepEqual((await (await s.send('/api/apply')).json()).trades, ['plumbing', 'electrical', 'heating', 'handyman']);
  const res = await s.send('/api/apply', GOOD);
  assert.equal(res.status, 201);
  assert.deepEqual(await res.json(), { ok: true });
  const [a] = s.store.db.applications;
  assert.match(a.id, /^app-[0-9a-f]{8}$/);
  assert.equal(a.status, 'new');
  assert.ok(!Number.isNaN(Date.parse(a.createdAt)));
  assert.deepEqual(
    { name: a.name, trade: a.trade, phone: a.phone, email: a.email, license: a.license, neighborhoods: a.neighborhoods, years: a.years, note: a.note },
    { name: 'Marisol Quintero', trade: 'plumbing', phone: '(718) 555-0142', email: 'marisol.q@example.com', license: 'LMP 12345', neighborhoods: 'Jackson Heights, Elmhurst', years: 12, note: 'Steam heat and old cast iron.' },
  );
  assert.equal('website' in a, false, 'the hidden box is not kept');
  // Phone only, or email only, is enough. License and note are optional.
  assert.equal((await s.send('/api/apply', { ...GOOD, email: '', license: '', note: '' })).status, 201);
  assert.equal((await s.send('/api/apply', { ...GOOD, phone: '' })).status, 201);
  assert.equal(s.store.db.applications.length, 3);
});

test('apply: missing or wrong fields get a message that says what to fix, and nothing is stored', async (t) => {
  const s = await start(t);
  const cases = [
    [{ phone: '', email: '' }, 'phone', /phone number or an email/],
    [{ email: 'marisol@', phone: '' }, 'email', /email doesn’t look quite right/],
    [{ email: 'not an email' }, 'email', /email doesn’t look quite right/],
    [{ phone: '555-01' }, 'phone', /area code/],
    [{ name: ' ' }, 'name', /What’s your name/],
    [{ trade: 'roofing' }, 'trade', /Which trade do you work in/],
    [{ neighborhoods: '' }, 'neighborhoods', /neighborhoods/],
    [{ years: '' }, 'years', /whole number, 0 to 70/],
    [{ years: 'lots' }, 'years', /whole number/],
    [{ years: 90 }, 'years', /whole number/],
    [{ note: 'x'.repeat(501) }, 'note', /under 500 characters/],
    [{ consent: false }, 'consent', /check the box/],
    [{ consent: 'yes' }, 'consent', /check the box/],
  ];
  for (const [change, field, message] of cases) {
    const res = await s.send('/api/apply', { ...GOOD, ...change });
    assert.equal(res.status, 400, JSON.stringify(change));
    const body = await res.json();
    assert.equal(body.field, field, JSON.stringify(change));
    assert.match(body.error, message);
  }
  assert.equal(s.store.db.applications.length, 0);
  assert.equal((await s.send('/api/apply', ['not', 'an', 'object'])).status, 400);
});

test('apply: a filled honeypot gets the same thanks and is not stored', async (t) => {
  const s = await start(t);
  const res = await s.send('/api/apply', { ...GOOD, website: 'http://spam.example' });
  assert.equal(res.status, 201);
  assert.deepEqual(await res.json(), { ok: true });
  assert.equal(s.store.db.applications.length, 0);
});

test('apply: three applications an hour per caller, then a 429 that says Serv has it', async (t) => {
  const s = await start(t);
  // Mistakes do not count toward the limit.
  for (let i = 0; i < 5; i++) assert.equal((await s.send('/api/apply', { ...GOOD, phone: '', email: '' })).status, 400);
  for (let i = 0; i < 3; i++) assert.equal((await s.send('/api/apply', GOOD)).status, 201);
  const limited = await s.send('/api/apply', GOOD);
  assert.equal(limited.status, 429);
  assert.match((await limited.json()).error, /already have your application/);
  assert.equal(s.store.db.applications.length, 3);
});

test('apply: the hosted app limits per caller address and caps the day across everyone', async (t) => {
  const s = await start(t, { HOST: '0.0.0.0', AI_PROVIDER: 'openrouter', OPENROUTER_API_KEY: 'sk-or-v1-test', STAFF_PASSWORD: 'correct horse' });
  let ok = 0;
  for (let i = 0; i < 40; i++) {
    for (let j = 0; j < 3; j++) {
      const res = await s.send('/api/apply', { ...GOOD, name: `Pro ${i}-${j}` }, { 'x-forwarded-for': `203.0.113.${i}` });
      if (res.status === 201) ok++;
      else {
        assert.equal(res.status, 429);
        assert.match((await res.json()).error, /try again tomorrow/);
      }
    }
  }
  assert.equal(ok, 100);
  assert.equal(s.store.db.applications.length, 100);
});

test('staff: applicants are listed new first; approve puts the pro on the bench with a unique code that opens their page', async (t) => {
  const s = await start(t, { STAFF_PASSWORD: 'correct horse' });
  const cookie = await staffLogin(s);
  await s.send('/api/apply', GOOD);
  await new Promise((r) => setTimeout(r, 5));
  await s.send('/api/apply', { ...GOOD, name: 'Ken Ito', trade: 'electrical', license: '' });
  const listed = (await (await s.send('/api/staff/state', undefined, { cookie })).json()).applications;
  assert.deepEqual(listed.map((a) => a.name), ['Ken Ito', 'Marisol Quintero'], 'newest first');
  const [ken, marisol] = listed;
  assert.equal(marisol.phone, '(718) 555-0142', 'staff see every field');

  const res = await s.send(`/api/staff/applications/${marisol.id}/approve`, {}, { cookie });
  assert.equal(res.status, 200);
  const state = await res.json();
  const pro = state.bench.find((p) => p.id === state.pro.id);
  assert.deepEqual({ name: pro.name, trade: pro.trade, licensed: pro.licensed, blocksAway: pro.blocksAway, nextOpening: pro.nextOpening }, { name: 'Marisol Quintero', trade: 'plumbing', licensed: 'LMP 12345', blocksAway: 10, nextOpening: 'soon, at a time we’ll confirm' });
  assert.match(state.pro.code, CODE_SHAPE);
  assert.equal(state.pro.link, `/p/${pro.token}`);
  const codes = [...s.store.db.buildings.flatMap((b) => [b.ownerCode, ...b.units.map((u) => u.code)]), ...s.store.db.bench.map((p) => p.code)];
  assert.equal(new Set(codes).size, codes.length, 'the new code is unlike every other');
  const approved = state.applications.find((a) => a.id === marisol.id);
  assert.equal(approved.status, 'approved');
  assert.equal(approved.proId, pro.id);
  assert.deepEqual(state.applications.map((a) => a.status), ['new', 'approved'], 'new ones stay first');

  // The code works at the front door, and the pro page opens.
  const entered = await (await s.send('/api/enter', { role: 'pro', code: state.pro.code })).json();
  assert.equal(entered.link, state.pro.link);
  assert.equal((await s.send(`/api/pro/${pro.token}`)).status, 200);

  // Twice is refused. With no license given, staff must note what they checked.
  assert.equal((await s.send(`/api/staff/applications/${marisol.id}/approve`, {}, { cookie })).status, 409);
  const noLicense = await s.send(`/api/staff/applications/${ken.id}/approve`, {}, { cookie });
  assert.equal(noLicense.status, 400);
  assert.match((await noLicense.json()).error, /license or insurance/);
  const withNote = await (await s.send(`/api/staff/applications/${ken.id}/approve`, { licensed: 'Insurance certificate on file' }, { cookie })).json();
  assert.equal(withNote.bench.find((p) => p.id === withNote.pro.id).licensed, 'Insurance certificate on file');
  assert.equal((await s.send('/api/staff/applications/app-00000000/approve', {}, { cookie })).status, 404);
});

test('staff: decline marks the application declined and adds no one', async (t) => {
  const s = await start(t, { STAFF_PASSWORD: 'correct horse' });
  const cookie = await staffLogin(s);
  await s.send('/api/apply', GOOD);
  const id = s.store.db.applications[0].id;
  const benchBefore = s.store.db.bench.length;
  const res = await s.send(`/api/staff/applications/${id}/decline`, {}, { cookie });
  assert.equal(res.status, 200);
  const state = await res.json();
  assert.equal(state.applications[0].status, 'declined');
  assert.ok(state.applications[0].decidedAt);
  assert.equal(state.pro, undefined);
  assert.equal(s.store.db.bench.length, benchBefore);
  assert.equal((await s.send(`/api/staff/applications/${id}/approve`, {}, { cookie })).status, 409, 'a declined pro is not approved by accident');
});

test('staff: without the staff cookie nobody can list, approve or decline applications', async (t) => {
  const s = await start(t, { STAFF_PASSWORD: 'correct horse' });
  await s.send('/api/apply', GOOD);
  const id = s.store.db.applications[0].id;
  assert.equal((await s.send('/api/staff/state')).status, 401);
  assert.equal((await s.send(`/api/staff/applications/${id}/approve`, {})).status, 401);
  assert.equal((await s.send(`/api/staff/applications/${id}/decline`, {})).status, 401);
  assert.equal((await s.send(`/api/staff/applications/${id}/approve`, {}, { cookie: 'serv_staff=123.forged' })).status, 401);
  assert.equal((await s.send('/api/applications')).status, 404, 'no open route lists them');
  assert.equal((await s.send('/api/apply')).status, 200);
  assert.doesNotMatch(await (await s.send('/api/apply')).text(), /Marisol|example\.com/);
  assert.equal(s.store.db.applications[0].status, 'new');
  assert.equal(s.store.db.bench.some((p) => p.name === 'Marisol Quintero'), false);
});

test('applications never appear in tenant, owner, pro or demo answers', async (t) => {
  const s = await start(t, { STAFF_PASSWORD: 'correct horse' });
  const cookie = await staffLogin(s);
  await s.send('/api/apply', GOOD);
  await s.send('/api/apply', { ...GOOD, name: 'Declined Person', email: 'declined@example.com' });
  const [first, second] = s.store.db.applications;
  await s.send(`/api/staff/applications/${second.id}/decline`, {}, { cookie });
  const b = s.building;
  await s.send(`/api/tenant/${b.units[1].token}/requests`, { message: 'the kitchen faucet drips' });
  const answers = [
    await (await s.send(`/api/tenant/${b.units[1].token}`)).text(),
    await (await s.send(`/api/owner/${b.ownerToken}`)).text(),
    await (await s.send(`/api/pro/${s.store.db.bench[0].token}`)).text(),
    await (await s.send('/api/demo-links')).text(),
    await (await s.send('/api/enter', { role: 'pro', code: 'PR5-R2S' })).text(),
  ];
  for (const text of answers) {
    assert.doesNotMatch(text, /application|Marisol|Declined Person|example\.com|LMP 12345|555-0142|Jackson Heights, Elmhurst/);
    assert.ok(!text.includes(first.id) && !text.includes(second.id));
  }
});

test('migrate: an older document gets an empty applications list, and the join page is served', async (t) => {
  const old = seed({ demo: false });
  delete old.applications;
  const report = {};
  assert.deepEqual(migrate(old, report).applications, []);
  assert.equal(report.changed, true);
  const again = {};
  migrate(old, again);
  assert.equal(again.changed, false);

  const s = await start(t);
  for (const p of ['/join', '/join/']) {
    const res = await fetch(s.base + p);
    assert.equal(res.status, 200);
    assert.match(await res.text(), /id="apply"[^>]*data-private|data-private[^>]*id="apply"/);
  }
});
