// The tenant's page: report a repair, see where it stands. Opened from the private link for one unit.

const EXAMPLES = ['The kitchen sink keeps dripping', 'Bathroom outlet stopped working', 'El inodoro no para de correr agua', 'No hot water since this morning'];

let state = null;
let photoDataUrl = null;
let sending = false;

function build() {
  $('bar').replaceChildren(header('Tenant'));

  const message = el('textarea', { id: 'message', maxLength: 2000, placeholder: 'For example: the kitchen faucet keeps dripping, even when it’s turned all the way off. It started Friday.', rows: 4, name: 'message' });
  const photoInput = el('input', { id: 'photo', type: 'file', accept: 'image/*' });
  const preview = el('img', { id: 'preview', alt: 'Photo to send', hidden: true });
  const photoLabel = document.createTextNode('Add a photo');
  const photoHint = el('span', { class: 'small', text: 'Optional, but a quick photo helps the pro come prepared.' });
  const removePhoto = el('button', { class: 'btn small ghost', type: 'button', text: 'Remove', 'aria-label': 'Remove photo', hidden: true });
  const error = el('p', { id: 'error', class: 'error', role: 'alert', hidden: true });
  const send = el('button', { id: 'send', class: 'btn primary big block', type: 'submit', text: 'Send my report', 'data-ph': 'send-report' });
  const wait = el('p', { id: 'wait', class: 'small wait-hint', role: 'status', hidden: true, text: 'Got it. We’re reading your report, which usually takes about 10 seconds.' });

  const chips = el('div', { class: 'chips' }, EXAMPLES.map((text) => {
    const chip = el('button', { class: 'chip', type: 'button', text, 'data-ph': 'example' });
    chip.addEventListener('click', () => { message.value = text; showError(''); message.focus(); });
    return chip;
  }));

  const photo = el('div', { class: 'photo' }, [
    el('label', { class: 'btn small', 'data-ph': 'add-photo' }, [photoLabel, photoInput]),
    preview,
    removePhoto,
    photoHint,
  ]);

  const form = el('form', { id: 'report', class: 'card', noValidate: true }, [
    el('label', { class: 'field' }, [document.createTextNode('What’s wrong, and where?'), message]),
    error, // right under the message box, so it shows next to what needs fixing
    el('p', { class: 'small', text: 'Or start with one of these:' }),
    chips,
    photo,
    send,
    wait,
  ]);

  $('page').replaceChildren(
    el('div', { class: 'hero' }, [
      el('p', { class: 'eyebrow', text: `Unit ${state.unit} · ${state.building.address.split(',')[0]}` }),
      el('h1', { text: 'What needs fixing?' }),
      el('p', { text: 'Tell us like you’d tell a neighbor. We’ll take it from there and keep you posted right here.' }),
      // A unit staff opened to a room: many phones share this link, and each one sees only its own reports.
      state.room ? el('p', { class: 'small', id: 'room-note', text: `Lots of people are reporting on this unit right now. Your phone sees only your own reports${state.room.perPhone ? `, and each phone can send ${state.room.perPhone === 1 ? 'one' : state.room.perPhone}` : ''}.` }) : null,
      // Someone coming back mostly wants to see where things stand: a shortcut past the form.
      el('p', { id: 'jump', hidden: true }, [el('a', { href: '#list', class: 'btn small', id: 'jump-link' })]),
    ]),
    el('div', { class: 'alert', role: 'note', text: 'Smell gas, see smoke or fire, or is someone hurt? Get out and call 911 first. Then let us know here.' }),
    form,
    el('div', { id: 'list' }),
  );

  // Shows the chosen photo with a way to take it back, or the plain "Add a photo" button when there is none.
  const setPhoto = (dataUrl) => {
    photoDataUrl = dataUrl;
    if (dataUrl) preview.src = dataUrl;
    else photoInput.value = '';
    preview.hidden = removePhoto.hidden = !dataUrl;
    photoHint.hidden = Boolean(dataUrl);
    photoLabel.textContent = dataUrl ? 'Change photo' : 'Add a photo';
  };
  message.addEventListener('input', () => { if (!$('error').hidden && message.value.trim()) showError(''); });
  removePhoto.addEventListener('click', () => { setPhoto(null); announce('Photo removed.'); });
  photoInput.addEventListener('change', async () => {
    const file = photoInput.files[0];
    showError('');
    if (!file) return setPhoto(null);
    try {
      setPhoto(await shrinkPhoto(file));
      announce('Photo added.');
    } catch (err) {
      setPhoto(null);
      showError(err.message);
    }
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    showError('');
    if (send.disabled) return;
    if (!message.value.trim()) {
      showError('Tell us what’s wrong first. A sentence or two is plenty, or tap one of the examples.');
      return message.focus();
    }
    send.disabled = true;
    sending = true;
    form.setAttribute('aria-busy', 'true');
    send.replaceChildren(el('span', { class: 'spinner', 'aria-hidden': 'true' }), document.createTextNode('Reading your report…'));
    wait.hidden = false;
    wait.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    track('report_submitted', { has_photo: Boolean(photoDataUrl), length: message.value.length });
    try {
      const data = await api(`/api/tenant/${linkToken()}/requests`, { message: message.value, photoDataUrl });
      state = data.state;
      track('triage_completed', { urgency: data.request.urgency, status: data.request.status.code });
      message.value = '';
      setPhoto(null);
      renderList(data.request.id);
      announce(`Got it, your report is in. ${data.request.status.label}. ${data.request.status.detail}`);
      $('list').scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (err) {
      // A full room is not the tenant's mistake: say it calmly, not in red.
      showError(err.message, ['room_full', 'phone_limit'].includes(err.code));
      track('triage_failed', { code: err.code || 'error' });
    } finally {
      send.disabled = false;
      sending = false;
      wait.hidden = true;
      form.removeAttribute('aria-busy');
      send.textContent = 'Send my report';
    }
  });
}

function showError(text, calm = false) {
  const box = $('error');
  box.className = calm ? 'notice' : 'error';
  box.textContent = text;
  box.hidden = !text;
  if (text) box.scrollIntoView({ block: 'nearest' });
}

// Where a report stands, as four steps. Each step is [label, state]; state is done, now, stop or empty.
const STEPS = {
  waiting: [['You told us', 'done'], ['We checked it', 'done'], ['Owner’s OK', 'now'], ['Pro is booked', '']],
  approved: [['You told us', 'done'], ['We checked it', 'done'], ['Owner said OK', 'done'], ['Pro is booked', 'done']],
  owner: [['You told us', 'done'], ['We checked it', 'done'], ['Owner said OK', 'done'], ['Owner is picking a pro', 'now']],
  later: [['You told us', 'done'], ['We checked it', 'done'], ['Owner said not now', 'stop'], ['Pro is booked', '']],
  person: [['You told us', 'done'], ['Our team is on it', 'now'], ['Owner’s OK', ''], ['Pro is booked', '']],
  asked: [['You told us', 'done'], ['Your answer', 'now'], ['Owner’s OK', ''], ['Pro is booked', '']],
};
const SAY = { done: 'done', now: 'in progress', stop: 'stopped', '': 'not yet' };

function timeline(code) {
  const steps = STEPS[code];
  if (!steps) return null; // emergencies have no steps: the status box says to call 911
  return el('ol', { class: 'timeline', 'aria-label': 'Where your report stands' }, steps.map(([label, s]) =>
    el('li', { class: s, 'aria-current': s === 'now' ? 'step' : 'false' }, [document.createTextNode(label), el('span', { class: 'sr-only', text: `: ${SAY[s]}` })]),
  ));
}

// Serv asked a question about this report: the tenant answers once, right here, and Serv reads the report again.
function answerForm(r) {
  const box = el('textarea', { id: `answer-${r.id}`, class: 'answer-box', maxLength: 1000, rows: 2, name: 'answer', 'data-private': '' });
  const error = el('p', { class: 'error', role: 'alert', hidden: true });
  const send = el('button', { class: 'btn primary block', type: 'submit', text: 'Send my answer', 'data-ph': 'send-answer' });
  const form = el('form', { class: 'answer', noValidate: true }, [
    el('label', { class: 'field' }, [document.createTextNode('Your answer'), box]),
    error,
    send,
  ]);
  box.addEventListener('input', () => { if (!error.hidden && box.value.trim()) error.hidden = true; });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (send.disabled) return;
    if (!box.value.trim()) {
      error.textContent = 'Type your answer first. A few words is plenty.';
      error.hidden = false;
      return box.focus();
    }
    send.disabled = true;
    sending = true;
    form.setAttribute('aria-busy', 'true');
    send.replaceChildren(el('span', { class: 'spinner', 'aria-hidden': 'true' }), document.createTextNode('Reading your answer…'));
    track('answer_submitted', { length: box.value.length });
    try {
      const data = await api(`/api/tenant/${linkToken()}/requests/${r.id}/answer`, { answer: box.value });
      state = data.state;
      track('answer_triaged', { urgency: data.request.urgency, status: data.request.status.code });
      renderList(data.request.id);
      announce(`Thanks. ${data.request.status.label}. ${data.request.status.detail}`);
      $(data.request.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (err) {
      error.textContent = err.message;
      error.hidden = false;
      track('answer_failed', { code: err.code || 'error' });
      send.disabled = false;
      form.removeAttribute('aria-busy');
      send.textContent = 'Send my answer';
    } finally {
      sending = false;
    }
  });
  return form;
}

function renderList(highlightId) {
  const box = $('list');
  const n = state.requests.length;
  // Someone coming back mostly wants to see where things stand, and a question from Serv comes first.
  const asked = state.requests.find((r) => r.status.code === 'asked');
  $('jump').hidden = !n;
  $('jump-link').textContent = asked ? 'Serv has a question for you ↓' : `See your ${n === 1 ? 'report' : `${n} reports`} ↓`;
  $('jump-link').href = asked ? `#answer-${asked.id}` : '#list';
  $('jump-link').onclick = asked ? (event) => {
    event.preventDefault();
    const target = $(`answer-${asked.id}`);
    target?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    target?.focus({ preventScroll: true });
  } : null;
  if (!n) return box.replaceChildren();
  box.replaceChildren(
    el('h2', { class: 'section-title', text: 'Your reports' }),
    ...state.requests.map((r) =>
      el('article', { class: r.id === highlightId ? 'card order new' : 'card order', style: 'margin-top:12px', id: r.id }, [
        el('div', { class: 'order-strip' }, [
          el('span', { text: `Repair · Unit ${state.unit}` }),
          el('span', { class: 'no', text: when(r.at) }),
        ]),
        el('div', { class: 'bubble', 'data-private': '' }, [el('b', { text: r.hasPhoto ? 'You · photo attached' : 'You' }), document.createTextNode(r.message)]),
        r.firstReply ? el('div', { class: 'bubble serv', 'data-private': '' }, [el('b', { text: 'Serv' }), document.createTextNode(r.firstReply)]) : null,
        r.answer ? el('div', { class: 'bubble', 'data-private': '' }, [el('b', { text: 'Your answer' }), document.createTextNode(r.answer)]) : null,
        r.reply ? el('div', { class: 'bubble serv', 'data-private': '' }, [el('b', { text: 'Serv' }), document.createTextNode(r.reply)]) : null,
        r.status.code === 'asked' ? answerForm(r) : null,
        timeline(r.status.code),
        el('div', { class: `status ${r.status.code}` },[el('b', { text: r.status.label }), document.createTextNode(r.status.detail)]),
        ...(r.messages ?? []).map((m) => el('div', { class: 'bubble serv', 'data-private': '' }, [el('b', { text: `A note from our team · ${when(m.at)}` }), el('span', { class: 'pre', text: m.text })])),
      ]),
    ),
  );
}

// The page checks where reports stand on its own: every 30 seconds while it is on screen, and when it comes back on screen.
async function refresh() {
  if (sending || document.hidden || !state) return;
  try {
    const next = await api(`/api/tenant/${linkToken()}`);
    if (sending || JSON.stringify(next.requests) === JSON.stringify(state.requests)) return;
    state = next;
    renderList();
    announce('There’s an update on your reports.');
  } catch { /* keep what is on screen; the next check tries again */ }
}

(async () => {
  try {
    state = await api(`/api/tenant/${linkToken()}`);
  } catch {
    $('bar').replaceChildren(header());
    return showBadLink();
  }
  build();
  renderList();
  setInterval(refresh, 30_000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
})();
