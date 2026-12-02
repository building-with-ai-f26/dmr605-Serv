// Helpers shared by the front door and the owner, tenant, pro and staff pages.
// All text from tenants, owners or the AI goes in with textContent, never as HTML.

window.$ = (id) => document.getElementById(id);
window.track = (event, props) => window.posthog && window.posthog.capture(event, props);

window.el = function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k.startsWith('data-') || k.startsWith('aria-')) node.setAttribute(k, v);
    else node[k] = v;
  }
  for (const child of [].concat(children)) if (child) node.append(child);
  return node;
};

window.api = async function api(path, body) {
  const res = await fetch(path, body === undefined ? undefined : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `The server answered ${res.status}.`), { status: res.status, code: data.code, field: data.field });
  return data;
};

window.money = (n) => `$${n}`;

/** "5 min ago", "yesterday", "Nov 12". */
window.when = function when(iso) {
  const d = new Date(iso);
  const min = Math.round((Date.now() - d) / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  if (min < 60 * 24) return `${Math.round(min / 60)} hr ago`;
  if (min < 60 * 48) return 'yesterday';
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
};

window.URGENCY = { life_safety: 'Emergency', urgent: 'Urgent', routine: 'Routine' };

/** The page's private link token: the second part of /o/<token>, /t/<token> or /p/<token>. */
window.linkToken = () => location.pathname.split('/')[2] || '';

/** A page for a link that does not work. Says so without hinting whether the link ever existed. */
window.showBadLink = function showBadLink(message = 'Sorry, this link isn’t working.') {
  document.querySelector('.page').replaceChildren(
    el('div', { class: 'card empty' }, [
      el('strong', { text: message }),
      document.createTextNode('Ask your building owner, or us at Serv, to send you a fresh one.'),
      // A way forward: the front door takes the street address and a code instead of a link.
      el('p', { class: 'small', style: 'margin-top:14px', text: 'Have your code? You can get in with it instead.' }),
      el('a', { class: 'btn primary block', href: '/', style: 'margin-top:8px', text: 'Go to the front page' }),
    ]),
  );
};

/** Says a status change out loud for screen readers. Only fixed app wording goes here, never a tenant's message. */
window.announce = function announce(text) {
  let live = $('live');
  if (!live) document.body.append((live = el('p', { id: 'live', class: 'sr-only', role: 'status' })));
  live.textContent = text;
};

// Line icons drawn for Serv. Fixed markup written here, never built from anyone's text.
const ICON_PATHS = {
  // A two-family house: gable roof, two floors, a stoop.
  house: '<path d="M3 11 12 4l9 7"/><path d="M5 9.5V20h14V9.5"/><path d="M5 14.5h14"/><path d="M10 20v-3.5h4V20"/><path d="M8 11.5h2M14 11.5h2"/>',
  door: '<path d="M6 21V4.5A1.5 1.5 0 0 1 7.5 3h9A1.5 1.5 0 0 1 18 4.5V21"/><path d="M3.5 21h17"/><circle cx="15" cy="12.5" r="1"/><path d="M9 7h6"/>',
  key: '<circle cx="8" cy="15" r="4.5"/><path d="m11.3 11.7 8.7-8.7"/><path d="m16.5 6.5 2.8 2.8"/><path d="m14.2 8.8 2 2"/><circle cx="8" cy="15" r="1.2"/>',
  wrench: '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.4-3.4a6 6 0 0 1-7.9 7.9l-6.9 6.9a2.1 2.1 0 0 1-3-3l6.9-6.9a6 6 0 0 1 7.9-7.9z"/>',
  clipboard: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V3h6v1"/><path d="M9 10h6M9 14h6M9 18h3"/>',
};
window.icon = function icon(name, size = 24) {
  const span = document.createElement('span');
  span.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${ICON_PATHS[name]}</svg>`;
  return span.firstChild;
};

window.header = function header(note) {
  return el('div', { class: 'bar-in' }, [
    el('a', { class: 'logo', href: '/', 'aria-label': 'Serv home' }, [el('span', { class: 'logo-mark' }, [icon('house')]), document.createTextNode('Serv')]),
    el('span', { class: 'bar-note', text: note || '' }),
  ]);
};

/** Shrinks a phone photo to at most 1280 px so the upload and the AI call stay small and cheap. */
window.shrinkPhoto = function shrinkPhoto(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, 1280 / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(img.src);
      resolve(canvas.toDataURL('image/jpeg', 0.8));
    };
    img.onerror = () => reject(new Error('Hmm, we couldn’t open that file as a photo. Try a different one?'));
    img.src = URL.createObjectURL(file);
  });
};

// Address suggestions, shared by the front door and the staff page's "Add a building" form.
(() => {
  // GeoSearch names streets in capitals with bare numbers ("1 DEMO LANE", "40 STREET"). People write "1 Demo Lane" and "40th Street".
  const STREET_WORDS = /^(street|st|avenue|ave|road|rd|place|pl|drive|dr|lane|ln|terrace|ter|court|ct|boulevard|blvd|way|parkway|pkwy|walk|crescent|loop)$/i;
  const ordinal = (n) => {
    const v = Number(n) % 100;
    return n + (v >= 11 && v <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][Number(n) % 10] || 'th');
  };
  const titleWord = (w) => w.toLowerCase().replace(/(^|[-'])([a-z])/g, (_, a, b) => a + b.toUpperCase());
  function streetName(name) {
    const words = String(name).trim().split(/\s+/);
    return words.map((w, i) => {
      if (/^\d+$/.test(w) && i > 0 && STREET_WORDS.test(words[i + 1] || '')) return ordinal(w);
      return /\d/.test(w) ? w.toLowerCase() : titleWord(w);
    }).join(' ');
  }
  // One suggestion: what goes in the box ("1 Demo Lane, Queens"), and a quieter line with the neighborhood and ZIP.
  function suggestion(p) {
    const street = streetName(p.name);
    const sub = `${[p.neighbourhood, p.borough].filter(Boolean).join(', ')} ${p.postalcode || ''}`.trim();
    return { street, sub, value: p.borough ? `${street}, ${p.borough}` : street };
  }

  // Address suggestions from NYC Planning's free GeoSearch (no key). Typing still works if it is slow or down.
  // input is a role=combobox text box, list the empty <ul role=listbox> under it; onPick runs after a pick.
  window.addressSuggest = function addressSuggest(input, list, onPick) {
    let items = [];
    let active = -1;
    let timer = null;
    let ctrl = null;
    const close = () => { list.hidden = true; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); active = -1; };
    const choose = (i) => { if (!items[i]) return; input.value = items[i].value; close(); if (onPick) onPick(items[i]); };
    const mark = (i) => {
      active = i;
      [...list.children].forEach((li, n) => li.setAttribute('aria-selected', String(n === i)));
      if (i >= 0) input.setAttribute('aria-activedescendant', `${list.id}-opt-${i}`);
    };
    function render() {
      list.replaceChildren(...items.map((item, i) => {
        const li = el('li', { id: `${list.id}-opt-${i}`, 'aria-selected': 'false' }, [
          el('span', { class: 'addr-main', text: item.street }),
          item.sub ? el('span', { class: 'addr-sub', text: item.sub }) : null,
        ]);
        li.setAttribute('role', 'option');
        li.addEventListener('mousedown', (e) => { e.preventDefault(); choose(i); });
        return li;
      }));
      list.hidden = !items.length;
      input.setAttribute('aria-expanded', String(items.length > 0));
      active = -1;
    }
    async function lookup(text) {
      if (ctrl) ctrl.abort();
      ctrl = new AbortController();
      const stop = setTimeout(() => ctrl.abort(), 3000);
      try {
        const res = await fetch(`https://geosearch.planninglabs.nyc/v2/autocomplete?text=${encodeURIComponent(text)}`, { signal: ctrl.signal });
        const data = await res.json();
        const seen = new Set();
        // House numbers that start with what was typed come first; otherwise GeoSearch's order stands.
        const typed = (text.match(/^[\d-]+/) || [''])[0].replace(/-/g, '');
        const first = (p) => (typed && String(p.housenumber).replace(/-/g, '').startsWith(typed) ? 0 : 1);
        items = (data.features || []).map((f) => f.properties || {}).filter((p) => p.housenumber && p.name)
          .map((p, n) => ({ p, n })).sort((a, b) => first(a.p) - first(b.p) || a.n - b.n)
          .map(({ p }) => suggestion(p))
          .filter((s) => !seen.has(s.value) && seen.add(s.value)).slice(0, 5);
        if (document.activeElement === input) render();
      } catch { items = []; close(); }
      finally { clearTimeout(stop); }
    }
    input.addEventListener('input', () => {
      clearTimeout(timer);
      const text = input.value.trim();
      if (text.length < 4 || !/\d/.test(text)) { items = []; return close(); }
      timer = setTimeout(() => lookup(text), 250);
    });
    input.addEventListener('keydown', (e) => {
      if (list.hidden) return;
      if (e.key === 'ArrowDown') { e.preventDefault(); mark(Math.min(active + 1, items.length - 1)); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); mark(Math.max(active - 1, 0)); }
      else if (e.key === 'Enter' && active >= 0) { e.preventDefault(); choose(active); }
      else if (e.key === 'Escape') close();
    });
    input.addEventListener('blur', () => setTimeout(close, 100));
  };
})();
