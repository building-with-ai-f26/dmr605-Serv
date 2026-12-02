// The staff page in a tiny fake browser: every tab opens without an error. Run with `npm test`.
// No packages: common.js and staff.js run in a node:vm sandbox with just enough of the DOM for them,
// talking to a real app with a fake AI.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { createApp, readConfig } from '../server.mjs';
import { createStore } from '../store.mjs';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const tmpFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'serv-staff-page-')), 'db.json');

class Node {
  constructor(tag) {
    this.tagName = String(tag).toUpperCase();
    this.children = [];
    this.attrs = {};
    this.listeners = {};
    this.style = {};
    this.className = '';
    this.hidden = false;
    this._text = '';
  }
  get textContent() { return this._text + this.children.map((c) => c.textContent).join(''); }
  set textContent(v) { this._text = String(v); this.children = []; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return this.attrs[k] ?? null; }
  removeAttribute(k) { delete this.attrs[k]; }
  append(...kids) { for (const k of kids) this.children.push(typeof k === 'string' ? Object.assign(new Node('#text'), { _text: k }) : k); }
  appendChild(k) { this.append(k); return k; }
  replaceChildren(...kids) { this.children = []; this.append(...kids); }
  addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); }
  removeEventListener() {}
  dispatch(type) { for (const fn of this.listeners[type] ?? []) fn({ type, target: this, preventDefault() {} }); }
  click() { this.dispatch('click'); }
  focus() {}
  select() {}
  scrollIntoView() {}
  *walk() { yield this; for (const c of this.children) yield* c.walk(); }
  findAll(test) { return [...this.walk()].filter(test); }
  // Only the selector staff.js uses.
  querySelector(sel) {
    const m = sel.match(/^\[([\w-]+)="([^"]*)"\]$/);
    if (!m) throw new Error(`fake DOM: unsupported selector ${sel}`);
    return this.findAll((n) => n !== this && n.attrs[m[1]] === m[2])[0] ?? null;
  }
  querySelectorAll() { return []; }
}

async function openStaffPage(t) {
  const config = readConfig({ SERV_DATA_FILE: tmpFile() });
  const store = createStore(config.dataFile, { demo: true });
  const server = createApp(config, { store, runImpl: async () => { throw new Error('no AI in this test'); } });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;

  const byId = { bar: new Node('header'), page: new Node('main') };
  const document = {
    createElement: (tag) => new Node(tag),
    createTextNode: (text) => Object.assign(new Node('#text'), { _text: String(text) }),
    getElementById: (id) => byId[id] ?? null,
    activeElement: null,
    addEventListener() {},
  };
  const sandbox = {
    document,
    location: { origin: base, href: `${base}/staff`, pathname: '/staff' },
    navigator: { clipboard: { writeText: async () => {} } },
    fetch: (p, init) => fetch(new URL(p, base), init),
    console,
    setTimeout,
    clearTimeout,
    AbortController,
    URL,
    URLSearchParams,
    Date,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  const ctx = vm.createContext(sandbox);
  for (const file of ['common.js', 'staff.js']) vm.runInContext(fs.readFileSync(path.join(PUBLIC, file), 'utf8'), ctx, { filename: file });

  const page = byId.page;
  // Wait for load() to fetch the staff state and draw the tabs.
  for (let i = 0; i < 100 && !page.findAll((n) => n.role === 'tab').length; i++) await new Promise((r) => setTimeout(r, 10));
  const tabs = () => page.findAll((n) => n.role === 'tab');
  assert.ok(tabs().length, `the staff page drew its tabs (page says: ${page.textContent.slice(0, 200)})`);
  return { page, tabs };
}

test('staff page: every tab opens, including Bench, and shows its own content', async (t) => {
  const { page, tabs } = await openStaffPage(t);
  const labels = tabs().map((n) => n.textContent);
  for (const [name, expect] of [['Bench', 'Add a pro'], ['Reports', null], ['Applicants', null], ['Buildings', 'Add a building'], ['Bench', 'Add a pro']]) {
    const button = tabs().find((n) => n.textContent.startsWith(name));
    assert.ok(button, `there is a ${name} tab (tabs: ${labels.join(', ')})`);
    assert.doesNotThrow(() => button.click(), `opening ${name} does not throw`);
    const selected = tabs().find((n) => n.attrs['aria-selected'] === 'true');
    assert.ok(selected.textContent.startsWith(name), `${name} is the selected tab after a click, not ${selected.textContent}`);
    if (expect) assert.ok(page.findAll((n) => n.tagName === 'H3' && n.textContent === expect).length, `${name} shows "${expect}"`);
  }
});

test('staff page: the Bench tab lists the demo pros with their codes', async (t) => {
  const { page, tabs } = await openStaffPage(t);
  tabs().find((n) => n.textContent.startsWith('Bench')).click();
  const count = Number(tabs().find((n) => n.textContent.startsWith('Bench')).textContent.match(/\((\d+)\)/)[1]);
  assert.ok(count > 0, 'demo data has pros on the bench');
  const pros = page.findAll((n) => n.tagName === 'LI' && n.findAll((c) => c.className === 'tag').length);
  assert.equal(pros.length, count);
});
