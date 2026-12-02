// Turns a checked triage into what Serv does next. No AI here: plain rules.

import { findPriceItem } from './pricelist.mjs';

// Below this, Serv asks instead of offering. A guess that sends the wrong pro costs a wasted visit.
export const MIN_CONFIDENCE = 0.6;

/** What an offer carries about the pro: enough for the owner to say yes, nothing private. */
const offerPro = (pro) => ({ id: pro.id, name: pro.name, nextOpening: pro.nextOpening, blocksAway: pro.blocksAway, licensed: pro.licensed });

export function propose(triage, bench) {
  if (triage.urgency === 'life_safety') {
    return { kind: 'emergency' };
  }
  const item = triage.priceItemId ? findPriceItem(triage.priceItemId) : null;
  if (!item || triage.confidence < MIN_CONFIDENCE || triage.questions.length > 0) {
    return { kind: 'needs_person' };
  }
  // Serv picks the pro: the nearest one on the bench for this trade.
  const pro = bench.filter((p) => p.trade === item.trade).sort((a, b) => a.blocksAway - b.blocksAway)[0];
  if (!pro) return { kind: 'needs_person' };
  return {
    kind: 'offer',
    item: { id: item.id, label: item.label, priceUsd: item.priceUsd },
    pro: offerPro(pro),
  };
}

/**
 * A person at Serv sends a pro: turns a report our team is handling into an offer for the owner, or swaps the
 * pro (or the repair) on an offer the owner hasn't answered. The owner still says yes or no.
 * input: { itemId } for a line on the price list, or { custom: { label, priceUsd } } for anything else,
 * plus { proId } from the bench and an optional { summary } the owner reads as the card's headline.
 * Throws an Error with a message a person can act on.
 */
export function staffOffer(request, bench, input = {}, now = new Date()) {
  if (request.proposal.kind === 'emergency') throw new Error('Emergencies never get a price. Once everyone is safe, ask the tenant to send a new report for the repair.');
  if (request.decision) throw new Error('The owner already answered this one, so it can’t be changed.');
  const pro = bench.find((p) => p.id === input.proId);
  if (!pro) throw new Error('Pick a pro from the bench.');

  let item;
  if (input.itemId && input.itemId !== 'custom') {
    const listed = findPriceItem(input.itemId);
    if (!listed) throw new Error('Pick a repair from the price list, or choose “Something else” and set a price.');
    item = { id: listed.id, label: listed.label, priceUsd: listed.priceUsd };
  } else {
    const c = input.custom ?? {};
    const label = typeof c.label === 'string' ? c.label.trim().replace(/\s+/g, ' ').slice(0, 120) : '';
    if (label.length < 3) throw new Error('Describe the repair in a few words. The owner and the pro will read it.');
    const price = Number(c.priceUsd);
    if (!Number.isInteger(price) || price < 25 || price > 5000) throw new Error('Set a price in whole dollars, between $25 and $5,000.');
    item = { id: 'custom', label, priceUsd: price };
  }
  const summary = typeof input.summary === 'string' ? input.summary.trim().replace(/\s+/g, ' ').slice(0, 160) : '';
  const was = request.proposal.kind === 'offer' ? { item: request.proposal.item, pro: request.proposal.pro } : { kind: request.proposal.kind };
  request.proposal = { kind: 'offer', item, pro: offerPro(pro), by: 'staff', at: now.toISOString(), ...(summary && { summary }) };
  (request.proposalHistory ??= []).push({ at: now.toISOString(), was });
  return request;
}

export const DECISIONS = ['approve', 'pick_myself', 'decline'];

/** Records the owner's answer. Approving adds the job to the building file. */
export function decide(request, decision, building, now = new Date()) {
  if (request.proposal.kind !== 'offer') throw new Error('There’s nothing to decide on this one.');
  if (request.decision) throw new Error('You’ve already answered this one.');
  request.decision = { choice: decision, at: now.toISOString() };
  if (decision === 'approve') {
    const { item, pro } = request.proposal;
    building.file.push({
      id: `job-${request.id}`,
      kind: 'job',
      text: `${now.toISOString().slice(0, 10)}: ${item.label} in ${request.unit}. Sent ${pro.name} at $${item.priceUsd}. Tenant said: "${request.message.slice(0, 140)}"`,
    });
  }
  return request;
}
