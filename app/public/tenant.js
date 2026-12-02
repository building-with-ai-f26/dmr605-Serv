// The tenant's page: report a repair, see where it stands. Opened from the private link for one unit.

const EXAMPLES = ['The kitchen sink keeps dripping', 'Bathroom outlet stopped working', 'El inodoro no para de correr agua', 'No hot water since this morning'];

let state = null;
let photoDataUrl = null;
let sending = false;

function build() {
  $('bar').replaceChildren(header('Tenant'));

  const message = el('textarea', { id: 'message', maxLength: 2000, required: true, placeholder: 'For example: the kitchen sink keeps dripping even when it is off, since Friday', rows: 4, name: 'message' });
  const photoInput = el('input', { id: 'photo', type: 'file', accept: 'image/*' });
  const preview = el('img', { id: 'preview', alt: 'Photo to send', hidden: true });
  const photoLabel = document.createTextNode('Add a photo');
  const photoHint = el('span', { class: 'small', text: 'Optional. It helps Serv pick the right fix.' });
  const removePhoto = el('button', { class: 'btn small ghost', type: 'button', text: 'Remove', 'aria-label': 'Remove photo', hidden: true });
  const error = el('p', { id: 'error', class: 'error', role: 'alert', hidden: true });
  const send = el('button', { id: 'send', class: 'btn primary big block', type: 'submit', text: 'Send to Serv', 'data-ph': 'send-report' });
  const wait = el('p', { id: 'wait', class: 'small wait-hint', role: 'status', hidden: true, text: 'This usually takes about 10 seconds.' });

  const chips = el('div', { class: 'chips' }, EXAMPLES.map((text) => {
    const chip = el('button', { class: 'chip', type: 'button', text, 'data-ph': 'example' });
    chip.addEventListener('click', () => { message.value = text; message.focus(); });
    return chip;
  }));

  const photo = el('div', { class: 'photo' }, [
    el('label', { class: 'btn small', 'data-ph': 'add-photo' }, [photoLabel, photoInput]),
    preview,
    removePhoto,
    photoHint,
  ]);

  const form = el('form', { id: 'report', class: 'card' }, [
    el('label', { class: 'field' }, [document.createTextNode('What is wrong?'), message]),
    el('p', { class: 'small', text: 'Or tap an example to start:' }),
    chips,
    photo,
    send,
    wait,
    error,
  ]);

  $('page').replaceChildren(
    el('div', { class: 'hero' }, [
      el('p', { class: 'eyebrow', text: `Unit ${state.unit} · ${state.building.address.split(',')[0]}` }),
      el('h1', { text: 'Something broken?' }),
      el('p', { text: 'Tell Serv what is wrong and we will take care of it.' }),
    ]),
    el('div', { class: 'alert', role: 'note', text: 'Gas smell, fire, smoke, or someone hurt? Leave and call 911 first. Then message Serv.' }),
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
    send.disabled = true;
    sending = true;
    form.setAttribute('aria-busy', 'true');
    send.textContent = 'Serv is reading it…';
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
      announce(`Report sent. ${data.request.status.label}. ${data.request.status.detail}`);
      $('list').scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (err) {
      showError(err.message);
      track('triage_failed', { code: err.code || 'error' });
    } finally {
      send.disabled = false;
      sending = false;
      wait.hidden = true;
      form.removeAttribute('aria-busy');
      send.textContent = 'Send to Serv';
    }
  });
}

function showError(text) {
  const box = $('error');
  box.textContent = text;
  box.hidden = !text;
  if (text) box.scrollIntoView({ block: 'nearest' });
}

// Where a report stands, as four steps. Each step is [label, state]; state is done, now, stop or empty.
const STEPS = {
  waiting: [['Reported', 'done'], ['Serv reviewed', 'done'], ['Owner approves', 'now'], ['Pro scheduled', '']],
  approved: [['Reported', 'done'], ['Serv reviewed', 'done'], ['Owner approved', 'done'], ['Pro scheduled', 'done']],
  owner: [['Reported', 'done'], ['Serv reviewed', 'done'], ['Owner approved', 'done'], ['Owner picks the pro', 'now']],
  later: [['Reported', 'done'], ['Serv reviewed', 'done'], ['Owner: not now', 'stop'], ['Pro scheduled', '']],
  person: [['Reported', 'done'], ['A person at Serv is on it', 'now'], ['Owner approves', ''], ['Pro scheduled', '']],
};
const SAY = { done: 'done', now: 'in progress', stop: 'stopped', '': 'not yet' };

function timeline(code) {
  const steps = STEPS[code];
  if (!steps) return null; // emergencies have no steps: the status box says to call 911
  return el('ol', { class: 'timeline', 'aria-label': 'Where your report stands' }, steps.map(([label, s]) =>
    el('li', { class: s, 'aria-current': s === 'now' ? 'step' : 'false' }, [document.createTextNode(label), el('span', { class: 'sr-only', text: `: ${SAY[s]}` })]),
  ));
}

function renderList(highlightId) {
  const box = $('list');
  if (!state.requests.length) return box.replaceChildren();
  box.replaceChildren(
    el('h2', { class: 'section-title', text: 'Your reports' }),
    ...state.requests.map((r) =>
      el('article', { class: r.id === highlightId ? 'card order new' : 'card order', style: 'margin-top:12px', id: r.id }, [
        el('div', { class: 'order-strip' }, [
          el('span', { text: `Repair · Unit ${state.unit}` }),
          el('span', { class: 'no', text: when(r.at) }),
        ]),
        el('div', { class: 'bubble', 'data-private': '' }, [el('b', { text: r.hasPhoto ? 'You · photo attached' : 'You' }), document.createTextNode(r.message)]),
        r.reply ? el('div', { class: 'bubble serv', 'data-private': '' }, [el('b', { text: 'Serv' }), document.createTextNode(r.reply)]) : null,
        timeline(r.status.code),
        el('div', { class: `status ${r.status.code}` },[el('b', { text: r.status.label }), document.createTextNode(r.status.detail)]),
        ...(r.messages ?? []).map((m) => el('div', { class: 'bubble serv', 'data-private': '' }, [el('b', { text: `Message from Serv · ${when(m.at)}` }), el('span', { class: 'pre', text: m.text })])),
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
    announce('Your reports were updated.');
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
