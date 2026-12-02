// The front door: one site, a role, an address and a short access code. Run with `npm test`.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { createApp, readConfig } from '../server.mjs';
import { createStore, migrate, seed, addBuilding, addPro, addressMatches, addressWords, normalizeCode, newCode, CODE_ALPHABET } from '../store.mjs';

const tmpFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'serv-door-')), 'db.json');
const triageAnswer = { summary: 'Kitchen faucet in 2F drips.', urgency: 'routine', trade: 'plumbing', price_item_id: 'faucet-leak', confidence: 0.9, questions: [], file_entry_ids: [], tenant_reply: 'Thanks, we are on it.' };
const fakeClaude = (result) => async () => ({ code: 0, stderr: '', stdout: JSON.stringify({ type: 'result', is_error: false, result: JSON.stringify(result), total_cost_usd: 0.03, usage: {}, modelUsage: {} }) });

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

const CODE_SHAPE = new RegExp(`^[${CODE_ALPHABET}]{3}-[${CODE_ALPHABET}]{3}$`);
const BLDG = '12-34 Demo Lane, Demo Heights, Queens';

test('address: short and long forms of the same street match', () => {
  for (const typed of ['12-34 Demo Ln', '12-34 Demo Lane, Demo Heights, Queens', '1234 demo ln', '12 - 34 Demo Ln.', '12-34 DEMO LANE', '12-34 Demo Ln Apt 2F', '12-34 Demo Ln #2F, Queens', '12-34 Demo Ln, Queens, NY 11372', '12-34 demo lane demo heights']) {
    assert.equal(addressMatches(typed, BLDG), true, typed);
  }
  assert.equal(addressMatches('12 W 4th Ave', '12 West Fourth Avenue'.replace('Fourth', '4th')), true, 'w -> west, ave -> avenue');
  assert.equal(addressMatches('5 Main Blvd', '5 Main Boulevard, Queens'), true);
  assert.equal(addressMatches('7 2 Ave', '7 2nd Avenue, Demo Town'), true, '"2nd" and "2" are the same street');
});

test('address: a different number, street, or borough does not match', () => {
  for (const typed of ['12-36 Demo Ln', '12-34 Dmeo Ln', '12-34 Demo Rd', 'Demo Ln', '12-34', '', '12-34 Demo Ln Brooklyn', '12-34 Demo Ln Ext', 'x'.repeat(300)]) {
    assert.equal(addressMatches(typed, BLDG), false, typed);
  }
  assert.equal(addressMatches('7 3rd Ave', '7 2nd Avenue, Demo Town'), false, 'another numbered street');
  assert.deepEqual(addressWords('12-34 Demo Ln., Apt 2F'), ['1234', 'demo', 'lane']);
  assert.deepEqual(addressWords('7 2nd Ave'), ['7', '2', 'avenue']);
});

test('address: loose typing from real people still finds the building', () => {
  for (const typed of ['12 34 demo ln', '12 34 Demo Lane', '12-34 Demo Lan', '12-34 Demo Ln 2F', '12-34 Demo Ln, Demo Hts', '1234 demo lane', '12-34 Demo Lne', '12-34 Demo Ln rear', '12-34 Demo']) {
    assert.equal(addressMatches(typed, BLDG), true, typed);
  }
});

test('address: loose typing still rejects another house number, street, or street type', () => {
  for (const typed of ['12-36 Demo Ln', '12 36 demo ln', '12-34 Dmeo Ln', '12 34 dmeo ln', '12-34 Dmeo Lne', '12-34 Demo Raod', '12-34 Demo Rd', '12-34 Demo Ln Astoria', '1234 ln', '12 34']) {
    assert.equal(addressMatches(typed, BLDG), false, typed);
  }
  assert.equal(addressMatches('12-34 Demo Lne', '12-34 Demo Road, Queens'), false, 'a misspelled lane is not a road');
});

test('codes: shaped XXX-XXX from the safe alphabet, unique across the store, input ignores case, spaces and dashes', () => {
  assert.equal(normalizeCode(' k7p 4qx '), 'K7P4QX');
  assert.equal(normalizeCode('tn2-8rd'), 'TN28RD');
  const db = seed({ demo: true });
  for (let i = 0; i < 40; i++) addBuilding(db, { address: `${i + 1} Test St, Queens`, ownerName: 'Test owner', units: ['1F', '2F', '3F'] });
  for (let i = 0; i < 10; i++) addPro(db, { name: `Pro ${i}`, trade: 'plumbing', licensed: 'License on file' });
  const all = [...db.buildings.flatMap((b) => [b.ownerCode, ...b.units.map((u) => u.code)]), ...db.bench.map((p) => p.code)];
  assert.equal(all.length, 1 + 2 + 40 * 4 + 4 + 10);
  for (const c of all) assert.match(c, CODE_SHAPE);
  assert.equal(new Set(all.map(normalizeCode)).size, all.length, 'no two codes alike');
  const taken = new Set(all.map(normalizeCode));
  assert.ok(!taken.has(normalizeCode(newCode(db))));
  assert.doesNotMatch(all.join(''), /[01OIL]/);
});

test('migrate: gives codes and links to anything without them, reports the change, and the store saves once', () => {
  const old = seed({ demo: false });
  old.buildings.push({ id: 'b1', address: '5 Main St, Queens', kind: 'Two-family house', ownerName: 'A', ownerToken: 'tok-owner-aaaaaaaaaaaa', units: [{ name: '1F', token: 'tok-unit-aaaaaaaaaaaaa' }], file: [] });
  old.bench.push({ id: 'p1', name: 'Pat', trade: 'plumbing', blocksAway: 3, nextOpening: 'today', licensed: 'yes' });
  const file = tmpFile();
  fs.writeFileSync(file, JSON.stringify(old));
  const store = createStore(file, { demo: false });
  const b = store.db.buildings[0];
  assert.match(b.ownerCode, CODE_SHAPE);
  assert.match(b.units[0].code, CODE_SHAPE);
  assert.equal(b.ownerToken, 'tok-owner-aaaaaaaaaaaa', 'existing links are kept');
  assert.match(store.db.bench[0].code, CODE_SHAPE);
  assert.match(store.db.bench[0].token, /^[A-Za-z0-9_-]{20,}$/);
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(saved.buildings[0].ownerCode, b.ownerCode, 'saved, so the code stays the same after a restart');
  assert.equal(createStore(file, { demo: false }).db.buildings[0].units[0].code, b.units[0].code);

  const report = {};
  migrate(JSON.parse(JSON.stringify(saved)), report);
  assert.equal(report.changed, false, 'an up-to-date document is left alone');
});

test('enter: tenant, owner and pro codes open the right private link', async (t) => {
  const s = await start(t);
  const b = s.building;
  const tenant = await s.send('/api/enter', { role: 'tenant', address: '1 Demo Ln', code: 'tn2 8rd' });
  assert.equal(tenant.status, 200);
  assert.deepEqual(await tenant.json(), { role: 'tenant', link: `/t/${b.units[1].token}`, label: 'Unit 2F · 1 Demo Lane' });
  const owner = await (await s.send('/api/enter', { role: 'owner', address: '1 Demo Lane, Queens', code: 'HQ4-7KM' })).json();
  assert.deepEqual(owner, { role: 'owner', link: `/o/${b.ownerToken}`, label: b.address });
  const pro = await (await s.send('/api/enter', { role: 'pro', code: 'pr5r2s' })).json();
  assert.equal(pro.link, `/p/${s.store.db.bench[0].token}`);
  assert.equal(pro.label, 'Rosa M.');
  // A unit code does not open the owner view, and the owner code does not open a unit.
  assert.equal((await s.send('/api/enter', { role: 'owner', address: '1 Demo Ln', code: 'TN2-8RD' })).status, 404);
  assert.equal((await s.send('/api/enter', { role: 'tenant', address: '1 Demo Ln', code: 'HQ4-7KM' })).status, 404);
});

test('enter: loosely typed addresses open the page; a near-miss address with the right code gets the plain 404', async (t) => {
  const s = await start(t);
  const b = s.building;
  const maya = await s.send('/api/enter', { role: 'tenant', address: '1 demo ln', code: 'tn2 8rd' });
  assert.equal(maya.status, 200);
  assert.equal((await maya.json()).link, `/t/${b.units[1].token}`);
  const ortiz = await s.send('/api/enter', { role: 'owner', address: '1 Demo Lan', code: 'HQ4 7KM' });
  assert.equal(ortiz.status, 200);
  assert.equal((await ortiz.json()).link, `/o/${b.ownerToken}`);
  const nearMiss = await s.send('/api/enter', { role: 'tenant', address: '2 Demo Ln', code: 'TN2-8RD' });
  const wrongCode = await s.send('/api/enter', { role: 'tenant', address: '1 demo ln', code: 'ZZZ-ZZZ' });
  assert.equal(nearMiss.status, 404);
  assert.deepEqual(await nearMiss.json(), await wrongCode.json(), 'wrong address and wrong code look the same');
});

test('enter: a wrong code and a wrong address get the same 404; bad input gets a 400', async (t) => {
  const s = await start(t);
  const wrongCode = await s.send('/api/enter', { role: 'tenant', address: '1 Demo Ln', code: 'ZZZ-ZZZ' });
  const wrongAddress = await s.send('/api/enter', { role: 'tenant', address: '99-99 1st Ave', code: 'TN2-8RD' });
  assert.equal(wrongCode.status, 404);
  assert.equal(wrongAddress.status, 404);
  const [a, b] = [await wrongCode.json(), await wrongAddress.json()];
  assert.deepEqual(a, b);
  assert.match(a.error, /couldn’t match that address and code\. Codes look like K7P-4QX/);
  assert.doesNotMatch(JSON.stringify(a), /ZZZ|TN2|Demo|Ln/, 'the answer repeats nothing typed');
  assert.deepEqual(await (await s.send('/api/enter', { role: 'landlord', address: 'x', code: 'x' })).json(), { error: 'Please pick who you are first.' });
  assert.equal((await s.send('/api/enter', { role: 'tenant', address: '1 Demo Ln', code: ' - ' })).status, 400);
  assert.equal((await s.send('/api/enter', { role: 'owner', address: '', code: 'HQ4-7KM' })).status, 400);
  assert.equal((await s.send('/api/enter', { role: 'tenant', address: '1 Demo Ln' })).status, 400);
  assert.equal((await s.send('/api/enter', { role: 'tenant', address: 37, code: ['x'] })).status, 400);
  assert.equal((await s.send('/api/enter')).status, 404, 'GET is not a route');
});

test('enter: wrong tries are limited per caller, and past the limit even a right code waits', async (t) => {
  const s = await start(t);
  assert.equal((await s.send('/api/enter', { role: 'pro', code: 'PR5-R2S' })).status, 200, 'right codes do not count');
  for (let i = 0; i < 10; i++) assert.equal((await s.send('/api/enter', { role: 'pro', code: `ZZZ-ZZ${'23456789AB'[i]}` })).status, 404);
  const limited = await s.send('/api/enter', { role: 'pro', code: 'PR5-R2S' });
  assert.equal(limited.status, 429);
  assert.deepEqual(await limited.json(), { error: 'That’s a lot of tries. Take a short break and try again in a few minutes.' });
  assert.equal((await s.send('/api/enter', { role: 'tenant', address: '1 Demo Ln', code: 'TN2-8RD' })).status, 429);
});

test('pro: sees only the jobs an owner approved for them, newest first, with the tenant words and the file', async (t) => {
  const s = await start(t);
  const b = s.building;
  const tenant = `/api/tenant/${b.units[1].token}`;
  const owner = `/api/owner/${b.ownerToken}`;
  const ids = [];
  for (const message of ['the kitchen faucet drips', 'the bathroom faucet drips too', 'a third faucet drips']) ids.push((await (await s.send(tenant + '/requests', { message })).json()).request.id);
  assert.equal((await s.send(`${owner}/requests/${ids[0]}/decision`, { decision: 'approve' })).status, 200);
  await new Promise((r) => setTimeout(r, 5));
  assert.equal((await s.send(`${owner}/requests/${ids[1]}/decision`, { decision: 'approve' })).status, 200);
  assert.equal((await s.send(`${owner}/requests/${ids[2]}/decision`, { decision: 'decline' })).status, 200);

  const rosa = s.store.db.bench.find((p) => p.name === 'Rosa M.');
  const res = await s.send(`/api/pro/${rosa.token}`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.deepEqual(body.pro, { name: 'Rosa M.', trade: 'plumbing', licensed: rosa.licensed, nextOpening: rosa.nextOpening });
  assert.deepEqual(body.jobs.map((j) => j.id), [ids[1], ids[0]], 'approved only, newest first');
  const job = body.jobs[1];
  assert.equal(job.message, 'the kitchen faucet drips');
  assert.equal(job.unit, '2F');
  assert.equal(job.address, b.address);
  assert.equal(job.priceUsd, 145);
  assert.ok(job.file.some((f) => f.kind === 'shutoff'));
  assert.ok(job.file.every((f) => Object.keys(f).join() === 'kind,text'));
  assert.doesNotMatch(JSON.stringify(body), /token|ownerCode|TN2-|HQ4-|PR5-|"code"/, 'no other links or codes');

  const dev = s.store.db.bench.find((p) => p.name === 'Dev P.');
  assert.deepEqual((await (await s.send(`/api/pro/${dev.token}`)).json()).jobs, [], 'another pro sees none of them');
  assert.equal((await s.send('/api/pro/' + 'x'.repeat(22))).status, 404);
  assert.equal((await s.send(`/api/pro/${b.ownerToken}`)).status, 404, 'an owner link is not a pro link');
  assert.equal((await s.send(`/api/owner/${rosa.token}`)).status, 404, 'a pro link is not an owner link');
});

test('pro page: /p/<link> is served with the private headers', async (t) => {
  const s = await start(t);
  const res = await fetch(`${s.base}/p/${s.store.db.bench[0].token}`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /text\/html/);
  assert.equal(res.headers.get('referrer-policy'), 'no-referrer');
  assert.match(res.headers.get('x-robots-tag'), /noindex/);
  assert.equal(res.headers.get('cache-control'), 'no-store');
});

test('staff: adds a pro, who gets a code and a link, and then gets offers', async (t) => {
  const s = await start(t, { STAFF_PASSWORD: 'correct horse' });
  assert.equal((await s.send('/api/staff/pros', { name: 'Kim', trade: 'plumbing', licensed: 'x' })).status, 401);
  const cookie = (await s.send('/api/staff/login', { password: 'correct horse' })).headers.get('set-cookie').split(';')[0];
  assert.equal((await s.send('/api/staff/pros', { name: 'Kim', trade: 'roofing', licensed: 'x' }, { cookie })).status, 400);
  assert.equal((await s.send('/api/staff/pros', { name: '', trade: 'plumbing', licensed: 'x' }, { cookie })).status, 400);
  assert.equal((await s.send('/api/staff/pros', { name: 'Kim', trade: 'plumbing', licensed: 'x', blocksAway: 'far' }, { cookie })).status, 400);
  const added = await s.send('/api/staff/pros', { name: 'Kim S.', trade: 'plumbing', licensed: 'NYC master plumber on file', nextOpening: 'today, 1 to 3 pm', blocksAway: 1 }, { cookie });
  assert.equal(added.status, 201);
  const state = await added.json();
  const kim = state.bench.at(-1);
  assert.match(kim.code, CODE_SHAPE);
  assert.match(kim.token, /^[A-Za-z0-9_-]{20,}$/);
  assert.match(state.buildings[0].ownerCode, CODE_SHAPE);
  assert.ok(state.buildings[0].units.every((u) => CODE_SHAPE.test(u.code)));
  const entered = await (await s.send('/api/enter', { role: 'pro', code: kim.code.toLowerCase() })).json();
  assert.equal(entered.link, `/p/${kim.token}`);
  // Kim is now the nearest plumber, so the next faucet report is offered to Kim.
  const made = await (await s.send(`/api/tenant/${s.building.units[0].token}/requests`, { message: 'the faucet drips' })).json();
  const card = s.store.db.requests.find((r) => r.id === made.request.id);
  assert.equal(card.proposal.pro.name, 'Kim S.');
});

test('a hosted app with an empty bench lists no demo codes and no demo links', async (t) => {
  const s = await start(t, { HOST: '0.0.0.0', AI_PROVIDER: 'openrouter', OPENROUTER_API_KEY: 'sk-or-v1-test', STAFF_PASSWORD: 'correct horse' });
  assert.equal(s.store.db.bench.length, 0);
  assert.equal((await s.send('/api/demo-links')).status, 404);
  assert.equal((await s.send('/api/enter', { role: 'owner', address: '1 Demo Ln', code: 'HQ4-7KM' })).status, 404);
});

test('demo links (laptop) include the codes', async (t) => {
  const s = await start(t);
  const body = await (await s.send('/api/demo-links')).json();
  assert.equal(body.buildings[0].ownerCode, 'HQ4-7KM');
  assert.deepEqual(body.buildings[0].units.map((u) => u.code), ['TN2-4XB', 'TN2-8RD']);
  assert.deepEqual(body.pros.map((p) => p.code), ['PR5-R2S', 'PR5-D3V', 'PR5-A6K', 'PR5-P8T']);
});

test('fonts: every font the stylesheet names is served as font/woff2 with a long cache, with its license, and small', async (t) => {
  const s = await start(t);
  const css = await (await fetch(`${s.base}/style.css`)).text();
  const urls = [...css.matchAll(/url\((\/fonts\/[^)]+\.woff2)\)/g)].map((m) => m[1]);
  assert.ok(urls.length >= 3, 'the stylesheet names the display, body and mono fonts');
  let bytes = 0;
  for (const u of urls) {
    const res = await fetch(s.base + u);
    assert.equal(res.status, 200, u);
    assert.equal(res.headers.get('content-type'), 'font/woff2', u);
    assert.match(res.headers.get('cache-control'), /max-age=31536000/, u);
    bytes += (await res.arrayBuffer()).byteLength;
  }
  assert.ok(bytes < 150 * 1024, `fonts weigh ${Math.round(bytes / 1024)} KB, keep them under 150 KB`);
  const fontDir = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'public', 'fonts');
  const licenses = fs.readdirSync(fontDir).filter((f) => f.endsWith('-OFL.txt'));
  assert.equal(licenses.length, urls.length, 'one OFL license per font');
  for (const f of licenses) assert.match(fs.readFileSync(path.join(fontDir, f), 'utf8'), /SIL Open Font License/);
  // Pages still never get cached.
  assert.equal((await fetch(`${s.base}/`)).headers.get('cache-control'), 'no-store');
});
