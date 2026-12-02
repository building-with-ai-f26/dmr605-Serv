// The store: one JSON document, kept in a local file (laptop, tests) or in a Supabase row (hosted).
// The demo data below is made up: one building, its file, and Serv's bench of pros.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { TRADES } from './pricelist.mjs';

/** A private link is a random 128-bit value. Whoever holds the link is that owner or that tenant. */
export const newToken = () => crypto.randomBytes(16).toString('base64url');

// ---- Access codes: what a person types at the front door (with an address, except for a pro) ----
// Six characters from an alphabet with no look-alikes (no 0/O, 1/I/L), shown as XXX-XXX.
export const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

/** What a person typed, as compared: upper case, no spaces or dashes. "k7p 4qx" -> "K7P4QX". */
export const normalizeCode = (input) => (typeof input === 'string' ? input.toUpperCase().replace(/[\s-]+/g, '') : '');
const showCode = (raw) => `${raw.slice(0, 3)}-${raw.slice(3)}`;

/** Every code already handed out in this document, normalized. */
function codesIn(db) {
  const all = new Set();
  for (const b of db.buildings ?? []) {
    if (b.ownerCode) all.add(normalizeCode(b.ownerCode));
    for (const u of b.units ?? []) if (u.code) all.add(normalizeCode(u.code));
  }
  for (const p of db.bench ?? []) if (p.code) all.add(normalizeCode(p.code));
  return all;
}

/** A new random code, different from every other code in the document (and from those in `taken`). */
export function newCode(db, taken = codesIn(db)) {
  for (;;) {
    let raw = '';
    for (let i = 0; i < 6; i++) raw += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
    if (!taken.has(raw)) {
      taken.add(raw);
      return showCode(raw);
    }
  }
}

// ---- Addresses: "12-34 Demo Ln" must find "12-34 Demo Lane, Queens" ----
// People type addresses loosely ("12 34 demo ln", "12-34 Demo Lnae", "1234 demo lane 2F"). The code is the secret,
// so the address only has to name the right building: same house number, same street, and nothing that points elsewhere.
const WORDS = {
  st: 'street', str: 'street', ave: 'avenue', av: 'avenue', rd: 'road', blvd: 'boulevard', pl: 'place',
  dr: 'drive', ln: 'lane', ct: 'court', ter: 'terrace', pkwy: 'parkway', hwy: 'highway', sq: 'square',
  n: 'north', s: 'south', e: 'east', w: 'west', hts: 'heights',
};
const STREET_TYPES = new Set(['street', 'avenue', 'road', 'boulevard', 'place', 'drive', 'lane', 'court', 'terrace', 'parkway', 'highway', 'square']);
const AREA_EXTRAS = new Set(['ny', 'nyc', 'new', 'york', 'usa']);
// Words people add for which apartment they mean. Ignored after the street, like "Apt 2F".
const UNIT_WORDS = new Set(['front', 'rear', 'back', 'top', 'bottom', 'upper', 'lower', 'basement', 'bsmt', 'ground', 'upstairs', 'downstairs']);

/** Address text as comparable words: lower case, no punctuation or unit suffix, "12-34" -> "1234", "Ln" -> "lane", "2nd" -> "2". */
export function addressWords(text) {
  let s = String(text ?? '').toLowerCase();
  s = s.replace(/\b(apt|apartment|unit|suite|ste|floor|fl)\b\.?\s*[a-z0-9-]*/g, ' ').replace(/#\s*[a-z0-9-]*/g, ' ');
  s = s.replace(/(\d)\s*-\s*(\d)/g, '$1$2').replace(/[^a-z0-9\s]/g, ' ');
  return s.split(/\s+/).filter(Boolean).map((w) => WORDS[w] ?? w.replace(/^(\d+)(st|nd|rd|th)$/, '$1'));
}

/** How many single-letter edits turn a into b (Levenshtein). Only used on short words. */
function editDistance(a, b) {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = row;
  }
  return prev[b.length];
}

/** True for a misspelling of the building's street type ("steet", "stret", "avenu"), never for another known type. */
function nearType(word, type) {
  if (!type || STREET_TYPES.has(word) || word[0] !== type[0] || /\d/.test(word)) return false;
  return editDistance(word, type) <= (type.length >= 5 ? 2 : 1);
}

/**
 * True when what a person typed names this building. Compared with the building's first address segment (before
 * the first comma), split into house number ("1234"), street core ("demo", "2", or "west 4") and street type ("lane"):
 * - the house number's digits, which may be typed with a dash, a space or nothing ("12-34", "12 34", "1234");
 * - then the street core, word for word ("2nd" and "2" are the same);
 * - then the street type, which may be left out or misspelled, but may not be another type ("Demo Rd" is not "Demo Ln");
 * - then only words that belong to the building's area (city, borough, NY, a zip code) or name a unit ("2F", "rear").
 * So "12-34 Demo Ln, Queens" matches and "12-34 Demo Ln Brooklyn" or "12-36 Demo Ln" does not.
 */
export function addressMatches(input, buildingAddress) {
  const [first, ...rest] = String(buildingAddress ?? '').split(',');
  const want = addressWords(first);
  if (want.length < 2 || !/^\d+[a-z]?$/.test(want[0])) return false;
  const house = want[0];
  const type = STREET_TYPES.has(want[want.length - 1]) && want.length > 2 ? want[want.length - 1] : null;
  const core = want.slice(1, type ? -1 : undefined);
  const area = new Set(addressWords(rest.join(' ')));
  const got = addressWords(input).slice(0, 40);

  // The house number may arrive split over several leading number words: try each way of joining them.
  for (let k = 1, joined = ''; k <= got.length && /^\d+[a-z]?$/.test(got[k - 1]); k++) {
    joined += got[k - 1];
    if (joined !== house) continue;
    let i = k;
    if (core.some((w, j) => got[i + j] !== w)) return false;
    i += core.length;
    if (type && i < got.length && (got[i] === type || nearType(got[i], type))) i++;
    return got.slice(i).every((w) =>
      area.has(w) || AREA_EXTRAS.has(w) || UNIT_WORDS.has(w) || /^\d{5}$/.test(w) || /^(?=.*\d)[a-z0-9]{1,4}$/.test(w));
  }
  return false;
}

/** The building's street line, for labels: "1 Demo Lane". */
export const streetLine = (address) => String(address ?? '').split(',')[0].trim();

export const BUILDING_KINDS = ['Two-family house', 'Three-family house', 'Four-family house', 'Other small building'];
export const FILE_KINDS = ['shutoff', 'equipment', 'fixture', 'access', 'note'];

function demoBuilding() {
  return {
    id: 'bldg-1',
    address: '1 Demo Lane',
    kind: 'Two-family house',
    ownerName: 'Demo owner',
    ownerEmail: '',
    membershipUsdPerMonth: 30,
    ownerToken: newToken(),
    // Fixed, made-up codes so local testing is easy. A hosted app has no demo data; its codes are random.
    ownerCode: 'HQ4-7KM',
    units: [
      { name: '1F', token: newToken(), code: 'TN2-4XB' },
      { name: '2F', token: newToken(), code: 'TN2-8RD' },
    ],
    // The working building file: what any Serv pro should know before walking in.
    file: [
      { id: 'f1', kind: 'shutoff', text: 'Main water shutoff: basement, behind the boiler, red handle. Each sink also has its own shutoff underneath.' },
      { id: 'f2', kind: 'equipment', text: 'Electrical panel: basement stairwell, 100 amp, breakers labeled by floor.' },
      { id: 'f3', kind: 'equipment', text: 'Boiler: Weil-McLain gas steam boiler, serviced October 2026. One-pipe steam radiators.' },
      { id: 'f4', kind: 'fixture', text: 'Kitchen faucet in 2F: Moen single-handle. Cartridge (Moen 1225) replaced March 2026.' },
    ],
  };
}

// Serv picks the pro. The owner does not choose from this list.
// Each pro has a code (typed at the front door) and a private link (/p/<token>) to the jobs owners approved for them.
const DEMO_BENCH = [
  { id: 'pro-1', name: 'Rosa M.', trade: 'plumbing', blocksAway: 4, nextOpening: 'tomorrow, 9 to 11 am', licensed: 'NYC master plumber on file', code: 'PR5-R2S' },
  { id: 'pro-2', name: 'Dev P.', trade: 'electrical', blocksAway: 9, nextOpening: 'tomorrow, 1 to 3 pm', licensed: 'NYC electrician license on file', code: 'PR5-D3V' },
  { id: 'pro-3', name: 'Ana K.', trade: 'handyman', blocksAway: 2, nextOpening: 'today, 4 to 6 pm', licensed: 'Home improvement license on file', code: 'PR5-A6K' },
  { id: 'pro-4', name: 'Pat O.', trade: 'heating', blocksAway: 6, nextOpening: 'tomorrow, 8 to 10 am', licensed: 'NYC master plumber on file', code: 'PR5-P8T' },
];

/** A new document. Demo data is for laptops and tests only: a hosted app starts empty, so no made-up building reaches an owner. */
export function seed({ demo = true } = {}) {
  return { buildings: demo ? [demoBuilding()] : [], bench: demo ? DEMO_BENCH.map((p) => ({ ...p, token: newToken() })) : [], requests: [], applications: [], aiCalls: null };
}

/**
 * Brings a document saved by an older version up to date (the Build 2 file held one `building` and one `file`;
 * later ones had no access codes and no pro links). Sets `report.changed` when it changed anything, so the
 * caller saves once and the codes handed out here stay the same after the next restart.
 */
export function migrate(db, report = {}) {
  const before = JSON.stringify(db);
  if (!db.buildings) {
    const old = db.building;
    db.buildings = old
      ? [{ id: old.id, address: old.address, kind: old.kind, ownerName: old.owner ?? 'Owner', ownerEmail: '', membershipUsdPerMonth: old.membershipUsdPerMonth ?? 30, ownerToken: newToken(), units: (old.units ?? []).map((name) => ({ name, token: newToken() })), file: db.file ?? [] }]
      : [];
    for (const r of db.requests ?? []) r.buildingId ??= old?.id;
    delete db.building;
    delete db.file;
  }
  db.bench ??= [];
  db.requests ??= [];
  db.applications ??= [];
  const taken = codesIn(db);
  for (const b of db.buildings) {
    b.ownerToken ||= newToken();
    b.ownerCode ||= newCode(db, taken);
    for (const u of b.units ?? []) {
      u.token ||= newToken();
      u.code ||= newCode(db, taken);
    }
  }
  for (const p of db.bench) {
    p.token ||= newToken();
    p.code ||= newCode(db, taken);
  }
  report.changed = JSON.stringify(db) !== before;
  return db;
}

const clean = (v, max) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, max) : '');

/** Adds a building from the staff form. Throws an Error with a message a person can act on. */
export function addBuilding(db, input) {
  const address = clean(input.address, 160);
  const ownerName = clean(input.ownerName, 80);
  if (address.length < 5) throw new Error('Please add the building’s street address.');
  if (!ownerName) throw new Error('Please add the owner’s name.');
  const kind = BUILDING_KINDS.includes(input.kind) ? input.kind : BUILDING_KINDS[0];
  const ownerEmail = clean(input.ownerEmail, 120);
  if (ownerEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(ownerEmail)) throw new Error('That owner email doesn’t look quite right.');
  const names = [...new Set((Array.isArray(input.units) ? input.units : []).map((u) => clean(u, 12)).filter(Boolean))];
  if (names.length < 1 || names.length > 8) throw new Error('Please list 1 to 8 units, like 1F, 2F.');
  const taken = codesIn(db);
  const building = {
    id: `bldg-${crypto.randomBytes(4).toString('hex')}`,
    address,
    kind,
    ownerName,
    ownerEmail,
    membershipUsdPerMonth: 30,
    ownerToken: newToken(),
    ownerCode: newCode(db, taken),
    units: names.map((name) => ({ name, token: newToken(), code: newCode(db, taken) })),
    file: [],
  };
  db.buildings.push(building);
  return building;
}

/** Adds one note to a building's file. */
export function addFileNote(building, input) {
  const text = clean(input.text, 500);
  if (text.length < 3) throw new Error('Write the note first, then tap Add.');
  const note = { id: `n-${crypto.randomBytes(3).toString('hex')}`, kind: FILE_KINDS.includes(input.kind) ? input.kind : 'note', text };
  building.file.push(note);
  return note;
}

export const MESSAGE_TO = ['tenant', 'owner'];

/** A message from Serv staff on one report, to that report's tenant or to the building's owner. Each sees only their own. */
export function addStaffMessage(request, input, now = new Date()) {
  if (!MESSAGE_TO.includes(input.to)) throw new Error('Pick who gets the message: the tenant or the owner.');
  const text = typeof input.text === 'string' ? input.text.trim().replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').slice(0, 1000) : '';
  if (text.length < 2) throw new Error('Write the message first.');
  const message = { id: `m-${crypto.randomBytes(3).toString('hex')}`, at: now.toISOString(), to: input.to, text };
  (request.messages ??= []).push(message);
  return message;
}

/** Adds a pro to Serv's bench from the staff form. Throws an Error with a message a person can act on. */
export function addPro(db, input) {
  const name = clean(input.name, 60);
  if (name.length < 2) throw new Error('Please add the pro’s name.');
  if (!TRADES.includes(input.trade)) throw new Error('Please pick a trade from the list.');
  const licensed = clean(input.licensed, 120);
  if (!licensed) throw new Error('Please note the license or insurance we have on file.');
  const nextOpening = clean(input.nextOpening, 80) || 'soon, at a time we’ll confirm';
  const raw = input.blocksAway;
  const blocks = raw === '' || raw === undefined || raw === null ? 10 : Number(raw);
  if (!Number.isFinite(blocks) || blocks < 0 || blocks > 500) throw new Error('Blocks away should be a number between 0 and 500.');
  const pro = { id: `pro-${crypto.randomBytes(4).toString('hex')}`, name, trade: input.trade, blocksAway: Math.round(blocks), nextOpening, licensed, code: newCode(db), token: newToken() };
  db.bench.push(pro);
  return pro;
}

// ---- Pros who apply to join: kept for staff to review, never shown to tenants, owners or pros ----
export const APPLICATION_STATUSES = ['new', 'approved', 'declined'];
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const fieldError = (message, field) => Object.assign(new Error(message), { field });

/**
 * Checks a pro's application from /join and adds it to `db.applications` with status 'new'.
 * Throws an Error with a message a person can act on, and `field` naming the box to fix.
 */
export function addApplication(db, input, now = new Date()) {
  const name = clean(input.name, 60);
  if (name.length < 2) throw fieldError('What’s your name? For example, Rosa Martinez.', 'name');
  if (!TRADES.includes(input.trade)) throw fieldError('Which trade do you work in? Pick one from the list.', 'trade');
  const phone = clean(input.phone, 30);
  const email = clean(input.email, 120);
  if (!phone && !email) throw fieldError('Add a phone number or an email so we can reach you.', 'phone');
  if (phone && (!/^[\d\s()+.-]+$/.test(phone) || phone.replace(/\D/g, '').length < 10)) throw fieldError('That phone number looks a little off. Include the area code, like 718 555 0142.', 'phone');
  if (email && !EMAIL.test(email)) throw fieldError('That email doesn’t look quite right. Check it, or leave it blank and add a phone number.', 'email');
  const license = clean(input.license, 120);
  const neighborhoods = clean(input.neighborhoods, 200);
  if (neighborhoods.length < 2) throw fieldError('Which neighborhoods do you work in? List a few, separated by commas.', 'neighborhoods');
  const rawYears = typeof input.years === 'string' ? input.years.trim() : input.years;
  const years = rawYears === '' || rawYears === undefined || rawYears === null ? NaN : Number(rawYears);
  if (!Number.isInteger(years) || years < 0 || years > 70) throw fieldError('Years of experience should be a whole number, 0 to 70.', 'years');
  const rawNote = typeof input.note === 'string' ? input.note.trim() : '';
  if (rawNote.length > 500) throw fieldError('Please keep the note under 500 characters.', 'note');
  if (input.consent !== true) throw fieldError('Please check the box so we can contact you and look up your license.', 'consent');
  const application = {
    id: `app-${crypto.randomBytes(4).toString('hex')}`,
    createdAt: now.toISOString(),
    status: 'new',
    name,
    trade: input.trade,
    phone,
    email,
    license,
    neighborhoods,
    years,
    note: rawNote.replace(/[ \t]+/g, ' '),
    consent: true,
  };
  db.applications.push(application);
  return application;
}

/**
 * Staff approve an application: the pro joins the bench the same way as "Add a pro" (a code and a link), 10 blocks
 * away until staff know better. `licensed` is what Serv checked; it defaults to the number the pro gave.
 */
export function approveApplication(db, id, { licensed } = {}, now = new Date()) {
  const app = db.applications.find((a) => a.id === id);
  if (!app) throw Object.assign(new Error('No such application.'), { status: 404 });
  if (app.status !== 'new') throw Object.assign(new Error(`This application was already ${app.status}.`), { status: 409 });
  const pro = addPro(db, { name: app.name, trade: app.trade, licensed: clean(licensed, 120) || app.license, blocksAway: 10, nextOpening: '' });
  Object.assign(app, { status: 'approved', decidedAt: now.toISOString(), proId: pro.id });
  return { application: app, pro };
}

/** Staff decline an application. It stays on file, marked declined. */
export function declineApplication(db, id, now = new Date()) {
  const app = db.applications.find((a) => a.id === id);
  if (!app) throw Object.assign(new Error('No such application.'), { status: 404 });
  if (app.status !== 'new') throw Object.assign(new Error(`This application was already ${app.status}.`), { status: 409 });
  Object.assign(app, { status: 'declined', decidedAt: now.toISOString() });
  return app;
}

export const findPro = (db, token) => db.bench.find((p) => p.token === token) ?? null;

export const findOwner = (db, token) => db.buildings.find((b) => b.ownerToken === token) ?? null;

export function findTenant(db, token) {
  for (const building of db.buildings) {
    const unit = building.units.find((u) => u.token === token);
    if (unit) return { building, unit };
  }
  return null;
}

/** Local store: one JSON file on this computer. Used for `npm start` on a laptop and in tests. */
export function createStore(filePath, { demo = true } = {}) {
  let db;
  const migrated = {};
  try {
    db = migrate(JSON.parse(fs.readFileSync(filePath, 'utf8')), migrated);
  } catch {
    db = seed({ demo });
  }
  function save() {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(db, null, 2));
  }
  if (migrated.changed) save(); // keep the codes and links migrate handed out
  return {
    get db() {
      return db;
    },
    save,
    reset() {
      db = seed({ demo });
      save();
    },
  };
}

/**
 * Hosted store: the same single document, kept in one row of a Postgres table at Supabase.
 * A hosted app's own disk is wiped on every deploy, so a file would lose the trial's data.
 * Talks to Supabase's REST interface with the built-in fetch, so there is still nothing to install.
 * The table is created once by hand; the SQL is in DEPLOY.md.
 */
export async function openRemoteStore({ supabaseUrl, supabaseKey }, fetchImpl = fetch, { demo = true, retryWaitMs } = {}) {
  const table = `${supabaseUrl}/rest/v1/app_state`;
  const headers = { apikey: supabaseKey, Authorization: `Bearer ${supabaseKey}`, 'Content-Type': 'application/json' };

  async function call(url, init) {
    let res;
    try {
      res = await fetchImpl(url, { ...init, headers: { ...headers, ...init?.headers }, signal: AbortSignal.timeout(15_000) });
    } catch {
      throw new Error('Could not reach the database. Check SUPABASE_URL and the internet connection.');
    }
    if (!res.ok) {
      const detail = (await res.text().catch(() => '')).slice(0, 200);
      throw new Error(`The database answered ${res.status}. Check SUPABASE_SERVICE_KEY and that the app_state table exists (see DEPLOY.md). ${detail}`.trim());
    }
    return res;
  }

  // A save that fails is tried twice more before giving up: a short blip at the database must not leave the
  // running app holding a change the database never got.
  async function write(doc, { tries = 3, waitMs = 400 } = {}) {
    const body = JSON.stringify({ id: 'main', doc, updated_at: new Date().toISOString() });
    waitMs = retryWaitMs ?? waitMs;
    for (let attempt = 1; ; attempt++) {
      try {
        return await call(table, { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body });
      } catch (err) {
        if (attempt >= tries) throw err;
        await new Promise((r) => setTimeout(r, waitMs * attempt));
      }
    }
  }

  const rows = await (await call(`${table}?id=eq.main&select=doc`)).json();
  const migrated = {};
  let db = rows[0]?.doc && migrate(rows[0].doc, migrated);
  if (!db) {
    db = seed({ demo });
    await write(db);
  } else if (migrated.changed) {
    await write(db); // save once, so the codes and links migrate handed out survive a restart
  }

  // Writes go one after another, so an earlier save can never land on top of a later one.
  // If a save fails for good and no later save is waiting, the app goes back to what the database last took,
  // so the pages never show a change that would vanish on the next restart.
  let queue = Promise.resolve();
  let lastGood = JSON.stringify(db);
  let waiting = 0;
  function save() {
    const snapshot = JSON.stringify(db);
    waiting++;
    queue = queue
      .catch(() => {})
      .then(() => write(JSON.parse(snapshot)))
      .then(
        () => {
          lastGood = snapshot;
        },
        (err) => {
          if (waiting === 1) db = JSON.parse(lastGood);
          throw err;
        },
      )
      .finally(() => {
        waiting--;
      });
    return queue;
  }
  return {
    get db() {
      return db;
    },
    save,
    async reset() {
      db = seed({ demo });
      await save();
    },
  };
}

/** Picks the store from the settings: Supabase when both values are set, else the local file. */
export async function openStore(config, fetchImpl = fetch) {
  const options = { demo: !config.hosted };
  if (config.supabaseUrl && config.supabaseKey) return openRemoteStore(config, fetchImpl, options);
  return createStore(config.dataFile, options);
}
