// The pro application: a pro tells Serv who they are, and a person at Serv reviews it before any work is sent.
// Analytics get only that an application was started and whether sending it worked, never what was typed.

$('bar').replaceChildren(header('Join Serv'));

// What each trade covers, from the price list, so a pro can pick the right one.
const TRADE_LABELS = {
  plumbing: 'Plumbing (faucets, toilets, drains, water heaters)',
  electrical: 'Electrical (outlets, fixtures, breakers, buzzers)',
  heating: 'Heating (radiators, steam and hot water)',
  handyman: 'Handyman (locks, doors, walls, detectors)',
};
const tradeLabel = (t) => TRADE_LABELS[t] || t.charAt(0).toUpperCase() + t.slice(1);

api('/api/apply')
  .then(({ trades = [] }) => $('trade').append(...trades.map((t) => el('option', { value: t, text: tradeLabel(t) }))))
  .catch(() => showError('Could not reach Serv. Check your connection and reload the page.'));

let started = false;
$('apply').addEventListener('input', (e) => {
  e.target.removeAttribute('aria-invalid'); // the box being fixed stops showing red
  if (started) return;
  started = true;
  track('pro_apply_started');
});

$('note').addEventListener('input', () => {
  const left = 500 - $('note').value.length;
  $('note-count').textContent = left < 100 ? `${left} characters left.` : 'Up to 500 characters.';
});

function showError(text, field) {
  $('error').textContent = text;
  $('error').hidden = !text;
  document.querySelectorAll('#apply [aria-invalid]').forEach((n) => n.removeAttribute('aria-invalid'));
  const box = field && $(field);
  if (box) {
    box.setAttribute('aria-invalid', 'true');
    box.focus();
  }
}

// Checks the browser can do without a round trip; the server checks everything again.
function check(v) {
  if (v.name.length < 2) return ['Enter your name, for example Rosa Martinez.', 'name'];
  if (!v.trade) return ['Pick your trade.', 'trade'];
  if (!v.phone && !v.email) return ['Give a phone number or an email so Serv can reach you.', 'phone'];
  if (v.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email)) return ['That email does not look right. Check it, or leave it empty and give a phone number.', 'email'];
  if (v.neighborhoods.length < 2) return ['List the neighborhoods you work in, for example Jackson Heights, Elmhurst.', 'neighborhoods'];
  if (v.years === '') return ['Enter your years of experience. Use 0 if you are just starting.', 'years'];
  if (!v.consent) return ['Check the box so Serv can contact you and check your license.', 'consent'];
  return null;
}

$('apply').addEventListener('submit', async (e) => {
  e.preventDefault();
  const send = $('send');
  if (send.disabled) return;
  const value = (id) => $(id).value.trim();
  const v = {
    name: value('name'), trade: $('trade').value, phone: value('phone'), email: value('email'), license: value('license'),
    neighborhoods: value('neighborhoods'), years: value('years'), note: value('note'), consent: $('consent').checked, website: $('website').value,
  };
  const problem = check(v);
  if (problem) return showError(...problem);

  showError('');
  send.disabled = true;
  $('apply').setAttribute('aria-busy', 'true');
  send.replaceChildren(el('span', { class: 'spinner', 'aria-hidden': 'true' }), document.createTextNode('Sending…'));
  try {
    await api('/api/apply', v);
    track('pro_apply_submitted', { ok: true });
    $('done-title').textContent = `Thanks, ${v.name.split(/\s+/)[0]}.`;
    $('apply').hidden = true;
    document.querySelector('.hero').hidden = true;
    $('done').hidden = false;
    $('done').focus();
    window.scrollTo(0, 0);
    return;
  } catch (err) {
    track('pro_apply_submitted', { ok: false });
    if (err.status) showError(err.message, err.field);
    else showError('Could not reach Serv. Check your connection and try again.');
  }
  send.disabled = false;
  $('apply').removeAttribute('aria-busy');
  send.textContent = 'Send my application';
});
