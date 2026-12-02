// Send a pro: a person at Serv turns a report into an offer, or swaps the pro, and the owner still says yes.
// Run with `npm test`. Uses a fake AI, so no key or network.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { createApp, readConfig } from '../server.mjs';
import { createStore } from '../store.mjs';
import { staffOffer } from '../dispatch.mjs';

const tmpFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'serv-sendpro-')), 'db.json');
// The AI isn't sure: no price line, so the report goes to our team.
const unsure = { summary: 'Ceiling stain under the bathroom.', urgency: 'urgent', trade: 'plumbing', price_item_id: null, confidence: 0.3, questions: [], file_entry_ids: [], tenant_reply: 'Thanks, someone from our team will look at this.' };
const fakeClaude = (result) => async () => ({ code: 0, stderr: '', stdout: JSON.stringify({ type: 'result', is_error: false, result: JSON.stringify(result), total_cost_usd: 0.03, usage: {}, modelUsage: {} }) });

async function start(t, answer = unsure) {
  const config = readConfig({ SERV_DATA_FILE: tmpFile() });
  const store = createStore(config.dataFile, { demo: true });
  const server = createApp(config, { store, runImpl: fakeClaude(answer) });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const send = async (p, body) => {
    const res = await fetch(base + p, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  };
  const b = store.db.buildings[0];
  const report = async (message = 'there is a brown stain on the ceiling') => (await send(`/api/tenant/${b.units[1].token}/requests`, { message })).body.request;
  return { send, store, b, report, rosa: store.db.bench.find((p) => p.name === 'Rosa M.'), ana: store.db.bench.find((p) => p.name === 'Ana K.') };
}

test('send a pro: a report for our team becomes an offer the owner approves, and the pro gets the job', async (t) => {
  const s = await start(t);
  const r = await s.report();
  assert.equal(r.status.code, 'person');

  const made = await s.send(`/api/staff/requests/${r.id}/offer`, { itemId: 'sink-leak', proId: s.rosa.id, summary: 'Leak under the 2F bathroom sink' });
  assert.equal(made.status, 200);
  const staffSees = made.body.requests.find((x) => x.id === r.id);
  assert.equal(staffSees.proposal.kind, 'offer');
  assert.equal(staffSees.proposal.by, 'staff');
  assert.equal(staffSees.proposal.item.priceUsd, 160, 'the price comes from the price list');

  const owner = (await s.send(`/api/owner/${s.b.ownerToken}`)).body;
  const card = owner.requests.find((x) => x.id === r.id);
  assert.equal(card.proposal.summary, 'Leak under the 2F bathroom sink');
  assert.equal(card.proposal.pro.name, 'Rosa M.');
  assert.equal(card.proposalHistory, undefined, 'the owner doesn’t see who was offered before');

  const tenant = (await s.send(`/api/tenant/${s.b.units[1].token}`)).body;
  assert.equal(tenant.requests.find((x) => x.id === r.id).status.code, 'waiting');
  assert.ok(!JSON.stringify(tenant).includes('160'), 'the tenant never sees the price');

  assert.equal((await s.send(`/api/owner/${s.b.ownerToken}/requests/${r.id}/decision`, { decision: 'approve' })).status, 200);
  const jobs = (await s.send(`/api/pro/${s.rosa.token}`)).body.jobs;
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].label, 'Fix a leak under a sink (trap or supply line)');

  const again = await s.send(`/api/staff/requests/${r.id}/offer`, { itemId: 'sink-leak', proId: s.ana.id });
  assert.equal(again.status, 400, 'an answered offer can’t be changed');
});

test('send a pro: staff swap the pro on an offer the owner hasn’t answered', async (t) => {
  const s = await start(t, { ...unsure, summary: 'Faucet drips.', price_item_id: 'faucet-leak', confidence: 0.9 });
  const r = await s.report('the kitchen faucet drips');
  assert.equal(r.status.code, 'waiting');
  const res = await s.send(`/api/staff/requests/${r.id}/offer`, { itemId: 'faucet-leak', proId: s.ana.id });
  assert.equal(res.status, 200);
  const owner = (await s.send(`/api/owner/${s.b.ownerToken}`)).body.requests.find((x) => x.id === r.id);
  assert.equal(owner.proposal.pro.name, 'Ana K.');
  const staff = res.body.requests.find((x) => x.id === r.id);
  assert.equal(staff.proposalHistory.at(-1).was.pro.name, 'Rosa M.', 'staff can see who it was before');
});

test('send a pro: a repair that isn’t on the price list, with a price staff set', async (t) => {
  const s = await start(t);
  const r = await s.report();
  const bad = async (body, why) => assert.equal((await s.send(`/api/staff/requests/${r.id}/offer`, body)).status, 400, why);
  await bad({ custom: { label: 'Fix ceiling', priceUsd: 10 }, proId: s.ana.id }, 'too cheap');
  await bad({ custom: { label: 'Fix ceiling', priceUsd: 199.5 }, proId: s.ana.id }, 'whole dollars');
  await bad({ custom: { label: 'x', priceUsd: 200 }, proId: s.ana.id }, 'needs a description');
  await bad({ custom: { label: 'Fix ceiling', priceUsd: 200 }, proId: 'nobody' }, 'needs a pro on the bench');
  await bad({ itemId: 'not-a-line', proId: s.ana.id }, 'unknown price line');
  const ok = await s.send(`/api/staff/requests/${r.id}/offer`, { custom: { label: '  Patch and paint the bathroom ceiling ', priceUsd: 240 }, proId: s.ana.id });
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.body.requests.find((x) => x.id === r.id).proposal.item, { id: 'custom', label: 'Patch and paint the bathroom ceiling', priceUsd: 240 });
});

test('send a pro: emergencies are never priced, and staff must be signed in', async (t) => {
  const s = await start(t, { ...unsure, summary: 'Gas smell.', urgency: 'life_safety' });
  const r = await s.report('I smell gas');
  const res = await s.send(`/api/staff/requests/${r.id}/offer`, { itemId: 'faucet-leak', proId: s.rosa.id });
  assert.equal(res.status, 400);
  assert.match(res.body.error, /never get a price/);
  assert.throws(() => staffOffer({ proposal: { kind: 'emergency' }, decision: null }, [s.rosa], { itemId: 'faucet-leak', proId: s.rosa.id }));

  const config = readConfig({ SERV_DATA_FILE: tmpFile(), STAFF_PASSWORD: 'long-enough-secret' });
  const server = createApp(config, { store: createStore(config.dataFile, { demo: true }), runImpl: fakeClaude(unsure) });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => server.close());
  const locked = await fetch(`http://127.0.0.1:${server.address().port}/api/staff/requests/abc/offer`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(locked.status, 401);
});
