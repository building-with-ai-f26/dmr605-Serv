// The owner's page: what needs a yes, what Serv has handled, and what Serv knows about the building.
// Opened from the owner's private link.

let state = null;
let busy = false;
// Cards the owner answered on this visit stay where they were, showing the answer, until the page is opened again.
const answeredNow = new Set();

const OUTCOME = {
  approve: 'You approved this. Serv is sending the pro.',
  pick_myself: 'You said you will pick the pro. Serv will follow up.',
  decline: 'You said not now. Nothing was scheduled.',
};
const KIND = { shutoff: 'Shutoff', equipment: 'Equipment', fixture: 'Fixture', access: 'Access', note: 'Note', job: 'Past job' };

const firstName = (full) => (full || '').split(' ')[0] || 'there';
const waiting = (r) => r.proposal.kind === 'offer' && !r.decision;

async function decide(request, choice, button) {
  if (busy) return;
  busy = true;
  showError('');
  // While the answer is on its way: every button on the card is off, and the tapped one says so.
  const buttons = [...button.parentNode.querySelectorAll('button')];
  const label = button.textContent;
  buttons.forEach((b) => { b.disabled = true; });
  button.textContent = 'Sending…';
  try {
    const data = await api(`/api/owner/${linkToken()}/requests/${request.id}/decision`, { decision: choice });
    state = data.state;
    answeredNow.add(request.id);
    track('owner_decision', { choice, price_item: request.proposal.item.id, price_usd: request.proposal.item.priceUsd });
    render();
    const done = state.requests.find((r) => r.id === request.id);
    announce(done && done.decision ? confirmation(done) : OUTCOME[choice]);
    const line = document.querySelector(`#card-${request.id} [data-confirm]`);
    if (line) { line.focus({ preventScroll: true }); line.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }
  } catch (err) {
    buttons.forEach((b) => { b.disabled = false; });
    button.textContent = label;
    showError(err.message);
  } finally {
    busy = false;
  }
}

function showError(text) {
  const box = $('error');
  if (!box) return;
  box.textContent = text;
  box.hidden = !text;
  if (text) box.scrollIntoView({ block: 'center' });
}

/** The top of a card, styled like a work order: which unit, and when it came in. */
const orderStrip = (r) => el('div', { class: 'order-strip' }, [el('span', { text: `Work order · Unit ${r.unit}` }), el('span', { class: 'no', text: when(r.at) })]);

/** What the owner reads right after a tap, kept on the card until the page is opened again. */
function confirmation(r) {
  if (r.decision.choice === 'approve') return `Approved. ${r.proposal.pro.name} is coming ${r.proposal.pro.nextOpening}.`;
  return OUTCOME[r.decision.choice];
}

/** Messages Serv staff sent the owner about this report. */
const staffMessages = (r) => (r.messages ?? []).map((m) => el('div', { class: 'bubble serv', 'data-private': '' }, [el('b', { text: `Message from Serv · ${when(m.at)}` }), el('span', { class: 'pre', text: m.text })]));

/** The one-tap card: what is wrong, the price and the buttons first; the rest folded under "More about this job". */
function offerCard(r) {
  const { item, pro } = r.proposal;
  const notes = state.file.filter((f) => r.triage.fileEntryIds.includes(f.id));
  const card = el('article', { class: `card ask${r.decision ? ' done' : ''}`, id: `card-${r.id}` }, [
    orderStrip(r),
    el('div', { class: 'ask-head' }, [el('span', { class: `tag ${r.triage.urgency}`, text: URGENCY[r.triage.urgency] })]),
    el('h3', { text: r.triage.summary, 'data-private': '' }),
    el('div', { class: 'price-row' }, [
      el('span', { class: 'price', text: money(item.priceUsd) }),
      el('span', { class: 'price-note', text: 'fixed price, no surprises' }),
      r.decision?.choice === 'approve' ? el('span', { class: 'stamp', 'aria-hidden': 'true', text: 'Approved' }) : null,
    ]),
    el('p', { class: 'job', text: item.label }),
    el('p', { class: 'small', text: `${pro.name} · ${pro.nextOpening}` }),
    ...staffMessages(r),
  ]);

  if (r.decision) {
    card.append(
      el('p', { class: `state-line${r.decision.choice === 'approve' ? ' ok' : ''}`, tabIndex: -1, 'data-confirm': '', text: (r.decision.choice === 'approve' ? '✓ ' : '') + confirmation(r) }),
      el('p', { class: 'small', text: 'Next time you open this page it is listed under Recently handled.' }),
    );
  } else {
    const act = (label, choice, cls) => {
      const b = el('button', { class: `btn ${cls}`, type: 'button', text: label, 'data-ph': `owner-${choice}` });
      b.addEventListener('click', () => decide(r, choice, b));
      return b;
    };
    card.append(el('div', { class: 'actions', role: 'group', 'aria-label': 'Your answer' }, [act(`Approve ${money(item.priceUsd)}`, 'approve', 'primary big'), act('I will pick the pro', 'pick_myself', ''), act('Not now', 'decline', '')]));
  }

  card.append(el('details', { class: 'more', 'data-key': `more-${r.id}` }, [
    el('summary', { text: 'More about this job' }),
    el('p', { class: 'quote', text: `“${r.message}”`, 'data-private': '' }),
    el('dl', { class: 'kv' }, [
      el('div', {}, [el('dt', { text: 'Serv sends' }), el('dd', { text: `${pro.name} · ${pro.licensed}` })]),
      el('div', {}, [el('dt', { text: 'When' }), el('dd', { text: pro.nextOpening })]),
      el('div', {}, [el('dt', { text: 'Distance' }), el('dd', { text: `${pro.blocksAway} blocks from your building` })]),
    ]),
    notes.length
      ? el('div', { class: 'notes-box', 'data-private': '' }, [el('b', { text: 'Passed to the pro from your building file' }), el('ul', {}, notes.map((n) => el('li', { text: n.text })))])
      : null,
  ]));
  return card;
}

function otherCard(r) {
  const emergency = r.proposal.kind === 'emergency';
  return el('article', { class: `card ask ${emergency ? 'emergency' : 'person'}` }, [
    orderStrip(r),
    el('div', { class: 'ask-head' }, [el('span', { class: `tag ${r.triage.urgency}`, text: URGENCY[r.triage.urgency] })]),
    el('h3', { text: r.triage.summary, 'data-private': '' }),
    el('p', { class: 'quote', text: `“${r.message}”`, 'data-private': '' }),
    el('p', { class: 'state-line', text: emergency ? 'Emergency. The tenant was told to leave and call 911. Nothing is priced or scheduled.' : 'This one is not on the set price list. A person at Serv is handling it and will contact you.' }),
    ...staffMessages(r),
  ]);
}

function render() {
  const b = state.building;
  const open = state.requests.filter(waiting);
  const justAnswered = state.requests.filter((r) => r.proposal.kind === 'offer' && r.decision && answeredNow.has(r.id));
  const other = state.requests.filter((r) => r.proposal.kind !== 'offer');
  const handled = state.requests.filter((r) => r.proposal.kind === 'offer' && r.decision && !answeredNow.has(r.id));
  const approvedCount = state.requests.filter((r) => r.proposal.kind === 'offer' && r.decision && r.decision.choice === 'approve').length;
  // A refresh keeps open what the owner had open.
  const wasOpen = new Set([...document.querySelectorAll('details[data-key][open]')].map((d) => d.dataset.key));

  $('bar').replaceChildren(header('Owner view'));
  document.title = `${open.length ? `(${open.length}) ` : ''}Your building · Serv`;

  const parts = [
    el('div', { class: 'hero' }, [el('p', { class: 'eyebrow', text: b.kind }), el('h1', { text: `Hi ${firstName(b.ownerName)}` }), el('p', { text: b.address })]),
    el('div', { class: 'facts' }, [
      el('div', { class: 'fact' }, [el('b', { text: String(open.length) }), el('span', { text: 'need your OK' })]),
      el('div', { class: 'fact' }, [el('b', { text: String(approvedCount) }), el('span', { text: 'jobs approved' })]),
      el('div', { class: 'fact' }, [el('b', { text: money(b.membershipUsdPerMonth) }), el('span', { text: 'per month' })]),
    ]),
    el('p', { id: 'error', class: 'error', role: 'alert', hidden: true }),
    el('h2', { class: 'section-title' }, [document.createTextNode('Needs your OK'), open.length ? el('span', { class: 'count', text: String(open.length) }) : null]),
  ];

  parts.push(...justAnswered.map(offerCard));
  if (open.length) parts.push(...open.map(offerCard));
  else if (!justAnswered.length) parts.push(el('div', { class: 'card empty' }, [el('strong', { text: 'You are all caught up' }), document.createTextNode('When a tenant reports something, Serv sorts it out and brings it here for one tap.')]));

  if (other.length) parts.push(el('h2', { class: 'section-title', text: 'Serv is handling' }), ...other.map(otherCard));

  if (handled.length) {
    parts.push(
      el('h2', { class: 'section-title', text: 'Recently handled' }),
      el('section', { class: 'card' }, [
        el('ul', { class: 'list' }, handled.map((r) =>
          el('li', {}, [
            el('div', { class: 'top' }, [el('strong', { text: `Unit ${r.unit} · ${r.proposal.item.label}` }), el('span', { class: 'when', text: when(r.decision.at) })]),
            el('div', { class: 'small', text: `${money(r.proposal.item.priceUsd)} · ${OUTCOME[r.decision.choice]}` }),
            ...staffMessages(r),
          ]),
        )),
      ]),
    );
  }

  parts.push(
    el('details', { class: 'card', 'data-key': 'file' }, [
      el('summary', { text: `Your building file (${state.file.length})` }),
      state.file.length
        ? el('ul', { class: 'list', 'data-private': '' }, state.file.map((f) => el('li', { class: 'file-note' }, [el('span', { class: 'tag', text: KIND[f.kind] ?? f.kind, style: 'align-self:start;justify-self:start' }), el('span', { text: f.text })])))
        : el('p', { class: 'hint', text: 'Nothing yet. Serv adds what a pro needs to know: shutoffs, equipment, access.' }),
      el('p', { class: 'small', style: 'margin-top:12px', text: 'Every approved job is added here, so the next pro starts with the full picture.' }),
    ]),
  );

  $('page').replaceChildren(...parts);
  document.querySelectorAll('details[data-key]').forEach((d) => { if (wasOpen.has(d.dataset.key)) d.open = true; });
}

// The page checks for new reports on its own: every 30 seconds while it is on screen, and when it comes back on screen.
async function refresh() {
  if (busy || document.hidden || !state) return;
  try {
    const next = await api(`/api/owner/${linkToken()}`);
    if (busy || JSON.stringify(next.requests) === JSON.stringify(state.requests)) return;
    state = next;
    render();
  } catch { /* keep what is on screen; the next check tries again */ }
}

(async () => {
  try {
    state = await api(`/api/owner/${linkToken()}`);
  } catch {
    $('bar').replaceChildren(header());
    return showBadLink();
  }
  render();
  setInterval(refresh, 30_000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
})();
