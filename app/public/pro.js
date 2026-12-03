// The maintenance pro's page: the jobs owners approved for this pro, each with what to know before walking in.
// Opened from the pro's private link (/p/<link>). Addresses, tenant words and building files are hidden in replays.

const KIND = { shutoff: 'Shutoff', equipment: 'Equipment', fixture: 'Fixture', access: 'Access', note: 'Note', job: 'Past job' };

function jobCard(job) {
  const file = job.file || [];
  return el('article', { class: 'card order', id: `job-${job.id}` }, [
    el('div', { class: 'order-strip' }, [
      el('span', { text: `Work order · Unit ${job.unit}` }),
      el('span', { class: 'no', text: `Approved ${when(job.approvedAt || job.createdAt)}` }),
    ]),
    el('div', { class: 'ask-head' }, [
      el('span', { class: `tag ${job.urgency}`, text: URGENCY[job.urgency] || job.urgency }),
      el('span', { class: 'small', text: `Reported ${when(job.createdAt)}` }),
    ]),
    el('h3', { text: job.label }),
    el('p', { class: 'where', 'data-private': '' }, [
      document.createTextNode(`${String(job.address || '').split(',')[0]} · Unit ${job.unit} `),
      // Opens Google Maps only when the pro taps it. ph-no-capture keeps the address out of analytics.
      job.address ? el('a', { class: 'btn small ph-no-capture', href: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(job.address)}`, target: '_blank', rel: 'noopener noreferrer', text: 'Directions', style: 'margin-left:6px' }) : null,
    ]),
    el('div', { class: 'price-row' }, [
      el('span', { class: 'price', text: money(job.priceUsd) }),
      el('span', { class: 'price-note', text: 'set price, okayed by the owner' }),
      el('span', { class: 'stamp', 'aria-hidden': 'true', text: 'Approved' }),
    ]),
    job.message ? el('p', { class: 'quote', 'data-private': '', text: `“${job.message}”` }) : null,
    job.answer ? el('p', { class: 'quote', 'data-private': '', text: `Asked for more, they said: “${job.answer}”` }) : null,
    el('p', { class: 'small', text: 'In the tenant’s own words.' }),
    el('details', {}, [
      el('summary', { text: `Before you go in (${file.length})` }),
      file.length
        ? el('ul', { class: 'list', 'data-private': '' }, file.map((f) => el('li', { class: 'file-note' }, [el('span', { class: 'tag', text: KIND[f.kind] ?? f.kind }), el('span', { text: f.text })])))
        : el('p', { class: 'hint', text: 'Nothing in this building’s file yet. Let us know what you find, so the next visit is easier.' }),
    ]),
  ]);
}

function render({ pro, jobs }) {
  $('bar').replaceChildren(header('Pro view'));
  document.title = `${jobs.length ? `(${jobs.length}) ` : ''}My jobs · Serv`;
  const total = jobs.reduce((sum, j) => sum + (Number(j.priceUsd) || 0), 0);

  const parts = [
    el('div', { class: 'hero pro-head' }, [
      el('span', { class: 'pro-badge' }, [icon('wrench', 30)]),
      el('div', {}, [
        el('h1', { text: pro.name, style: 'font-size:28px' }),
        el('p', { class: 'row', style: 'align-items:center;margin-top:4px' }, [el('span', { class: 'tag trade', text: pro.trade }), document.createTextNode(pro.licensed || '')]),
      ]),
    ]),
    el('div', { class: 'facts' }, [
      el('div', { class: 'fact' }, [el('b', { text: String(jobs.length) }), el('span', { text: jobs.length === 1 ? 'approved job' : 'approved jobs' })]),
      el('div', { class: 'fact' }, [el('b', { text: money(total) }), el('span', { text: 'at set prices' })]),
      el('div', { class: 'fact' }, [el('b', { text: pro.nextOpening || '—', style: 'font-size:15px;font-family:var(--font);letter-spacing:0;line-height:1.3;padding-top:4px' }), el('span', { text: 'your next opening' })]),
    ]),
    el('h2', { class: 'section-title' }, [document.createTextNode('Your jobs'), jobs.length ? el('span', { class: 'count', text: String(jobs.length) }) : null]),
  ];

  if (jobs.length) parts.push(...jobs.map(jobCard));
  else parts.push(el('div', { class: 'card empty' }, [
    icon('clipboard', 40),
    el('strong', { text: 'No jobs just yet' }),
    document.createTextNode('When an owner approves a repair we matched to you, it lands here with the address, the price, and everything we know about the building.'),
  ]));

  $('page').replaceChildren(...parts);
}

// The page checks for newly approved jobs on its own: every 30 seconds while it is on screen, and when it comes back on screen.
let last = '';
async function refresh() {
  if (document.hidden) return;
  try {
    const data = await api(`/api/pro/${linkToken()}`);
    const now = JSON.stringify(data);
    if (now === last) return;
    const wasOpen = new Set([...document.querySelectorAll('article[id] details[open]')].map((d) => d.closest('article').id));
    const first = !last;
    last = now;
    render(data);
    wasOpen.forEach((id) => { const d = document.querySelector(`#${CSS.escape(id)} details`); if (d) d.open = true; });
    if (!first) announce('There’s an update to your jobs.');
  } catch { /* keep what is on screen; the next check tries again */ }
}

(async () => {
  try {
    const data = await api(`/api/pro/${linkToken()}`);
    last = JSON.stringify(data);
    render(data);
  } catch {
    $('bar').replaceChildren(header());
    return showBadLink();
  }
  setInterval(refresh, 30_000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
})();
