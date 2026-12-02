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
  .catch(() => showError('We couldn’t reach Serv. Check your internet connection and reload the page.'));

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
  const error = $('error');
  error.textContent = text;
  error.hidden = !text;
  document.querySelectorAll('#apply [aria-invalid]').forEach((n) => n.removeAttribute('aria-invalid'));
  const box = field && $(field);
  // The message sits right under the box that needs fixing, so it is on screen with it; otherwise under the button.
  (box ? box.closest('.field, .check, fieldset') || box : $('send')).after(error);
  if (box) {
    box.setAttribute('aria-invalid', 'true');
    box.setAttribute('aria-errormessage', 'error');
    box.focus();
    box.scrollIntoView({ block: 'center' });
  }
}

// Checks the browser can do without a round trip; the server checks everything again.
function check(v) {
  if (v.name.length < 2) return ['What’s your name? For example, Rosa Martinez.', 'name'];
  if (!v.trade) return ['Which trade do you work in? Pick one from the list.', 'trade'];
  if (!v.phone && !v.email) return ['Add a phone number or an email so we can reach you.', 'phone'];
  if (v.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email)) return ['That email doesn’t look quite right. Check it, or leave it blank and add a phone number.', 'email'];
  if (v.neighborhoods.length < 2) return ['Which neighborhoods do you work in? List a few, separated by commas.', 'neighborhoods'];
  if (v.years === '') return ['How many years have you been doing this? Put 0 if you’re just starting out.', 'years'];
  if (!v.consent) return ['Please check the box so we can contact you and look up your license.', 'consent'];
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
    $('done-title').textContent = `Thanks, ${v.name.split(/\s+/)[0]}!`;
    $('apply').hidden = true;
    document.querySelector('.hero').hidden = true;
    $('done').hidden = false;
    $('done').focus();
    window.scrollTo(0, 0);
    return;
  } catch (err) {
    track('pro_apply_submitted', { ok: false });
    if (err.status) showError(err.message, err.field);
    else showError('We couldn’t reach Serv. Check your internet connection and try again.');
  }
  send.disabled = false;
  $('apply').removeAttribute('aria-busy');
  send.textContent = 'Send my application';
});
