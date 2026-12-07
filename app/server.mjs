// Serv server. Run with `npm start`, then open http://localhost:3000
// No dependencies: Node's built-in http server, fetch, and test runner.

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { PRICE_LIST, TRADES } from './pricelist.mjs';
import { createStore, openStore, addBuilding, addFileNote, addStaffMessage, addPro, addApplication, approveApplication, declineApplication, findOwner, findTenant, findPro, normalizeCode, addressMatches, streetLine } from './store.mjs';
import { triage, TriageError } from './triage.mjs';
import { FALLBACK_REPLY, guardReply, withoutPrices } from './replycheck.mjs';
import { propose, decide, staffOffer, DECISIONS } from './dispatch.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.dirname(here);

/** Reads KEY=value lines from .env into process.env (values already set in the shell win). */
export function loadEnv(file) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return;
  }
  for (const line of text.split('\n')) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!m || line.trim().startsWith('#')) continue;
    const value = m[2].replace(/^(['"])(.*)\1$/, '$2');
    if (process.env[m[1]] === undefined) process.env[m[1]] = value;
  }
}

export function readConfig(env = process.env) {
  const key = env.OPENROUTER_API_KEY ?? '';
  const host = env.HOST || '127.0.0.1';
  const hosted = !['127.0.0.1', 'localhost', '::1'].includes(host);
  return {
    port: Number(env.PORT) || 3000,
    // Which AI makes the call: Claude Code on this computer (default), or OpenRouter.
    provider: env.AI_PROVIDER === 'openrouter' ? 'openrouter' : 'claude-code',
    claudeBin: env.CLAUDE_BIN || 'claude',
    claudeModel: env.CLAUDE_MODEL || '',
    apiKey: key.includes('replace-with') ? '' : key,
    baseUrl: (env.OPENROUTER_BASE_URL || 'https://openrouter.ai/api/v1').replace(/\/$/, ''),
    model: env.OPENROUTER_MODEL || '',
    posthogKey: env.POSTHOG_KEY || '',
    posthogHost: env.POSTHOG_HOST || 'https://us.i.posthog.com',
    dataFile: env.SERV_DATA_FILE || path.join(here, 'data', 'db.json'),
    // Hosting. On a laptop none of these are set and the app answers only on this computer.
    host,
    hosted,
    supabaseUrl: (env.SUPABASE_URL || '').replace(/\/$/, ''),
    supabaseKey: env.SUPABASE_SERVICE_KEY || '',
    // One shared password for Serv staff. Required online; on a laptop, unset means no sign-in.
    staffPassword: env.STAFF_PASSWORD || '',
    // Most reports one unit may send in a day. 0 means no limit.
    reportsPerUnitPerDay: env.REPORTS_PER_UNIT_PER_DAY ? Math.max(0, Number(env.REPORTS_PER_UNIT_PER_DAY) || 0) : 5,
    // Most reports one phone may send to a unit that staff opened to a room (a live talk). 0 means no limit.
    roomReportsPerPhone: env.ROOM_REPORTS_PER_PHONE ? Math.max(0, Number(env.ROOM_REPORTS_PER_PHONE) || 0) : 2,
    // The most AI calls allowed in one day (UTC). 0 means no limit. A hosted app gets 200 unless told otherwise.
    // The Git commit being run. Render sets RENDER_GIT_COMMIT on every deploy; shown short on /healthz and in the start-up log.
    // One log line per API call. On by default online (the host keeps the logs), off on a laptop; LOG_REQUESTS=1 or 0 overrides.
    logRequests: env.LOG_REQUESTS ? env.LOG_REQUESTS === '1' : hosted,
    version: (env.RENDER_GIT_COMMIT || env.SERV_VERSION || '').slice(0, 7),
    aiDailyLimit: env.AI_DAILY_CALL_LIMIT !== undefined && env.AI_DAILY_CALL_LIMIT !== '' ? Math.max(0, Number(env.AI_DAILY_CALL_LIMIT) || 0) : hosted ? 200 : 0,
  };
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8' };
const MAX_BODY = 4 * 1024 * 1024; // room for one phone photo, downsized in the browser

function sendJson(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(JSON.stringify(body));
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        // Keep reading (and dropping) the rest so the answer can be sent; destroying the socket here hid the message.
        if (size - c.length <= MAX_BODY) reject(Object.assign(new Error('That photo is too big. Try a smaller one?'), { status: 413 }));
      } else chunks.push(c);
    });
    req.on('end', () => {
      try {
        if (size > MAX_BODY) return;
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
        if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('not an object');
        resolve(body);
      } catch {
        reject(Object.assign(new Error('Request body was not JSON.'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

// ---- Staff sign-in: one shared password, remembered in a signed cookie ----

const STAFF_COOKIE = 'serv_staff';
const STAFF_DAYS = 14;
const sign = (secret, value) => crypto.createHmac('sha256', `serv-staff:${secret}`).update(value).digest('base64url');
function same(a, b) {
  const [x, y] = [Buffer.from(String(a)), Buffer.from(String(b))];
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

export function staffCookie(secret, now = Date.now()) {
  const exp = String(now + STAFF_DAYS * 86_400_000);
  return `${exp}.${sign(secret, exp)}`;
}

export function staffCookieValid(secret, value, now = Date.now()) {
  if (!secret) return true; // no password set: a laptop
  const [exp, sig] = String(value ?? '').split('.');
  return Boolean(exp && sig && Number(exp) > now && same(sig, sign(secret, exp)));
}

function cookieOf(req, name) {
  const found = (req.headers.cookie ?? '').split(';').map((c) => c.trim().split('=')).find(([k]) => k === name);
  if (!found) return '';
  try {
    return decodeURIComponent(found.slice(1).join('='));
  } catch {
    return ''; // a malformed cookie is no cookie
  }
}

const TOKEN = /^[A-Za-z0-9_-]{16,40}$/;

// ---- A unit opened to a room: one real unit link, shown as a QR code in a talk, that a whole audience reports on ----
// Staff open it for a few hours. While it is open the unit takes many more reports, each phone may send only a few,
// and each phone sees only its own reports. Phones are told apart by a random cookie, never by their IP address:
// a room on one wifi network shares one address.

const PHONE_COOKIE = 'serv_phone';
const ROOM_HOURS = 12;
const ROOM_MAX_PEOPLE = 100;
/** True while staff have this unit open to a room. */
export const roomOpen = (unit, now = Date.now()) => Boolean(unit.room && Date.parse(unit.room.until) > now);
/** What is kept about a phone on its reports: a hash of its cookie, so the saved data cannot be turned back into one. */
const phoneMark = (id) => crypto.createHash('sha256').update(`serv-phone:${id}`).digest('base64url').slice(0, 16);

// ---- What each kind of visitor may see ----

/** Serv asked the tenant something and they haven't answered yet (nor has staff stepped in). */
const canAnswer = (r) => r.proposal.kind === 'needs_person' && (r.triage.questions?.length ?? 0) > 0 && !r.answer && !(r.messages ?? []).some((m) => m.to === 'tenant');

/** The tenant sees what Serv said and where things stand. Never a price, a note from the file, or another unit. */
function tenantRequest(r) {
  let status;
  const d = r.decision;
  if (r.proposal.kind === 'emergency') status = { code: 'emergency', label: 'Emergency', detail: 'Please call 911 right away, then let your building owner know.' };
  else if (canAnswer(r)) status = { code: 'asked', label: 'We have a question for you', detail: 'Answer it right under Serv’s message and we’ll take it from there. Our team can see your report too.' };
  else if (r.proposal.kind === 'needs_person') status = { code: 'person', label: 'We’re on it', detail: 'This one needs a human look, so someone on our team is reading it now. This page updates on its own.' };
  else if (!d) status = { code: 'waiting', label: 'Waiting on your owner', detail: 'We’ve sent your owner the fix and the price to approve. This page updates on its own.' };
  else if (d.choice === 'approve') status = { code: 'approved', label: 'Approved, help is on the way', detail: `${r.proposal.pro.name} is coming: ${r.proposal.pro.nextOpening}.` };
  else if (d.choice === 'pick_myself') status = { code: 'owner', label: 'Your owner is arranging it', detail: 'Your building owner is choosing who comes to fix it.' };
  else status = { code: 'later', label: 'On hold for now', detail: 'Your owner isn’t scheduling this right now. If it gets worse, send a new report and we’ll take another look.' };
  return { id: r.id, at: r.at, message: r.message, hasPhoto: r.hasPhoto, firstReply: r.firstTriage?.tenantReply, answer: r.answer?.text, reply: r.triage.tenantReply, urgency: r.triage.urgency, status, messages: messagesTo(r, 'tenant') };
}

/** Staff messages on a report meant for one side. The tenant never sees what staff told the owner, and the other way round. */
const messagesTo = (r, to) => (r.messages ?? []).filter((m) => m.to === to).map(({ id, at, text }) => ({ id, at, text }));

/** The owner sees the whole card, but only for their own building, and only staff messages sent to the owner. */
function ownerRequest(r) {
  const { ai, messages, proposalHistory, phone, ...rest } = r;
  return { ...rest, messages: messagesTo(r, 'owner') };
}

/** Staff see every message on a report, to either side. */
function staffRequest(r) {
  const { ai, ...rest } = r;
  return { ...rest, messages: r.messages ?? [] };
}

export function createApp(config, deps = {}) {
  if (typeof deps === 'function') deps = { fetchImpl: deps };
  const store = deps.store ?? createStore(config.dataFile, { demo: !config.hosted });
  const publicDir = path.join(here, 'public');
  const reportsPerUnitPerDay = config.reportsPerUnitPerDay ?? 5;

  const buildingOf = (r) => store.db.buildings.find((b) => b.id === r.buildingId);
  const triageBuilding = (b) => ({ kind: b.kind, address: b.address, units: b.units.map((u) => u.name) });

  function ownerState(building) {
    return {
      building: { address: building.address, kind: building.kind, ownerName: building.ownerName, units: building.units.map((u) => u.name), membershipUsdPerMonth: building.membershipUsdPerMonth },
      file: building.file,
      requests: store.db.requests.filter((r) => r.buildingId === building.id).map(ownerRequest).reverse(),
    };
  }

  /** In a room, a phone sees only its own reports: the audience shares the link, not each other's words. */
  const seenBy = ({ unit }, phone) => (r) => !roomOpen(unit) || r.phone === phone;

  function tenantState(found, phone = null) {
    const { building, unit } = found;
    const room = roomOpen(unit);
    return {
      building: { address: building.address, kind: building.kind },
      unit: unit.name,
      ...(room && { room: { perPhone: config.roomReportsPerPhone } }),
      requests: store.db.requests.filter((r) => r.buildingId === building.id && r.unit === unit.name).filter(seenBy(found, phone)).map(tenantRequest).reverse(),
    };
  }

  /** The pro sees only the jobs an owner approved for them, each with the tenant's words and that building's file. */
  function proState(pro) {
    const jobs = store.db.requests
      .filter((r) => r.proposal.kind === 'offer' && r.proposal.pro?.id === pro.id && r.decision?.choice === 'approve')
      .map((r) => {
        const b = buildingOf(r);
        return {
          id: r.id,
          createdAt: r.at,
          approvedAt: r.decision.at,
          address: b?.address ?? '',
          unit: r.unit,
          label: r.proposal.item.label,
          priceUsd: r.proposal.item.priceUsd,
          urgency: r.triage.urgency,
          message: r.message,
          answer: r.answer?.text,
          summary: r.triage.summary,
          // What other pros were paid is not this pro's business.
          file: withoutPrices(b?.file ?? []).map(({ kind, text }) => ({ kind, text })),
        };
      })
      .sort((a, b) => (a.approvedAt < b.approvedAt ? 1 : a.approvedAt > b.approvedAt ? -1 : 0));
    return { pro: { name: pro.name, trade: pro.trade, licensed: pro.licensed, nextOpening: pro.nextOpening }, jobs };
  }

  // ---- The front door: a role, an address and a short code open one private link ----
  const ENTER_NOT_FOUND = 'Hmm, we couldn’t match that address and code. Codes look like K7P-4QX. Check the house number and street, or ask whoever gave you the code to send it again.';
  let enterTries = [];

  /** Finds what the code opens. An address alone never opens anything; a wrong address and a wrong code look the same. */
  function lookUp(role, address, code) {
    const { buildings, bench } = store.db;
    if (role === 'pro') {
      const pro = bench.find((p) => p.code && same(normalizeCode(p.code), code));
      return pro && { role, link: `/p/${pro.token}`, label: pro.name };
    }
    for (const b of buildings) {
      if (!addressMatches(address, b.address)) continue;
      if (role === 'owner' && b.ownerCode && same(normalizeCode(b.ownerCode), code)) return { role, link: `/o/${b.ownerToken}`, label: b.address };
      if (role === 'tenant') {
        const unit = b.units.find((u) => u.code && same(normalizeCode(u.code), code));
        if (unit) return { role, link: `/t/${unit.token}`, label: `Unit ${unit.name} · ${streetLine(b.address)}` };
      }
    }
    return null;
  }

  async function enter(req) {
    const body = await readJson(req);
    const role = ['tenant', 'owner', 'pro'].includes(body.role) ? body.role : null;
    if (!role) return [400, { error: 'Please pick who you are first.' }];
    const address = typeof body.address === 'string' ? body.address.trim().slice(0, 200) : '';
    const code = normalizeCode(body.code).slice(0, 40);
    if (role !== 'pro' && !address) return [400, { error: 'Please add your building’s street address.' }];
    if (!code) return [400, { error: 'Please add your code.' }];
    // Only wrong tries count, per caller, with a higher ceiling across all callers. Checked before the lookup,
    // so a guesser past the limit learns nothing, not even whether a guess was right. The code is never logged.
    const now = Date.now();
    const who = clientOf(req);
    enterTries = enterTries.filter((t) => now - t.at < 15 * 60_000);
    if (enterTries.filter((t) => t.who === who).length >= 10 || enterTries.length >= 300) return [429, { error: 'That’s a lot of tries. Take a short break and try again in a few minutes.' }];
    const found = lookUp(role, address, code);
    if (!found) {
      enterTries.push({ at: now, who });
      return [404, { error: ENTER_NOT_FOUND }];
    }
    return [200, found];
  }

  // ---- Pros apply to join: POST /api/apply. Staff review every application; nothing here opens a page. ----
  const APPLY_PER_CALLER_PER_HOUR = 3;
  const APPLY_PER_DAY = 100;
  let applyTries = [];

  async function apply(req) {
    const body = await readJson(req);
    // Counted per caller and across everyone, before anything is checked, so a flood cannot fill the staff list.
    // Only accepted applications count: someone fixing a typo is never locked out.
    const now = Date.now();
    const who = clientOf(req);
    applyTries = applyTries.filter((t) => now - t.at < 86_400_000);
    if (applyTries.filter((t) => t.who === who && now - t.at < 3_600_000).length >= APPLY_PER_CALLER_PER_HOUR) {
      return [429, { error: 'We already have your application, thanks! We’ll be in touch within a few days. Need to change something? You can apply again in an hour.' }];
    }
    if (applyTries.length >= APPLY_PER_DAY) return [429, { error: 'We’ve had a lot of applications today. Please try again tomorrow, and thanks for your patience.' }];
    // A hidden box people never see. Bots fill it: they get the same thanks, and nothing is kept.
    const bot = typeof body.website === 'string' && body.website.trim() !== '';
    if (!bot) {
      try {
        addApplication(store.db, body);
      } catch (err) {
        if (err.status) throw err;
        return [400, { error: err.message, field: err.field }];
      }
      await store.save();
    }
    applyTries.push({ at: now, who });
    return [201, { ok: true }];
  }

  /** Applications for staff: new ones first, then newest first. */
  const staffApplications = () =>
    [...(store.db.applications ?? [])].sort((a, b) => (b.status === 'new') - (a.status === 'new') || (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));

  function staffState() {
    const { buildings, bench, requests } = store.db;
    return {
      hosted: config.hosted,
      provider: config.provider,
      aiReady: config.provider === 'claude-code' || Boolean(config.apiKey),
      priceList: PRICE_LIST,
      bench,
      buildings: buildings.map((b) => ({ ...b, openRequests: requests.filter((r) => r.buildingId === b.id && r.proposal.kind === 'offer' && !r.decision).length })),
      requests: requests.map((r) => ({ ...staffRequest(r), address: buildingOf(r)?.address ?? '' })).reverse(),
      applications: staffApplications(),
    };
  }

  // Reports started per unit link today, kept in memory (see report()). A restart forgets it; the saved count still holds.
  const unitTries = new Map();
  // Reports started in a room, per unit and opening: Map(phone mark -> count). Same idea as unitTries.
  const roomTries = new Map();
  /** The triage for a report the AI never read: no match, treated as urgent, a person reads it. */
  const unreadTriage = (why) => ({ summary: 'Our team is taking a closer look at this one.', unreadReason: why, urgency: 'urgent', trade: null, priceItemId: null, confidence: 0, questions: [], fileEntryIds: [], tenantReply: FALLBACK_REPLY });

  /**
   * The AI call for a report, with the daily allowance counted. A report is never thrown away: if the AI cannot be
   * asked (the day's allowance is used up) or fails, it goes to a person at Serv and the tenant gets a plain acknowledgement.
   */
  async function readReport({ building, unit, message, photo = null, answer = null }) {
    const today = new Date().toISOString().slice(0, 10);
    const used = store.db.aiCalls?.day === today ? store.db.aiCalls.count : 0;
    if (config.aiDailyLimit > 0 && used >= config.aiDailyLimit) return { checked: unreadTriage('the daily AI limit was reached'), ai: null };
    store.db.aiCalls = { day: today, count: used + 1 };
    try {
      const { ai, ...checked } = await triage({ unit: unit.name, message, photoDataUrl: photo, building: triageBuilding(building), file: withoutPrices(building.file), answer }, config, deps);
      checked.tenantReply = guardReply(checked.tenantReply, building.file);
      return { checked, ai };
    } catch (err) {
      if (!(err instanceof TriageError)) throw err;
      console.error(`AI call failed (${err.code}): ${err.message}`); // for staff, never for the tenant
      return { checked: unreadTriage('the AI call failed'), ai: { failed: err.code, error: err.message } };
    }
  }

  // Serv asked the tenant a question about a report: they answer once, right under it, and Serv reads the report again.
  // One answer per report, so a report costs at most two AI calls.
  async function answerReport(found, id, body, phone = null) {
    const { building, unit } = found;
    const r = store.db.requests.find((x) => x.id === id && x.buildingId === building.id && x.unit === unit.name && seenBy(found, phone)(x));
    if (!r) return [404, { error: 'Sorry, we couldn’t find that report.' }];
    if (!canAnswer(r)) return [409, { error: 'This report has moved on, so there’s nothing to answer. If something changed, send a new report.', code: 'not_asking' }];
    const text = typeof body.answer === 'string' ? body.answer.trim() : '';
    if (text.length < 1) return [400, { error: 'Type your answer first. A few words is plenty.' }];
    if (text.length > 1000) return [400, { error: 'That’s a long one! Please keep it under 1,000 characters.' }];
    const answer = { questions: r.triage.questions, text };
    r.answer = { text, at: new Date().toISOString() }; // saved before the AI call, so a second tap can't ask twice
    const { checked, ai } = await readReport({ building, unit, message: r.message, answer });
    r.firstTriage = r.triage;
    r.triage = checked;
    r.proposal = propose(checked, store.db.bench);
    r.ai = ai;
    await store.save();
    return [200, { request: tenantRequest(r), state: tenantState(found, phone) }];
  }

  // The one user action: a tenant reports a problem and Serv works out what to do.
  async function report(found, body, phone = null) {
    const { building, unit } = found;
    const message = typeof body.message === 'string' ? body.message.trim() : '';
    const photo = typeof body.photoDataUrl === 'string' && /^data:image\/(jpeg|png|webp);base64,/.test(body.photoDataUrl) ? body.photoDataUrl : null;
    if (message.length < 3) return [400, { error: 'Tell us a little about what’s wrong. A few words is fine.' }];
    if (message.length > 2000) return [400, { error: 'That’s a long one! Please keep it under 2,000 characters.' }];

    // Stops one phone, or one prankster holding a link, from running up the AI bill. Counted here, before the AI
    // call starts, so thirty requests sent at once cannot all slip under the limit.
    const room = roomOpen(unit);
    if (room) {
      // In a room, the first people (phones) to send a report get in, up to the number staff set, counted since they
      // opened it; each of them may send a few. Everyone after that gets a friendly no, before any AI call is made.
      const since = unit.room.openedAt;
      const mine = (r) => r.buildingId === building.id && r.unit === unit.name && r.at >= since;
      const key = `${unit.token}|${since}`;
      const tries = roomTries.get(key) ?? new Map(); // phone mark -> reports started
      for (const r of store.db.requests) if (mine(r) && r.phone && !tries.has(r.phone)) tries.set(r.phone, 0);
      const savedPhone = store.db.requests.filter((r) => mine(r) && r.phone === phone).length;
      const byPhone = Math.max(savedPhone, tries.get(phone) ?? 0);
      if (!tries.has(phone) && tries.size >= unit.room.people) {
        return [429, { error: 'Thanks for letting us know! A lot of neighbors are reporting issues right now, so the owner is working through those first. Please check back a little later.', code: 'room_full' }];
      }
      if (config.roomReportsPerPhone > 0 && byPhone >= config.roomReportsPerPhone) {
        return [429, { error: `Thanks for trying Serv! Each phone can send ${config.roomReportsPerPhone === 1 ? 'one report' : `${config.roomReportsPerPhone} reports`} here, so everyone in the room gets a turn.`, code: 'phone_limit' }];
      }
      tries.set(phone, byPhone + 1);
      roomTries.set(key, tries);
    } else {
      const today = new Date().toISOString().slice(0, 10);
      const saved = store.db.requests.filter((r) => r.buildingId === building.id && r.unit === unit.name && r.at.slice(0, 10) === today).length;
      const started = unitTries.get(unit.token)?.day === today ? unitTries.get(unit.token).count : 0;
      if (reportsPerUnitPerDay > 0 && Math.max(saved, started) >= reportsPerUnitPerDay) {
        return [429, { error: 'You’ve sent a few reports today, and we’re working on them. If something is urgent, please call your building owner.', code: 'unit_limit' }];
      }
      unitTries.set(unit.token, { day: today, count: Math.max(saved, started) + 1 });
    }

    const { checked, ai } = await readReport({ building, unit, message, photo });
    const request = {
      id: crypto.randomUUID().slice(0, 8),
      buildingId: building.id,
      at: new Date().toISOString(),
      unit: unit.name,
      ...(room && { phone }),
      message,
      hasPhoto: Boolean(photo),
      triage: checked,
      proposal: propose(checked, store.db.bench),
      ai,
      decision: null,
    };
    store.db.requests.push(request);
    await store.save();
    return [201, { request: tenantRequest(request), state: tenantState(found, phone) }];
  }

  async function handleApi(req, res, url) {
    const parts = url.pathname.split('/').filter(Boolean).slice(1); // after "api"
    const [area, token, ...rest] = parts;

    // ---- Front door: POST /api/enter ----
    if (area === 'enter' && !token && req.method === 'POST') {
      const [status, body] = await enter(req);
      return sendJson(res, status, body);
    }

    // ---- Pros apply to join: GET /api/apply (the form's trades), POST /api/apply ----
    if (area === 'apply' && !token) {
      if (req.method === 'GET') return sendJson(res, 200, { trades: TRADES });
      if (req.method === 'POST') {
        const [status, body] = await apply(req);
        return sendJson(res, status, body);
      }
    }

    // ---- Pro: /api/pro/<pro link> ----
    if (area === 'pro' && token && TOKEN.test(token)) {
      const pro = findPro(store.db, token);
      if (!pro) return sendJson(res, 404, { error: 'Sorry, this link isn’t working.' });
      if (req.method === 'GET' && !rest.length) return sendJson(res, 200, proState(pro));
    }

    // ---- Tenant: /api/tenant/<unit link> ----
    if (area === 'tenant' && token && TOKEN.test(token)) {
      const found = findTenant(store.db, token);
      if (!found) return sendJson(res, 404, { error: 'Sorry, this link isn’t working.' });
      const phone = phoneOf(req, res);
      if (req.method === 'GET' && !rest.length) return sendJson(res, 200, tenantState(found, phone));
      if (req.method === 'POST' && rest.join('/') === 'requests') {
        const [status, body] = await report(found, await readJson(req), phone);
        return sendJson(res, status, body);
      }
      if (req.method === 'POST' && rest.length === 3 && rest[0] === 'requests' && rest[2] === 'answer') {
        const [status, body] = await answerReport(found, rest[1], await readJson(req), phone);
        return sendJson(res, status, body);
      }
    }

    // ---- Owner: /api/owner/<building link> ----
    if (area === 'owner' && token && TOKEN.test(token)) {
      const building = findOwner(store.db, token);
      if (!building) return sendJson(res, 404, { error: 'Sorry, this link isn’t working.' });
      if (req.method === 'GET' && !rest.length) return sendJson(res, 200, ownerState(building));
      const m = rest.join('/').match(/^requests\/([a-z0-9-]+)\/decision$/);
      if (req.method === 'POST' && m) {
        const body = await readJson(req);
        const request = store.db.requests.find((r) => r.id === m[1] && r.buildingId === building.id);
        if (!request) return sendJson(res, 404, { error: 'We couldn’t find that repair.' });
        if (!DECISIONS.includes(body.decision)) return sendJson(res, 400, { error: 'Sorry, we didn’t catch that answer. Please try again.' });
        try {
          decide(request, body.decision, building);
        } catch (err) {
          return sendJson(res, 409, { error: err.message });
        }
        await store.save();
        return sendJson(res, 200, { request: ownerRequest(request), state: ownerState(building) });
      }
    }

    // ---- Staff ----
    if (area === 'staff') {
      const sub = [token, ...rest].filter(Boolean).join('/');
      if (req.method === 'POST' && sub === 'login') {
        const body = await readJson(req);
        const now = Date.now();
        // Only wrong passwords count, per caller, so a stranger sending junk cannot lock staff out of sign-in.
        // A much higher ceiling across all callers still slows a guesser who rotates addresses.
        const who = clientOf(req);
        loginTries = loginTries.filter((t) => now - t.at < 15 * 60_000);
        const given = typeof body.password === 'string' ? body.password : '';
        const right = !config.staffPassword || same(sign('check', given), sign('check', config.staffPassword));
        if (!right) {
          if (loginTries.filter((t) => t.who === who).length >= 10 || loginTries.length >= 300) return sendJson(res, 429, { error: 'Too many tries. Please wait a few minutes.' });
          loginTries.push({ at: now, who });
          return sendJson(res, 401, { error: 'That password didn’t work. Try again?' });
        }
        res.setHeader('Set-Cookie', `${STAFF_COOKIE}=${encodeURIComponent(config.staffPassword ? staffCookie(config.staffPassword) : 'open')}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${STAFF_DAYS * 86400}${config.hosted ? '; Secure' : ''}`);
        return sendJson(res, 200, { ok: true });
      }
      if (req.method === 'POST' && sub === 'logout') {
        res.setHeader('Set-Cookie', `${STAFF_COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`);
        return sendJson(res, 200, { ok: true });
      }
      if (!staffCookieValid(config.staffPassword, cookieOf(req, STAFF_COOKIE))) return sendJson(res, 401, { error: 'Please sign in first.', code: 'signin' });

      if (req.method === 'GET' && sub === 'state') return sendJson(res, 200, staffState());

      if (req.method === 'POST' && sub === 'buildings') {
        try {
          addBuilding(store.db, await readJson(req));
        } catch (err) {
          if (err.status) throw err;
          return sendJson(res, 400, { error: err.message });
        }
        await store.save();
        return sendJson(res, 201, staffState());
      }
      const note = sub.match(/^buildings\/([a-z0-9-]+)\/notes$/);
      if (req.method === 'POST' && note) {
        const building = store.db.buildings.find((b) => b.id === note[1]);
        if (!building) return sendJson(res, 404, { error: 'We couldn’t find that building.' });
        try {
          addFileNote(building, await readJson(req));
        } catch (err) {
          if (err.status) throw err;
          return sendJson(res, 400, { error: err.message });
        }
        await store.save();
        return sendJson(res, 201, staffState());
      }
      const msg = sub.match(/^requests\/([a-z0-9-]+)\/messages$/);
      if (req.method === 'POST' && msg) {
        const request = store.db.requests.find((r) => r.id === msg[1]);
        if (!request) return sendJson(res, 404, { error: 'We couldn’t find that report.' });
        try {
          addStaffMessage(request, await readJson(req));
        } catch (err) {
          if (err.status) throw err;
          return sendJson(res, 400, { error: err.message });
        }
        await store.save();
        return sendJson(res, 201, staffState());
      }
      // Send a pro: a person at Serv makes (or changes) the offer the owner approves.
      const offer = sub.match(/^requests\/([a-z0-9-]+)\/offer$/);
      if (req.method === 'POST' && offer) {
        const request = store.db.requests.find((r) => r.id === offer[1]);
        if (!request) return sendJson(res, 404, { error: 'We couldn’t find that report.' });
        try {
          staffOffer(request, store.db.bench, await readJson(req));
        } catch (err) {
          if (err.status) throw err;
          return sendJson(res, 400, { error: err.message });
        }
        await store.save();
        return sendJson(res, 200, staffState());
      }
      // Open one unit to a room for a live talk (its link goes on a slide as a QR code), or close it again.
      const roomMatch = sub.match(/^buildings\/([a-z0-9-]+)\/units\/(\d{1,3})\/room$/);
      if (req.method === 'POST' && roomMatch) {
        const building = store.db.buildings.find((b) => b.id === roomMatch[1]);
        const unit = building?.units[Number(roomMatch[2])];
        if (!unit) return sendJson(res, 404, { error: 'We couldn’t find that unit.' });
        const body = await readJson(req);
        if (body.open) {
          const people = Math.round(Number(body.people) || 10);
          if (people < 1 || people > ROOM_MAX_PEOPLE) return sendJson(res, 400, { error: `Pick between 1 and ${ROOM_MAX_PEOPLE} people.` });
          const now = Date.now();
          unit.room = { openedAt: new Date(now).toISOString(), until: new Date(now + ROOM_HOURS * 3_600_000).toISOString(), people };
        } else delete unit.room;
        await store.save();
        return sendJson(res, 200, staffState());
      }
      if (req.method === 'POST' && sub === 'pros') {
        try {
          addPro(store.db, await readJson(req));
        } catch (err) {
          if (err.status) throw err;
          return sendJson(res, 400, { error: err.message });
        }
        await store.save();
        return sendJson(res, 201, staffState());
      }
      const decision = sub.match(/^applications\/([a-z0-9-]+)\/(approve|decline)$/);
      if (req.method === 'POST' && decision) {
        const body = await readJson(req);
        let pro = null;
        try {
          if (decision[2] === 'approve') ({ pro } = approveApplication(store.db, decision[1], { licensed: body.licensed }));
          else declineApplication(store.db, decision[1]);
        } catch (err) {
          return sendJson(res, err.status ?? 400, { error: err.message });
        }
        await store.save();
        return sendJson(res, 200, { ...staffState(), ...(pro && { pro: { id: pro.id, name: pro.name, code: pro.code, link: `/p/${pro.token}` } }) });
      }
      if (req.method === 'POST' && sub === 'reset') {
        if (config.hosted) return sendJson(res, 403, { error: 'Resetting is turned off on the live app.' });
        await store.reset();
        return sendJson(res, 200, staffState());
      }
    }

    // Laptop only: links to try every screen. A hosted app never lists its private links without the staff password.
    if (req.method === 'GET' && area === 'demo-links' && !config.hosted) {
      return sendJson(res, 200, {
        buildings: store.db.buildings.map((b) => ({ address: b.address, owner: `/o/${b.ownerToken}`, ownerCode: b.ownerCode, units: b.units.map((u) => ({ name: u.name, link: `/t/${u.token}`, code: u.code })) })),
        pros: store.db.bench.map((p) => ({ name: p.name, trade: p.trade, link: `/p/${p.token}`, code: p.code })),
      });
    }

    return sendJson(res, 404, { error: 'Sorry, we couldn’t find that.' });
  }

  let loginTries = [];
  /** The phone's random cookie, made on its first visit to a tenant link. Returns its hash, never the cookie itself. */
  function phoneOf(req, res) {
    let id = cookieOf(req, PHONE_COOKIE);
    if (!TOKEN.test(id)) {
      id = crypto.randomBytes(16).toString('base64url');
      res.setHeader('Set-Cookie', `${PHONE_COOKIE}=${id}; HttpOnly; SameSite=Lax; Path=/api/tenant; Max-Age=${30 * 86400}${config.hosted ? '; Secure' : ''}`);
    }
    return phoneMark(id);
  }
  // Behind a host's proxy the caller's address is the first entry of X-Forwarded-For; on a laptop it is the socket's.
  const clientOf = (req) => (config.hosted && String(req.headers['x-forwarded-for'] ?? '').split(',')[0].trim()) || req.socket.remoteAddress || 'unknown';

  const PAGES = { o: 'owner.html', t: 'tenant.html', p: 'pro.html', staff: 'staff.html', join: 'join.html' };
  const PRIVATE_HEADERS = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY' };

  return http.createServer(async (req, res) => {
    let url;
    try {
      url = new URL(req.url, 'http://localhost');
    } catch {
      // A request line that is not a URL (for example "//") must get an answer, not take the server down.
      res.writeHead(400, { 'Content-Type': 'text/plain', 'X-Content-Type-Options': 'nosniff' });
      return res.end('Bad request');
    }
    try {
      // The host pings this to see that the app is up.
      // It also names the deployed commit (Render sets RENDER_GIT_COMMIT), so after a rollback you can see which version is live.
      if (url.pathname === '/healthz') return sendJson(res, 200, config.version ? { ok: true, version: config.version } : { ok: true });
      if (url.pathname.startsWith('/api/')) {
        // One line per API call in the host's runtime logs. Only the area is logged (for example /api/t), never the
        // private link or code that follows it, and never what anyone typed.
        const started = Date.now();
        const area = url.pathname.split('/')[2] ?? '';
        if (config.logRequests) res.on('finish', () => console.log(`api ${req.method} /api/${area} ${res.statusCode} ${Date.now() - started}ms`));
        return await handleApi(req, res, url);
      }
      if (url.pathname === '/robots.txt') {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        return res.end('User-agent: *\nDisallow: /\n');
      }

      // The PostHog project key is public by design, but it still comes from .env so it stays out of Git.
      if (url.pathname === '/config.js') {
        res.writeHead(200, { 'Content-Type': TYPES['.js'], 'Cache-Control': 'no-store' });
        return res.end(`window.SERV_CONFIG = ${JSON.stringify({ posthogKey: config.posthogKey, posthogHost: config.posthogHost, hosted: config.hosted })};`);
      }

      // Private pages: /o/<owner link>, /t/<unit link>, /p/<pro link>, /staff. The page asks the API for its data.
      const privateMatch = url.pathname.match(/^\/(o|t|p)\/[^/]+\/?$/) || url.pathname.match(/^\/(staff|join)\/?$/);
      const rel = privateMatch ? PAGES[privateMatch[1]] : url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
      const file = path.join(publicDir, path.normalize(rel));
      if (!file.startsWith(publicDir + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        return res.end('Not found');
      }
      // Fonts never change under the same name and hold nothing private, so browsers may keep them for a year.
      const cache = path.extname(file) === '.woff2' ? { 'Cache-Control': 'public, max-age=31536000, immutable' } : {};
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream', ...PRIVATE_HEADERS, ...cache });
      fs.createReadStream(file).pipe(res);
    } catch (err) {
      if (res.headersSent) return res.end();
      if (err instanceof TriageError) return sendJson(res, err.code === 'no_key' ? 503 : 502, { error: err.message, code: err.code });
      if (err.status) return sendJson(res, err.status, { error: err.message });
      console.error(err);
      sendJson(res, 500, { error: 'Sorry, something went wrong on our end. Please try again in a minute.' });
    }
  });
}

/** Stops a hosted app from starting in a state that cannot work or would lose data. Returns the problems found. */
export function hostingProblems(config) {
  if (!config.hosted) return [];
  const problems = [];
  if (config.provider !== 'openrouter') problems.push('Set AI_PROVIDER=openrouter. Claude Code on a personal subscription cannot serve other people.');
  else if (!config.apiKey) problems.push('Set OPENROUTER_API_KEY.');
  if (config.staffPassword.length < 8) problems.push('Set STAFF_PASSWORD (at least 8 characters). Without it anyone could open the staff page.');
  if (!config.supabaseUrl || !config.supabaseKey) problems.push('Set SUPABASE_URL and SUPABASE_SERVICE_KEY. Without a database, every deploy wipes the data.');
  return problems;
}

// Start only when run directly (`node app/server.mjs`), not when a test imports this file.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  loadEnv(path.join(root, '.env'));
  const config = readConfig();
  const problems = hostingProblems(config);
  if (problems.length) {
    console.error('Serv cannot start as a hosted app yet:\n' + problems.map((p) => `  - ${p}`).join('\n') + '\nSee DEPLOY.md.');
    process.exit(1);
  }
  // A backstop: one failed promise somewhere must not take the whole app (and everyone's open requests) down.
  process.on('unhandledRejection', (err) => console.error('Unhandled error:', err));
  const store = await openStore(config);
  createApp(config, { store }).listen(config.port, config.host, () => {
    console.log(config.hosted ? `Serv is running on port ${config.port}` : `Serv is running at http://localhost:${config.port}`);
    if (config.version) console.log(`Version (Git commit): ${config.version}`);
    if (config.aiDailyLimit) console.log(`AI calls are capped at ${config.aiDailyLimit} a day.`);
    if (config.provider === 'claude-code') console.log('AI calls go through Claude Code on this computer (your Claude subscription). Run `claude` once to sign in if you have not.');
    else if (!config.apiKey) console.log('AI_PROVIDER is openrouter but there is no OPENROUTER_API_KEY in .env.');
    if (!config.posthogKey) console.log('No POSTHOG_KEY yet: analytics are off until you add it to .env.');
  });
}
