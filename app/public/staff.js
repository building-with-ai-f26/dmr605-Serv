// The staff page: sign in, add buildings and pros, review pro applicants, copy private links and access codes, keep each building's file,
// watch the queue.
// No analytics here.

let state = null;
let tab = 'buildings';
const KINDS = ['Two-family house', 'Three-family house', 'Four-family house', 'Other small building'];
const NOTE_KINDS = [['shutoff', 'Shutoff'], ['equipment', 'Equipment'], ['fixture', 'Fixture'], ['access', 'Access'], ['note', 'Other']];
const KIND_LABEL = { ...Object.fromEntries(NOTE_KINDS), note: 'Note', job: 'Past job' }; // the same words owners and pros see
const DECISION = { approve: 'Approved', pick_myself: 'Owner will pick', decline: 'Not now' };

const origin = location.origin;

function signIn() {
  $('bar').replaceChildren(header('Staff'));
  const password = el('input', { type: 'password', id: 'password', autocomplete: 'current-password', required: true });
  const error = el('p', { class: 'error', role: 'alert', hidden: true });
  const form = el('form', { class: 'card' }, [
    el('h1', { text: 'Staff sign in', style: 'font-size:22px;margin-bottom:12px' }),
    el('label', { class: 'field' }, [document.createTextNode('Password'), password]),
    el('button', { class: 'btn primary block', type: 'submit', text: 'Sign in' }),
    error,
  ]);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('/api/staff/login', { password: password.value });
      await load();
    } catch (err) {
      error.textContent = err.message;
      error.hidden = false;
    }
  });
  $('page').replaceChildren(form);
  $('page').style.maxWidth = '420px';
}

async function load() {
  try {
    state = await api('/api/staff/state');
  } catch (err) {
    if (err.status === 401) return signIn();
    throw err;
  }
  $('page').style.maxWidth = '';
  render();
}

async function post(path, body) {
  state = await api(path, body);
  render();
}

function copyButton(text, what = 'link') {
  const label = `Copy ${what}`;
  const b = el('button', { class: 'btn small', type: 'button', text: label });
  b.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(text);
      b.textContent = 'Copied ✓';
    } catch {
      window.prompt(label, text);
    }
    setTimeout(() => (b.textContent = label), 1800);
  });
  return b;
}

function linkRow(label, path) {
  return el('div', { class: 'link-row' }, [el('strong', { text: label }), el('code', { text: origin + path }), copyButton(origin + path)]);
}

/** The access code typed at the front door (with the street address, except for a pro). */
function codeRow(code) {
  if (!code) return null;
  return el('div', { class: 'link-row' }, [el('span', { class: 'small', text: 'Code' }), el('code', { text: code, style: 'font-size:14px;letter-spacing:1px;color:inherit' }), copyButton(code, 'code')]);
}

/**
 * Open a unit to a room: for a live talk, its link goes on a slide as a QR code and the audience reports on it.
 * For 12 hours the first people (phones) to report get in, up to the number picked here; each may send a couple,
 * and each phone sees only its own reports. Later phones get a kind "lots of neighbors are reporting" note. The owner link shows every report, so it works as the presenter's screen.
 */
function roomRow(b, u, i) {
  const error = el('p', { class: 'error', role: 'alert', hidden: true });
  const send = async (body) => {
    try {
      await post(`/api/staff/buildings/${b.id}/units/${i}/room`, body);
    } catch (err) {
      error.textContent = err.message;
      error.hidden = false;
    }
  };
  if (u.room && Date.parse(u.room.until) > Date.now()) {
    const until = new Date(u.room.until).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' });
    const close = el('button', { class: 'btn small', type: 'button', text: 'Close the room' });
    close.addEventListener('click', () => send({ open: false }));
    return el('div', { class: 'link-row room-row' }, [el('span', { class: 'tag waiting', text: 'Open to a room' }), el('span', { class: 'small', text: `Until ${until} · the first ${u.room.people} people, 2 reports each` }), close, error]);
  }
  const people = el('input', { type: 'number', min: 1, max: 100, value: 10, style: 'width:5em', 'aria-label': `How many people may report on unit ${u.name} while open to a room` });
  const open = el('button', { class: 'btn small', type: 'button', text: 'Open to a room' });
  open.addEventListener('click', () => send({ open: true, people: Number(people.value) }));
  return el('div', { class: 'link-row room-row' }, [el('span', { class: 'small', text: 'For a live talk:' }), open, el('span', { class: 'small', text: 'for the first' }), people, el('span', { class: 'small', text: 'people, 12 hours' }), error]);
}

function buildingCard(b) {
  const noteText = el('input', { placeholder: 'For example: Main water shutoff is in the basement, red handle', maxLength: 500, required: true, 'aria-label': 'New note for the building file' });
  const noteKind = el('select', { 'aria-label': 'Kind of note' }, NOTE_KINDS.map(([v, l]) => el('option', { value: v, text: l })));
  const noteError = el('p', { class: 'error', hidden: true, role: 'alert' });
  // On a phone the note gets the full width and the kind and Add sit under it.
  const noteForm = el('form', { class: 'note-form' }, [noteKind, noteText, el('button', { class: 'btn primary small', type: 'submit', text: 'Add' })]);
  noteForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await post(`/api/staff/buildings/${b.id}/notes`, { kind: noteKind.value, text: noteText.value });
    } catch (err) {
      noteError.textContent = err.message;
      noteError.hidden = false;
    }
  });

  return el('article', { class: 'card', id: `building-${b.id}` }, [
    el('div', { class: 'building-head' }, [
      el('div', {}, [el('h3', { text: b.address }), el('p', { class: 'small', text: `${b.kind} · ${b.ownerName}${b.ownerEmail ? ' · ' + b.ownerEmail : ''}` })]),
      b.openRequests ? el('span', { class: 'tag waiting', text: `${b.openRequests} waiting on owner` }) : null,
    ]),
    el('p', { class: 'section-title', text: 'Private links and access codes', style: 'margin:12px 0 4px' }),
    linkRow('Owner', `/o/${b.ownerToken}`),
    codeRow(b.ownerCode),
    ...b.units.flatMap((u, i) => [linkRow(`Unit ${u.name}`, `/t/${u.token}`), codeRow(u.code), roomRow(b, u, i)]),
    el('p', { class: 'small', text: 'Heads up: anyone with a link, or the street address plus a code, can act as that owner or tenant. Send each one only to the person it’s for. They sign in at the front door with the street address and their code.', style: 'margin-top:6px' }),
    el('p', { class: 'section-title', text: `Building file (${b.file.length})`, style: 'margin:16px 0 4px' }),
    b.file.length ? el('ul', { class: 'list' }, b.file.map((f) => el('li', { class: 'file-note' }, [el('span', { class: 'tag', text: KIND_LABEL[f.kind] ?? f.kind, style: 'align-self:start;justify-self:start' }), el('span', { text: f.text })]))) : el('p', { class: 'hint', text: 'Nothing here yet. Add the shutoffs, equipment and access notes a pro will need.' }),
    noteForm,
    noteError,
  ]);
}

function addBuildingForm() {
  const f = {
    address: el('input', { required: true, maxLength: 160, placeholder: '1 Demo Lane', autocomplete: 'off', role: 'combobox', 'aria-autocomplete': 'list', 'aria-expanded': 'false', 'aria-controls': 'staff-addr-list' }),
    kind: el('select', {}, KINDS.map((k) => el('option', { value: k, text: k }))),
    ownerName: el('input', { required: true, maxLength: 80, autocomplete: 'off' }),
    ownerEmail: el('input', { type: 'email', maxLength: 120, autocomplete: 'off' }),
    units: el('input', { required: true, value: '1F, 2F', autocomplete: 'off' }),
  };
  // Same NYC address suggestions as the front door; picking one moves on to the building type.
  const addrList = el('ul', { id: 'staff-addr-list', class: 'addr-list', role: 'listbox', 'aria-label': 'NYC addresses', hidden: true });
  addressSuggest(f.address, addrList, () => f.kind.focus());
  const error = el('p', { class: 'error', role: 'alert', hidden: true });
  const field = (label, input, help) => el('label', { class: 'field' }, [document.createTextNode(label), input, help ? el('span', { class: 'help', text: help }) : null]);
  const form = el('form', { class: 'card' }, [
    el('h3', { text: 'Add a building', style: 'margin-bottom:12px' }),
    field('Street address', el('span', { class: 'addr-wrap' }, [f.address, addrList])),
    field('Building type', f.kind),
    field('Owner name', f.ownerName),
    field('Owner email (optional)', f.ownerEmail, 'We’ll use this later to send the owner their approvals, only if they’re okay with it.'),
    field('Units', f.units, 'Separate them with commas. Each unit gets its own private link.'),
    el('button', { class: 'btn primary block', type: 'submit', text: 'Add building and create links' }),
    error,
  ]);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    error.hidden = true;
    const before = new Set(state.buildings.map((b) => b.id));
    try {
      await post('/api/staff/buildings', {
        address: f.address.value, kind: f.kind.value, ownerName: f.ownerName.value, ownerEmail: f.ownerEmail.value,
        units: f.units.value.split(',').map((u) => u.trim()),
      });
      // Show the new building, with its links and codes ready to copy. On a phone it is above the form, out of view.
      const added = state.buildings.find((b) => !before.has(b.id));
      const card = added && $(`building-${added.id}`);
      if (card) { card.classList.add('flash'); card.scrollIntoView({ behavior: 'smooth', block: 'start' }); announce(`Added ${added.address}. Its links and codes are ready to copy.`); }
    } catch (err) {
      error.textContent = err.message;
      error.hidden = false;
    }
  });
  return form;
}

// ---- Reports: grouped under one dropdown per building, each report with messages from staff to its tenant or owner ----
const groupOpen = new Map(); // building id -> open or closed, as staff left it; kept across re-renders
/** Still needs someone: our team must handle it, or the owner has not answered yet. */
const needsAction = (r) => r.proposal.kind !== 'offer' || !r.decision;

function reportOutcome(r) {
  const p = r.proposal;
  if (p.kind === 'offer') return `${p.item.label} · ${money(p.item.priceUsd)} · ${p.pro.name} · ${r.decision ? DECISION[r.decision.choice] : 'waiting on owner'}${p.by === 'staff' ? ' · sent by our team' : ''}`;
  if (p.kind === 'emergency') return 'Emergency: tenant was told to call 911';
  if (r.triage.questions?.length && !r.answer && !(r.messages ?? []).some((m) => m.to === 'tenant')) return `Serv asked the tenant: ${r.triage.questions.join(' ')} Waiting on their answer, or step in below.`;
  return 'Needs someone on our team';
}

function messageForm(r, building) {
  const to = el('select', { 'aria-label': 'Send to' }, [
    el('option', { value: 'tenant', text: `Tenant · Unit ${r.unit}` }),
    el('option', { value: 'owner', text: `Owner${building?.ownerName ? ' · ' + building.ownerName : ''}` }),
  ]);
  const text = el('textarea', { rows: 2, maxLength: 1000, required: true, placeholder: 'Write a note to the tenant or owner about this report', 'aria-label': 'Message' });
  const send = el('button', { class: 'btn primary small', type: 'submit', text: 'Send' });
  const error = el('p', { class: 'error', role: 'alert', hidden: true });
  const form = el('form', { class: 'reply-form', hidden: true }, [el('div', { class: 'reply-row' }, [to, text, send]), error]);
  // Folded away until someone wants to write, so a long list of reports stays easy to scan.
  const open = el('button', { class: 'btn small write', type: 'button', text: 'Write a note' });
  open.addEventListener('click', () => { open.hidden = true; form.hidden = false; text.focus(); });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    error.hidden = true;
    send.disabled = true;
    try {
      await post(`/api/staff/requests/${r.id}/messages`, { to: to.value, text: text.value });
    } catch (err) {
      error.textContent = err.message;
      error.hidden = false;
      send.disabled = false;
    }
  });
  return el('div', {}, [open, form]);
}

// ---- Send a pro: staff pick the repair, the price and the pro; the owner still says yes ----
const tradeName = (t) => t.charAt(0).toUpperCase() + t.slice(1);
const UNREAD_SUMMARY = 'Our team is taking a closer look at this one.';

function offerForm(r) {
  const current = r.proposal.kind === 'offer' ? r.proposal : null;
  const startItem = current ? current.item.id : r.triage.priceItemId || '';
  const trades = [...new Set(state.priceList.map((p) => p.trade))];
  const repair = el('select', { required: true }, [
    el('option', { value: '', text: 'Pick the repair' }),
    ...trades.map((t) => {
      const group = el('optgroup');
      group.label = tradeName(t);
      group.append(...state.priceList.filter((p) => p.trade === t).map((p) => el('option', { value: p.id, text: `${p.label} · ${money(p.priceUsd)}` })));
      return group;
    }),
    el('option', { value: 'custom', text: 'Something else: set the price' }),
  ]);
  repair.value = startItem;
  const customLabel = el('input', { maxLength: 120, autocomplete: 'off', placeholder: 'For example: Replace the kitchen sink faucet', value: current?.item.id === 'custom' ? current.item.label : '' });
  const customPrice = el('input', { type: 'number', inputMode: 'numeric', min: 25, max: 5000, step: 1, placeholder: '200', value: current?.item.id === 'custom' ? String(current.item.priceUsd) : '' });
  const field = (label, input, help) => el('label', { class: 'field' }, [document.createTextNode(label), input, help ? el('span', { class: 'help', text: help }) : null]);
  const custom = el('div', { class: 'custom-repair' }, [
    field('What’s the repair?', customLabel, 'The owner and the pro both read this.'),
    field('Price in dollars', customPrice, 'A set price, the same as the price list. Whole dollars.'),
  ]);

  const pro = el('select', { required: true });
  let proTouched = Boolean(current);
  const tradeOf = () => (repair.value && repair.value !== 'custom' ? state.priceList.find((p) => p.id === repair.value)?.trade : r.triage.trade) || null;
  // Pros in the repair's trade come first, closest first; the closest one is picked until staff choose someone.
  function fillPros() {
    const trade = tradeOf();
    const keep = pro.value || current?.pro.id;
    const sorted = [...state.bench].sort((a, b) => (b.trade === trade) - (a.trade === trade) || a.blocksAway - b.blocksAway);
    pro.replaceChildren(el('option', { value: '', text: state.bench.length ? 'Pick a pro' : 'No pros on the bench yet' }),
      ...sorted.map((p) => el('option', { value: p.id, text: `${p.name} · ${p.trade} · ${p.blocksAway} blocks · ${p.nextOpening}` })));
    pro.value = proTouched && keep ? keep : sorted.find((p) => p.trade === trade)?.id || '';
  }
  pro.addEventListener('change', () => { proTouched = true; });
  const showCustom = () => { custom.hidden = repair.value !== 'custom'; };
  repair.addEventListener('change', () => { showCustom(); fillPros(); });
  showCustom();
  fillPros();

  const summary = el('input', { maxLength: 160, autocomplete: 'off', value: current?.summary || (r.triage.summary === UNREAD_SUMMARY ? '' : r.triage.summary), placeholder: 'For example: Kitchen faucet in 2F drips' });
  const send = el('button', { class: 'btn primary', type: 'submit', text: current ? 'Send the change to the owner' : 'Send to the owner for a yes' });
  const cancel = el('button', { class: 'btn ghost', type: 'button', text: 'Cancel' });
  const error = el('p', { class: 'error', role: 'alert', hidden: true });
  const form = el('form', { class: 'offer-form', hidden: true }, [
    field('Repair', repair),
    custom,
    field('Pro', pro, 'Pros in the repair’s trade are listed first, closest first.'),
    field('Headline for the owner (optional)', summary, 'One line on what’s wrong. The owner sees it above the price.'),
    el('div', { class: 'row' }, [send, cancel]),
    error,
  ]);
  const open = el('button', { class: `btn small${current ? '' : ' primary'} write`, type: 'button', text: current ? 'Change the pro or repair' : 'Send a pro' });
  open.addEventListener('click', () => { open.hidden = true; form.hidden = false; repair.focus(); });
  cancel.addEventListener('click', () => { form.hidden = true; open.hidden = false; error.hidden = true; });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    error.hidden = true;
    send.disabled = true;
    const body = repair.value === 'custom'
      ? { custom: { label: customLabel.value, priceUsd: Number(customPrice.value) }, proId: pro.value, summary: summary.value }
      : { itemId: repair.value, proId: pro.value, summary: summary.value };
    if (!repair.value) { error.textContent = 'Pick the repair first.'; error.hidden = false; send.disabled = false; return repair.focus(); }
    if (!pro.value) { error.textContent = 'Pick a pro.'; error.hidden = false; send.disabled = false; return pro.focus(); }
    try {
      await post(`/api/staff/requests/${r.id}/offer`, body);
      announce('Sent. The owner will see it on their page.');
    } catch (err) {
      error.textContent = err.message;
      error.hidden = false;
      send.disabled = false;
    }
  });
  return el('div', {}, [open, form]);
}

function reportItem(r, building) {
  const messages = r.messages ?? [];
  return el('li', { class: 'report' }, [
    el('div', { class: 'top' }, [
      el('span', {}, [el('span', { class: `tag ${r.triage.urgency}`, text: URGENCY[r.triage.urgency] }), document.createTextNode(` Unit ${r.unit}`)]),
      el('span', { class: 'when', text: when(r.at) }),
    ]),
    el('p', { class: 'msg', text: `“${r.message}”` }),
    r.answer ? el('p', { class: 'msg', text: `Serv asked: ${(r.firstTriage?.questions ?? []).join(' ')} They answered: “${r.answer.text}”` }) : null,
    r.triage.summary && r.triage.summary !== UNREAD_SUMMARY ? el('p', { class: 'small', text: `Serv read it as: ${r.triage.summary}` }) : null,
    el('p', { class: 'small', text: reportOutcome(r) }),
    messages.length ? el('div', { class: 'thread' }, messages.map((m) =>
      el('div', { class: 'bubble serv' }, [el('b', { text: `${m.to === 'tenant' ? `To tenant · Unit ${r.unit}` : 'To owner'} · ${when(m.at)}` }), el('span', { class: 'pre', text: m.text })]),
    )) : null,
    el('div', { class: 'report-actions' }, [
      // Emergencies never get a price, and once the owner answers the offer is settled.
      r.proposal.kind !== 'emergency' && !r.decision ? offerForm(r) : null,
      messageForm(r, building),
    ]),
  ]);
}

function queue() {
  if (!state.requests.length) return el('div', { class: 'card empty' }, [el('strong', { text: 'No reports yet' }), document.createTextNode('Reports from tenants will show up here as they come in.')]);
  // Reports come newest first, so buildings are listed by their latest report.
  const groups = new Map();
  for (const r of state.requests) {
    const key = r.buildingId ?? 'unknown';
    if (!groups.has(key)) groups.set(key, { building: state.buildings.find((b) => b.id === r.buildingId), address: r.address, reports: [] });
    groups.get(key).reports.push(r);
  }
  // Within a building, what still needs someone comes first; the rest stays newest first.
  // Reports only our team can move come first, then offers waiting on the owner.
  const rank = (r) => (r.proposal.kind !== 'offer' ? 2 : r.decision ? 0 : 1);
  for (const g of groups.values()) g.reports.sort((a, b) => rank(b) - rank(a));
  const forUs = state.requests.filter((r) => r.proposal.kind !== 'offer').length;
  const onOwners = state.requests.filter((r) => r.proposal.kind === 'offer' && !r.decision).length;
  const summary = el('p', { class: 'queue-summary', role: 'status' }, forUs || onOwners
    ? [el('b', { text: `${forUs} for our team` }), document.createTextNode(` · ${onOwners} waiting on an owner. Buildings with something open start opened.`)]
    : [el('b', { text: 'Nothing needs our team right now.' }), document.createTextNode(' Every report has an answer. Open a building to see its history.')]);
  return el('div', { class: 'grid' }, [summary, ...[...groups].map(([key, g]) => {
    const open = g.reports.filter(needsAction).length;
    const waiting = g.reports.filter((r) => r.proposal.kind === 'offer' && !r.decision).length;
    const serv = open - waiting;
    const details = el('details', { class: 'card building-reports' }, [
      el('summary', {}, [
        el('span', { class: 'group-title' }, [
          el('span', { text: g.address || g.building?.address || 'Building no longer listed' }),
          el('span', { class: 'small', text: `${g.reports.length} ${g.reports.length === 1 ? 'report' : 'reports'}${g.building ? ' · ' + g.building.ownerName : ''}` }),
        ]),
        el('span', { class: 'tags' }, [
          serv ? el('span', { class: 'tag urgent', text: `${serv} for our team` }) : null,
          waiting ? el('span', { class: 'tag waiting', text: `${waiting} waiting on owner` }) : null,
        ]),
      ]),
      el('ul', { class: 'list' }, g.reports.map((r) => reportItem(r, g.building))),
    ]);
    details.open = groupOpen.has(key) ? groupOpen.get(key) : open > 0;
    details.addEventListener('toggle', () => groupOpen.set(key, details.open));
    return details;
  })]);
}

function benchView() {
  const list = el('section', { class: 'card' }, [
    state.bench.length
      ? el('ul', { class: 'list' }, state.bench.map((p) => el('li', {}, [
        el('div', { class: 'top' }, [el('strong', { text: p.name }), el('span', { class: 'tag', text: p.trade })]),
        el('p', { class: 'small', text: `${p.licensed} · ${p.blocksAway} blocks · ${p.nextOpening}` }),
        p.token ? linkRow('Link', `/p/${p.token}`) : null,
        codeRow(p.code),
      ])))
      : el('p', { class: 'hint', text: 'No pros on the bench yet. Until there are, every report comes to our team instead of turning into an offer.' }),
    state.bench.length ? el('p', { class: 'small', text: 'Pros just enter their code at the front door, or open their link, to see the jobs owners approved for them. Send each one only to that pro.', style: 'margin-top:6px' }) : null,
  ]);
  return el('div', { class: 'grid two' }, [list, addProForm()]);
}

function addProForm() {
  const trades = [...new Set(state.priceList.map((p) => p.trade))];
  const f = {
    name: el('input', { required: true, maxLength: 60, autocomplete: 'off', placeholder: 'First name and last initial' }),
    trade: el('select', {}, trades.map((t) => el('option', { value: t, text: t }))),
    licensed: el('input', { required: true, maxLength: 120, autocomplete: 'off', placeholder: 'NYC master plumber on file' }),
    nextOpening: el('input', { maxLength: 80, autocomplete: 'off', placeholder: 'tomorrow, 9 to 11 am' }),
    blocksAway: el('input', { type: 'number', min: 0, max: 500, value: '10', inputMode: 'numeric' }),
  };
  const error = el('p', { class: 'error', role: 'alert', hidden: true });
  const field = (label, input, help) => el('label', { class: 'field' }, [document.createTextNode(label), input, help ? el('span', { class: 'help', text: help }) : null]);
  const form = el('form', { class: 'card' }, [
    el('h3', { text: 'Add a pro', style: 'margin-bottom:12px' }),
    field('Name', f.name),
    field('Trade', f.trade, 'We offer the closest pro in the trade a repair needs.'),
    field('License or insurance on file', f.licensed),
    field('Next opening (optional)', f.nextOpening),
    field('Blocks away', f.blocksAway, 'Roughly how far they are from the buildings we cover.'),
    el('button', { class: 'btn primary block', type: 'submit', text: 'Add pro and create code' }),
    error,
  ]);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    error.hidden = true;
    try {
      await post('/api/staff/pros', { name: f.name.value, trade: f.trade.value, licensed: f.licensed.value, nextOpening: f.nextOpening.value, blocksAway: f.blocksAway.value });
    } catch (err) {
      error.textContent = err.message;
      error.hidden = false;
    }
  });
  return form;
}

// ---- Applicants: pros who applied at /join. Approving puts them on the bench with a code and a link. ----
const APP_STATUS = { new: ['New', 'waiting'], approved: ['Approved', 'approved'], declined: ['Declined', ''] };
let justApproved = null; // the application id approved on this screen, to point at the new code

function applicantCard(a) {
  const [label, cls] = APP_STATUS[a.status] ?? [a.status, ''];
  const row = (k, v) => (v === '' || v === null || v === undefined ? null : el('div', {}, [el('dt', { text: k }), el('dd', {}, [v])]));
  const parts = [
    el('div', { class: 'building-head' }, [
      el('div', {}, [el('h3', { text: a.name }), el('p', { class: 'small', text: `Applied ${when(a.createdAt)}` })]),
      el('div', { class: 'tags' }, [el('span', { class: 'tag trade', text: a.trade }), el('span', { class: `tag ${cls}`, text: label })]),
    ]),
    el('dl', { class: 'kv' }, [
      row('Phone', a.phone && el('a', { href: `tel:${a.phone.replace(/[^\d+]/g, '')}`, text: a.phone })),
      row('Email', a.email && el('a', { href: `mailto:${a.email}`, text: a.email })),
      row('License', a.license || 'None given'),
      row('Works in', a.neighborhoods),
      row('Experience', `${a.years} ${a.years === 1 ? 'year' : 'years'}`),
      row('Consent', a.consent ? 'May contact and check license' : 'No'),
    ]),
    a.note ? el('p', { class: 'quote', text: `“${a.note}”` }) : null,
  ];

  if (a.status === 'new') {
    const licensed = el('input', { maxLength: 120, autocomplete: 'off', value: a.license, placeholder: 'For example: NYC master plumber on file' });
    const error = el('p', { class: 'error', role: 'alert', hidden: true });
    const approve = el('button', { class: 'btn primary', type: 'button', text: 'Approve and add to bench' });
    const decline = el('button', { class: 'btn', type: 'button', text: 'Decline' });
    const act = async (path, body) => {
      error.hidden = true;
      approve.disabled = decline.disabled = true;
      try {
        await post(path, body);
      } catch (err) {
        error.textContent = err.message;
        error.hidden = false;
        approve.disabled = decline.disabled = false;
      }
    };
    approve.addEventListener('click', () => { justApproved = a.id; act(`/api/staff/applications/${a.id}/approve`, { licensed: licensed.value }); });
    decline.addEventListener('click', () => act(`/api/staff/applications/${a.id}/decline`, {}));
    parts.push(
      el('label', { class: 'field' }, [document.createTextNode('License or insurance we checked'), licensed, el('span', { class: 'help', text: 'Owners see this with each offer, so please check it before approving.' })]),
      el('div', { class: 'actions' }, [approve, decline]),
      error,
    );
  } else if (a.status === 'approved') {
    const pro = state.bench.find((p) => p.id === a.proId);
    if (pro) {
      if (justApproved === a.id) parts.push(el('p', { class: 'notice', role: 'status', text: `${pro.name} is on the bench! Send them this code or link, and only to them.` }));
      parts.push(el('p', { class: 'section-title', text: 'Pro code and link', style: 'margin:12px 0 4px' }), codeRow(pro.code), linkRow('Link', `/p/${pro.token}`));
    } else parts.push(el('p', { class: 'small', text: 'Approved, but this pro is no longer on the bench.' }));
  }
  return el('article', { class: `card applicant${a.status === 'new' ? '' : ' decided'}` }, parts);
}

function applicantsView() {
  const apps = state.applications ?? [];
  if (!apps.length) return el('div', { class: 'card empty' }, [el('strong', { text: 'No applications yet' }), document.createTextNode('When pros apply at /join, they’ll show up here for you to review.')]);
  return el('div', { class: 'grid two' }, apps.map(applicantCard));
}

function render() {
  $('bar').replaceChildren(header('Staff'));
  const tabs = [['buildings', `Buildings (${state.buildings.length})`], ['queue', `Reports (${state.requests.length})`], ['bench', `Bench (${state.bench.length})`], ['applicants', `Applicants (${(state.applications ?? []).filter((a) => a.status === 'new').length})`]];
  const nav = el('div', { class: 'tabs', role: 'tablist' }, tabs.map(([id, label]) => {
    const t = el('button', { class: 'tab', role: 'tab', 'aria-selected': String(tab === id), text: label, type: 'button' });
    t.addEventListener('click', () => { tab = id; render(); });
    return t;
  }));
  const parts = [nav];
  if (state.hosted === false) parts.push(el('div', { class: 'demo', text: 'Running on this computer with made-up demo data.' }));
  if (!state.aiReady) parts.push(el('p', { class: 'error', text: 'No AI key is set yet, so tenant reports won’t go through.' }));

  if (tab === 'buildings') {
    parts.push(el('div', { class: 'grid two' }, [el('div', { class: 'grid' }, state.buildings.length ? state.buildings.map(buildingCard) : [el('div', { class: 'card empty' }, [el('strong', { text: 'No buildings yet' }), document.createTextNode('Add the first one with the form.')])]), addBuildingForm()]));
  } else if (tab === 'queue') parts.push(queue());
  else if (tab === 'applicants') parts.push(applicantsView());
  else parts.push(benchView());

  if (state.hosted === false) {
    const reset = el('button', { class: 'btn ghost small', type: 'button', text: 'Reset demo data' });
    reset.addEventListener('click', () => { if (confirm('Reset the demo? This puts back the made-up demo data and erases everything added on this computer.')) post('/api/staff/reset', {}); });
    parts.push(reset);
  }
  const out = el('button', { class: 'btn ghost small', type: 'button', text: 'Sign out' });
  out.addEventListener('click', async () => { await api('/api/staff/logout', {}); signIn(); });
  parts.push(out);
  $('page').replaceChildren(...parts);
  // On a phone the tabs scroll sideways: keep the open one in view.
  nav.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

load().catch((err) => $('page').replaceChildren(el('p', { class: 'error', text: err.message })));
