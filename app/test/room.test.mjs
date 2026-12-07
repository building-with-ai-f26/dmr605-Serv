// A unit opened to a room: one real unit link on a slide, a whole audience reporting from one wifi network. Run with `npm test`.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { createApp, readConfig } from '../server.mjs';
import { createStore } from '../store.mjs';

const tmpFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'serv-room-')), 'db.json');
const triageAnswer = { summary: 'Kitchen faucet drips.', urgency: 'routine', trade: 'plumbing', price_item_id: 'faucet-leak', confidence: 0.9, questions: [], file_entry_ids: [], tenant_reply: 'Thanks, we are on it.' };
const askAnswer = { ...triageAnswer, price_item_id: null, confidence: 0.2, questions: ['Which sink?'], tenant_reply: 'Which sink is it?' };
const fakeClaude = (result) => async () => ({ code: 0, stderr: '', stdout: JSON.stringify({ type: 'result', is_error: false, result: JSON.stringify(result), total_cost_usd: 0.03, usage: {}, modelUsage: {} }) });

async function start(t, answer = triageAnswer) {
  const config = readConfig({ SERV_DATA_FILE: tmpFile() });
  const store = createStore(config.dataFile, { demo: true });
  const server = createApp(config, { store, runImpl: fakeClaude(answer) });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const building = store.db.buildings[0];
  const unit = building.units[0];
  /** One phone: keeps the cookie the server hands it, like a browser would. */
  const phone = () => {
    let cookie = '';
    return async (p, body) => {
      const res = await fetch(base + p, { method: body === undefined ? 'GET' : 'POST', headers: { 'Content-Type': 'application/json', ...(cookie && { Cookie: cookie }) }, ...(body !== undefined && { body: JSON.stringify(body) }) });
      const set = res.headers.get('set-cookie');
      if (set) cookie = set.split(';')[0];
      return { status: res.status, body: await res.json() };
    };
  };
  const staff = (p, body) => fetch(base + '/api/staff/' + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, body: await r.json() }));
  return { store, building, unit, phone, staff, tenant: `/api/tenant/${unit.token}`, owner: `/api/owner/${building.ownerToken}` };
}

test('room: staff open a unit, each phone gets two reports, and the room stops at its ceiling', async (t) => {
  const { building, unit, phone, staff, tenant } = await start(t);
  const opened = await staff(`buildings/${building.id}/units/0/room`, { open: true, reports: 3 });
  assert.equal(opened.status, 200);
  assert.equal(opened.body.buildings[0].units[0].room.reports, 3);
  assert.ok(Date.parse(unit.room.until) - Date.now() > 11 * 3_600_000, 'open for about 12 hours');

  const [a, b, c] = [phone(), phone(), phone()];
  for (const p of [a, b, c]) assert.equal((await p(tenant)).status, 200); // first visit hands out the cookie
  assert.equal((await a(`${tenant}/requests`, { message: 'Kitchen sink drips' })).status, 201);
  assert.equal((await a(`${tenant}/requests`, { message: 'Bathroom sink drips too' })).status, 201);
  const third = await a(`${tenant}/requests`, { message: 'And the tub' });
  assert.equal(third.status, 429);
  assert.equal(third.body.code, 'phone_limit');

  // All three phones share one address (a venue's wifi): the second phone is still welcome.
  assert.equal((await b(`${tenant}/requests`, { message: 'Radiator is cold' })).status, 201);
  const full = await c(`${tenant}/requests`, { message: 'Outlet is dead' });
  assert.equal(full.status, 429);
  assert.equal(full.body.code, 'room_full');
});

test('room: each phone sees only its own reports, the owner sees them all, and no phone mark leaves the server', async (t) => {
  const { building, phone, staff, tenant, owner } = await start(t);
  await staff(`buildings/${building.id}/units/0/room`, { open: true, reports: 50 });
  const [a, b] = [phone(), phone()];
  await a(tenant);
  await b(tenant);
  await a(`${tenant}/requests`, { message: 'Kitchen sink drips' });
  await b(`${tenant}/requests`, { message: 'Radiator is cold' });

  const seenA = (await a(tenant)).body;
  assert.deepEqual(seenA.requests.map((r) => r.message), ['Kitchen sink drips']);
  assert.equal(seenA.room.perPhone, 2);
  assert.deepEqual((await b(tenant)).body.requests.map((r) => r.message), ['Radiator is cold']);

  const ownerView = (await phone()(owner)).body;
  assert.equal(ownerView.requests.length, 2);
  assert.ok(ownerView.requests.every((r) => !('phone' in r)), 'owner never sees a phone mark');
  assert.ok(!JSON.stringify(seenA).includes('"phone"'), 'tenant never sees a phone mark');
});

test('room: a phone cannot answer a question Serv asked another phone', async (t) => {
  const { building, phone, staff, tenant } = await start(t, askAnswer);
  await staff(`buildings/${building.id}/units/0/room`, { open: true, reports: 50 });
  const [a, b] = [phone(), phone()];
  await a(tenant);
  await b(tenant);
  const sent = await a(`${tenant}/requests`, { message: 'The sink drips' });
  assert.equal(sent.body.request.status.code, 'asked');
  const stranger = await b(`${tenant}/requests/${sent.body.request.id}/answer`, { answer: 'The kitchen one' });
  assert.equal(stranger.status, 404);
  assert.equal((await a(`${tenant}/requests/${sent.body.request.id}/answer`, { answer: 'The kitchen one' })).status, 200);
});

test('room: closing it brings back the normal unit: everyone sees every report and the daily limit holds', async (t) => {
  const { building, unit, phone, staff, tenant } = await start(t);
  await staff(`buildings/${building.id}/units/0/room`, { open: true, reports: 50 });
  const a = phone();
  await a(tenant);
  await a(`${tenant}/requests`, { message: 'Kitchen sink drips' });
  assert.equal((await staff(`buildings/${building.id}/units/0/room`, { open: false })).status, 200);
  assert.equal(unit.room, undefined);
  const b = phone();
  const seen = (await b(tenant)).body;
  assert.equal(seen.room, undefined);
  assert.equal(seen.requests.length, 1, 'a normal unit shows its tenant every report');
  for (let i = 0; i < 4; i++) assert.equal((await b(`${tenant}/requests`, { message: `Leak number ${i}` })).status, 201);
  const sixth = await b(`${tenant}/requests`, { message: 'One more leak' });
  assert.equal(sixth.body.code, 'unit_limit', 'five a day, counting the one sent while the room was open');
});

test('room: staff must sign in, and the ceiling must be sensible', async (t) => {
  const config = readConfig({ SERV_DATA_FILE: tmpFile(), STAFF_PASSWORD: 'a-long-password' });
  const store = createStore(config.dataFile, { demo: true });
  const server = createApp(config, { store, runImpl: fakeClaude(triageAnswer) });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const b = store.db.buildings[0];
  const res = await fetch(`http://127.0.0.1:${server.address().port}/api/staff/buildings/${b.id}/units/0/room`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ open: true }) });
  assert.equal(res.status, 401);
  assert.equal(b.units[0].room, undefined);

  const open = await start(t);
  assert.equal((await open.staff(`buildings/${open.building.id}/units/0/room`, { open: true, reports: 5000 })).status, 400);
  assert.equal((await open.staff(`buildings/${open.building.id}/units/9/room`, { open: true })).status, 404);
});
