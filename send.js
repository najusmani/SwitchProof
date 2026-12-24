'use strict';

// Send one: fill in a sentence and read the reply, or do it at a drawn cash machine or card terminal. All three send the
// same real messages, through runOne() in console.js. This file loads before console.js: what it takes from there is only
// used once the page runs.

// ---------- Sending one, and keeping what came back ----------
const SENT_MAX = 40;
const SENT = store.get('sent', []).filter(s => s && isToday(s.at));   // what went out from here today, newest first
const sentLog = () => SENT;
const sentKeep = () => { SENT.length = Math.min(SENT.length, SENT_MAX); store.set('sent', SENT); };

const unitOf = (ccy) => CCY_ALPHA[resolveCcy(ccy)] || ccy || '';
const sumOf = (v, ccy) => `${fmtAmt(v, ccy)} ${unitOf(ccy)}`;
const small = (w) => w.charAt(0).toLowerCase() + w.slice(1);
const plainNumber = (v) => String(v == null ? '' : v).replace(/[,\s]/g, '');
const titleOf = (x) => typeShort(x.type) + (MONEY(typeById(x.type)) && x.amount ? ' ' + sumOf(x.amount, x.ccy) : '');

/** The message and its answer, field by field, as the agent prints them on its report; PIN blocks and tracks stay out. */
async function messageOf(job) {
  const res = await apiFetch('/api/report?id=' + encodeURIComponent(job));
  if (!res.ok) return [];
  const page = new DOMParser().parseFromString(await res.text(), 'text/html');
  return [...page.querySelectorAll('.case .fields')].slice(0, 2).map(table => {
    const out = {};
    for (const tr of table.rows) {
      const th = tr.querySelector('th'), n = th && th.firstChild ? th.firstChild.textContent.replace(/^F/, '') : '';
      if (n) out[n] = ['35', '36', '45', '52'].includes(n) ? '••••••' : tr.querySelector('td').textContent;
    }
    return out;
  });
}

/**
 * Sends one transaction and keeps it. x: { type, amount, ccy, from, to, source, pan }, and for SwitchProof 1.6 and newer
 * { pin, entryMode }. Throws when nothing could be sent at all.
 */
async function sendIt(x) {
  const t = activeTarget(), money = MONEY(typeById(x.type)), extra = {};
  for (const k of ['source', 'pan']) if (x[k]) extra[k] = x[k];
  if (agentAtLeast('1.6.0')) for (const k of ['pin', 'entryMode']) if (x[k] != null) extra[k] = x[k];
  const r = await runOne({ type: x.type, from: x.from, to: x.to, amount: money ? x.amount : '', currency: x.ccy, ...extra });
  const bal = (r.balances || []).find(b => /avail/i.test(b.label)) || (r.balances || [])[0];
  const s = {
    at: Date.now(), target: t.id, type: x.type, amount: money ? x.amount : '', ccy: x.ccy, from: x.from || '', to: x.to || '', source: x.source || '', pan: x.pan || '',
    rrn: r.rrn || '', ms: r.latencyMs, mti: r.mti || '', code: r.responseCode || '', ok: !!r.ok, error: r.error || '', why: r.errorText || '', part: r.approvedAmount || '',
    bal: bal ? { amount: bal.amount, currency: bal.currency } : null,
  };
  try { [s.sent, s.back] = await messageOf(r.jobId); } catch (e) { /* the answer counts; its fields are extra */ }
  s.auth = ((s.back || {})[38] || '').trim();
  s.title = titleOf(s);
  await loadAuthorizations();   // so the words know whether it can be reversed
  s.head = wordsOf(s).head;
  SENT.unshift(s);
  sentKeep();
  return s;
}

const PART_CODES = new Set(['10', '002']);
/** Approved, but not for the whole amount. */
const partOnly = (s) => PART_CODES.has(s.code) && MONEY(typeById(s.type)) && !(Number(s.part) >= Number(s.amount));
/** Its row among the open transactions: there while it can be reversed (or settled) from here. */
const openRow = (s) => (s.rrn && !s.undone ? authRows.find(r => r.rrn === s.rrn) : null) || null;
/** What became of it after the answer: a part reversal leaves something. */
const undoneWord = (s) => (s.undone.what === 'settle' ? 'Settled' : s.undone.kept ? `Reversed all but ${sumOf(s.undone.kept, s.ccy)}` : 'Reversed');
/** Nothing reached the switch. */
const neverLeft = (s) => !s.code && !s.mti && (/^(No connection|Not sent)$/.test(s.error) || /^(Cannot connect|TLS )/.test(s.why));

/** How it ended: a mark, a headline, a line under it, and a short form for a list. */
function wordsOf(s) {
  const id = s.type, money = MONEY(typeById(id)), join = (...x) => x.filter(Boolean).join(' '), stop = (w) => (w ? w.replace(/\.?$/, '.') : '');
  const holds = s.bal ? `The account ${money && s.ok ? 'now holds' : 'holds'} ${sumOf(s.bal.amount, s.bal.currency)}.` : '';
  const doubt = !money ? '' : openRow(s) ? 'It may still have gone through. Reverse it to be sure.' : s.undone ? '' : 'It may still have gone through. Look it up at the switch.';
  if (s.error === 'Wrong reply') return { kind: 'warn', head: 'It answered something else', text: join(stop(s.why), doubt), list: 'The answer did not match' };
  if (partOnly(s)) return { kind: 'warn', head: s.part ? `Approved for ${sumOf(s.part, s.ccy)}` : 'Approved for part of it', text: join(`${sumOf(s.amount, s.ccy)} was asked.`, s.auth && `Approval code ${s.auth}.`, holds), list: 'Part approved' };
  if (s.ok || PART_CODES.has(s.code)) {
    const word = id === 'SIGNON' ? 'Signed on' : id === 'SIGNOFF' ? 'Signed off' : 'Approved';
    return { kind: 'ok', head: `${word} in ${fmtDur(s.ms)}`, text: join(s.auth && `Approval code ${s.auth}.`, holds), list: word };
  }
  if (s.code) return { kind: 'bad', head: 'Declined: ' + small(codeWord(s.code)), text: join(/^Code /.test(codeWord(s.code)) ? '' : `Code ${s.code}.`, holds, money && 'No money moved.'), list: 'Declined, ' + small(codeWord(s.code)) };
  if (s.mti) return { kind: 'warn', head: 'It answered without a code', text: join('Field 39 is missing.', doubt), list: 'No answer code' };
  if (neverLeft(s)) return { kind: 'bad', head: s.error === 'Not sent' ? 'It could not be sent' : 'The switch could not be reached', text: s.error === 'Not sent' ? stop(s.why) : 'Nothing was sent.', list: 'Not sent', check: true };
  if (s.error === 'Dropped' || /closed|reset|dropped|cut the/.test(s.why)) return { kind: 'warn', head: 'The switch hung up', text: join('No answer came.', doubt), list: 'The switch hung up', check: true };
  if (s.error === 'Unreadable reply') return { kind: 'warn', head: 'Its answer could not be read', text: join('Is the message format right?', doubt), list: 'Unreadable answer', check: true };
  const secs = Math.round((s.ms || 0) / 1000);
  return { kind: 'warn', head: 'No answer' + (secs ? ` in ${plural(secs, 'second')}` : ''), text: doubt || 'The switch took the message and said nothing.', list: 'No answer' };
}

/** The line for those who read messages: "0200 to 0210, F39 00, RRN 635709482915". */
const techOf = (s) => [[(s.sent || {}).MTI, s.mti || (s.back || {}).MTI].filter(Boolean).join(' to ') || typeCode(typeById(s.type), activeTarget()).replace(' · ', ' '),
  s.code ? 'F39 ' + s.code : '', s.rrn ? 'RRN ' + s.rrn : '', !s.code && s.why ? s.why : ''].filter(Boolean).join(', ');

/** Keeps steps as a new test case, with roles instead of account numbers where this switch has them. Gives its id. */
async function saveCase(name, steps, description) {
  const roles = Object.entries((activeTarget() || {}).accounts || {}), role = (a) => { const r = roles.find(([, v]) => v && v === a); return r ? '@' + r[0] : a; };
  const own = switchCcy();
  const clean = steps.map(s => {
    const o = { action: s.action, expect: s.expect };
    for (const k of ['from', 'to']) if (s[k]) o[k] = role(s[k]);
    for (const k of ['amount', 'source', 'pan', 'settleAmount']) if (s[k]) o[k] = s[k];
    if (s.ccy && s.amount && s.ccy !== own) o.currency = s.ccy;
    return o;
  });
  const d = await uatApi('/api/uat/cases', { case: { id: null, name, description: description || '', steps: clean } });
  uatCases = d.cases;
  casesLoaded = true;
  renderCases();
  return d.saved.id;
}
const stepOf = (s) => ({ action: s.type, from: s.from, to: s.to, amount: s.amount, ccy: s.ccy, source: s.source, pan: s.pan, expect: s.code || okCode() });

// ---------- Send one: the sentence ----------
const FIRST_TYPES = ['WITHDRAWAL', 'PURCHASE', 'BALANCE_INQUIRY', 'TRANSFER', 'CASH_DEPOSIT', 'REFUND'];
const sd = { type: 'WITHDRAWAL', amount: '', ccy: '', from: '', to: '', card: '', pan: '', more: false };
let sdOf = null;        // the switch the sentence is filled in for
let sdShown = null;     // what the reply area shows: one of today's, or { failed } when nothing could be sent
let sdBusy = false;
if (TYPES.some(t => t.id === store.get('sendType', ''))) sd.type = store.get('sendType', '');

/** Fills the sentence in for the active switch, with what was used on it last. */
function sdReady() {
  const t = activeTarget();
  if (!t) return;
  if (sdOf !== t.id) {
    const last = store.get('send.' + t.id, {});
    sdOf = t.id;
    Object.assign(sd, { ccy: last.ccy || switchCcy(), from: last.from || '', to: last.to || '', card: '', pan: '' });
    sd.amount = last.amount || sdSample(sd.ccy);
    sdShown = null;
  }
  if (!sd.from) sd.from = targetSetting(t, 'account') || '';
}
const sdRemember = () => { store.set('send.' + sdOf, { ccy: sd.ccy, from: sd.from.trim(), to: sd.to.trim(), amount: sd.amount }); store.set('sendType', sd.type); };
const sdSample = (ccy) => ({ 0: '1000', 3: '1.250' }[ccyDecimals(ccy)] || '10.00');

/** The cards that can be sent: the switch's own, and those of its sources. */
function cardsOf(t) {
  const own = String(targetSetting(t, 'pan') || '');
  return [{ id: '', name: 'card', pan: own }].concat(srcList(t).map(s => ({ id: 'src:' + s.id, name: s.name, pan: String(s.pan || own), source: s.id, ccy: s.currency || '', needs: srcNeeds(s) })));
}
const cardLabel = (c) => `${c.name} ••${c.pan.slice(-4)}`;
const cardOptions = (list, now) => list.map(c => `<option value="${escapeHtml(c.id)}"${c.id === now ? ' selected' : ''}${c.needs && c.needs.length ? ` disabled title="Needs ${escapeHtml(c.needs.join(', '))}"` : ''}>${escapeHtml(cardLabel(c))}</option>`).join('');

/** What is wrong with the sentence, and the box it is about; null when it can go. */
function sdProblem(asked) {
  const t = typeById(sd.type), unit = unitOf(sd.ccy), d = ccyDecimals(sd.ccy);
  if (MONEY(t)) {
    const a = plainNumber(sd.amount);
    if (!/^\d*\.?\d+$/.test(a) || !(Number(a) > 0)) return { at: 'sdAmount', text: `Enter an amount, such as ${sdSample(sd.ccy)}.` };
    if (amountProblem(a, sd.ccy)) return { at: 'sdAmount', text: d ? `${unit} takes ${d === 3 ? 'three' : 'two'} decimals at most.` : `${unit} has no decimals.` };
    const old = oldDecimals([sd.ccy]);
    if (old) return { at: 'sdCcy', text: old };
  }
  if (!asked) return null;
  if (t.cols.includes('from') && !sd.from.trim()) return { at: 'sdAcc', text: 'Which account?' };
  if (t.cols.includes('to') && !sd.to.trim()) return { at: 'sdTo', text: 'To which account?' };
  if (sd.card === 'own' && !/^\d{8,19}$/.test(plainNumber(sd.pan))) return { at: 'sdPan', text: 'Enter a card number.' };
  return null;
}

/** The fields a type sends, for its little picture: those of its last message here, or the agent's layouts (IsoRequestBuilder). */
function fieldsOf(t) {
  const target = activeTarget(), seen = SENT.find(s => s.type === t.id && target && s.target === target.id && s.sent && s.sent.MTI);
  if (seen) return Object.keys(seen.sent).map(Number).filter(n => n > 1);
  const old = versionDigit(profileOf(target).version) === '0', fwd = target && targetSetting(target, 'forwardingInstitution') ? [33] : [];
  if (t.cls === '800') return old ? [7, 11, 70] : [7, 11, 12, 24];
  const base = t.custom ? typeById(t.base) : t, credit = ['REFUND', 'CASH_DEPOSIT'].includes(base.id), two = base.cols.includes('to'), asks = !MONEY(base);
  const own = t.custom ? Object.keys((ty.types.find(d => d.id === t.id) || {}).fields || {}).map(Number) : [];
  if (!old) return [2, 3, 4, 7, 11, 12, 24, 32, 37, 41, 49, 102, ...fwd, ...(two || credit ? [103] : []), ...own];
  return [2, 3, 4, 7, 11, 12, 13, 15, 17, 32, 37, 41, 49, 102, ...fwd, ...own,
    ...(asks || two ? [5, 28, 29, 30, 31] : []), ...(two || credit ? [103] : []), ...(['100', '220'].includes(base.cls) ? [5, 50] : []), ...(asks || base.id === 'TRANSFER' ? [] : [123])];
}
const bitPath = (list) => list.map(n => `M${((n - 1) % 16) * 3} ${Math.floor((n - 1) / 16) * 3}h2v2h-2z`).join('');
const ALL_BITS = bitPath(Array.from({ length: 128 }, (_, i) => i + 1));

function sdTypesDraw() {
  const own = TYPES.filter(t => t.custom && !t.global).map(t => t.id), first = FIRST_TYPES.concat(own), rest = TYPES.map(t => t.id).filter(id => !first.includes(id));
  const shown = first.concat(sd.more ? rest : rest.filter(id => id === sd.type)), t = activeTarget(), hidden = rest.length - (rest.includes(sd.type) ? 1 : 0);
  const focus = document.activeElement && document.activeElement.closest('#sdTypes') ? document.activeElement.dataset : null;
  $('sdTypes').innerHTML = shown.map(id => {
    const x = typeById(id), bits = fieldsOf(x);
    return `<button type="button" class="ty" data-type="${escapeHtml(id)}" aria-pressed="${id === sd.type}"><svg class="plain-only" viewBox="0 0 24 24" aria-hidden="true">${ICONS[x.icon] || ICONS.card}</svg>`
      + `<svg class="bits tech" viewBox="0 0 47 23" aria-hidden="true"><path class="off" d="${ALL_BITS}"/><path class="on" d="${bitPath(bits.some(n => n > 64) ? [1].concat(bits) : bits)}"/></svg>`
      + `<span>${escapeHtml(typeShort(id))}</span><small class="tech">${escapeHtml(typeCode(x, t).replace(' · ', ' '))}</small></button>`;
  }).join('') + (rest.length ? `<button type="button" class="ty-more" data-more aria-expanded="${sd.more}">${sd.more ? 'Fewer' : `${hidden} more`}</button>` : '');
  if (focus) { const el = $('sdTypes').querySelector(focus.type ? `[data-type="${CSS.escape(focus.type)}"]` : '[data-more]'); if (el) el.focus(); }
}

const wide = (v, least) => `style="width:${Math.max(least, String(v || '').length + 1.5)}ch"`;
function ccyOptions(now) {
  const own = switchCcy(), top = [...new Set([own, now, ...srcList(activeTarget()).map(s => s.currency).filter(Boolean)])].filter(Boolean);
  const one = (n) => `<option value="${n}"${n === now ? ' selected' : ''}>${escapeHtml(CCY_ALPHA[n] || n)}</option>`;
  return top.map(one).join('') + '<hr>' + Object.keys(CCY).sort().filter(a => CCY_ALPHA[CCY[a]] === a && !top.includes(CCY[a])).map(a => one(CCY[a])).join('');
}
function sdSayDraw() {
  const t = activeTarget(), type = typeById(sd.type), [verb, before, second] = sayOf(sd.type), account = type.cols.includes('from'), money = MONEY(type);
  $('sdSay').innerHTML = (money ? `<span class="say-part"><span>${escapeHtml(verb)}</span><input type="text" class="say-in" id="sdAmount" aria-label="Amount" inputmode="decimal" autocomplete="off" value="${escapeHtml(sd.amount)}" ${wide(sd.amount, 6)}><select id="sdCcy" aria-label="Currency">${ccyOptions(sd.ccy)}</select></span>` : '')
    + (account ? `<span class="say-part"><span>${money ? '' : escapeHtml(verb) + ' '}${escapeHtml(before)} account</span><input type="text" class="say-in" id="sdAcc" aria-label="Account" inputmode="numeric" autocomplete="off" spellcheck="false" list="accList" value="${escapeHtml(sd.from)}" ${wide(sd.from, 14)}></span>` : `<span class="say-part"><span>${money ? '' : escapeHtml(verb) + ' '}${t ? (sd.type === 'SIGNOFF' ? 'from ' : 'to ') + escapeHtml(t.name) : ''}</span></span>`)
    + (type.cols.includes('to') ? `<span class="say-part"><span>${escapeHtml(second || 'to')}</span><input type="text" class="say-in" id="sdTo" aria-label="To account" inputmode="numeric" autocomplete="off" spellcheck="false" list="accList" value="${escapeHtml(sd.to)}" ${wide(sd.to, 14)}></span>` : '')
    + (account && t ? `<span class="say-part"><span>with</span><select id="sdCard" aria-label="Card">${cardOptions(cardsOf(t), sd.card)}<option value="own"${sd.card === 'own' ? ' selected' : ''}>another card…</option></select>${sd.card === 'own' ? `<input type="text" class="say-in" id="sdPan" aria-label="Card number" inputmode="numeric" autocomplete="off" spellcheck="false" value="${escapeHtml(sd.pan)}" ${wide(sd.pan, 17)}>` : ''}</span>` : '');
}
function sdProblemDraw(p) {
  $('sdProblem').hidden = !p;
  $('sdProblem').textContent = p ? p.text : '';
  $('sdSay').querySelectorAll('input, select').forEach(el => { if (p && el.id === p.at) el.setAttribute('aria-invalid', 'true'); else el.removeAttribute('aria-invalid'); });
}

function sdDraw(all) {
  sdReady();
  sdTypesDraw();
  if (all || !$('sdSay').contains(document.activeElement)) sdSayDraw();
  sdProblemDraw(sdProblem(false));
  $('sdSend').disabled = sdBusy || !activeTarget();
  $('sdSend').textContent = sdBusy ? 'Sending' : 'Send';
  sdReplyDraw();
  sdLogDraw();
}

// ---------- The reply ----------
const FIELD_WORDS = {
  1: 'Second bitmap', 2: 'Card', 3: 'Processing code', 4: 'Amount', 5: 'Settlement amount', 6: 'Billing amount', 7: 'Sent at', 9: 'Settlement rate', 10: 'Billing rate', 11: 'Trace number', 12: 'Local time', 13: 'Local date',
  14: 'Card expiry', 15: 'Settlement date', 17: 'Capture date', 18: 'Kind of merchant', 22: 'How the card was read', 24: 'Function code', 25: 'Condition', 28: 'Fee', 29: 'Settlement fee', 30: 'Processing fee', 31: 'Settlement processing fee',
  32: 'Acquirer', 33: 'Forwarder', 35: 'Track 2', 37: 'RRN', 38: 'Approval code', 39: 'Response code', 41: 'Terminal', 42: 'Merchant', 43: 'Merchant name', 48: 'Extra data', 49: 'Currency', 50: 'Settlement currency',
  51: 'Billing currency', 52: 'PIN block', 54: 'Balance', 55: 'Chip data', 56: 'Original message', 64: 'MAC', 70: 'Network code', 90: 'Original message', 95: 'Amount paid out', 102: 'Account', 103: 'To account', 123: 'Text', 125: 'Network data', 126: 'Private data', 127: 'Statement', 128: 'MAC',
};
/** The two messages on one map: a square for each field, and a table of what went out and what came back. */
function mapHtml(s, kind) {
  const sent = s.sent || {}, back = s.back || {}, nums = [...new Set([...Object.keys(sent), ...Object.keys(back)])].map(Number).filter(n => n > 1).sort((a, b) => a - b);
  if (!nums.length) return '';
  const second = nums.some(n => n > 64), where = (n) => (n === 1 ? (second ? 'both' : '') : sent[n] != null ? (back[n] != null ? 'both' : 'sent-only') : back[n] != null ? 'back' : '');
  const added = nums.filter(n => where(n) === 'back'), name = (n) => FIELD_WORDS[n] || 'Field ' + n;
  return `<div class="msg tech"${kind === 'ok' ? '' : ` style="--msg:var(--${kind})"`}><h3 class="h3">Message map</h3>
    <div class="over"><div class="msg-map" role="img" aria-label="Fields sent: ${nums.filter(n => sent[n] != null).join(', ')}. Added by the switch: ${added.join(', ') || 'none'}.">${Array.from({ length: second ? 128 : 64 }, (_, i) => { const w = where(i + 1); return `<span class="${w}"${w ? ` title="${i + 1} ${escapeHtml(name(i + 1))}"` : ''}>${w ? i + 1 : ''}</span>`; }).join('')}</div></div>
    <div class="msg-key"><span><i class="both"></i>Sent and returned</span><span><i></i>Sent only</span><span><i class="back"></i>Added by the switch</span></div>
    <div class="over" tabindex="0" role="region" aria-label="Fields of the message"><table class="tb box"><thead><tr><th scope="col">Field</th><th scope="col">Name</th><th scope="col">Sent</th><th scope="col">Returned</th></tr></thead><tbody>
      ${nums.map(n => `<tr><td>${n}</td><th scope="row">${escapeHtml(name(n))}</th><td>${escapeHtml(sent[n] == null ? '' : sent[n])}</td><td${where(n) === 'back' ? ' class="chg-t"' : ''}>${escapeHtml(back[n] == null ? '' : back[n])}</td></tr>`).join('')}</tbody></table></div></div>`;
}

const saidLine = (kind, html) => `<p class="said">${mk(kind)}<span>${html}</span></p>`;
const savedLine = (id, words) => saidLine('ok', `Saved as <span class="mono">${escapeHtml(id)}</span>${words}. <a href="#cases/${encodeURIComponent(id)}">Open it</a>`);
const manyOf = () => { const most = (license.limits || {}).count || 0; return most && most < 1000 ? most : 1000; };

let sdHtml = '';
function sdReplyDraw() {
  const s = sdShown;
  let html = '';
  if (sdBusy) html = '<p class="sd-wait">Waiting for the switch</p>';
  else if (s) {
    const w = s.failed ? { kind: 'bad', head: 'It was not sent', text: s.failed } : wordsOf(s), row = s.failed ? null : openRow(s);
    const act = (what, words, cls) => `<button type="button" class="b${cls || ''}" data-act="${what}"${s.busy ? ' disabled' : ''}>${words}</button>`;
    html = `<div class="verdict"><span class="verdict-dot ${w.kind}" aria-hidden="true"><svg viewBox="0 0 16 16"><path d="${MARKS[w.kind]}"/></svg></span>
        <div><h2>${escapeHtml(w.head)}</h2>${w.text ? `<p>${escapeHtml(w.text)}</p>` : ''}${s.failed ? '' : `<p class="tech mono">${escapeHtml(techOf(s))}</p>`}</div></div>`
      + (s.failed ? '' : `<div class="acts">${row ? act('reverse', s.busy === 'reverse' ? 'Reversing' : 'Reverse it') : ''}${row && row.canComplete ? act('settle', s.busy === 'settle' ? 'Settling' : 'Settle it') : ''}${w.check ? act('check', 'Check the connection') : ''}${s.saved || neverLeft(s) ? '' : act('save', 'Save as a test case')}${typeById(s.type).cls === '800' || neverLeft(s) ? '' : act('many', `Send ${num(manyOf())} of these`)}</div>`)
      + (s.undone ? saidLine('ok', `${escapeHtml(undoneWord(s))} in ${escapeHtml(fmtDur(s.undone.ms))}. ${s.undone.what === 'settle' ? 'The switch took the money for good.' : s.undone.kept ? 'The switch took the rest back.' : 'The switch took it back.'}`) : '')
      + (s.problem ? saidLine('bad', escapeHtml(s.problem)) : '')
      + (s.saved ? savedLine(s.saved, `. It expects ${s.ok ? 'an approval' : 'code ' + escapeHtml(s.code || okCode())}`) : '')
      + (s.failed ? '' : mapHtml(s, w.kind));
  }
  if (html === sdHtml) return;   // drawn again only when something changed, so it is read out once
  sdHtml = html;
  $('sdReply').innerHTML = html;
}

function sdLogDraw() {
  const list = SENT.filter(s => isToday(s.at)).slice(0, 12), here = (activeTarget() || {}).id;
  $('sdLog').innerHTML = list.map(s => {
    const w = wordsOf(s), t = s.target !== here && (targetsState.targets.find(x => x.id === s.target) || { name: 'another switch' });
    return `<button type="button" data-i="${SENT.indexOf(s)}">${mk(s.undone ? 'ok' : w.kind)}<span><b>${escapeHtml(s.title)}</b><small>${escapeHtml((s.undone ? undoneWord(s) : w.list) + (t ? ', ' + t.name : ''))}</small></span><time>${timeOf(s.at)}</time></button>`;
  }).join('') || '<p class="quiet">Nothing yet</p>';
}

/** Shows one of today's again, with the sentence that sent it. */
function sdShow(s) {
  const t = activeTarget();
  if (t && s.target === t.id) sdFill({ ...s, currency: s.ccy });
  sdShown = s;
  sdDraw(true);
  $('sdReply').scrollIntoView({ block: 'nearest' });
}

/** Fills the sentence in from elsewhere: a step of a test case, or one of today's. */
function sdFill(x) {
  const t = activeTarget();
  sdReady();
  if (TYPES.some(k => k.id === x.type)) sd.type = x.type;
  sd.ccy = resolveCcy(x.currency) || switchCcy();   // none given is the switch's own
  if (x.amount) sd.amount = String(x.amount);
  if (x.from) sd.from = x.from;
  if (x.to) sd.to = x.to;
  sd.card = x.source && srcList(t).some(s => s.id === x.source) ? 'src:' + x.source : x.pan && x.pan !== targetSetting(t, 'pan') ? 'own' : '';
  sd.pan = sd.card === 'own' ? x.pan : '';
  sdShown = null;
  sdDraw(true);
}

async function sdSendNow() {
  const t = activeTarget(), p = sdProblem(true);
  if (!t || sdBusy) return;
  if (p) { sdProblemDraw(p); const el = $(p.at); if (el) { el.focus(); if (el.select) el.select(); } return; }
  const type = typeById(sd.type), card = cardsOf(t).find(c => c.id === sd.card), account = type.cols.includes('from');
  const x = {
    type: sd.type, amount: MONEY(type) ? amountIn(plainNumber(sd.amount), sd.ccy) : '', ccy: sd.ccy, from: account ? sd.from.trim() : '', to: type.cols.includes('to') ? sd.to.trim() : '',
    source: account && card ? card.source || '' : '', pan: account && sd.card === 'own' ? plainNumber(sd.pan) : '',
  };
  if (!await confirmLive(titleOf(x), t)) return;
  sdRemember();
  if (x.from && !targetSetting(t, 'account')) secSet('account', x.from);   // the first account used is the switch's test account
  sdBusy = true;
  sdDraw();
  try { sdShown = await sendIt(x); }
  catch (e) { sdShown = { failed: String(e.message || e) }; }
  sdBusy = false;
  sdDraw();
}

async function sdFollow(s, what) {
  if (!await confirmLive(`${what === 'settle' ? 'Settle' : 'Reverse'} ${small(s.title)}`, liveOf(authRows.filter(a => a.rrn === s.rrn)))) return;
  s.busy = what; s.problem = '';
  sdReplyDraw();
  const r = await otSend(what === 'settle' ? '/api/complete' : '/api/reverse', s.rrn, what === 'settle' ? { amount: s.part || s.amount } : {});
  delete s.busy;
  if (r.ok) s.undone = { what, ms: r.ms }; else s.problem = `The switch did not ${what === 'settle' ? 'settle it' : 'take it back'}: ${r.why}.`;
  sentKeep();
  await loadAuthorizations();
  sdReplyDraw();
  sdLogDraw();
}

/** Takes this transaction to the load test: its type, account and amount. */
function sdMany(s) {
  const t = activeTarget();
  mix = [{ type: s.type, weight: 100, then: 'NONE', source: s.source || undefined }];
  ldSet.goal = 'quick';
  ldSet.file = false;
  ldOwn({ count: manyOf() });
  if (t) { store.set('ldFrom.' + t.id, s.from); store.set('ldTo.' + t.id, s.to); store.set('ldCcy.' + t.id, s.ccy && s.ccy !== switchCcy() ? s.ccy : null); ldAccountsOf = null; }
  if (s.amount) { $('amount').value = s.amount; $('amount').dispatchEvent(new Event('input')); }
  mixChanged();
  showView('load');
}

$('sdTypes').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if ('more' in b.dataset) { sd.more = !sd.more; sdTypesDraw(); return; }
  sd.type = b.dataset.type;
  sdShown = null;
  sdDraw(true);
});
$('sdSay').addEventListener('input', (e) => {
  const key = { sdAmount: 'amount', sdAcc: 'from', sdTo: 'to', sdPan: 'pan' }[e.target.id];
  if (!key) return;
  sd[key] = e.target.value;
  e.target.style.width = Math.max(key === 'amount' ? 6 : key === 'pan' ? 17 : 14, e.target.value.length + 1.5) + 'ch';
  sdProblemDraw(sdProblem(false));
});
$('sdSay').addEventListener('change', (e) => {
  const el = e.target;
  if (el.id === 'sdCcy') sd.ccy = el.value;
  else if (el.id === 'sdCard') { sd.card = el.value; const c = cardsOf(activeTarget()).find(k => k.id === sd.card); if (c && c.ccy) sd.ccy = c.ccy; }
  else if (el.id !== 'sdAmount') { sdRemember(); return; }
  if (!sdProblem(false) && sd.amount) sd.amount = amountIn(plainNumber(sd.amount), sd.ccy);
  sdRemember();
  if (el.id === 'sdAmount') { el.value = sd.amount; return; }
  sdSayDraw();
  sdProblemDraw(sdProblem(false));
  const next = $(sd.card === 'own' && el.id === 'sdCard' ? 'sdPan' : el.id);
  if (next) next.focus();
});
$('sdForm').addEventListener('submit', (e) => { e.preventDefault(); sdSendNow(); });
$('sdReply').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-act]'), s = sdShown;
  if (!b || !s || b.disabled) return;
  const what = b.dataset.act;
  if (what === 'reverse' || what === 'settle') sdFollow(s, what);
  else if (what === 'check') { showView('switch'); swRun(); }
  else if (what === 'many') sdMany(s);
  else if (what === 'save') {
    b.disabled = true;
    try { s.saved = await saveCase(s.title + (s.ok ? '' : ', ' + small(codeWord(s.code || 'NO_RESPONSE'))), [stepOf(s)]); }
    catch (err) { toast(err.message, 'bad'); }
    sentKeep();
    sdHtml = '';
    sdReplyDraw();
  }
});
$('sdLog').addEventListener('click', (e) => { const b = e.target.closest('[data-i]'); if (b) sdShow(SENT[+b.dataset.i]); });

// ---------- A drawn machine: what the cash machine and the card terminal share ----------
/** The banknote a cash machine gives most, by currency; 20 where it isn't listed. */
const NOTES = {
  AED: 100, BDT: 500, BHD: 10, CLP: 10000, CNY: 100, COP: 50000, CZK: 1000, DKK: 200, EGP: 200, GEL: 50, GHS: 50, HKD: 500, HUF: 10000, IDR: 100000, INR: 500, IQD: 25000, IRR: 100000, JOD: 20, JPY: 10000,
  KES: 1000, KRW: 50000, KWD: 10, KZT: 5000, LBP: 100000, LKR: 5000, MAD: 200, MUR: 500, MXN: 200, MYR: 50, NGN: 1000, NOK: 200, NPR: 1000, OMR: 20, PHP: 1000, PKR: 1000, PLN: 100, QAR: 100, RUB: 1000, SAR: 100, SEK: 200,
  THB: 1000, TRY: 200, TWD: 1000, TZS: 10000, UAH: 500, UGX: 50000, UZS: 100000, VND: 500000, XAF: 10000, XOF: 10000, YER: 1000, ZAR: 200, ZMW: 100,
};
const noteOf = (ccy) => NOTES[unitOf(ccy)] || (ccyDecimals(ccy) ? 20 : 1000);
const pinSet = () => !!$('pin').value.trim() && !$('secPinHave').hidden;   // the agent sends a PIN only with a test PIN and its key
const clockOf = (at) => new Date(at).toLocaleTimeString('en-GB');
const MACHINE_KEYS = { Backspace: 'Clear', Escape: 'Cancel', Enter: 'Enter' };

class Machine {
  constructor(box) {
    Object.assign(this, { box, of: null, turn: 0, card: '', fault: 'none', log: [], sum: null, saved: '', saving: false, allowed: false, used: false, seen: {} });
    box.addEventListener('click', (e) => {
      const b = e.target.closest('[data-do]');
      if (!b || b.disabled) return;
      this.used = true;
      this.act(b.dataset.do, b.dataset.v);
    });
    box.addEventListener('change', (e) => {
      const k = e.target.dataset.set;
      if (k === 'card') { this.card = e.target.value; this.reset(); this.draw(); }
      else if (k === 'fault') { this.fault = e.target.value; this.drawSay(); this.find('[data-set="fault"]').focus(); }
    });
    box.addEventListener('input', (e) => {
      if (e.target.dataset.set !== 'account') return;
      sd.from = e.target.value;
      e.target.style.width = Math.max(14, e.target.value.length + 1.5) + 'ch';
      sdRemember();
    });
    box.addEventListener('keydown', (e) => {
      if (!e.target.closest('.dv') || e.ctrlKey || e.metaKey || e.altKey) return;
      const k = /^[0-9]$/.test(e.key) ? e.key : MACHINE_KEYS[e.key];
      if (!k || (k === 'Enter' && e.target.tagName === 'BUTTON')) return;
      e.preventDefault();
      this.used = true;
      this.press(k);
    });
  }
  find(sel) { return this.box.querySelector(sel); }
  /** Puts html where it belongs, and only when it changed: what slides out does so once. */
  put(sel, html) { if (this.seen[sel] === html) return; this.seen[sel] = html; this.find(sel).innerHTML = html; }
  get ccy() { const c = this.cards().find(k => k.id === this.card); return (c && c.ccy) || switchCcy(); }
  cards() { const t = activeTarget(); return t ? cardsOf(t) : []; }
  cardNow() { return this.cards().find(c => c.id === this.card) || this.cards()[0] || { pan: '', name: '' }; }
  terminal() { const s = srcList(activeTarget()).find(x => x.id === this.cardNow().source); return (s && s.terminal) || $('terminalId').value.trim() || this.name; }

  open() {
    const t = activeTarget(), id = t ? t.id : '';
    sdReady();
    if (!this.find('.dv')) this.build();
    if (this.of !== id) { this.of = id; this.card = ''; this.untold = false; this.again(); }   // a machine stands at one switch
    this.allowed = false;
    this.draw();
  }
  set(x) { Object.assign(this, x); this.draw(); }
  drawSay() {
    const faults = this.faults(), words = (faults.find(f => f[0] === this.fault) || faults[0])[1], cards = this.cards(), now = this.cardNow();
    this.put('.dv-say', `<span class="say-part"><span>With</span><select data-set="card" aria-label="Card" style="width:${cardLabel(now).length + 3}ch">${cardOptions(cards, this.card)}</select></span>
      <span class="say-part"><span>on account</span><input type="text" class="say-in" data-set="account" aria-label="Account" inputmode="numeric" autocomplete="off" spellcheck="false" list="accList" value="${escapeHtml(sd.from)}" ${wide(sd.from, 14)}></span>
      <select data-set="fault" aria-label="What goes wrong" style="width:${words.length + 3}ch">${faults.map(([k, w, v]) => `<option value="${k}"${k === this.fault ? ' selected' : ''}${v && !agentAtLeast(v) ? ' disabled' : ''}>${escapeHtml(w)}${v && !agentAtLeast(v) ? ' (SwitchProof 1.6)' : ''}</option>`).join('')}</select>`);
  }
  draw() {
    if (!this.find('.dv')) return;
    if (!this.find('.dv-say').contains(document.activeElement)) this.drawSay();
    this.put('.wire', this.wire());
    this.show();
    // a button on the drawn screen is gone once pressed: the keys keep working from the machine itself
    if (this.used && !this.box.hidden && (!document.activeElement || document.activeElement === document.body)) this.find('.dv').focus({ preventScroll: true });
  }

  /** Before a card goes in: there has to be a switch and an account, and a production switch is asked for by name. */
  async ready() {
    const t = activeTarget();
    if (!t) { showView('switch'); return false; }
    if (!sd.from.trim()) { toast('Which account does the card belong to?', 'bad'); const el = this.find('[data-set="account"]'); el.focus(); return false; }
    if (!this.allowed && !await confirmLive(`Use the drawn ${this.name === 'ATM' ? 'cash machine' : 'card terminal'} on it`, t)) return false;
    this.allowed = true;
    if (!targetSetting(t, 'account')) secSet('account', sd.from.trim());
    return true;
  }

  /** One message there and back, on the list beside the machine. Gives what came back, or null when nobody waits for it any more. */
  async exchange(x, ask, why) {
    const turn = this.turn, line = { ask, why: why || '', at: Date.now(), tech: typeCode(typeById(x.type), activeTarget()).replace(' · ', ' '), reply: '' };
    this.log.push(line);
    this.saved = '';
    this.draw();
    const card = this.cardNow();
    let s;
    try { s = await sendIt({ ccy: this.ccy, from: sd.from.trim(), source: card.source || '', ...x }); }
    catch (e) { s = { failed: String(e.message || e) }; }
    if (s.failed) Object.assign(line, { reply: 'Not sent', kind: 'bad', back: s.failed });
    else {
      const w = wordsOf(s), m = s.sent || {};
      Object.assign(line, { reply: w.list, kind: w.kind, ms: neverLeft(s) || s.ms == null ? '' : fmtDur(s.ms), step: neverLeft(s) ? null : stepOf(s) });
      if (m.MTI && x.entryMode) this.untold = !m[22];   // the switch's format may have no place for how the card was read
      if (m.MTI) line.tech = [`${m.MTI} ${m[3] || ''}`.trim(), m[22] ? 'F22 ' + m[22] : '', m[52] ? 'F52' : '', m[55] ? 'F55' : ''].filter(Boolean).join(', ');
      line.back = [s.mti || (s.back || {}).MTI, s.code ? 'F39 ' + s.code : '', PART_CODES.has(s.code) && s.back && s.back[4] ? 'F4 ' + s.back[4] : '', s.rrn ? 'RRN ' + s.rrn : ''].filter(Boolean).join(', ') || s.why;
    }
    this.draw();
    return turn === this.turn ? s : null;
  }
  /** The answer reached this PC but, for the test, not the machine. */
  loseAnswer(s) {
    const line = this.log[this.log.length - 1];
    if (s.failed || neverLeft(s)) return;
    line.back = (line.back ? line.back + ', ' : '') + 'thrown away for this test';
    Object.assign(line, { reply: 'The answer got lost', kind: 'warn', ms: '' });
  }
  /** Takes a transaction back, whole or (from 1.6) all but what was paid out. True when the switch accepted it. */
  async takeBack(s, why, kept) {
    const turn = this.turn, left = Number(s.part || s.amount) - (kept || 0), first = (s.sent || {}).MTI || typeCode(typeById(s.type), activeTarget()).slice(0, 4), stan = (s.sent || {})[11] || '';
    const line = { ask: `Take back ${sumOf(left, s.ccy)}`, why, at: Date.now(), reply: '', tech: `${first.charAt(0)}4${first.charAt(0) === '0' ? '00, F90' : '00, F56'} ${first} ${stan}`.trim() + (kept ? ', F95' : '') };
    this.log.push(line);
    this.draw();
    const r = openRow(s) ? await otSend('/api/reverse', s.rrn, kept ? { amount: amountIn(kept, s.ccy) } : {}) : { why: 'SwitchProof did not keep it, so it cannot be reversed from here' };
    Object.assign(line, { reply: r.ok ? 'Taken back' : 'Not taken back', kind: r.ok ? 'ok' : 'bad', ms: r.ms != null ? fmtDur(r.ms) : '', back: r.code ? [r.mti, 'F39 ' + r.code, 'RRN ' + s.rrn].filter(Boolean).join(', ') : r.why, note: r.ok ? '' : r.why, step: r.code ? { action: 'REVERSAL', expect: r.code } : null, partly: !!kept });
    if (r.ok) { s.undone = { what: 'reverse', ms: r.ms, ...(kept ? { kept } : {}) }; sentKeep(); }
    await loadAuthorizations();
    this.draw();
    return turn === this.turn ? !!r.ok : null;
  }

  /** What the switch saw: every message, its answer, and whether the money adds up. */
  wire() {
    const lines = this.log, done = lines.length > 0 && lines.every(l => l.reply), s = done ? this.sum : null, known = s && s.right != null, same = known && Math.abs(s.left - s.right) < 0.0005;
    const steps = lines.filter(l => l.step), canSave = done && steps.length > 0 && !lines.some(l => l.partly);
    return `<h2 class="h3">What the switch saw</h2><div class="wire-l" aria-live="polite">${lines.map(l => `<div class="wire-i"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 8h11M9 4l4 4-4 4"/></svg><span><b>${escapeHtml(l.ask)}</b>${l.why ? `<small>${escapeHtml(l.why)}</small>` : ''}<span class="tech mono">${escapeHtml(l.tech)}</span></span><time>${clockOf(l.at)}</time>`
      + (l.reply ? `${mk(l.kind)}<span class="${l.kind}-t"><b>${escapeHtml(l.reply)}</b>${l.note ? `<small>${escapeHtml(l.note)}</small>` : ''}${l.back ? `<span class="tech mono">${escapeHtml(l.back)}</span>` : ''}</span><time>${escapeHtml(l.ms || '')}</time>` : '') + '</div>').join('') || '<p class="quiet">Nothing yet</p>'}</div>`
      + (s ? `<div class="wire-sum"><span>${s.names[0]}</span><b class="mono">${escapeHtml(sumOf(s.left, this.ccy))}</b><span>${s.names[1]}</span><b class="mono">${known ? escapeHtml(sumOf(s.right, this.ccy)) : 'not known'}</b><p class="${same ? 'ok-t' : known ? 'bad-t' : 'warn-t'}">${mk(same ? 'ok' : known ? 'bad' : 'warn')}${same ? 'They match' : known ? `They differ by ${escapeHtml(sumOf(Math.abs(s.left - s.right), this.ccy))}` : 'Look it up at the switch'}</p></div>` : '')
      + (lines.length ? `<div class="acts">${canSave && !this.saved ? `<button type="button" class="b" data-do="save"${this.saving ? ' disabled' : ''}>Save as a test case</button>` : ''}<button type="button" class="b" data-do="again"${done ? '' : ' disabled'}>Start again</button></div>` : '')
      + (this.saved ? savedLine(this.saved, ` with ${plural(steps.length, 'step')}`) : '');
  }
  async save() {
    const steps = this.log.map(l => l.step).filter(Boolean), first = this.log.find(l => l.step), wrong = this.fault === 'none' ? '' : (this.faults().find(f => f[0] === this.fault) || [])[1];
    this.saving = true;
    try { this.saved = await saveCase(`${this.name}: ${small(first.ask)}${steps.some(s => s.action === 'REVERSAL') && wrong ? ', ' + wrong : ''}`, steps); }
    catch (e) { toast(e.message, 'bad'); }
    this.saving = false;
    this.draw();
  }
  again() { this.turn++; this.log = []; this.sum = null; this.saved = ''; this.reset(); }
}

const CARD_ART = `<path d="M0 0h134v82a8 8 0 0 1-8 8H8a8 8 0 0 1-8-8z" fill="#efe9db"/><path d="M0 62c30-12 66-10 134-34v54a8 8 0 0 1-8 8H8a8 8 0 0 1-8-8z" fill="#ddd3ba"/><rect x="14" y="20" width="26" height="20" rx="3" fill="#d6a54a"/><path d="M14 27h9M14 33h9M31 27h9M31 33h9M23 20v20M31 20v20" stroke="#8a5d0b" stroke-width="1"/>`;
/** What a machine says about a declined card, to the customer in front of it. */
const TO_CUSTOMER = { 51: 'Not enough money', 116: 'Not enough money', 54: 'This card has expired', 101: 'This card has expired', 55: 'Wrong PIN', 117: 'Wrong PIN', 61: 'Over your limit', 121: 'Over your limit', 75: 'Too many wrong PINs', 106: 'Too many wrong PINs', 91: 'Your bank is away', 911: 'Your bank is away' };
const toCustomer = (code) => TO_CUSTOMER[code] || codeWord(code);
const WRONG_PIN = new Set(['55', '117']), CARD_OVER = new Set(['54', '101', '14', '111', '41', '43', '04', '75', '106']);
const dotsHtml = (entry, most) => `<span class="dv-dots" role="img" aria-label="${entry.length} of ${most} digits">${Array.from({ length: most }, (_, i) => `<i class="${i < entry.length ? 'in' : i === entry.length ? 'now' : ''}"></i>`).join('')}</span>`;

// ---------- The cash machine ----------
class CashMachine extends Machine {
  name = 'ATM';
  KINDS = { withdraw: ['WITHDRAWAL', 'WITHDRAWAL'], deposit: ['CASH_DEPOSIT', 'DEPOSIT'], balance: ['BALANCE_INQUIRY', 'BALANCE'], mini: ['MINI_STATEMENT', 'STATEMENT'], pin: ['PIN_CHANGE', 'PIN CHANGE'] };
  faults() { return [['none', 'nothing goes wrong'], ['empty', 'no cash comes out'], ['part', 'only part comes out', '1.6.0'], ['lost', 'the answer gets lost']]; }

  build() {
    const pad = ['1', '2', '3', 'Cancel', '4', '5', '6', 'Clear', '7', '8', '9', 'Enter', '0'];
    const side = (c) => `<div class="fdk" aria-hidden="true">${[0, 1, 2, 3].map(r => `<button type="button" class="key" tabindex="-1" data-do="side" data-v="${r}${c}"></button>`).join('')}</div>`;
    this.box.innerHTML = `<div class="say dv-say"></div><div class="dv-cols">
      <section class="dv atm" aria-label="Cash machine" tabindex="-1">
        <div class="dv-id"><i aria-hidden="true"></i><span class="dv-term"></span></div>
        <div class="atm-top"><div class="atm-face">${side(0)}<div class="glass"><div class="atm-screen" aria-live="polite"></div></div>${side(1)}</div>
          <div class="atm-slots">
            <div class="slot"><div class="slot-h">Card<i class="lamp card-lamp" aria-hidden="true"></i></div><div class="slit" aria-hidden="true"></div><div class="slot-out atm-card"><button type="button" data-do="insert" aria-label="Put the card in"><svg viewBox="0 0 134 90" aria-hidden="true">${CARD_ART}<text x="14" y="62" class="card-no"></text><text x="14" y="78" class="card-name"></text></svg></button></div></div>
            <div class="slot"><div class="slot-h">Receipt</div><div class="slit" aria-hidden="true"></div><div class="slot-out atm-paper"></div></div>
          </div></div>
        <div class="atm-low"><div class="pad4" role="group" aria-label="PIN pad">${pad.map(k => `<button type="button" class="key ${{ Cancel: 'red', Clear: 'amber', Enter: 'green' }[k] || ''}${k === '0' ? ' mid' : ''}" data-do="press" data-v="${k}">${k}</button>`).join('')}</div>
          <div class="cash"><div class="slot-h">Cash<i class="lamp cash-lamp" aria-hidden="true"></i></div><div class="slit wide" aria-hidden="true"></div><div class="slot-out notes"></div></div></div>
      </section>
      <section class="wire" aria-label="What the switch saw"></section></div>`;
  }
  reset() { this.turn++; Object.assign(this, { at: 'card', head: 'Put your card in', text: '', entry: '', pin: null, typed: '', wanted: null, notes: 0, paper: '' }); }
  to(at, head, text, x) { this.set({ at, head, text: text || '', entry: '', typed: '', notes: 0, ...x }); }
  menu() { this.to('menu', 'What would you like to do?'); }
  eject() { this.reset(); this.draw(); }
  get note() { return noteOf(this.ccy); }

  async insert() {
    if (this.at !== 'card' || !await this.ready()) return;
    if (pinSet()) this.to('pin', 'Enter your PIN', `Test PIN ${$('pin').value.trim()}`); else this.menu();
  }
  act(what, v) {
    if (what === 'insert') this.insert();
    else if (what === 'press') this.press(v);
    else if (what === 'side') { const row = this.rows()[+v[0] - (4 - this.rows().length)], o = row && row[+v[1]]; if (o) o[1](); }
    else if (what === 'choose') this.rows()[+v[0]][+v[1]][1]();
    else if (what === 'notes') { if (this.at === 'feed') this.go('deposit', this.note * 3); else this.take(); }
    else if (what === 'save') this.save();
    else if (what === 'again') { this.again(); this.used = false; this.draw(); }
  }
  take() { this.to('info', 'Anything else?', '', { paper: this.paper }); }
  press(k) {
    if (this.at === 'wait') return;
    if (k === 'Cancel') { if (this.at !== 'card') this.eject(); return; }
    if (this.at === 'pin') {
      const most = Math.max(4, $('pin').value.trim().length);
      if (k === 'Clear') return this.set({ entry: '' });
      if (k !== 'Enter') { if (this.entry.length < most) this.set({ entry: this.entry + k }); return; }
      if (this.entry.length < 4) return;
      // an agent before 1.6 always sends the switch's own test PIN, so another one can't be tried
      if (!agentAtLeast('1.6.0') && this.entry !== $('pin').value.trim()) return this.set({ entry: '', head: `The test PIN is ${$('pin').value.trim()}`, text: 'Sending a wrong one takes SwitchProof 1.6.' });
      const w = this.wanted;
      this.set({ pin: this.entry, entry: '', wanted: null });
      return w ? this.go(w[0], w[1]) : this.menu();
    }
    if (this.at === 'other') {
      if (k === 'Clear') return this.set({ typed: '' });
      if (k !== 'Enter') { if (this.typed.length < 9) this.set({ typed: (this.typed + k).replace(/^0+/, '') }); return; }
      const v = Number(this.typed);
      if (!v) return;
      if (v % this.note) return this.set({ typed: '', text: `This machine only has ${num(this.note)}s.` });
      this.go('withdraw', v);
    }
  }

  slip(kind, v, s, lines) {
    const amount = v == null ? [] : [sumOf(v, this.ccy).padStart(14)];
    return [this.terminal(), new Date(s.at).toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: '2-digit' }) + ' ' + timeOf(s.at), '', this.KINDS[kind][1], ...amount, ...(lines || []), 'CARD ••' + this.cardNow().pan.slice(-4), ...(s.auth ? ['AUTH ' + s.auth] : []), 'RRN', s.rrn].join('\n');
  }
  async go(kind, v) {
    const ccy = this.ccy, [type] = this.KINDS[kind], moves = kind === 'withdraw' || kind === 'deposit', names = kind === 'deposit' ? ['Cash taken in', 'Onto the account'] : ['Cash given', 'Off the account'];
    const sum = (left, right) => (moves ? { names, left, right } : null), info = (head, text, x) => this.set({ at: 'info', head, text: text || '', notes: 0, ...x });
    const amount = moves ? amountIn(v, ccy) : '', ask = { withdraw: 'Withdraw ', deposit: 'Pay in ', balance: 'Balance', mini: 'Mini statement', pin: 'Change the PIN' }[kind] + (moves ? sumOf(v, ccy) : '');
    this.set({ at: 'wait', head: 'One moment', text: '', notes: 0, paper: '', sum: null, typed: '' });
    const s = await this.exchange({ type, amount, ...(this.pin != null ? { pin: this.pin } : {}), entryMode: '051' }, ask);
    if (!s) return;
    if (s.failed || neverLeft(s)) return info('Out of service', s.failed || 'The switch could not be reached.');

    const lost = this.fault === 'lost', back = kind === 'deposit' ? 'Take your notes back.' : moves ? 'Nothing leaves your account.' : 'Try again later.';
    if (lost || (!s.code && !s.ok) || s.error) {   // no usable answer: what a machine can't be sure of, it takes back
      if (lost) this.loseAnswer(s);
      const gone = s.ok || !s.code || !!s.error, end = (ok) => this.set({ at: kind === 'deposit' ? 'cash' : 'info', notes: kind === 'deposit' ? 3 : 0, head: "The bank didn't answer", text: back, sum: sum(0, ok ? 0 : s.ok ? v : null) });
      if (!moves) return end(true);
      if (!gone) return end(true);   // the switch had declined it: there is nothing to take back
      const ok = await this.takeBack(s, 'No answer came');
      return ok == null ? undefined : end(ok);
    }
    if (WRONG_PIN.has(s.code) && this.pin != null) return this.set({ at: 'pin', entry: '', wanted: [kind, v], head: 'Wrong PIN', text: `Try again. Test PIN ${$('pin').value.trim()}` });
    if (!s.ok && !PART_CODES.has(s.code)) return this.set({ at: CARD_OVER.has(s.code) ? 'over' : 'info', notes: 0, head: toCustomer(s.code), text: WRONG_PIN.has(s.code) ? 'This switch wants a PIN: set one under Switches.' : s.bal ? `The account holds ${sumOf(s.bal.amount, s.bal.currency)}.` : `Code ${s.code}`, sum: sum(0, 0) });

    const holds = s.bal ? sumOf(s.bal.amount, s.bal.currency) : '', given = Number(s.part || v);
    if (kind === 'balance') return info(holds || 'Balance approved', holds ? 'Account ' + sd.from.trim() : 'The switch sent no amount.', { paper: this.slip(kind, null, s, holds ? [holds.padStart(14)] : []) });
    if (kind === 'mini') return info('Take your statement', '', { paper: this.slip(kind, null, s, this.entries(s)) });
    if (kind === 'pin') return info('PIN change approved', 'The message carries no new PIN.');
    if (kind === 'deposit') return info(`${sumOf(given, ccy)} paid in`, holds ? `The account holds ${holds}.` : '', { sum: sum(v, given), paper: this.slip(kind, given, s) });

    const out = this.fault === 'empty' ? 0 : this.fault === 'part' ? Math.floor(given / this.note / 2) * this.note : given;
    if (out === given) return this.set({ at: 'cash', notes: given / this.note, head: 'Take your cash', text: sumOf(given, ccy), sum: sum(given, given), paper: this.slip(kind, given, s) });
    const ok = await this.takeBack(s, out ? `Only ${sumOf(out, ccy)} came out` : 'No cash came out', out);
    if (ok == null) return;
    this.set(out ? { at: 'cash', notes: out / this.note, head: `Only ${sumOf(out, ccy)} came out`, text: ok ? "That's all you pay." : 'The bank still has the whole amount.', sum: sum(out, ok ? out : given), paper: this.slip(kind, out, s) }
      : { at: 'info', notes: 0, head: 'No cash came out', text: ok ? 'Nothing leaves your account.' : 'The bank did not take it back.', sum: sum(0, ok ? 0 : given) });
  }
  /** A mini statement's lines, as the switch sent them: cut to the width of the paper. */
  entries(s) {
    const text = ['127', '125', '48'].map(n => (s.back || {})[n]).find(x => x && x.trim()), cut = (text || '').match(/.{1,14}/g) || [];
    return cut.length ? cut.slice(0, 7) : s.bal ? [sumOf(s.bal.amount, s.bal.currency).padStart(14)] : ['NO ENTRIES'];
  }

  /** What stands beside the keys along the screen: up to four rows of two, each [words, what it does] or null. */
  rows() {
    const n = this.note, card = ['Card back', () => this.eject()], back = ['Back', () => this.menu()], pay = (k) => [num(n * k), () => this.go('withdraw', n * k)];
    return {
      card: [[null, ['Put it in', () => this.insert()]]],
      menu: [[['Withdraw', () => this.to('amount', 'How much?')], ['Pay in', () => this.to('feed', 'Put your notes in', sumOf(n * 3, this.ccy), { notes: 3 })]], [['Balance', () => this.go('balance')], ['Change PIN', () => this.go('pin')]], [['Mini statement', () => this.go('mini')], card]],
      amount: [[pay(1), pay(5)], [pay(2), pay(10)], [pay(3), ['Other', () => this.to('other', 'How much?', `In ${num(n)}s`)]], [null, back]],
      other: [[null, back]], feed: [[back, ['Put them in', () => this.go('deposit', n * 3)]]], cash: [[null, [this.sum && this.sum.names[0] === 'Cash taken in' ? 'Take them' : 'Take the cash', () => this.take()]]],
      info: [[['Something else', () => this.menu()], card]], over: [[null, card]],
    }[this.at] || [];
  }
  show() {
    const at = this.at, rows = this.rows(), out = at === 'card', feeding = at === 'feed', sheets = Math.min(3, Math.ceil(this.notes)), card = this.cardNow(), note = num(this.note), most = Math.max(4, $('pin').value.trim().length);
    this.find('.dv-term').textContent = this.terminal();
    this.put('.atm-screen', `<div class="scr-say"><span class="scr-head${this.head.length > 26 ? ' long' : ''}">${escapeHtml(this.head)}</span>${this.text ? `<span class="scr-text">${escapeHtml(this.text)}</span>` : ''}${at === 'pin' ? dotsHtml(this.entry, most) : ''}${at === 'other' ? `<span class="scr-typed">${escapeHtml(this.typed ? sumOf(Number(this.typed), this.ccy) : unitOf(this.ccy))}</span>` : ''}${at === 'wait' ? '<span class="scr-wait" aria-hidden="true"><i></i></span>' : ''}</div>`
      + (rows.length ? `<div class="scr-rows">${rows.map((r, i) => r.map((o, c) => (o ? `<button type="button" class="${c ? 'r' : 'l'}" data-do="choose" data-v="${i}${c}">${escapeHtml(o[0])}</button>` : '<span></span>')).join('')).join('')}</div>` : ''));
    const b = this.find('[data-do="insert"]');
    b.disabled = !out;
    b.classList.toggle('in', !out);
    b.querySelector('.card-no').textContent = '•• ' + card.pan.slice(-4);
    b.querySelector('.card-name').textContent = card.source ? card.name.slice(0, 15) : 'Test card';
    this.find('.card-lamp').classList.toggle('on', out);
    this.find('.cash-lamp').classList.toggle('on', this.notes > 0);
    this.put('.atm-paper', this.paper ? `<div class="paper-out"><pre>${escapeHtml(this.paper)}</pre><svg viewBox="0 0 120 8" preserveAspectRatio="none" aria-hidden="true"><path d="M0 0h120v2l-6 6-6-6-6 6-6-6-6 6-6-6-6 6-6-6-6 6-6-6-6 6-6-6-6 6-6-6-6 6-6-6-6 6-6-6-6 6-6-6z"/></svg></div>` : '');
    this.put('.notes', this.notes > 0 ? `<button type="button" class="${feeding ? 'feed' : 'out'}" data-do="notes" aria-label="${feeding ? 'Put the notes in' : 'Take the cash'}"><span class="note-pile" style="height:${106 + 13 * (sheets - 1)}px">${Array.from({ length: sheets }, (_, i) => `<svg viewBox="0 0 216 104" aria-hidden="true" style="top:${i * 13}px"><rect x="0.5" y="0.5" width="215" height="103" rx="3" fill="#dfe7dd" stroke="#6f8576"/><rect x="8" y="8" width="200" height="88" stroke="#9db3a3"/><ellipse cx="108" cy="52" rx="36" ry="32" fill="#cddacf" stroke="#6f8576"/><ellipse cx="108" cy="52" rx="28" ry="24" stroke="#9db3a3"/><path d="M20 68c18-18 34-18 48 0M148 68c18-18 34-18 48 0M20 76c18-18 34-18 48 0M148 76c18-18 34-18 48 0" stroke="#9db3a3"/><text x="108" y="${note.length > 4 ? 58 : 61}" text-anchor="middle" class="note-big" style="font-size:${note.length > 6 ? 14 : note.length > 4 ? 18 : note.length > 2 ? 23 : 28}px">${note}</text><text x="18" y="30" class="note-sm">${note}</text><text x="198" y="92" text-anchor="end" class="note-sm">${note}</text></svg>`).join('')}</span><span>${num(this.notes)} × ${escapeHtml(fmtAmt(this.note, this.ccy))}</span></button>` : '');
  }
}

// ---------- The card terminal ----------
const READ_ICONS = { tap: 'M6 7.5c2.6 2.8 2.6 6.2 0 9M10.5 5c4 4.4 4 9.6 0 14M15 2.5c5.4 6 5.4 13 0 19', insert: 'M5 5h14v14H5zM5 10h5v4H5M19 10h-5v4h5M10 5v5M14 5v5M10 14v5M14 14v5', swipe: 'M3.5 5.5h17v13h-17zM3.5 9.5h17M7 15h4' };
class CardTerminal extends Machine {
  name = 'POS';
  READ = { tap: ['071', 'Tap', 'TAP'], insert: ['051', 'Chip', 'CHIP'], swipe: ['901', 'Swipe', 'SWIPE'], fallback: ['801', 'Swipe', 'SWIPE'] };
  faults() { return [['none', 'nothing goes wrong'], ['lost', 'the answer gets lost'], ['chip', "the chip can't be read", '1.6.0']]; }

  build() {
    const key = (k) => { const x = { Cancel: ['red', 'M4 4l8 8M12 4l-8 8'], Clear: ['amber', 'M10.5 3.5L6 8l4.5 4.5'], Enter: ['green', 'M3.5 8a4.5 4.5 0 1 0 9 0a4.5 4.5 0 1 0-9 0'] }[k]; return `<button type="button" class="key ${x ? x[0] : ''}" data-do="press" data-v="${k}"${x ? ` aria-label="${k}"` : ''}>${x ? `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="${x[1]}"/></svg>` : k}</button>`; };
    this.box.innerHTML = `<div class="say dv-say"></div><div class="dv-cols">
      <section class="dv pos" aria-label="Card terminal" tabindex="-1">
        <div class="pos-side"><div class="pos-spot"></div><div class="pos-ways" role="group" aria-label="How the card is read">${['tap', 'insert', 'swipe'].map(w => `<button type="button" data-do="read" data-v="${w}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${READ_ICONS[w]}"/></svg>${{ tap: 'Tap', insert: 'Insert', swipe: 'Swipe' }[w]}</button>`).join('')}</div></div>
        <div class="pos-main"><div class="pos-paper"></div>
          <div class="pos-body"><div class="slit thin" aria-hidden="true"></div><div class="pos-lamps" aria-hidden="true"><i></i><i></i><i></i><i></i></div>
            <div class="glass"><div class="pos-screen" aria-live="polite"></div></div>
            <div class="pad3" role="group" aria-label="Keys">${['1', '2', '3', '4', '5', '6', '7', '8', '9', '00', '0', '', 'Cancel', 'Clear', 'Enter'].map(k => (k ? key(k) : '<span></span>')).join('')}</div></div>
          <div class="pos-in"></div></div>
      </section>
      <section class="wire" aria-label="What the switch saw"></section></div><p class="quiet dv-note"></p>`;
  }
  reset() { this.turn++; Object.assign(this, { at: 'amount', kind: this.kind || 'sale', digits: '', entry: '', pin: null, way: '', rest: false, done: null, paper: null, head: '', text: 'Type it, then the green key' }); }
  fresh(digits, rest) { this.turn++; this.set({ at: digits ? 'card' : 'amount', digits: digits || '', rest: !!rest, entry: '', pin: null, way: '', paper: null, head: digits ? 'Tap, insert or swipe' : '', text: digits ? '' : 'Type it, then the green key' }); }
  get value() { return Number(this.digits || 0) / 10 ** ccyDecimals(this.ccy); }
  act(what, v) {
    if (what === 'press') this.press(v);
    else if (what === 'read') this.read(v);
    else if (what === 'kind') this.set({ kind: v });
    else if (what === 'void') this.undo();
    else if (what === 'rest') this.fresh(String(Math.round((this.value - this.done.v) * 10 ** ccyDecimals(this.ccy))), true);
    else if (what === 'new') { this.kind = 'sale'; this.fresh(); }
    else if (what === 'save') this.save();
    else if (what === 'again') { this.again(); this.used = false; this.draw(); }
  }
  press(k) {
    const at = this.at;
    if (at === 'wait' || at === 'read') return;
    if (at === 'amount') {
      if (k === 'Cancel') return this.set({ digits: '' });
      if (k === 'Clear') return this.set({ digits: this.digits.slice(0, -1) });
      if (k === 'Enter') { if (Number(this.digits)) this.ready().then(ok => { if (ok) this.fresh(this.digits); }); return; }
      return this.set({ digits: (this.digits + k).replace(/^0+/, '').slice(0, 9) });
    }
    if (at === 'pin') {
      const most = Math.max(4, $('pin').value.trim().length);
      if (k === 'Cancel') return this.fresh();
      if (k === 'Clear') return this.set({ entry: this.entry.slice(0, -1) });
      if (k !== 'Enter') { if (this.entry.length < most && k.length === 1) this.set({ entry: this.entry + k }); return; }
      if (this.entry.length < 4) return;
      if (!agentAtLeast('1.6.0') && this.entry !== $('pin').value.trim()) return this.set({ entry: '', head: `The test PIN is ${$('pin').value.trim()}`, text: 'Sending a wrong one takes SwitchProof 1.6.' });
      this.pin = this.entry;
      return this.go(this.way);
    }
    if (k === 'Cancel' || (k === 'Enter' && !['card', 'swipe', 'part'].includes(at))) this.fresh();
  }
  /** Tapping a small amount takes no PIN; an agent before 1.6 sends the test PIN every time, so it is asked every time. */
  wantsPin(way) { return pinSet() && (!agentAtLeast('1.6.0') || (this.kind === 'sale' && !(way === 'tap' && this.value <= noteOf(this.ccy) * 2.5))); }
  async read(way) {
    if (this.at !== 'card' && !(this.at === 'swipe' && way === 'swipe')) return;
    if (way === 'insert' && this.fault === 'chip') return this.set({ at: 'swipe', way: '', head: "Can't read the chip", text: 'Swipe the card.' });
    const how = this.at === 'swipe' ? 'fallback' : way, turn = this.turn;
    this.set({ at: 'read', way: how, head: 'Reading the card', text: '' });
    await sleep(way === 'insert' ? 500 : 900);
    if (turn !== this.turn) return;
    if (this.wantsPin(how)) this.set({ at: 'pin', entry: '', head: 'Enter the PIN', text: `Test PIN ${$('pin').value.trim()}` }); else { this.pin = null; this.go(how); }
  }
  async go(way) {
    const refund = this.kind === 'refund', v = this.value, ccy = this.ccy, [entryMode, how, slip] = this.READ[way], newer = agentAtLeast('1.6.0'), pinned = this.pin != null;
    const names = refund ? ['Out of the till', 'Onto the account'] : ['In the till', 'Off the account'], sum = (left, right) => ({ names, left, right });
    const why = newer ? `${how}${pinned ? ' and PIN' : ', no PIN'}${way === 'fallback' ? ', the chip failed' : ''}` : pinned ? 'With the test PIN' : '';
    this.set({ at: 'wait', head: 'One moment', text: '', sum: null, paper: null, way });
    const s = await this.exchange({ type: refund ? 'REFUND' : 'PURCHASE', amount: amountIn(v, ccy), pin: pinned ? this.pin : '', entryMode }, (refund ? 'Refund ' : 'Buy for ') + sumOf(v, ccy), why);
    if (!s) return;
    const no = (head, text, x) => this.set({ at: 'no', head, text: text || '', ...x });
    if (s.failed || neverLeft(s)) return no('No connection', s.failed || 'The switch could not be reached.');
    const lost = this.fault === 'lost';
    if (lost || (!s.code && !s.ok) || s.error) {
      if (lost) this.loseAnswer(s);
      if (s.code && !s.ok && !s.error) return no('No answer', 'Nothing was taken.', { sum: sum(0, 0) });
      const ok = await this.takeBack(s, 'No answer came');
      return ok == null ? undefined : no('No answer', ok ? 'Nothing was taken.' : 'Check the account.', { sum: sum(0, ok ? 0 : s.ok ? v : null) });
    }
    if (WRONG_PIN.has(s.code) && pinned) return this.set({ at: 'pin', entry: '', head: 'Wrong PIN', text: `Test PIN ${$('pin').value.trim()}` });
    const part = PART_CODES.has(s.code) && Number(s.part) > 0 && Number(s.part) < v, whole = PART_CODES.has(s.code) && Number(s.part) >= v;
    if (!s.ok && !part && !whole) return no('Declined', toCustomer(s.code), { sum: sum(0, 0) });
    const got = part ? Number(s.part) : v;
    this.set({
      at: part ? 'part' : 'ok', rest: false, done: { v: got, s }, sum: sum(got, got),
      head: part ? `${fmtAmt(got, ccy)} approved` : refund ? 'Refunded' : 'Approved', text: part ? `${sumOf(v - got, ccy)} still to pay` : sumOf(v, ccy),
      paper: [[this.terminal(), new Date(s.at).toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit' }) + ' ' + timeOf(s.at)], [refund ? 'REFUND' : 'SALE', sumOf(got, ccy)], ['CARD ••' + this.cardNow().pan.slice(-4), (newer ? slip : '') + (pinned ? (newer ? ', ' : '') + 'PIN' : '')], ['RRN', s.rrn]],
    });
  }
  async undo() {
    const d = this.done, refund = this.kind === 'refund', names = this.sum ? this.sum.names : ['In the till', 'Off the account'];
    if (!d) return;
    this.set({ at: 'wait', head: 'One moment', text: '', sum: null, paper: null });
    const ok = await this.takeBack(d.s, 'Voided at the till');
    if (ok == null) return;
    this.set(ok ? { at: 'void', head: 'Voided', text: sumOf(d.v, this.ccy) + (refund ? ' stays in the till' : ' goes back'), sum: { names, left: 0, right: 0 } } : { at: 'no', head: 'Not voided', text: 'The switch did not take it back.', sum: { names, left: d.v, right: d.v } });
  }
  show() {
    const at = this.at, asks = at === 'card' || at === 'swipe', refund = this.kind === 'refund', card = this.cardNow(), inside = this.way === 'insert' && !['amount', 'card'].includes(at), good = ['ok', 'part', 'void'].includes(at), most = Math.max(4, $('pin').value.trim().length);
    const spot = this.find('.pos-spot'), moving = at === 'read' ? (this.way === 'tap' ? 'tap' : this.way === 'insert' ? '' : 'swipe') : '';
    spot.classList.toggle('empty', inside);
    this.put('.pos-spot', inside ? '' : `<div class="pos-card ${moving}"><svg viewBox="0 0 214 135" role="img" aria-label="Test card ending ${escapeHtml(card.pan.slice(-4))}"><rect width="214" height="135" rx="10" fill="#f3eee2"/><path d="M0 98c44-20 98-14 214-58v85a10 10 0 0 1-10 10H10a10 10 0 0 1-10-10z" fill="#ddd3ba"/><rect x="20" y="42" width="34" height="26" rx="4" fill="#d6a54a"/><path d="M20 51h12M20 59h12M42 51h12M42 59h12M32 42v26M42 42v26" stroke="#8a5d0b" stroke-width="1"/><path d="M64 48c4 5 4 9 0 14M70 45c6 7 6 13 0 20M76 42c8 9 8 17 0 26" stroke="#3a3f47" stroke-width="1.6"/><text x="20" y="28" class="card-top">${escapeHtml(card.source ? card.name.slice(0, 22) : 'Test card')}</text><text x="20" y="98" class="card-pan">${escapeHtml(card.pan.slice(0, 4))} •••• ${escapeHtml(card.pan.slice(-4))}</text></svg></div>`);
    this.find('.pos-ways').querySelectorAll('button').forEach(b => { b.disabled = !(at === 'card' || (at === 'swipe' && b.dataset.v === 'swipe')); });
    this.find('.pos-lamps').className = 'pos-lamps' + (at === 'read' && this.way === 'tap' ? ' on' : asks ? ' ready' : '');
    this.put('.pos-in', inside ? `<div><span>${escapeHtml(card.pan.slice(-4))}</span></div>` : '');
    this.put('.pos-paper', this.paper ? `<div class="paper-up"><svg viewBox="0 0 240 8" preserveAspectRatio="none" aria-hidden="true"><path d="M0 8V6l6-6 6 6 6-6 6 6 6-6 6 6 6-6 6 6 6-6 6 6 6-6 6 6 6-6 6 6 6-6 6 6 6-6 6 6 6-6 6 6 6-6 6 6 6-6 6 6 6-6 6 6 6-6 6 6 6-6 6 6 6-6 6 6 6-6 6 6 6-6 6 6 6-6 6 6 6-6 6 6v2z"/></svg><div>${this.paper.map(([l, r]) => `<p><span>${escapeHtml(l)}</span><span>${escapeHtml(r)}</span></p>`).join('')}</div></div>` : '');
    const next = { ok: [['void', 'Void it'], ['new', 'New sale']], part: [['void', 'Void it'], ['rest', 'Pay the rest']], no: [['new', 'New sale']], void: [['new', 'New sale']] }[at] || [];
    this.put('.pos-screen', (at === 'amount' ? `<div class="pos-kind" role="group" aria-label="Sale or refund">${[['sale', 'Sale'], ['refund', 'Refund']].map(([k, w]) => `<button type="button" data-do="kind" data-v="${k}" aria-pressed="${this.kind === k}">${w}</button>`).join('')}</div>` : '')
      + `<div class="pos-say">${good || at === 'no' ? `<span class="pos-mark ${good ? 'ok' : 'bad'}" aria-hidden="true"><svg viewBox="0 0 16 16"><path d="${MARKS[good ? 'ok' : 'bad']}"/></svg></span>` : ''}${at === 'amount' || asks ? `<span class="pos-big">${escapeHtml(fmtAmt(this.value, this.ccy))}</span>` : ''}${this.head ? `<span class="scr-head">${escapeHtml(this.head)}</span>` : ''}${this.text ? `<span class="scr-text">${escapeHtml(this.text)}</span>` : ''}${at === 'pin' ? dotsHtml(this.entry, most) : ''}${at === 'wait' ? '<span class="scr-wait" aria-hidden="true"><i></i></span>' : ''}</div>`
      + (next.length ? `<div class="pos-next">${next.map(([k, w], i) => `<button type="button" class="${i === next.length - 1 ? 'main' : ''}" data-do="${k}">${w}</button>`).join('')}</div>` : ''));
    this.find('.dv-note').textContent = !agentAtLeast('1.6.0') ? 'Tap, insert and swipe send the same message for now. From SwitchProof 1.6 the switch is told which one it was.'
      : this.untold ? "Tap, insert and swipe send the same message here: this switch's format leaves out field 22." : '';
  }
}

const DRAWN = { atm: new CashMachine($('sendAtm')), pos: new CardTerminal($('sendPos')) };

/** Opens Send one: the form, or the machine the address names (#send/atm, #send/pos). */
function sdOpen(sub) {
  const at = DRAWN[sub] ? sub : 'form';
  $('sdFrom').querySelectorAll('a').forEach(a => { if (a.dataset.sub === at) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
  $('sendForm').hidden = at !== 'form';
  $('sendAtm').hidden = at !== 'atm';
  $('sendPos').hidden = at !== 'pos';
  if (at === 'form') sdDraw(true); else DRAWN[at].open();
}
/** Draws whichever of the three is on screen. */
function sdAgain() {
  if (view !== 'send') return;
  const m = DRAWN[viewSub], t = activeTarget();
  if (!m) return sdDraw();
  if (m.of !== (t ? t.id : '')) m.open(); else m.draw();
}
onSp('targets types detail plan version answer', sdAgain);
onSp('open', () => { if (view === 'send' && !DRAWN[viewSub]) { sdReplyDraw(); sdLogDraw(); } });
