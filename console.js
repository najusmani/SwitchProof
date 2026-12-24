'use strict';

// The console's frame (menu, switch bar, search) and its main screens: Overview, Test cases, Load test, Results, Switches.
// app.js keeps what they work with (switches, rows, test cases, runs, open transactions) and says what changed with
// 'sp:' events; sending one transaction, and the drawn ATM and POS, are in send.js. Both load before this file.

// ---------- Views and their addresses ----------
const VIEWS = {
  main: ['viewMain', 'overview', 'Overview'],
  send: ['viewSend', 'send', 'Send one'],
  uat: ['viewUat', 'cases', 'Test cases'],
  load: ['viewLoad', 'load', 'Load test'],
  results: ['viewResults', 'results', 'Results'],
  standin: ['viewStandin', 'stand-in', 'Stand-in'],
  setup: ['viewSetup', 'setup', 'Switch setup'],
  sim: ['viewSim', 'simulator', 'Simulator'],
  switch: ['viewSwitch', 'switches', 'Switches'],
};
const ON_OPEN = {
  main: () => ovOpen(),
  send: (sub) => sdOpen(sub),
  uat: (sub) => ucOpen(sub),
  load: () => ldOpen(),
  results: (sub) => rsOpen(sub),
  standin: () => { siTargetLine(); siPlanLine(); siLoadHistory(); siPoll(); },
  setup: () => stLoad(),
  sim: () => SIM.load(),
  switch: () => swOpen(),
};
let view = null;              // the view on screen
let viewSub = '';             // what follows it in the address: a case id, a run id, 'atm'

/** Opens a view and puts it in the address, so Back, reload and a copied link all work. */
function showView(v, sub) {
  if (!VIEWS[v]) v = 'main';
  const at = '#' + VIEWS[v][1] + (sub ? '/' + encodeURIComponent(sub) : '');
  if (location.hash !== at) history[view ? 'pushState' : 'replaceState'](null, '', at);
  openView(v, sub || '');
}

function openView(v, sub) {
  const moved = v !== view;
  view = v;
  viewSub = sub;
  for (const [k, [id]] of Object.entries(VIEWS)) $(id).hidden = k !== v;
  document.querySelectorAll('.view-tab').forEach(a => { if (a.dataset.view === v) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
  document.title = VIEWS[v][2] + ' · SwitchProof';
  store.set('page', v);
  if (moved) {
    window.scrollTo(0, 0);
    const rail = $('rail');
    if (rail.hasAttribute('popover') && rail.matches(':popover-open')) rail.hidePopover();
  }
  ON_OPEN[v](sub);
}

/** The view an address names; null for anything else (a pairing or e-mail link belongs to agent.js). */
function viewOfHash() {
  const [name, ...rest] = location.hash.slice(1).split('/');
  const v = Object.keys(VIEWS).find(k => VIEWS[k][1] === name);
  return v ? { v, sub: decodeURIComponent(rest.join('/')) } : null;
}
let started = false;
window.addEventListener('popstate', () => { const at = started && viewOfHash(); if (at) { openView(at.v, at.sub); $('main').focus({ preventScroll: true }); } });

// ---------- Plain or technical words ----------
function setDetail(d) {
  document.body.dataset.detail = d;
  document.querySelectorAll('[data-detail].on, .detail-seg [data-detail]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.detail === d)));
}
document.querySelector('.detail-seg').addEventListener('click', (e) => {
  const b = e.target.closest('[data-detail]');
  if (!b) return;
  store.set('detail', b.dataset.detail);
  setDetail(b.dataset.detail);
  tell('detail');
});
setDetail(store.get('detail', 'plain'));

// ---------- The menu becomes a drawer on a narrow screen ----------
const narrow = matchMedia('(max-width: 900px)');
function railMode() {
  const r = $('rail'), drawer = narrow.matches && 'popover' in HTMLElement.prototype;
  if (drawer === r.hasAttribute('popover')) return;
  r.style.transition = 'none';   // it becomes a drawer, or stops being one, without sliding
  if (drawer) r.setAttribute('popover', 'auto'); else r.removeAttribute('popover');
  r.getBoundingClientRect();
  requestAnimationFrame(() => requestAnimationFrame(() => { r.style.transition = ''; }));
}
narrow.addEventListener('change', railMode);
railMode();
$('rail').addEventListener('click', (e) => { if (e.target.closest('a') && $('rail').hasAttribute('popover')) $('rail').hidePopover(); });

// ---------- Which switch, and does it answer ----------
// Only real answers count: every message sent from here notes whether one came back. Nothing is sent by itself, because
// a switch that takes one connection at a time could be disturbed by it.
const answers = store.get('answers', {});   // target id -> { of, okAt, ms, badAt, why }
const addressOf = (t) => `${t.host}:${t.port}`;
/** What is known about a switch at the address it has now: an answer from before it moved says nothing. */
const answerOf = (t) => { const a = t && answers[t.id]; return a && a.of === addressOf(t) ? a : {}; };
function noteAnswer(t, ok, ms, why) {
  if (!t) return;
  let a = answers[t.id];
  if (!a || a.of !== addressOf(t)) a = answers[t.id] = { of: addressOf(t) };
  if (ok) { a.okAt = Date.now(); a.ms = ms; a.badAt = null; a.why = ''; }
  else { if (!a.badAt) a.badAt = Date.now(); a.why = why || ''; }
  store.set('answers', answers);
  tell('answer');
}

const LIVE_NAME = /(^|[^a-z])(prod|production|live)([^a-z]|$)/i, NOT_LIVE = /(pre|non|not)[-_ ]?(prod|live)/i;
/** A production switch: marked so under Switches, or named so while nobody has said. */
function isLive(t) {
  if (!t) return false;
  const e = targetSetting(t, 'env');
  return e ? e === 'production' : LIVE_NAME.test(t.name) && !NOT_LIVE.test(t.name);
}
function envTag(t) {
  if (isLive(t)) return 'PRODUCTION';
  const m = t.name.match(/(^|[^a-z])(uat|sit|dev|qa|pre-?prod|staging|sandbox|training)([^a-z]|$)/i);
  return m ? m[2].toUpperCase() : 'TEST';
}
const targetOf = (label) => (label ? targetsState.targets.find(t => targetLabel(t) === label || label.endsWith(`(${t.host}:${t.port})`)) || null : null);
/** The same switch, though the list was read again since: what is kept of one is an older copy. */
const sameSwitch = (a, b) => !!a && !!b && a.id === b.id;
const targetOfRrn = (rrn) => { const r = authRows.find(a => a.rrn === rrn); return r ? targetOf(r.targetName) : activeTarget(); };
/** The production switch some of these transactions went to, if any. */
const liveOf = (rows) => rows.map(r => targetOf(r.targetName)).find(isLive) || null;

/** Nothing goes to a production switch until its name is typed. Resolves to true at once for any other switch. */
function confirmLive(what, t) {
  if (!t || !isLive(t)) return Promise.resolve(true);
  return new Promise((done) => {
    const dlg = $('liveDlg'), typed = $('liveName'), go = $('liveGo');
    const right = () => typed.value.trim().toLowerCase() === t.name.trim().toLowerCase();
    $('liveWhat').textContent = what;
    $('liveAsk').textContent = t.name;
    typed.value = '';
    go.disabled = true;
    typed.oninput = () => { go.disabled = !right(); };
    dlg.returnValue = '';
    dlg.onclose = () => done(dlg.returnValue === 'go' && right());
    dlg.showModal();
    typed.focus();
  });
}
$('liveCancel').addEventListener('click', () => $('liveDlg').close(''));

let online = null;            // whether SwitchProof on this PC answers; null until the first try
const stateOf = (t) => {      // [state, words] of a switch
  const a = answerOf(t);
  if (a.badAt) return ['bad', 'No answer since ' + (isToday(a.badAt) ? timeOf(a.badAt) : dateOf(a.badAt))];
  if (a.okAt) return ['ok', `Answered ${ago(a.okAt)}`];
  return ['wait', 'Not checked yet'];
};
function renderBar() {
  const t = activeTarget(), bar = $('bar');
  let state = 'wait', name = t ? t.name : 'No switch yet', text = 'Add your switch';
  if (online === false) { state = 'off'; name = "SwitchProof isn't running on this PC"; text = 'Start it from the Windows menu'; }
  else if (online === null) text = 'Connecting…';
  else if (t) {
    [state, text] = stateOf(t);
    const ms = answerOf(t).ms;
    if (state === 'ok' && ms != null) text += ` in ${fmtDur(ms)}`;
  }
  const known = online !== false && !!t;
  bar.dataset.state = state;
  bar.dataset.env = known && isLive(t) ? 'production' : 'test';
  $('barEnv').hidden = !known;
  $('barEnv').textContent = known ? envTag(t) : '';
  $('targetName').textContent = name;
  $('barState').textContent = text;
  $('barIcon').setAttribute('d', MARKS[state === 'ok' ? 'ok' : state === 'wait' ? 'none' : 'bad']);
  $('targetBtn').title = known ? `${t.host}:${t.port} · ${profileOf(t).name}` : '';
}
onSp('targets answer', renderBar);
document.addEventListener('sp:conn', (e) => { online = e.detail; renderBar(); });
setInterval(() => { renderBar(); if (view === 'switch') swCards(); }, 20000);

onSp('open', () => {
  const n = authRows.length;
  $('railOpenCount').hidden = !n;
  $('railOpenCount').textContent = n > 99 ? '99+' : n;
  $('railOpenCount').title = `${plural(n, 'open transaction')}`;
});

// ---------- Find: an RRN, a case, a setting or a screen ----------
const FIND = (() => {
  const box = $('findInput'), list = $('findList');
  let hits = [], at = -1;
  const has = (q, ...texts) => texts.some(t => t && String(t).toLowerCase().includes(q));

  /** Every setting that has a label on the page: its words, and how to get there. */
  function settings() {
    const out = [];
    for (const [v, root] of [['switch', '#viewSwitch'], ['load', '#ldMore'], ['load', '#ldFixed']]) {
      document.querySelectorAll(`${root} label.field, ${root} label.tick, ${root} div.field, ${root} details.more > summary, ${root} button.b[id], ${root} button.t-link[id]`).forEach(el => {
        if (el.closest('.roles-grid')) return;
        const at = el.querySelector('span') && !el.matches('summary, button') ? el.querySelector('span') : el, words = at.firstChild ? at.firstChild.textContent : '';
        const label = words.trim();
        if (label && !out.some(o => o.label === label)) out.push({ kind: 'Setting', label, detail: VIEWS[v][2], plain: true, go: () => { showView(v); reveal(el); } });
      });
    }
    return out;
  }
  function reveal(el) {
    for (let d = el.closest('details'); d; d = d.parentElement.closest('details')) d.open = true;
    const field = el.querySelector('input, select, textarea') || el;
    if (field.offsetParent === null) { el = $('swRest'); }
    el.scrollIntoView({ block: 'center' });
    if (field.focus) field.focus({ preventScroll: true });
  }

  function find(q) {
    const out = [];
    if (q.length >= 3) {
      for (const s of sentLog()) if (s.rrn && has(q, s.rrn)) out.push({ kind: 'RRN', label: s.rrn, detail: `${s.title}, ${s.head.toLowerCase()}`, go: () => { showView('send'); sdShow(s); } });
      for (const r of authRows) if (has(q, r.rrn) && !out.some(o => o.label === r.rrn)) out.push({ kind: 'RRN', label: r.rrn, detail: `${typeShort(r.txnLabel)} ${amountIn(r.amount, r.currencyCode)} ${CCY_ALPHA[r.currencyCode] || r.currencyCode}, open`, go: () => { $('otSearch').value = r.rrn; showView('results', 'open'); } });
      for (const run of RUNS.cached()) for (const c of run.cases) for (const s of c.steps) {
        if (has(q, s.rrn) && !out.some(o => o.label === s.rrn)) out.push({ kind: 'RRN', label: s.rrn, detail: `${c.caseId}, step ${s.no}`, go: () => showView('results', run.id) });
      }
      for (const r of lastResults) if (has(q, r.rrn) && !out.some(o => o.label === r.rrn)) out.push({ kind: 'RRN', label: r.rrn, detail: 'Load test', go: () => { showView('load'); $('ldEvery').open = true; } });
    }
    for (const c of uatCases) if (has(q, c.id, c.name, c.description)) out.push({ kind: 'Case', label: c.id, detail: c.name, go: () => showCase(c.id) });
    for (const [v, x] of Object.entries(VIEWS)) if (has(q, x[2])) out.push({ kind: 'Screen', label: x[2], detail: '', plain: true, go: () => showView(v) });
    for (const s of settings()) if (has(q, s.label)) out.push(s);
    // a taste of each kind, rather than eight of one
    const by = {};
    return out.filter(h => (by[h.kind] = (by[h.kind] || 0) + 1) <= 4).slice(0, 8);
  }
  function draw() {
    const q = box.value.trim().toLowerCase();
    hits = q ? find(q) : [];
    at = hits.length ? 0 : -1;
    list.innerHTML = hits.map((h, i) => `<li role="option" id="find${i}" aria-selected="${i === at}"><span class="find-kind">${h.kind}</span><span class="find-label"${h.plain ? ' style="font-family:inherit"' : ''}>${escapeHtml(h.label)}</span><span class="find-detail">${escapeHtml(h.detail)}</span></li>`).join('')
      || '<li class="none" role="option" aria-selected="false" aria-disabled="true">Nothing found</li>';
    open(!!q);
  }
  function open(on) {
    list.hidden = !on;
    box.setAttribute('aria-expanded', String(on));
    if (on && at >= 0) box.setAttribute('aria-activedescendant', 'find' + at); else box.removeAttribute('aria-activedescendant');
  }
  function pick(i) { const h = hits[i]; if (!h) return; box.value = ''; open(false); box.blur(); h.go(); }
  function move(by) {
    if (!hits.length) return;
    at = (at + by + hits.length) % hits.length;
    [...list.children].forEach((li, i) => li.setAttribute('aria-selected', String(i === at)));
    box.setAttribute('aria-activedescendant', 'find' + at);
  }
  box.addEventListener('input', draw);
  box.addEventListener('focus', () => { if (box.value.trim()) draw(); });
  box.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (list.hidden) draw(); else move(e.key === 'ArrowDown' ? 1 : -1); }
    else if (e.key === 'Enter') { e.preventDefault(); pick(at); }
    else if (e.key === 'Escape' && !list.hidden) { e.preventDefault(); open(false); }
  });
  list.addEventListener('mousedown', (e) => e.preventDefault());   // keeps the box focused until the click
  list.addEventListener('click', (e) => { const li = e.target.closest('li'); if (li) pick([...list.children].indexOf(li)); });
  document.addEventListener('click', (e) => { if (!e.target.closest('#finder')) open(false); });
  return { open };
})();

// ---------- Sending, for every screen ----------
/** What every message takes from the active switch, as it stands under Switches. */
const runBase = () => ({
  terminalId: $('terminalId').value.trim(), acquiringInstitution: $('acquiringInstitution').value.trim(), forwardingInstitution: $('forwardingInstitution').value.trim(),
  pan: $('pan').value.trim(), currencyCode: resolveCcy($('currencyCode').value) || '840', targetId: targetsState.active,
});
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

/** Starts a run on the agent and gives its id. What a plan doesn't include opens the upgrade dialog. */
async function startRun(payload) {
  await saveTargetFields();   // a setting typed a moment ago counts
  let res;
  try { res = await apiFetch('/api/run', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }); }
  catch (e) { throw new Error("SwitchProof isn't answering on this PC. Start it from the Windows menu, then try again."); }
  const d = await res.json();
  if (res.status === 402) showUpgrade(d);
  if (!res.ok) throw new Error(d.error || 'The run did not start');
  return d;
}

/** Sends one transaction and waits for what comes back: the agent's own record of it, plus the job it ran in. */
async function runOne({ from, to, amount, currency, ...spec }) {
  const t = activeTarget();
  const { jobId } = await startRun({
    ...runBase(), count: 1, durationSeconds: 0, rampSeconds: 0, concurrency: 1, amount: amount || amountIn(1, currency || switchCcy()),
    rows: from ? [{ from, to: to || null, amount: amount || null, currency: currency || null }] : [], ...spec,
  });
  for (;;) {
    await sleep(120);
    const d = await (await apiFetch('/api/status?id=' + encodeURIComponent(jobId))).json();
    if (d.status === 'RUNNING') continue;
    const r = (d.recentResults || [])[0] || { error: 'No reply', errorText: (d.recentErrors || [])[0] || 'Nothing came back' };
    noteAnswer(t, !!(r.responseCode || r.mti) || r.error === 'Wrong reply', r.latencyMs, r.errorText);
    loadAuthorizations();
    return { ...r, jobId };
  }
}

// ---------- Switches ----------
let swAdding = false;         // the form is for a switch that isn't saved yet
let swNewEnv = 'test';

function swCards() {
  const a = activeTarget();
  $('targetList').innerHTML = targetsState.targets.map(t => `<button type="button" class="sw-card" data-id="${escapeHtml(t.id)}" aria-pressed="${!swAdding && !!a && t.id === a.id}">
    ${isLive(t) ? '<span class="live-tag">PRODUCTION</span>' : ''}<b>${escapeHtml(t.name)}</b><span>${escapeHtml(stateOf(t)[1])}</span></button>`).join('');
}

function swFill() {
  const t = activeTarget();
  if (!targetsState.targets.length) { if (!swAdding && online) swAdd(true); return; }
  if (swAdding || !t) return;
  const set = (id, v) => { if (document.activeElement !== $(id)) $(id).value = v == null ? '' : v; };
  $('tfId').value = t.id;
  set('tfName', t.name); set('tfHost', t.host); set('tfPort', t.port); set('tfProfile', t.profile || 'flexcube-87');
  fmtLinks(null);
  $('tlsOn').checked = $('tls').value === 'on';
  $('keepOn').checked = $('connection').value === 'keep';
  $('tlsBox').hidden = !$('tlsOn').checked;
  $('keepBox').hidden = !$('keepOn').checked;
  $('defaultsSummary').textContent = [CCY_ALPHA[resolveCcy($('currencyCode').value)] || $('currencyCode').value, 'acquirer ' + ($('acquiringInstitution').value || 'not set')].join(' · ');
  const db = bankDb[t.id];
  $('swMoney').textContent = db && db.configured ? 'bank database' : $('balanceCheck').value !== 'off' ? 'by balance' : 'off';
  $('swRemove').hidden = targetsState.targets.length < 2;
  swEnvShow();
}
function swEnvShow() {
  const live = swAdding ? swNewEnv === 'production' : isLive(activeTarget());
  document.querySelectorAll('.sw-env [data-env]').forEach(b => b.setAttribute('aria-pressed', String((b.dataset.env === 'production') === live)));
  $('swLive').hidden = !live;
}

function swAdd(on) {
  swAdding = on;
  $('swRest').hidden = on; $('swCheck').hidden = on;
  $('tfSave').hidden = !on; $('tfCancel').hidden = !on || !targetsState.targets.length;
  $('swAdd').hidden = on;
  $('tfTitle').textContent = on ? 'Where is the new switch?' : 'Where is it?';
  $('tfMsg').textContent = '';
  if (on) {
    ['tfId', 'tfName', 'tfHost', 'tfPort'].forEach(id => { $(id).value = ''; });
    swNewEnv = 'test';
    swEnvShow();
    if (view === 'switch') $('tfName').focus();
  } else swFill();
  swCards();
}

let swSaving = Promise.resolve(), swTurn = 0;   // the address on its way to SwitchProof: whatever uses it waits for this

/** Saves the address. One save after another, each with what the form said at that moment: a quick second change can't be overtaken by the first. */
function swSave() {
  const msg = (text, cls) => { $('tfMsg').className = 'tf-msg ' + (cls || ''); $('tfMsg').textContent = text; if (cls === 'ok') setTimeout(() => { if ($('tfMsg').textContent === text) $('tfMsg').textContent = ''; }, 4000); };
  const host = $('tfHost').value.trim(), port = Number($('tfPort').value);
  if (!host || !port) { msg('Fill in the address and the port.', 'bad'); return swSaving; }
  const isNew = swAdding, turn = ++swTurn;
  const form = { id: isNew ? null : $('tfId').value, name: $('tfName').value.trim() || host, host, port, profile: $('tfProfile').value || null, makeActive: isNew };
  if (isNew) $('tfSave').disabled = true;   // a double click adds one switch
  msg('Saving…');
  swSaving = swSaving.then(async () => {
    try {
      targetsState = await targetsApi('/api/targets', form);
      if (isNew) {
        const t = activeTarget();
        swAdd(false);
        renderTargets();
        if (swNewEnv === 'production') secSet('env', 'production');
        toast(`${t.name} added`, 'ok');
      } else if (turn === swTurn) renderTargets();   // else a newer change is behind it, and the form shows that one
      msg(isNew ? '' : 'Saved', 'ok');
    } catch (e) { msg(e.message, 'bad'); }
    finally { if (isNew) $('tfSave').disabled = false; }
  });
  return swSaving;
}

function swOpen() { swFill(); swCards(); swDraw(); }
onSp('targets', () => { swFill(); swCards(); swDraw(); });
onSp('answer', swCards);

$('targetList').addEventListener('click', async (e) => {
  const b = e.target.closest('.sw-card');
  if (!b) return;
  if (swAdding) swAdd(false);
  if (b.dataset.id === targetsState.active) return;
  await swSaving;
  await saveTargetFields();
  try { targetsState = await targetsApi('/api/targets/active', { id: b.dataset.id }); $('tfMsg').textContent = ''; renderTargets(); }
  catch (err) { toast(err.message, 'bad'); }
});
$('swAdd').addEventListener('click', () => swAdd(true));
$('tfCancel').addEventListener('click', () => swAdd(false));
$('targetForm').addEventListener('submit', (e) => { e.preventDefault(); swSave(); });
['tfName', 'tfHost', 'tfPort', 'tfProfile'].forEach(id => $(id).addEventListener('change', () => { if (!swAdding) swSave(); }));
document.querySelector('.sw-env').addEventListener('click', (e) => {
  const b = e.target.closest('[data-env]');
  if (!b) return;
  if (swAdding) swNewEnv = b.dataset.env; else secSet('env', b.dataset.env);
  swEnvShow();
  if (!swAdding) { renderBar(); swCards(); }
});
/** Connection options, keys and chip data came with SwitchProof 1.5.0: an older one would drop them without a word. */
function swOldAgent() {
  const old = !!ty.agentVersion && !agentAtLeast('1.5.0');
  for (const id of ['tlsOn', 'keepOn', 'secPinOn', 'secMacOn', 'secChipOn']) $(id).disabled = old;
  $('swOld').hidden = !old;
  $('swOld').textContent = old ? needsVersion('These need', '1.5.0') : '';
}
onSp('version', () => { swOldAgent(); SIM.lock(); });
$('tlsOn').addEventListener('change', () => { secSet('tls', $('tlsOn').checked ? 'on' : 'off'); $('tlsBox').hidden = !$('tlsOn').checked; });
$('keepOn').addEventListener('change', () => { secSet('connection', $('keepOn').checked ? 'keep' : 'each'); $('keepBox').hidden = !$('keepOn').checked; });
$('swDb').addEventListener('click', () => { const t = activeTarget(); if (t) openDbDialog(t); });
$('swRemove').addEventListener('click', async () => {
  const t = activeTarget();
  if (!t || !confirm(`Remove ${t.name}? Its settings, accounts and keys go too. The evidence of past runs stays.`)) return;
  try { targetsState = await targetsApi('/api/targets/delete', { id: t.id }); renderTargets(); toast(`${t.name} removed`, 'ok'); }
  catch (err) { toast(err.message, 'bad'); }
});

// ---------- The connection check: five steps, each with what to change ----------
const CHECKS = ['Reach it', 'Secure it', 'Sign on', 'Try the card', 'Find the account'];
const swSeen = store.get('checks', {});   // target id -> { of, at, steps }
/** The settings a check depends on: it says nothing any more once one of them has changed. */
const swSig = (t) => JSON.stringify([t.host, t.port, t.profile || '', targetSetting(t, 'pin') ? 1 : 0, ...['tls', 'tlsPin', 'connection', 'pan', 'account', 'terminalId', 'acquiringInstitution', 'chip', 'mac', 'pinFormat'].map(k => targetSetting(t, k) || '')]);
const swLast = (t) => { const s = t && swSeen[t.id]; return s && s.of === swSig(t) ? s : null; };
let swBusy = null;                        // the target being checked
let swFixes = [];

/** One step of a line down the page: a dot, a name, what happened. */
const stepLine = (s, i) => `<li class="${s.state}"><div class="tl-line"><span class="tl-dot">${s.state === 'ok' || s.state === 'bad' ? `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="${MARKS[s.state]}"/></svg>` : ''}</span></div>
  <div class="tl-b"><b>${escapeHtml(s.name)}</b>${s.text ? `<span>${escapeHtml(s.text)}</span>` : ''}${s.tech ? `<span class="tech mono">${escapeHtml(s.tech)}</span>` : ''}${s.fix ? `<button type="button" class="b sm" data-fix="${i}">${escapeHtml(s.fix)}</button>` : ''}</div></li>`;

function swDraw(steps) {
  const t = activeTarget();
  if (!t) return;
  if (!steps && swBusy === t.id) return;   // the check draws itself while it goes on
  const seen = swLast(t), before = !!swSeen[t.id], list = steps || (seen && seen.steps) || CHECKS.map(name => ({ name, state: 'wait' }));
  $('swChecks').innerHTML = list.map(stepLine).join('');
  if (!steps && !seen) swFixes = [];
  const busy = swBusy === t.id, bad = list.some(s => s.state === 'bad'), all = list.every(s => s.state === 'ok');
  $('swCheckHead').textContent = busy ? 'Checking' : bad ? 'Not ready yet' : all ? 'Ready to test' : seen ? 'It answers' : before ? 'Changed since the check' : 'Not checked yet';
  $('swCheckBtn').textContent = busy ? 'Checking' : before ? 'Check again' : 'Check';
  $('swCheckBtn').disabled = busy;
  $('swCheckNote').textContent = busy ? '' : seen ? `Checked ${ago(seen.at)}.` : 'Signs on, then asks the balance of your account. No money moves.';
}

/** What a failed first message usually means, and the setting to change. */
function swNoAnswer(r) {
  const text = r.errorText || r.error || '';
  if (/closed|reset|dropped|cut/.test(text) && $('tls').value !== 'on')
    return { name: 'The switch hung up', text: 'It may expect a secure connection, or another message format.', tech: text, fix: 'Turn on TLS', act: () => { secSet('tls', 'on'); swFill(); return true; } };
  if (/closed|reset|dropped|cut|Unreadable/.test(text))
    return { name: 'The switch hung up', text: 'It may expect another message format.', tech: text, fix: 'Choose the format', act: () => { $('tfProfile').focus(); } };
  return { name: 'No answer', text: 'It took the message and said nothing. Is the message format right?', tech: text, fix: 'Choose the format', act: () => { $('tfProfile').focus(); } };
}

async function swRun() {
  if (swBusy) return;
  await swSaving;   // the address may have been changed a moment ago
  await saveTargetFields();
  const t = activeTarget();
  if (!t || swBusy) return;
  swBusy = t.id;
  const steps = CHECKS.map(name => ({ name, state: 'wait' }));
  const draw = () => { if ((activeTarget() || {}).id === t.id) swDraw(steps); };
  const set = (i, state, x) => { Object.assign(steps[i], { state, text: '', tech: '', fix: '' }, x); draw(); };
  /** Runs one step after another; a step gives false when the rest can't be tried. */
  const go = async () => {
    set(0, 'busy');
    const r = await new Promise(done => testTarget({ id: t.id }, done));
    const secure = $('tls').value === 'on', tlsFailed = !r.ok && /^TLS/.test(r.error || '');
    if (!r.ok && !tlsFailed) {
      noteAnswer(t, false, null, r.error);
      set(0, 'bad', { name: 'Nobody answers', text: `Is ${t.host} port ${t.port} right, and does the firewall let this PC through?`, tech: r.error, fix: 'Change the address', act: () => { $('tfHost').focus(); $('tfHost').select(); } });
      return;
    }
    set(0, 'ok', { name: 'Reached', text: r.ms != null && !secure ? `In ${r.ms} ms` : '', tech: `${t.host}:${t.port}` });
    if (tlsFailed) {
      const print = (r.error.match(/fingerprint ([0-9A-F:]{95})/) || [])[1];
      set(1, 'bad', print
        ? { name: 'This PC does not know its certificate', text: 'Compare the fingerprint with the switch team, then accept it.', tech: r.error, fix: 'It is ours, accept it', act: () => { secSet('tlsPin', print); return true; } }
        : { name: 'No secure connection', text: 'The switch may not use TLS on this port.', tech: r.error, fix: 'Turn off TLS', act: () => { secSet('tls', 'off'); swFill(); return true; } });
      return;
    }
    set(1, 'ok', secure ? { name: 'Secure', text: r.certificate ? 'Certificate accepted' : '', tech: [r.tls, r.certificate].filter(Boolean).join(', ') } : { name: 'Not encrypted', text: 'Plain connection, as set' });

    // From here on messages go out: a production switch is asked for by name first.
    if (!await confirmLive('Sign on and ask one balance', t)) { set(2, 'wait', { text: 'Not tried' }); return; }
    set(2, 'busy');
    const s = await runOne({ type: 'SIGNON' });
    if (!(s.responseCode || s.mti)) { set(2, 'bad', swNoAnswer(s)); return; }
    if (!s.ok) {
      set(2, 'bad', s.error === 'Wrong reply'
        ? { name: 'It answered something else', text: s.errorText, fix: 'Choose the format', act: () => { $('tfProfile').focus(); } }
        : { name: 'The switch sent back an error', text: s.responseCode === '30' || s.responseCode === '904' ? 'It does not read this message format.' : codeWord(s.responseCode), tech: `F39 ${s.responseCode}`, fix: 'Choose the format', act: () => { $('tfProfile').focus(); } });
      return;
    }
    set(2, 'ok', { name: 'Signed on', text: `Answered in ${s.latencyMs} ms`, tech: `${s.mti || '0810'}${s.responseCode ? ', F39 ' + s.responseCode : ''}` });

    const acc = $('account').value.trim();
    if (!acc) { set(3, 'wait', { text: 'Fill in an account to try the card.', fix: 'Fill it in', act: () => { $('account').focus(); } }); return; }
    set(3, 'busy');
    const b = await runOne({ type: 'BALANCE_INQUIRY', from: acc });
    const tech = `F39 ${b.responseCode || 'none'}, RRN ${b.rrn || ''}`;
    if (!b.responseCode) { set(3, 'bad', { name: 'No answer', text: b.errorText || 'The balance question got no reply.', tech }); return; }
    const noAccount = ['39', '52', '53'].includes(b.responseCode);
    if (!b.ok && !noAccount) {
      const pin = ['55', '75', '117', '106'].includes(b.responseCode);
      set(3, 'bad', { name: codeWord(b.responseCode), text: pin ? 'Check the test PIN and the PIN key.' : SAMPLE_PANS.has($('pan').value.trim()) ? 'The card is still the sample that came with SwitchProof.' : `Answer ${b.responseCode} for card ${maskCard($('pan').value)}.`, tech,
        fix: pin ? 'Check the PIN' : 'Change the card', act: () => { const el = pin && !$('secPinBody').hidden ? $('pin') : $('pan'); el.focus(); el.select(); } });
      return;
    }
    set(3, 'ok', { name: 'Card works', text: $('pin').value ? 'PIN accepted' : '', tech });
    if (noAccount) { set(4, 'bad', { name: 'No such account', text: `The switch does not know ${acc}.`, tech, fix: 'Change the account', act: () => { $('account').focus(); $('account').select(); } }); return; }
    const bal = (b.balances || []).find(x => /avail/i.test(x.label)) || (b.balances || [])[0];
    set(4, 'ok', { name: 'Account found', text: bal ? `Holds ${fmtAmt(bal.amount, bal.currency)} ${CCY_ALPHA[bal.currency] || bal.currency}` : '', tech: bal ? 'F54 ' + bal.label : '' });
  };
  try { await go(); }
  catch (e) { const i = steps.findIndex(s => s.state === 'busy'); if (i >= 0) set(i, 'bad', { name: 'It stopped', text: e.message }); }
  swBusy = null;
  swFixes = steps.map(s => s.act);
  swSeen[t.id] = { of: swSig(activeTarget() && activeTarget().id === t.id ? activeTarget() : t), at: Date.now(), steps: steps.map(({ act, ...s }) => s) };
  store.set('checks', swSeen);
  draw();
  if ((activeTarget() || {}).id !== t.id) swDraw();
  tell('answer');
}
const maskCard = (p) => { const s = String(p).trim(); return s.length > 10 ? s.slice(0, 6) + '••••' + s.slice(-4) : s; };

$('swCheckBtn').addEventListener('click', swRun);
document.addEventListener('sp:keys', (e) => { const s = swSeen[e.detail]; if (s) { s.of = ''; store.set('checks', swSeen); swDraw(); } });   // another key: look again
$('swChecks').addEventListener('click', (e) => {
  const b = e.target.closest('[data-fix]');
  if (!b) return;
  const act = swFixes[+b.dataset.fix];
  if (act && act() === true) swRun(); else if (!act) swRun();   // a check from an earlier visit: look again first
});

// ---------- Runs of test cases: the evidence the agent keeps ----------
const RUNS = (() => {
  let list = [];                 // the agent's list, newest first: id, status, target, tester, startedAt, finishedAt, summary
  const full = new Map();        // run id -> the whole run, once it has ended
  const startOf = (r) => Date.parse(String(r.startedAt || '').replace(' ', 'T')) || 0;
  let read = false;             // whether the list has been read at all
  async function load() { try { list = (await uatApi('/api/uat/runs')).runs || []; read = true; } catch (e) { /* shown by the bar */ } return list; }
  async function get(id) {
    if (full.has(id)) return full.get(id);
    const run = await uatApi('/api/uat/run?id=' + encodeURIComponent(id));
    if (run.status !== 'RUNNING') full.set(id, run);
    return run;
  }
  const keep = (run) => full.set(run.id, run);
  const forget = (id) => { full.delete(id); list = list.filter(r => r.id !== id); };
  const all = () => list;
  const on = (t) => list.filter(r => sameSwitch(targetOf(r.target), t));
  return { load, get, keep, forget, all, on, cached: () => [...full.values()], startOf, read: () => read };
})();

const caseResults = new Map();   // case id -> { run, c }: its newest result on the active switch
let resultsFor = null;           // the switch they are of
const RUNS_READ = 12;            // how far back a case's last result is looked for

/** Reads each case's newest result, newest run first, until every case of the library has one. */
async function loadCaseResults() {
  const t = activeTarget();
  if (!t) return;
  if (resultsFor !== t.id) { caseResults.clear(); resultsFor = t.id; }
  await RUNS.load();
  const found = new Map();
  for (const r of RUNS.on(t).filter(x => x.status !== 'RUNNING').slice(0, RUNS_READ)) {
    if (casesLoaded && uatCases.length && uatCases.every(c => found.has(c.id))) break;
    let run;
    try { run = await RUNS.get(r.id); } catch (e) { continue; }
    if ((activeTarget() || {}).id !== t.id) return;   // another switch was picked meanwhile
    if (wasEdited(run)) continue;
    for (const c of run.cases) if (!found.has(c.caseId) && (c.status === 'PASS' || c.status === 'FAIL')) found.set(c.caseId, { run, c });
  }
  caseResults.clear();
  for (const [k, v] of found) caseResults.set(k, v);
  tell('results');
}

const STEP_KEYS = ['action', 'from', 'to', 'amount', 'currency', 'settleAmount', 'ofRrn', 'pan', 'remote', 'source', 'proc', 'expect'];
/** A run whose evidence file was edited since: it counts for nothing, on the cases or towards sign-off. */
const wasEdited = (run) => !!run.seal && run.seal.ok === false;
const sameSteps = (a, b) => a.length === b.length && a.every((s, i) => STEP_KEYS.every(k => String(s[k] || '') === String((b[i] || {})[k] || '')));
const noAnswer = (s) => s.status === 'ERROR' && /No reply|closed|reset|dropped|cut the connection|Cannot connect|TLS/.test(s.error || '');

/** Where a case stands: ok, bad, warn (no answer) or none, and whether its steps changed since it ran. */
function caseState(c) {
  const live = ucLive && ucLive.cases.find(x => x.caseId === c.id);
  if (live && live.status === 'RUNNING') return { s: 'busy', word: 'running' };
  if (live && live.status === 'PENDING' && uatRunning) return { s: 'none', word: 'waiting' };
  const r = live && live.status !== 'PENDING' ? { run: ucLive, c: live } : caseResults.get(c.id);
  if (!r) return { s: 'none', word: 'not run yet' };
  const changed = !sameSteps(c.steps, r.c.definition || []);
  if (changed) return { s: 'none', word: 'changed since its run', changed, r };
  if (r.c.status === 'PASS') return { s: 'ok', word: 'passed', r };
  return r.c.steps.some(s => s.status === 'FAIL') || !r.c.steps.some(noAnswer) ? { s: 'bad', word: 'failed', r } : { s: 'warn', word: 'got no answer', r };
}
const needsLook = (c) => { const st = caseState(c); return st.s === 'bad' || st.s === 'warn' || !!st.changed; };

// ---------- Test cases ----------
let ucSel = null;             // the case on the right
let ucShow = null;            // 'look' or 'all'; until one is picked, whichever has something to show
let ucLive = null;            // the run that is going on, or has just ended on this switch
let ucAdding = false;

/** What a step says in words. from / to: what stands before the account. */
const SAY = {
  WITHDRAWAL: ['Withdraw', 'from'], PURCHASE: ['Buy for', 'from'], TRANSFER: ['Move', 'from', 'to'], CASH_DEPOSIT: ['Pay in', 'to'], REFUND: ['Refund', 'to'],
  BALANCE_INQUIRY: ['Ask the balance', 'of'], MINI_STATEMENT: ['Ask the last entries', 'of'], PIN_CHANGE: ['Change the PIN', 'for'], BILL_PAYMENT: ['Pay a bill of', 'from', 'to'],
  CASH_ADVANCE: ['Advance', 'from'], PURCHASE_CASHBACK: ['Buy with cash back for', 'from'], OFFLINE_PURCHASE: ['Report an offline purchase of', 'from'],
  SIGNON: ['Sign on'], SIGNOFF: ['Sign off'],
};
const sayOf = (id) => SAY[id] || (() => { const t = TYPES.find(x => x.id === id), base = (t && SAY[t.base]) || ['', 'from']; return [t ? t.name + (MONEY(t) ? ' of' : '') : id, base[1], base[2]]; })();
const accShown = (a) => (!a ? '' : a.startsWith('@') || document.body.dataset.detail === 'technical' || a.length < 8 ? a : '••' + a.slice(-4));
const switchCcy = () => resolveCcy($('currencyCode').value) || '840';

/** The step a settlement or reversal acts on: the nearest one above that moved money. */
function parentStep(steps, i) {
  for (let k = i - 1; k >= 0; k--) if (!FOLLOW_ONS.includes(steps[k].action) && MONEY(typeById(steps[k].action))) return k + 1;
  return 0;
}

/** A settlement always names its amount: all of the step it settles, unless another amount was typed. */
function settleAll(steps, i) { const n = parentStep(steps, i); if (n && steps[n - 1].amount) steps[i].settleAmount = steps[n - 1].amount; }

/** Answers a step can expect: the usual ones for this switch's version of ISO 8583, and whatever the case has now. */
function expectOptions(now) {
  const v = versionDigit(profileOf(activeTarget()).version);
  const codes = v === '0' ? ['00', '10', '05', '12', '13', '14', '39', '51', '54', '55', '57', '61', '75', '91', '94', '96'] : ['000', '002', '100', '101', '106', '110', '111', '116', '117', '121', '400', '911'];
  const one = (c) => `<option value="${escapeHtml(c)}"${c === now ? ' selected' : ''}>${escapeHtml(/^\w+$/.test(c) ? `${c} ${codeWord(c)}` : expectWords(c))}</option>`;
  return (codes.includes(now) ? '' : one(now)) + codes.map(one).join('') + '<option value="__edit">Something else…</option>';
}
const expectWords = (e) => { const list = String(e || '').replace(/^!/, '').split(','); return (String(e).startsWith('!') ? 'Not ' : '') + (list.length === 1 ? `${list[0]} ${codeWord(list[0])}` : list.join(' or ')); };
const okCode = () => (versionDigit(profileOf(activeTarget()).version) === '0' ? '00' : '000');

function ucOpen(sub) {
  if (sub && sub !== ucSel) { ucSel = sub; ucAdding = false; }
  if (!casesLoaded) loadCases(); else ucDraw();
  loadCaseResults();
}
/** Opens the test cases with one of them on the right. */
function showCase(id) { ucSel = id; ucAdding = false; if (ucShow === 'look' && !uatCases.some(c => c.id === id && needsLook(c))) ucShow = 'all'; showView('uat', id); }

function ucDraw() {
  if (view !== 'uat') return;
  const t = activeTarget(), all = uatCases, states = new Map(all.map(c => [c.id, caseState(c)]));
  const look = all.filter(needsLook), passed = all.filter(c => states.get(c.id).s === 'ok').length, ran = all.filter(c => states.get(c.id).r).length;
  const run = uatRunning && ucLive, done = run ? run.cases.filter(c => c.status === 'PASS' || c.status === 'FAIL').length : 0;

  $('ucHead').textContent = run ? (run.stopping ? 'Stopping after this message' : `Running ${Math.min(run.cases.length, done + 1)} of ${run.cases.length}`)
    : !all.length ? (casesLoaded ? 'No test cases yet' : 'Test cases') : ran ? `${passed} of ${plural(all.length, 'case')} ${all.length === 1 ? 'passes' : 'pass'}` : plural(all.length, 'test case');
  const words = { ok: 'passed', bad: 'failed', warn: 'got no answer', none: 'not run', busy: 'running' };
  $('ucStrip').innerHTML = all.map(c => `<i class="${states.get(c.id).s}" title="${escapeHtml(`${c.id} ${states.get(c.id).word}`)}"></i>`).join('');
  $('ucStrip').setAttribute('aria-label', `${passed} of ${all.length} passed, ${look.length} need a look`);
  $('ucStrip').hidden = !all.length;
  $('uatTargetLine').textContent = t ? `on ${t.name}` : '';
  const d = (t && t.defaults) || {};
  $('uatDefaults').textContent = t ? `card ${maskCard(targetSetting(t, 'pan'))}, terminal ${targetSetting(t, 'terminalId')}, acquirer ${d.acquiringInstitution || targetSetting(t, 'acquiringInstitution')}` : '';

  // which cases the button runs: the ticked ones, else all; the Free plan takes ten at a time, the ones that still need it first
  for (const id of [...uatSelected]) if (!all.some(c => c.id === id)) uatSelected.delete(id);
  const picked = ucToRun(), cap = uatCap();
  $('uatRunBtn').textContent = run ? 'Running' : uatSelected.size ? `Run ${uatSelected.size} chosen` : cap && all.length > cap ? `Run ${picked.length}` : `Run all${all.length ? ' ' + all.length : ''}`;
  $('uatRunBtn').disabled = !!run || !picked.length || !t;
  $('uatStopBtn').hidden = !run || !agentAtLeast('1.6.0');
  $('uatRunBtn').hidden = !$('uatStopBtn').hidden;
  $('uatStopBtn').disabled = !!(run && run.stopping); $('uatStopBtn').textContent = run && run.stopping ? 'Stopping' : 'Stop';
  $('ucRoles').hidden = true;
  const missing = t ? caseRoles(uatSelected.size ? all.filter(c => uatSelected.has(c.id)) : all).filter(r => !(t.accounts || {})[r]) : [];
  if (missing.length && all.length) {
    $('ucRoles').hidden = false;
    $('ucRoles').innerHTML = `<div><b>${missing.length === 1 ? 'One account is' : inWords(missing.length) + ' accounts are'} missing on ${escapeHtml(t.name)}:</b> <span class="mono">${missing.slice(0, 5).map(r => '@' + escapeHtml(r)).join(', ')}${missing.length > 5 ? '…' : ''}</span>. Steps that use ${missing.length === 1 ? 'it' : 'them'} are skipped.</div><button type="button" class="b sm" data-roles>Fill in</button>`;
  }

  const show = ucShow || (look.length ? 'look' : 'all'), q = $('caseSearch').value.trim().toLowerCase();
  $('ucLook').setAttribute('aria-pressed', String(show === 'look'));
  $('ucAll').setAttribute('aria-pressed', String(show === 'all'));
  $('ucLook').textContent = `Need a look ${look.length}`;
  $('caseCount').textContent = all.length;
  const shown = (show === 'look' ? look : all).filter(c => !q || [c.id, c.name, c.description, c.category].some(v => v && String(v).toLowerCase().includes(q)));
  $('caseList').innerHTML = shown.map(c => {
    const st = states.get(c.id);
    return `<li class="${c.id === ucSel ? 'on' : ''}"><label class="tick"><input type="checkbox" data-pick="${escapeHtml(c.id)}"${uatSelected.has(c.id) ? ' checked' : ''}><span class="sr-only">Choose ${escapeHtml(c.id)}</span></label>
      <button type="button" data-case="${escapeHtml(c.id)}"${c.id === ucSel ? ' aria-current="true"' : ''} title="${escapeHtml(st.word)}">${mk(st.s === 'busy' ? 'none' : st.s)}<span class="nm">${escapeHtml(c.name)}</span><span class="id">${escapeHtml(c.id)}</span></button></li>`;
  }).join('') || `<li class="quiet pad">${!casesLoaded ? 'Loading…' : !all.length ? 'Add a case, or import a spreadsheet.' : q ? 'No case matches.' : 'Nothing needs a look.'}</li>`;
  $('caseAll').checked = shown.length > 0 && shown.every(c => uatSelected.has(c.id));
  $('caseAll').indeterminate = !$('caseAll').checked && shown.some(c => uatSelected.has(c.id));
  $('ucBulk').hidden = !uatSelected.size;
  $('uatSummary').textContent = `${plural(uatSelected.size, 'case')} chosen`;
  $('caseDeleteBtn').disabled = !uatSelected.size;
  store.set('uatSelected', [...uatSelected]);

  if (casesLoaded && !all.some(c => c.id === ucSel)) ucSel = (shown[0] || all[0] || {}).id || null;
  if (!$('ucCase').contains(document.activeElement) || !document.activeElement.matches('input')) ucDrawCase();
  document.querySelectorAll('#caseList li').forEach(li => li.classList.toggle('on', !!li.querySelector(`[data-case="${CSS.escape(ucSel || '')}"]`)));
}
const uatCap = () => (license.limits || {}).uatCases || 0;
function ucToRun() {
  if (uatSelected.size) return [...uatSelected];
  const cap = uatCap(), all = uatCases;
  if (!cap || all.length <= cap) return all.map(c => c.id);
  const waiting = all.filter(c => caseState(c).s !== 'ok');
  return (waiting.length ? waiting : all).slice(0, cap).map(c => c.id);
}

/** One step: what it does, what it should answer, what it did answer. */
function stepHtml(c, s, i, st, ran) {
  const type = typeById(s.action), follow = FOLLOW_ONS.includes(s.action), [verb, before, second] = follow ? [] : sayOf(s.action);
  const acc = (a, k) => (a ? `<span class="mono" title="${escapeHtml(a)}">${escapeHtml(accShown(a))}</span>` : `<button type="button" class="t-link bad" data-edit>${k}</button>`);
  const ccy = CCY_ALPHA[s.currency || switchCcy()] || s.currency || '';
  let say;
  if (follow) {
    const n = parentStep(c.steps, i), what = s.ofRrn ? `<span>RRN</span> <span class="mono">${escapeHtml(s.ofRrn)}</span>` : `<span>${n ? 'step ' + n : 'the step above'}</span>`;
    say = `<span>${s.action === 'REVERSAL' ? 'Reverse' : 'Settle'}</span>${what}${s.action === 'COMPLETION' ? `<span>for</span><input type="text" inputmode="decimal" aria-label="Amount to settle" data-f="settleAmount" value="${escapeHtml(s.settleAmount || '')}" placeholder="all of it">` : ''}`;
  } else {
    say = `<span>${escapeHtml(verb)}</span>${MONEY(type) ? `<input type="text" inputmode="decimal" aria-label="Amount" data-f="amount" value="${escapeHtml(s.amount || '')}" placeholder="${escapeHtml($('amount').value || '10.00')}"><span class="mono">${escapeHtml(ccy)}</span>` : ''}
      ${before ? `<span>${before}</span>${acc(s.from, 'which account?')}` : ''}${second ? `<span>${second}</span>${acc(s.to, 'which account?')}` : ''}
      ${s.source ? `<span class="quiet">as ${escapeHtml(srcName(activeTarget(), s.source))}</span>` : ''}${s.pan ? `<span class="quiet">with card</span> <span class="mono">${escapeHtml(maskCard(s.pan))}</span>` : ''}`;
  }
  const r = ran && ran.steps[i], live = st.s === 'busy';
  let got = '', extra = '';
  if (live && (!r || !r.status)) got = `<div class="uc-got none">${mk('none')}<span><b>${ran && ran.steps.length === i ? 'Waiting for an answer' : 'Waiting'}</b></span></div>`;
  else if (!r || st.changed) got = `<div class="uc-got none">${mk('none')}<span><b>${st.changed ? 'Changed, run it again' : 'Not run yet'}</b></span></div>`;
  else {
    const lost = noAnswer(r), kind = r.status === 'PASS' ? 'ok' : r.status === 'FAIL' ? 'bad' : 'warn';
    const word = lost ? 'No answer' : r.status === 'SKIPPED' ? 'Skipped' : r.status === 'ERROR' ? 'Not sent' : `${r.actual} ${codeWord(r.actual)}`;
    got = `<div class="uc-got ${kind}">${mk(kind)}<span><b>${escapeHtml(word)}</b><small>${escapeHtml(lost ? (r.latencyMs ? 'after ' + fmtDur(r.latencyMs) : '') : r.latencyMs != null && r.status !== 'SKIPPED' ? fmtDur(r.latencyMs) : '')}</small></span></div>`;
    extra = `<span class="tech mono uc-in">${escapeHtml([[r.mti, r.respMti].filter(Boolean).join(' to '), r.procCode, r.actual && r.actual.length < 4 && r.actual !== '--' && r.actual !== 'ERR' ? 'F39 ' + r.actual : '', r.rrn ? 'RRN ' + r.rrn : '', r.authCode ? 'F38 ' + r.authCode : ''].filter(Boolean).join(', '))}</span>`;
    if (r.error && !lost) extra += `<span class="uc-in ${kind === 'bad' ? 'bad-t' : 'warn-t'}">${escapeHtml(r.error)}</span>`;
    if (r.approvedAmount) extra += `<span class="uc-in quiet">Approved for ${escapeHtml(r.approvedAmount)} ${escapeHtml(ccy)}</span>`;
    if (r.money) extra += `<div class="uc-in">${uatMoney(r, st.r.run.targetId)}</div>`;
    if (kind === 'bad' && !r.wrongReply && r.actual && r.actual.length < 5 && !uatRunning) extra += `<div class="acts uc-in"><button type="button" class="b sm" data-accept="${escapeHtml(r.actual)}">Accept ${escapeHtml(r.actual)} as right</button>${follow ? '' : '<button type="button" class="t-link" data-alone>Send this step by itself</button>'}</div>`;
    if (lost && !uatRunning) extra += `<div class="acts uc-in"><button type="button" class="b sm" data-again>Try again</button><a class="t-link" href="#results/open">See open transactions</a></div>`;
  }
  const icon = follow ? `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${s.action === 'REVERSAL' ? 'M4 12a8 8 0 1 0 2.6-5.9M4 4v5h5' : 'M4 12.5l5 5L20 6.5'}"/></svg>` : typeIcon(type);
  return `<li class="uc-step" data-i="${i}"><div class="uc-row">
      <div class="uc-what">${icon}<div class="uc-say">${say}</div></div>
      <label class="uc-exp"><span class="sr-only">Expected answer</span><select data-f="expect">${expectOptions(s.expect || okCode())}</select></label>
      ${got}</div>${extra}</li>`;
}

function ucDrawCase() {
  const c = uatCases.find(x => x.id === ucSel), box = $('ucCase');
  box.hidden = !c;
  if (!c) return;
  const st = caseState(c), live = ucLive && ucLive.cases.find(x => x.caseId === c.id), ran = st.s === 'busy' ? live : (st.r || {}).c;
  const has = c.steps.some(s => !FOLLOW_ONS.includes(s.action) && MONEY(typeById(s.action))), last = parentStep(c.steps, c.steps.length);
  const addable = [['WITHDRAWAL', 'Withdraw'], ['PURCHASE', 'Purchase'], ['TRANSFER', 'Transfer'], ['REFUND', 'Refund'], ['BALANCE_INQUIRY', 'Balance']].concat(has ? [['COMPLETION', `Settle step ${last}`], ['REVERSAL', `Reverse step ${last}`]] : []);
  const notes = [c.description, c.precondition && 'First: ' + c.precondition, c.expectedResult && 'Expected: ' + c.expectedResult].filter(Boolean);
  box.innerHTML = `<div class="uc-h"><div><h2 class="h2">${escapeHtml(c.name)}</h2>${notes.map(n => `<p class="quiet">${escapeHtml(n)}</p>`).join('')}</div>
      <div class="v-acts"><button type="button" class="b" data-run${uatRunning ? ' disabled' : ''}>Run this case</button>
        <details class="drop-menu"><summary class="b" aria-label="More for this case">More</summary><div class="drop-body"><button type="button" data-edit>Edit everything</button><button type="button" data-copy>Make a copy</button><button type="button" data-del>Delete</button></div></details></div></div>
    <div class="uc-cap" aria-hidden="true"><span>Step</span><span>Expect</span><span>Got${st.r && !uatRunning ? ', ' + escapeHtml(whenOf(RUNS.startOf(st.r.run)).toLowerCase()) : ''}</span></div>
    <ol class="uc-steps">${c.steps.map((s, i) => stepHtml(c, s, i, st, ran)).join('')}</ol>
    <div class="uc-add">${ucAdding ? addable.map(([a, n]) => `<button type="button" class="b sm" data-step="${a}">${escapeHtml(n)}</button>`).join('') + '<button type="button" class="b sm dash" data-edit>Others…</button>' : '<button type="button" class="b sm dash" data-add>Add a step</button>'}</div>
    ${agentAtLeast('1.5.1') ? '<p class="uc-foot">Each answer must also match its request: trace number, RRN, amount and currency.</p>' : ''}`;
}

/** Saves a case that was changed in place: shown at once and sent one after the other, so a quick second change builds on the first. */
let ucSaves = 0, ucSaving = Promise.resolve(true);
function ucSave(c) {
  const turn = ++ucSaves;
  uatCases = uatCases.map(x => (x.id === c.id ? c : x));
  renderCases();
  return (ucSaving = ucSaving.then(async () => {
    try {
      const d = await uatApi('/api/uat/cases', { case: c });
      if (turn === ucSaves) { uatCases = d.cases; renderCases(); }
      return true;
    } catch (e) { toast(e.message, 'bad'); await loadCases(); return false; }
  }));
}
/** Runs cases once what was changed in them is saved. */
const ucRun = (ids) => ucSaving.then(() => startUatRun(ids));
const ucCurrent = () => { const c = uatCases.find(x => x.id === ucSel); return c && JSON.parse(JSON.stringify(c)); };

$('caseList').addEventListener('click', (e) => { const b = e.target.closest('[data-case]'); if (b) { ucSel = b.dataset.case; ucAdding = false; history.replaceState(null, '', '#cases/' + encodeURIComponent(ucSel)); viewSub = ucSel; ucDraw(); } });
$('caseList').addEventListener('change', (e) => { const id = e.target.dataset.pick; if (!id) return; if (e.target.checked) uatSelected.add(id); else uatSelected.delete(id); ucDraw(); });
$('caseAll').addEventListener('change', () => {
  const on = $('caseAll').checked;
  $('caseList').querySelectorAll('[data-pick]').forEach(b => { if (on) uatSelected.add(b.dataset.pick); else uatSelected.delete(b.dataset.pick); });
  ucDraw();
});
$('caseSearch').addEventListener('input', ucDraw);
$('ucLook').addEventListener('click', () => { ucShow = 'look'; ucDraw(); });
$('ucAll').addEventListener('click', () => { ucShow = 'all'; ucDraw(); });
$('uatRunBtn').addEventListener('click', () => ucRun(ucToRun()));
$('uatStopBtn').addEventListener('click', async () => {
  if (!uatRunId) return;
  $('uatStopBtn').disabled = true;
  try { await uatApi('/api/uat/stop', { id: uatRunId }); } catch (e) { toast(e.message, 'bad'); $('uatStopBtn').disabled = false; }
});
$('ucRoles').addEventListener('click', (e) => { if (!e.target.closest('[data-roles]')) return; showView('switch'); $('rolesBox').open = true; $('rolesBox').scrollIntoView({ block: 'center' }); const el = $('rolesGrid').querySelector('.need input'); if (el) el.focus({ preventScroll: true }); });

$('ucCase').addEventListener('change', async (e) => {
  const f = e.target.dataset.f, li = e.target.closest('.uc-step');
  if (!f || !li) return;
  const c = ucCurrent(), s = c.steps[+li.dataset.i], v = e.target.value.trim();
  if (v === '__edit') { openCaseEditor(c); ucDrawCase(); return; }
  if (f !== 'expect') {
    const n = v.replace(/,/g, '');
    if (n && (!isFinite(Number(n)) || Number(n) <= 0)) { toast('Enter an amount, such as 10.00', 'bad'); ucDrawCase(); return; }
    const wrong = n && amountProblem(n, s.currency || switchCcy());
    if (wrong) { toast(wrong, 'bad'); ucDrawCase(); return; }
    if (n) s[f] = n; else delete s[f];
    if (f === 'settleAmount' && !n && !s.ofRrn) settleAll(c.steps, +li.dataset.i);
  } else s.expect = v;
  e.target.blur();
  await ucSave(c);
});
$('ucCase').addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('input')) { e.preventDefault(); e.target.blur(); } });
$('ucCase').addEventListener('click', async (e) => {
  const b = e.target.closest('button'), c = ucCurrent();
  if (!b || !c) return;
  const li = b.closest('.uc-step'), i = li ? +li.dataset.i : -1, d = b.dataset;
  if ('run' in d || 'again' in d) ucRun([c.id]);
  else if ('edit' in d) openCaseEditor(c);
  else if ('copy' in d) openCaseEditor(c, true);
  else if ('del' in d) {
    if (!confirm(`Delete ${c.id}, ${c.name}? The evidence of past runs stays.`)) return;
    try { uatCases = (await uatApi('/api/uat/cases/delete', { ids: [c.id] })).cases; uatSelected.delete(c.id); ucSel = null; renderCases(); } catch (err) { toast(err.message, 'bad'); }
  } else if ('accept' in d) { c.steps[i].expect = d.accept; if (await ucSave(c)) toast(`${c.id} now expects ${d.accept}. Run it again to have it on the evidence.`, 'ok'); }
  else if ('alone' in d) { const s = c.steps[i]; showView('send'); sdFill({ type: s.action, amount: s.amount, currency: s.currency, from: roleAccount(s.from), to: roleAccount(s.to), pan: s.pan, source: s.source }); }
  else if ('add' in d) { ucAdding = true; ucDrawCase(); }
  else if ('step' in d) {
    ucAdding = false;
    const s = { action: d.step, expect: okCode() }, prev = [...c.steps].reverse().find(x => x.from);
    if (!FOLLOW_ONS.includes(d.step)) {
      s.from = prev ? prev.from : $('account').value.trim();
      if (MONEY(typeById(d.step))) { s.amount = ([...c.steps].reverse().find(x => x.amount) || {}).amount || $('amount').value; if (prev && prev.currency) s.currency = prev.currency; }
    }
    c.steps.push(s);
    if (d.step === 'COMPLETION') settleAll(c.steps, c.steps.length - 1);
    // an account is still open: the editor has a place for it
    if (!FOLLOW_ONS.includes(d.step) && (!s.from || TWO_ACCOUNT_ACTIONS.includes(d.step))) { openCaseEditor(c); return; }
    await ucSave(c);
  }
});
/** The account behind @ROLE on the active switch; anything else as it is. */
const roleAccount = (a) => (a && a.startsWith('@') ? ((activeTarget() || {}).accounts || {})[a.slice(1)] || '' : a || '');

onSp('cases', () => { ucDraw(); renderRoles(); });
onSp('results plan detail version', ucDraw);
onSp('targets', () => { if (resultsFor !== (activeTarget() || {}).id) { caseResults.clear(); ucLive = null; if (view === 'uat' || view === 'main') loadCaseResults(); } ucDraw(); });
document.addEventListener('sp:uat', async (e) => {
  const run = e.detail, t = activeTarget();
  ucLive = run && sameSwitch(targetOf(run.target), t) ? run : null;
  if (run) {
    for (const c of run.cases) for (const s of c.steps) if (s.sentAt || s.latencyMs != null) lastAnswer(run, s);
    if (run.status !== 'RUNNING') {
      RUNS.keep(run);
      const s = run.summary || {};
      toast(run.stopped ? `Stopped: ${s.pass || 0} passed, ${s.pending || 0} not run` : `${s.pass || 0} of ${s.total || 0} passed`, s.fail ? 'bad' : 'ok');
      loadAuthorizations();
      ucDraw();
      await loadCaseResults();
      ucLive = null;
      // what needs a look opens by itself, unless you are looking at one already
      const look = run.cases.map(c => uatCases.find(x => x.id === c.caseId)).filter(c => c && needsLook(c));
      if (look.length && ucShow !== 'all' && !look.some(c => c.id === ucSel)) ucSel = look[0].id;
    }
  }
  ucDraw();
});
/** A step of a run says whether the switch answers, once. */
const answered = new Set();
function lastAnswer(run, s) {
  const key = run.id + s.rrn + s.no;
  if (!s.rrn || answered.has(key)) return;
  answered.add(key);
  noteAnswer(targetOf(run.target), !noAnswer(s), s.latencyMs, s.error);
}

// ---------- The chart of a run: answer times with the limit, and answers a second. One axis each. ----------
const NICE = [20, 50, 100, 200, 300, 400, 500, 800, 1000, 1500, 2000, 3000, 4000, 5000, 8000, 10000, 15000, 20000, 30000, 40000, 60000];
const clock = (sec) => { const s = Math.max(0, Math.round(sec)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
const perSec = (v) => (v >= 10 ? num(v) : String(Math.round(v * 10) / 10));

/** Neighbouring stretches as one: the counts add up, the time is the average over the answers. */
function joinStretches(a, b) {
  const answered = a.answered + b.answered;
  return { from: a.from, len: b.from + b.len - a.from, sent: a.sent + b.sent, answered, ms: answered ? ((a.ms || 0) * a.answered + (b.ms || 0) * b.answered) / answered : null };
}
/** At most this many stretches: a long run has more than there are pixels for. */
function thin(points, most) {
  const by = Math.ceil(points.length / most);
  if (by < 2) return points;
  const out = [];
  points.forEach((p, i) => { if (i % by) out.push(joinStretches(out.pop(), p)); else out.push(p); });
  return out;
}

/** Draws a run into box. c: { points: [{ from, len, sent, answered, ms }], limit, total (seconds), title } */
function runChart(box, c) {
  let pts = thin(c.points.filter(p => p.len > 0), 150);
  // the end of a run cuts the last stretch short: a scrap goes with the one before it, nearly a whole one counts as whole
  const usual = pts.length ? pts[0].len : 0, end = pts[pts.length - 1];
  if (pts.length > 2 && end.len < usual * 0.6) pts = [...pts.slice(0, -2), joinStretches(pts[pts.length - 2], end)];
  const n = pts.length;
  box.hidden = n < 2;
  if (n < 2) return;
  const f = (v) => v.toFixed(1), X = (t) => 46 + Math.min(1, t / c.total) * 706, peak = Math.max(c.limit || 0, ...pts.map(p => p.ms || 0)) * 1.06;
  const top = NICE.find(v => v >= peak) || Math.ceil(peak / 60000) * 60000, Y = (v) => 212 - v / top * 196, mid = (p) => X(p.from + p.len / 2);
  let line = '', area = '', from = null, last = 0;
  const close = () => { if (from != null) area += `L${f(last)} 212L${f(from)} 212z`; from = null; };
  for (const p of pts) {   // a stretch without an answer leaves a gap
    if (p.ms == null) { close(); continue; }
    const at = `${f(mid(p))} ${f(Y(p.ms))}`;
    if (from == null) { from = mid(p); line += `M${at}h0`; area += `M${at}`; } else { line += 'L' + at; area += 'L' + at; }
    last = mid(p);
  }
  close();
  const rates = pts.map((p, i) => p.answered / (i === n - 1 ? Math.max(p.len, usual) : p.len)), fastest = Math.max(...rates) || 1;
  const bar = (i) => { const x = X(pts[i].from), w = X(pts[i].from + pts[i].len) - x, gap = w > 5 ? 2 : w > 2.5 ? 1 : 0.4, h = rates[i] / fastest * 74; return h > 0 ? `M${f(x + gap / 2)} 90v-${f(h)}h${f(Math.max(0.6, w - gap))}v${f(h)}z` : ''; };
  const yLim = Y(c.limit || 0), id = box.id || 'chart';
  box.innerHTML = `<div class="over"><div class="ld-chart-in" role="group" tabindex="0" aria-label="${escapeHtml(`Answer time during the run. ${c.title}. Use the arrow keys to read values.`)}">
    <h3>Average answer time, ms</h3>
    <svg viewBox="0 0 760 236" aria-hidden="true">
      <defs><clipPath id="${id}Over"><rect x="0" y="0" width="760" height="${f(Math.max(0, yLim))}"/></clipPath></defs>
      <path class="g-grid" d="M46 ${f(Y(top / 2))}H752M46 ${f(Y(top))}H752"/><path class="g-base" d="M46 212H752"/>
      <path class="g-area" d="${area}"/><path class="g-line" d="${line}"/>
      ${c.limit ? `<path class="g-over" d="${line}" clip-path="url(#${id}Over)"/><path class="g-lim" d="M46 ${f(yLim)}H752"/>
      <text class="t-lim" x="752" y="${f(yLim < 34 ? yLim + 17 : yLim - 7)}" text-anchor="end">Limit ${num(c.limit)} ms</text>` : ''}
      <path class="g-cross" d=""/><circle class="g-dot" r="5" cx="-9" cy="-9"/>
      <text x="38" y="216" text-anchor="end">0</text><text x="38" y="${f(Y(top / 2) + 4)}" text-anchor="end">${num(top / 2)}</text><text x="38" y="${f(Y(top) + 4)}" text-anchor="end">${num(top)}</text>
      <text x="46" y="231">0:00</text><text x="399" y="231" text-anchor="middle">${clock(c.total / 2)}</text><text x="752" y="231" text-anchor="end">${clock(c.total)}</text>
    </svg>
    <h3>Answered a second</h3>
    <svg viewBox="0 0 760 96" aria-hidden="true"><path class="g-bars" d="${pts.map((p, i) => bar(i)).join('')}"/><path class="g-on" d=""/><path class="g-base" d="M46 90H752"/>
      <text x="38" y="20" text-anchor="end">${perSec(fastest)}</text><text x="38" y="94" text-anchor="end">0</text></svg>
    <div class="ld-tip" hidden></div></div></div>`;
  const el = box.querySelector('.ld-chart-in'), tip = el.querySelector('.ld-tip'), cross = el.querySelector('.g-cross'), dot = el.querySelector('.g-dot'), on = el.querySelector('.g-on');
  const show = (i) => {
    box.at = i;
    if (i == null) { tip.hidden = true; cross.setAttribute('d', ''); on.setAttribute('d', ''); dot.setAttribute('cx', -9); return; }
    const p = pts[i], x = mid(p);
    cross.setAttribute('d', `M${f(x)} 16V212`);
    on.setAttribute('d', bar(i));
    dot.setAttribute('cx', p.ms == null ? -9 : f(x)); dot.setAttribute('cy', p.ms == null ? -9 : f(Y(p.ms)));
    tip.innerHTML = `<b>${p.ms == null ? 'No answer' : num(p.ms) + ' ms'}</b><span>${perSec(rates[i])} a second</span><span>at ${clock(p.from)}</span>`;
    tip.style.left = (x / 760 * 100).toFixed(1) + '%';
    tip.style.transform = `translateX(${x > 520 ? '-108%' : '8%'})`;
    tip.hidden = false;
  };
  el.onmousemove = (e) => {
    const r = el.getBoundingClientRect(), t = ((e.clientX - r.left) / r.width * 760 - 46) / 706 * c.total;
    let best = 0;
    pts.forEach((p, i) => { if (Math.abs(p.from + p.len / 2 - t) < Math.abs(pts[best].from + pts[best].len / 2 - t)) best = i; });
    show(best);
  };
  el.onmouseleave = () => show(null);
  el.onkeydown = (e) => {
    const by = { ArrowRight: 1, ArrowLeft: -1 }[e.key], at = e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : by ? Math.max(0, Math.min(n - 1, (box.at == null ? (by > 0 ? -1 : n) : box.at) + by)) : e.key === 'Escape' ? null : undefined;
    if (at === undefined) return;
    e.preventDefault();
    tip.setAttribute('role', 'status');
    show(at);
  };
  el.onblur = () => show(null);
  if (box.at != null && box.at < n) show(box.at);   // redrawn while the pointer is on it
}

// ---------- Load test ----------
const GOALS = {
  quick: { name: 'Quick check', count: 100, rate: 5, ramp: 0 },
  normal: { name: 'Normal day', count: 12000, rate: 40, ramp: 10 },
  payday: { name: 'Payday', count: 36000, rate: 120, ramp: 20 },
  limit: { name: 'Find the limit' },
};
const CLIMB = [10, 20, 30, 40, 50, 60, 80, 100, 120, 150, 200, 250], CLIMB_SECONDS = 30;
/** What was set last time: the goal, the limit, and your own numbers for each goal. */
const ldSet = Object.assign({ goal: 'quick', limit: 800, own: {}, file: false }, store.get('load', {}));
if (!GOALS[ldSet.goal]) ldSet.goal = 'quick';
const ldKeep = () => store.set('load', ldSet);
const ldGoal = () => ({ ...GOALS[ldSet.goal], ...(ldSet.own[ldSet.goal] || {}) });   // { name, count, rate (null: as fast as it goes), ramp, conc (typed) }
const ldOwn = (x) => { ldSet.own[ldSet.goal] = { ...(ldSet.own[ldSet.goal] || {}), ...x }; ldKeep(); };
let ld = null;                 // the run on screen
let ldOptOpen = false;         // the panel to choose types

const canRamp = () => !profiles.length || profiles[0].wire !== undefined;   // an agent from before ramp-ups would ignore it
const ldClimbing = () => ldSet.goal === 'limit';
const ldByFile = () => ldSet.file && activeType().cols.length > 0;
/** How many may wait at once for this pace: enough while answers take as long as the limit, and a quarter more. */
const waitingFor = (rate) => { const most = (license.limits || {}).concurrency || 500; return Math.min(most, Math.max(5, Math.min(500, Math.ceil(rate * Math.max(ldSet.limit, 1000) / 1000 * 1.25)))); };

/** The numbers a run is started with: seconds and "at once" follow from the pace, unless they were typed. */
function ldPlan() {
  const g = ldGoal(), rows = ldByFile() ? validRows().length : 0, each = rows > 0 && $('matchRows').checked && !ldClimbing();
  const count = each ? rows : Math.max(1, Math.round(g.count || 1)), rate = g.rate > 0 ? g.rate : null;
  const plain = rate ? count / rate : 0, ramp = rate && canRamp() ? Math.min(Math.max(0, Math.floor(g.ramp || 0)), Math.floor(plain)) : 0;
  const secs = rate ? Math.max(1, Math.round(plain + ramp / 2)) : 0;
  return { count, rate, ramp, secs, each, rows, conc: g.conc || (rate ? waitingFor(rate) : Math.min((license.limits || {}).concurrency || 20, 20)) };
}
const inTime = (s) => (s < 90 ? plural(Math.max(1, Math.round(s)), 'second') : s < 5400 ? plural(Math.round(s / 60), 'minute') : (s / 3600).toFixed(1) + ' hours');

/** What the mix sends, in words: "Withdraw 60%, Balance 40%". */
const mixWords = () => (mix.length === 1 ? typeShort(mix[0].type) + (mix[0].then === 'NONE' ? '' : mix[0].then === 'SETTLE' ? ', then settle' : ', then reverse')
  : mix.map(b => `${typeShort(b.type)} ${Math.round(b.weight / mixTotal() * 100)}%`).join(', '));

function renderMix() {
  const t = activeTarget(), several = mix.length > 1, sum = mix.reduce((n, b) => n + b.weight, 0), focus = document.activeElement && document.activeElement.dataset.w;
  mix = mix.filter(b => TYPES.some(x => x.id === b.type));
  if (!mix.length) mix = [{ type: 'WITHDRAWAL', weight: 100, then: 'NONE' }];
  $('ldMix').innerHTML = mix.map((b, i) => `<span class="mix-i">${typeIcon(typeById(b.type))}<button type="button" class="mix-name" data-open aria-expanded="${ldOptOpen}">${escapeHtml(typeShort(b.type))}</button>${b.source ? `<span class="quiet">as ${escapeHtml(srcName(t, b.source))}</span>` : ''}${b.then !== 'NONE' ? `<span class="quiet">${b.then === 'SETTLE' ? 'then settle' : 'then reverse'}</span>` : ''}${several ? `<input type="number" min="1" max="999" step="1" data-w="${i}" value="${b.weight}" aria-label="Share of ${escapeHtml(typeShort(b.type))}, percent"><span>%</span>` : ''}</span>`).join('')
    + `<button type="button" class="b sm dash" data-open aria-expanded="${ldOptOpen}" aria-controls="ldOpt">${ldOptOpen ? 'Done' : can('bundles') ? 'Add a type' : 'Change the type'}</button>`
    + (several && sum !== 100 ? `<span class="quiet" role="status">Adds up to ${sum}%, sent in proportion</span>` : '');
  if (focus != null) { const el = $('ldMix').querySelector(`[data-w="${focus}"]`); if (el) el.focus(); }
  $('ldOpt').hidden = !ldOptOpen;
  if (ldOptOpen) {
    const from = srcList(t).length > 0;
    $('ldOpt').innerHTML = `<div class="ld-pick" role="group" aria-label="What to send">${TYPES.filter(x => x.id !== 'SIGNOFF').map(x => `<button type="button" class="b sm" data-type="${escapeHtml(x.id)}" aria-pressed="${mix.some(b => b.type === x.id)}" title="${escapeHtml(typeCode(x, t))}">${escapeHtml(typeShort(x.id))}</button>`).join('')}</div>`
      + mix.map((b, i) => {
        const x = typeById(b.type), name = escapeHtml(typeShort(b.type));
        return (MONEY(x) ? `<label class="field"><span>${name}, once approved</span><select data-then="${i}">${Object.entries({ NONE: 'Leave it', REVERSE: 'Reverse it', SETTLE: 'Settle it' }).filter(([k]) => k !== 'SETTLE' || SETTLES(x)).map(([k, w]) => `<option value="${k}"${k === b.then ? ' selected' : ''}>${w}</option>`).join('')}</select></label>` : '')
          + ((from || b.source) && x.cls !== '800' ? `<label class="field"><span>${name}, coming from</span><select data-from="${i}">${srcOptions(b.source)}</select></label>` : '');
      }).join('');
  }
  $('bundleLock').hidden = can('bundles') || !isMix();
  ldDraw();
}

/** A type goes in with a fifth of the mix, or out with its share: what is left keeps adding up. */
function ldPick(id) {
  const at = mix.findIndex(b => b.type === id), big = () => mix.reduce((a, b) => (b.weight > a.weight ? b : a));
  if (!can('bundles') && at < 0) mix = [{ type: id, weight: 100, then: 'NONE' }];
  else if (at < 0) { const b = big(), w = Math.min(20, Math.max(1, Math.floor(b.weight / 2))); b.weight -= w; mix.push({ type: id, weight: w, then: 'NONE' }); }
  else if (mix.length > 1) { const [b] = mix.splice(at, 1); big().weight += b.weight; }
  else return;
  mixChanged();
}

const ldAccount = (k) => { const t = activeTarget(); return t ? store.get(`ld${k}.${t.id}`, null) : null; };
let ldAccountsOf = null;       // the switch the account boxes were filled for

/** The settings as they stand; called for every change, here or under Switches. */
function ldDraw() {
  const climb = ldClimbing(), g = ldGoal(), p = ldPlan(), at = activeType(), usesData = at.cols.length > 0, file = ldByFile(), t = activeTarget(), going = !!ld && ld.status === 'RUNNING';
  const put = (id, v) => { if (document.activeElement !== $(id)) $(id).value = v == null ? '' : v; };
  $('ldGoals').querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.goal === ldSet.goal)));
  $('ldFixed').hidden = climb;
  $('ldLimitLead').textContent = climb ? `Go faster every ${CLIMB_SECONDS} seconds until 95% take longer than` : 'Pass if 95% answer within';
  put('count', p.count); $('count').disabled = p.each;
  put('ldRate', g.rate > 0 ? g.rate : '');
  put('ldLimit', ldSet.limit);
  put('duration', p.secs); put('rampSeconds', p.ramp); put('concurrency', climb ? '' : p.conc);
  $('concurrency').placeholder = climb ? 'as needed' : '';
  for (const id of ['duration', 'rampSeconds', 'concurrency']) $(id).disabled = climb;
  $('rampSeconds').disabled = climb || !p.rate || !canRamp();
  if (!canRamp()) $('rampSeconds').title = 'Update SwitchProof on this PC to use a ramp-up.';

  if (t && ldAccountsOf !== t.id) { ldAccountsOf = t.id; $('ldFrom').value = ldAccount('From') || targetSetting(t, 'account') || ''; $('ldTo').value = ldAccount('To') || ''; }
  if (t && !$('ldFrom').value && document.activeElement !== $('ldFrom')) $('ldFrom').value = targetSetting(t, 'account') || '';
  if (document.activeElement !== $('ldCcy')) $('ldCcy').innerHTML = ccyOptions(resolveCcy(runCcy()) || switchCcy());
  $('accList').innerHTML = t ? Object.entries({ ...(t.accounts || {}) }).filter(([, v]) => v).map(([k, v]) => `<option value="${escapeHtml(v)}">${escapeHtml(k)}</option>`).join('') : '';
  $('ldAcc').hidden = !usesData;
  $('ldFromBox').hidden = file;
  $('ldToBox').hidden = file || !at.cols.includes('to');
  $('ldFromLead').textContent = at.cols.includes('to') ? 'From' : 'On account';
  $('ldFileBtn').textContent = file ? 'Use one account instead' : 'Use a file of accounts';
  $('ldFileBtn').setAttribute('aria-expanded', String(file));
  $('dataBox').hidden = !file;
  $('matchBox').hidden = climb;
  $('matchHint').textContent = p.rows ? `(${num(p.rows)})` : '';

  // How long, and how much money moves: what somebody wants to know before pressing Run
  const share = mix.filter(b => MONEY(typeById(b.type)) && b.then !== 'REVERSE').reduce((n, b) => n + b.weight, 0) / mixTotal(), amount = Number($('amount').value) || 0;
  const ccy = resolveCcy(runCcy()) || '840', moves = !climb && !file && share && amount ? `, moves ${fmtAmt(amount * Math.round(p.count * share), ccy)} ${CCY_ALPHA[ccy] || ccy}` : '';
  $('ldTakes').textContent = going ? '' : climb ? `Takes up to ${inTime(CLIMB.length * CLIMB_SECONDS)}` : (p.rate ? `Takes ${inTime(p.secs)}` : 'As fast as it goes') + moves;
  const keep = $('connection').value === 'keep';
  $('ldTech').textContent = [mix.length === 1 ? typeCode(typeById(mix[0].type), t) : '', climb ? '' : `${p.conc} waiting at once`, p.ramp && !climb ? `${p.ramp} s ramp-up` : '',
    keep ? `${$('links').value || 1} connection${($('links').value || 1) == 1 ? '' : 's'} kept open` : 'a new connection for each message', file ? plural(p.rows, 'account row') : ''].filter(Boolean).join(', ');
  $('startBtn').hidden = going; $('cancelBtn').hidden = !going;
  $('cancelBtn').disabled = !!(ld && ld.stop); $('cancelBtn').textContent = ld && ld.stop && going ? 'Stopping' : 'Stop';
  $('startBtn').disabled = !t;
}
function refreshSummaries() { renderSampleWarnings(); ldDraw(); }

function ldOpen() { ldDraw(); ldResume(); }

$('ldGoals').innerHTML = Object.entries(GOALS).map(([k, g]) => `<button type="button" data-goal="${k}" aria-pressed="false">${g.name}</button>`).join('');
$('ldGoals').addEventListener('click', (e) => { const b = e.target.closest('[data-goal]'); if (!b) return; ldSet.goal = b.dataset.goal; ldKeep(); ldDraw(); });
$('count').addEventListener('input', () => { const n = Number($('count').value); if (n > 0) { ldOwn({ count: Math.round(n) }); ldDraw(); } });
$('ldRate').addEventListener('input', () => { ldOwn({ rate: Number($('ldRate').value) || null }); ldDraw(); });
$('ldCcy').addEventListener('change', () => { const t = activeTarget(), v = $('ldCcy').value; if (t) store.set('ldCcy.' + t.id, v === switchCcy() ? null : v); recheckRows(); ldDraw(); });
$('ldLimit').addEventListener('input', () => { const n = Number($('ldLimit').value); if (n > 0) { ldSet.limit = Math.round(n); ldKeep(); ldDraw(); } });
$('duration').addEventListener('input', () => {   // a longer run is a slower one
  const s = Number($('duration').value), p = ldPlan();
  if ($('duration').value === '' || s < 0) return;
  ldOwn({ rate: s > 0 ? Math.round(p.count / Math.max(0.5, s - Math.min(p.ramp, s) / 2) * 100) / 100 : null });
  ldDraw();
});
$('rampSeconds').addEventListener('input', () => { ldOwn({ ramp: Math.max(0, Math.floor(Number($('rampSeconds').value) || 0)) }); ldDraw(); });
$('concurrency').addEventListener('input', () => { const n = Math.floor(Number($('concurrency').value)); ldOwn({ conc: n > 0 ? n : undefined }); ldDraw(); });
for (const id of ['count', 'ldRate', 'ldLimit', 'duration', 'rampSeconds', 'concurrency']) $(id).addEventListener('blur', () => setTimeout(ldDraw));
for (const k of ['From', 'To']) $('ld' + k).addEventListener('input', () => { const t = activeTarget(); if (t) store.set(`ld${k}.${t.id}`, $('ld' + k).value.trim()); });
$('matchRows').addEventListener('change', ldDraw);
$('ldFileBtn').addEventListener('click', () => { ldSet.file = !ldByFile(); ldKeep(); ldDraw(); });
$('ldMix').addEventListener('click', (e) => { if (e.target.closest('[data-open]')) { ldOptOpen = !ldOptOpen; renderMix(); const b = $('ldMix').querySelector('.dash'); if (b) b.focus(); } });
$('ldMix').addEventListener('change', (e) => { const i = e.target.dataset.w; if (i == null) return; mix[+i].weight = Math.max(1, Math.round(Number(e.target.value)) || 1); mixChanged(); });
$('ldOpt').addEventListener('click', (e) => { const b = e.target.closest('[data-type]'); if (!b) return; ldPick(b.dataset.type); const again = $('ldOpt').querySelector(`[data-type="${CSS.escape(b.dataset.type)}"]`); if (again) again.focus(); });
$('ldOpt').addEventListener('change', (e) => {
  const { then, from } = e.target.dataset;
  if (then != null) mix[+then].then = e.target.value;
  else if (from != null) mix[+from].source = e.target.value || undefined;
  else return;
  mixChanged();
});
document.querySelectorAll('[data-preset]').forEach(b => b.addEventListener('click', () => { mix = PRESETS[b.dataset.preset].map(x => ({ ...x })); mixChanged(); $('ldMix').scrollIntoView({ block: 'nearest' }); }));
onSp('plan', () => renderMix());
onSp('plan', () => { if (view === 'standin') siLoadHistory(); });

// ---- a run ----
const ERROR_WORDS = [[/^No reply/, 'No answer'], [/^Cannot connect|^TLS /, 'Not connected'], [/closed|reset|dropped|cut/, 'Hung up']];
const errorWord = (m) => (ERROR_WORDS.find(([re]) => re.test(m)) || [0, 'Unusable answer'])[1];

/** What came of each stretch, from the agent's own timeline; from the polls when it is an older one. */
function ldStretches(part) {
  const d = part.d, s = d.series, over = d.status !== 'RUNNING';
  if (!s || !s.points) {
    const now = { t: d.elapsedMs / 1000, done: d.completed - d.errors, ms: d.avgLatencyMs * (d.completed - d.errors), sent: d.sent }, was = part.seen || { t: 0, done: 0, ms: 0, sent: 0 };
    if (now.t - was.t >= 1 || (over && now.t > was.t)) {
      const answered = now.done - was.done;
      part.points.push({ from: was.t, len: now.t - was.t, sent: now.sent - was.sent, answered, ms: answered ? Math.max(0, (now.ms - was.ms) / answered) : null });
      part.seen = now;
    }
    return;
  }
  const len = s.stepSeconds || 1, all = s.points.map(p => ({ from: p[0], len, sent: p[1], answered: p[2], ms: p[2] ? p[6] : null }));
  if (!over) all.pop();   // still filling up
  else {
    // At the end only late answers come in, nothing is sent; and the last stretch is shorter than the others.
    while (all.length > 1 && !all[all.length - 1].sent) all.pop();
    const last = all[all.length - 1], took = last ? d.elapsedMs / 1000 - last.from : 0;
    if (took > 0.2 && took < len) last.len = took;
  }
  part.points = all;
}

/** Keeps asking the agent until this part of the run is over. */
async function ldFollow(run, part) {
  let missed = 0;
  for (;;) {
    let d;
    try {
      const r = await apiFetch('/api/status?id=' + encodeURIComponent(part.jobId) + '&series=1');
      if (r.status === 404) throw Object.assign(new Error('SwitchProof was restarted, and the run went with it.'), { gone: true });
      d = await r.json();
      missed = 0;
    } catch (e) {
      if (e.gone || ++missed > 40) throw e.gone ? e : new Error('SwitchProof stopped answering on this PC.');
      await sleep(800);
      continue;
    }
    part.d = d;
    ldStretches(part);
    ldShow(run);
    if (d.status !== 'RUNNING') return part;
    await sleep(400);
  }
}

async function ldPart(run, base, p) {
  const before = run.parts[run.parts.length - 1], { jobId } = await startRun({ ...base, count: p.count, durationSeconds: p.secs, rampSeconds: p.ramp, concurrency: p.conc });
  const part = { ...p, jobId, points: [], at: before ? before.at + (before.d ? before.d.elapsedMs / 1000 : 0) : 0 };
  run.parts.push(part);
  currentJobId = jobId;
  renderMoneyButtons();
  if (run.goal !== 'limit') store.set('loadOn', { ...run, parts: [{ ...part, d: undefined }] });
  return ldFollow(run, part);
}

/** One step of the climb passed: in time, answered, and at the pace asked. */
const ldPassed = (run, part) => { const j = ldMeasure(part, run.limit); return j.fast && j.kept && j.held; };

/** Faster and faster until the switch falls behind, then once more in between. */
async function ldClimb(run, base) {
  const step = (rate) => ldPart(run, base, { rate, count: Math.round(rate * CLIMB_SECONDS), secs: CLIMB_SECONDS, ramp: 0, conc: waitingFor(rate) });
  let good = 0;
  for (const rate of CLIMB) {
    const part = await step(rate);
    if (run.stop) return;
    if (ldPassed(run, part)) { good = rate; continue; }
    if (good && rate - good >= 10) { const mid = Math.round((good + rate) / 2 / 5) * 5; if (mid > good && mid < rate) await step(mid); }
    return;
  }
}

/** The numbers of one part: what the checks and the verdict are made from. */
function ldMeasure(part, limit) {
  const d = part.d, lat = d.latency || {}, answered = Math.max(0, d.completed - d.errors), sent = d.sent || d.completed || 0;
  const p95 = answered ? (lat.p95 != null ? lat.p95 : d.avgLatencyMs) : null, asked = part.rate ? part.count / Math.max(0.5, part.secs - part.ramp / 2) : 0;
  const steady = part.points.filter(p => p.from >= part.ramp), span = steady.reduce((n, p) => n + p.len, 0);
  const rate = span ? steady.reduce((n, p) => n + p.sent, 0) / span : d.throughputPerSec || 0;
  return { answered, sent, lost: d.errors, p95, average: lat.p95 == null, asked, rate, fast: p95 != null && p95 <= limit, kept: sent > 0 && d.errors / sent < 0.001,
    held: !asked || rate >= asked * 0.95 || (!!d.pace && d.pace.kept === true) };
}

/** When it fell behind: the first of three stretches in a row that were slow, or that lagged the pace. Null when it never did. */
function ldFell(part, limit, asked) {
  const out = [];
  let cur = null;
  for (const p of part.points) {   // stretches of twenty messages or more, so one slow answer doesn't count
    cur = cur ? joinStretches(cur, p) : p;
    if ((asked ? asked * cur.len : cur.sent) >= 20) { out.push(cur); cur = null; }
  }
  const slow = (p) => p.sent > 0 && (p.ms == null || p.ms > limit || (asked && p.from >= part.ramp && p.sent / p.len < asked * 0.9));
  for (let i = 0; i + 2 < out.length; i++) if (slow(out[i]) && slow(out[i + 1]) && slow(out[i + 2])) return i ? out[i].from : 0;
  return null;
}

/** What the run says about the switch: { verdict, ok, checks: [[kind, words]], fell, p50.. } */
function ldJudge(run) {
  const first = run.parts[0], part = run.parts[run.parts.length - 1], lim = run.limit;
  const out = { checks: [], fell: null, ok: false, at: part };
  if (!part.d) return Object.assign(out, { verdict: 'Starting' });
  const passed = run.goal === 'limit' ? run.parts.filter(p => p.d && p.d.status === 'DONE' && ldPassed(run, p)).sort((a, b) => b.rate - a.rate)[0] : null;
  const m = ldMeasure(run.goal === 'limit' && passed ? passed : part, lim), secs = part.at + part.d.elapsedMs / 1000;
  const check = (ok, words) => out.checks.push([ok === true ? 'ok' : ok === false ? 'bad' : ok, words]);
  if (run.status === 'RUNNING') {
    const total = run.goal === 'limit' ? null : first.secs;
    out.verdict = run.goal === 'limit' ? `Trying ${num(part.rate)} a second` : !total ? `Running, ${num(part.d.completed)} of ${num(part.count)}` : secs > total + 1 ? 'Waiting for the last answers' : `Running, ${clock(secs)} of ${clock(total)}`;
    if (passed) check(true, `${num(passed.rate)} a second: 95% within ${num(m.p95)} ms`);
    return out;
  }
  const stopped = run.status !== 'DONE';
  if (run.goal === 'limit') {
    const failed = run.parts.filter(p => p.d && p.d.status === 'DONE' && !ldPassed(run, p)).sort((a, b) => a.rate - b.rate)[0];
    out.best = passed ? passed.rate : 0;
    out.at = passed || part;
    if (!stopped || failed) out.ok = !!passed;   // stopped by hand on the way up: neither passed nor failed
    out.verdict = stopped && !failed ? `Stopped at ${clock(secs)}` : !passed ? (ldMeasure(part, lim).answered ? 'Slower than your limit from the start' : 'The switch did not answer') : !failed ? 'It never reached your limit' : `It keeps up to ${num(passed.rate)} a second`;
    if (passed) check(true, `${num(passed.rate)} a second: 95% within ${num(m.p95)} ms`);
    if (failed) { const w = ldMeasure(failed, lim); check(false, `${num(failed.rate)} a second: ` + (!w.kept ? `${num(w.lost)} got no answer` : !w.fast ? `95% took up to ${num(w.p95)} ms` : `held only ${perSec(w.rate)}`)); }
    return out;
  }
  out.fell = m.answered ? ldFell(part, lim, m.asked) : null;
  out.held = m.rate;
  if (!m.answered) { out.verdict = stopped ? `Stopped at ${clock(secs)}` : 'The switch did not answer'; if (m.sent) check(false, `None of ${num(m.sent)} got an answer`); return out; }
  const none = !part.d.approved && !run.network;
  if (!stopped) out.ok = m.fast && m.kept && m.held && !none;
  out.verdict = stopped ? `Stopped at ${clock(secs)}` : out.ok ? 'The switch kept up' : m.fast && m.kept && m.held ? 'Quick answers, but all refusals'
    : out.fell > 0 ? `The switch fell behind at ${clock(out.fell)}` : !m.fast ? 'Too slow for your limit' : !m.kept ? 'Some got no answer' : 'It could not keep the pace';
  check(m.fast, m.average ? `${num(m.p95)} ms on average` : `95% within ${num(m.p95)} ms`);
  check(m.kept, m.lost ? `${num(m.lost)} of ${num(m.sent)} got no answer` : 'All were answered');
  if (m.asked) { if (!stopped) check(m.held, m.held ? `Held ${perSec(part.rate)} a second` : `Held ${perSec(m.rate)} of ${perSec(part.rate)} a second`); }
  else check(true, `${perSec(m.rate)} a second`);
  if (none) check(false, 'None were approved');
  else if (!run.network && part.d.approved / m.answered < 0.5) check('warn', `Only ${Math.max(1, Math.round(part.d.approved / m.answered * 100))}% were approved`);
  return out;
}

/** Everything the run's parts say together: codes, errors, the line of the chart. */
function ldTotals(run) {
  const codes = {}, points = [];
  for (const p of run.parts) {
    if (!p.d) continue;
    for (const [c, n] of Object.entries(p.d.responseCodeCounts || {})) codes[c] = (codes[c] || 0) + n;
    for (const [m, n] of Object.entries(p.d.errorCounts || {})) { const k = '!' + errorWord(m); codes[k] = (codes[k] || 0) + n; }
    if (!p.d.errorCounts && p.d.errors) codes['!No answer'] = (codes['!No answer'] || 0) + p.d.errors;
    for (const s of p.points) points.push({ ...s, from: s.from + p.at });
  }
  return { codes, points };
}
const codeRow = (k) => (k[0] === '!' ? ['!', k.slice(1), 'warn'] : k === 'NO_RESPONSE' ? ['!', 'Answer without a code', 'warn'] : [k.replace('MTI:', ''), codeWord(k), codeClass(k)]);
function cameBack(codes) {
  const list = Object.entries(codes).sort((a, b) => b[1] - a[1]), most = list.length ? list[0][1] : 1;
  return list.map(([k, n]) => { const [code, word, cls] = codeRow(k); return `<div class="came-i ${cls}"><div><b>${escapeHtml(code)}</b><span>${escapeHtml(word)}</span><b>${num(n)}</b></div><i style="width:${Math.max(1.5, n / most * 100).toFixed(1)}%"></i></div>`; }).join('') || '<p class="quiet">Nothing yet</p>';
}
const checkMarks = (checks) => checks.map(([k, w]) => `<span>${mk(k)}${escapeHtml(w)}</span>`).join('');
const timesOf = (lat) => [['Half within', lat.p50], ['95% within', lat.p95], ['99% within', lat.p99], ['Slowest', lat.max]].filter(([, v]) => v != null).map(([k, v]) => `<dt>${k}</dt><dd>${num(v)} ms</dd>`).join('');

function ldShow(run) {
  if (run !== ld) return;
  const part = run.parts[run.parts.length - 1], d = part && part.d, j = d ? ldJudge(run) : { verdict: 'Starting', checks: [] }, going = run.status === 'RUNNING';
  $('ldRes').hidden = false;
  if ($('ldVerdict').textContent !== j.verdict) $('ldVerdict').textContent = j.verdict;
  $('ldWhat').textContent = run.what;
  $('ldChecks').innerHTML = checkMarks(j.checks);
  $('ldCompare').hidden = going || !run.saved;
  if (run.saved) $('ldCompare').textContent = LOADS.before(LOADS.all().find(r => r.id === run.saved) || {}).length ? 'Compare with an earlier run' : 'Open the result sheet';
  if (run.saved) $('ldCompare').href = '#results/' + run.saved;
  if (!d) { $('ldChart').hidden = true; $('codeBars').innerHTML = cameBack({}); $('ldTimesBox').hidden = true; $('paceNote').hidden = true; $('ldErrors').hidden = true; $('resultsTableBody').innerHTML = ''; $('kindCard').hidden = true; ldDraw(); return; }
  const { codes, points } = ldTotals(run), end = points.length ? points[points.length - 1] : null;
  runChart($('ldChart'), { points, limit: run.limit, total: Math.max(1, going && run.goal !== 'limit' && part.secs ? Math.max(part.secs, end ? end.from + end.len : 0) : end ? end.from + end.len : 1), title: j.verdict });
  $('codeBars').innerHTML = cameBack(codes);
  const lat = ((j.at || part).d || {}).latency || {};
  $('ldTimesBox').hidden = !lat.count;
  $('ldTimes').innerHTML = timesOf(lat);
  if (run.goal === 'limit') $('paceNote').hidden = true; else renderPace(d);
  renderErrors(d);
  renderKinds(d.byKind);
  renderResults(d.recentResults || []);
  ldDraw();
}

async function ldRun() {
  clearError();
  const t = activeTarget(), climb = ldClimbing(), at = activeType(), p = ldPlan();
  if (!t) { showView('switch'); return; }
  if (climb && !can('unlimited')) { showUpgrade({ plan: 'Team', error: 'Find the limit sends more transactions than the Free plan includes.' }); return; }
  const ccy = resolveCcy(runCcy()), money = at.cols.includes('amount');
  let rows = [];
  if (ldByFile()) {
    rows = validRows();
    if (!rows.length) { showError(`The file has no usable row yet. It needs ${at.cols.map(c => COL_LABELS[c]).join(', ')}.`); return; }
  } else if (at.cols.length) {
    const from = $('ldFrom').value.trim(), to = at.cols.includes('to') ? $('ldTo').value.trim() : '';
    if (!/^[A-Za-z0-9]{4,}$/.test(from)) { showError('Fill in the account to test with.'); $('ldFrom').focus(); return; }
    if (at.cols.includes('to') && (!/^[A-Za-z0-9]{4,}$/.test(to) || to === from)) { showError(to === from ? 'The two accounts are the same.' : 'Fill in the account the money goes to.'); $('ldTo').focus(); return; }
    rows = [{ from, to }];
  }
  if (!ccy) { showError(`${$('currencyCode').value || 'The currency'} is not a currency. Set it under Switches, More fields.`); return; }
  const wrong = money && (amountProblem($('amount').value, ccy) || (!(Number($('amount').value) > 0) && 'fill in an amount'));
  if (wrong) { showError(`Amount ${$('amount').value}: ${wrong}.`); $('ldMore').open = true; $('amount').focus(); return; }
  const old = money && oldDecimals([ccy, ...rows.map(r => r.currency)]);
  if (old) { showError(old); return; }
  if (at.cls !== '800' && !confirmSample(loadViewIssues())) return;
  if (!await confirmLive(climb ? 'Find the limit: faster and faster until it falls behind' : `Send ${plural(p.count, 'transaction')}${p.rate ? ` at ${perSec(p.rate)} a second` : ''}`, t)) return;

  const base = {
    ...runBase(), currencyCode: ccy, type: mix[0].type, mix: isMix() ? mix.map(b => ({ type: b.type, weight: b.weight, then: b.then, source: b.source || undefined })) : undefined, source: isMix() ? undefined : mix[0].source || undefined,
    amount: $('amount').value, pans: $('pansText').value.split(/[\r\n,]+/).map(s => s.trim()).filter(Boolean),
    rows: rows.map(r => ({ from: r.from, to: r.to || null, amount: r.amount || null, currency: r.currency || null })),
  };
  const run = ld = {
    goal: ldSet.goal, name: GOALS[ldSet.goal].name, at: Date.now(), target: targetLabel(t), targetId: t.id, limit: ldSet.limit, count: climb ? null : p.count, rate: climb ? null : p.rate, network: at.cls === '800', mix: mixWords(),
    what: `${GOALS[ldSet.goal].name} on ${t.name}: ${climb ? '' : `${plural(p.count, 'transaction')}${p.rate ? ` at ${perSec(p.rate)} a second` : ''}, `}${mixWords()}`, status: 'RUNNING', parts: [],
    set: { own: ldSet.own[ldSet.goal] || {}, mix: mix.map(b => ({ ...b })), file: ldByFile(), amount: $('amount').value, ccy, from: $('ldFrom').value.trim(), to: $('ldTo').value.trim() },
  };
  pollTimer = 1;   // the run's buttons wait for its end
  paceFixed = null;
  moneyByKey = {};
  $('moneySum').hidden = true;
  $('resultsTable').classList.remove('with-money');
  $('ldChart').at = null;
  const skipped = ldByFile() ? parsed.length - rows.length : 0;
  if (skipped) toast(`${plural(skipped, 'row')} left out: see the file`, 'bad');
  ldShow(run);
  ldDraw();
  if ($('ldRes').getBoundingClientRect().top > innerHeight - 320) $('cancelBtn').parentElement.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });   // Stop and the result, both in view
  try {
    if (climb) await ldClimb(run, base);
    else await ldPart(run, base, p);
    ldEnd(run);
  } catch (e) { ldBroke(run, e); }
}

function ldBroke(run, e) {
  pollTimer = null;
  store.set('loadOn', null);
  showError(e.message);
  if (run.parts.length && run.parts[0].d) { run.status = 'CANCELLED'; ldShow(run); } else { ld = null; $('ldRes').hidden = true; }
  renderMoneyButtons();
  ldDraw();
}

/** The run is over: the verdict is kept in this browser, to compare the next one with. */
function ldEnd(run) {
  const part = run.parts[run.parts.length - 1], newest = (part.d.recentResults || []).slice(-1)[0];
  pollTimer = null;
  store.set('loadOn', null);
  run.status = run.stop || part.d.status !== 'DONE' ? 'CANCELLED' : 'DONE';
  const t = targetOf(run.target), j = ldJudge(run), { codes, points } = ldTotals(run), lat = (j.at.d || {}).latency || {}, sent = run.parts.reduce((n, p) => n + ((p.d || {}).sent || 0), 0);
  if (newest) noteAnswer(t, !!(newest.responseCode || newest.mti), lat.p50 != null ? lat.p50 : newest.latencyMs, newest.errorText);
  if (sent) {
    const last = points[points.length - 1];
    run.saved = LOADS.add({
      id: 'L' + run.at.toString(36), at: run.at, target: run.target, goal: run.goal, name: run.name, what: run.what, mix: run.mix, limit: run.limit, rate: run.rate, best: j.best, sent, set: run.set,
      secs: last ? last.from + last.len : part.d.elapsedMs / 1000, verdict: j.verdict, ok: j.ok, stopped: run.status !== 'DONE', checks: j.checks, lat: { p50: lat.p50, p95: lat.p95, p99: lat.p99, max: lat.max },
      lost: run.parts.reduce((n, p) => n + ((p.d || {}).errors || 0), 0), approved: run.parts.reduce((n, p) => n + ((p.d || {}).approved || 0), 0), held: j.held, fell: j.fell, codes,
      points: thin(points, 60).map(p => [+p.from.toFixed(1), +p.len.toFixed(2), p.sent, p.answered, p.ms == null ? null : Math.round(p.ms)]),
    });
  }
  renderMoneyButtons();
  ldShow(run);
  loadAuthorizations();
  if (view !== 'load') toast(`${run.name}: ${j.verdict.charAt(0).toLowerCase() + j.verdict.slice(1)}`, j.ok ? 'ok' : 'bad');
}

/** After a reload the run may still be going on: it is picked up where it is. */
async function ldResume() {
  const was = store.get('loadOn', null);
  if (ld || !was) return;
  const run = ld = { ...was, status: 'RUNNING' }, part = run.parts[0];
  part.points = [];
  part.seen = null;
  currentJobId = part.jobId;
  pollTimer = 1;
  try { await ldFollow(run, part); ldEnd(run); } catch (e) { if (e.gone) { pollTimer = null; ld = null; currentJobId = null; store.set('loadOn', null); $('ldRes').hidden = true; renderMoneyButtons(); ldDraw(); } else ldBroke(run, e); }
}

$('startBtn').addEventListener('click', ldRun);
$('cancelBtn').addEventListener('click', async () => {
  if (!ld || !currentJobId) return;
  ld.stop = true;
  ldDraw();
  try { await apiFetch('/api/cancel?id=' + encodeURIComponent(currentJobId), { method: 'POST' }); } catch (e) { toast("SwitchProof isn't answering on this PC.", 'bad'); }
});

// ---------- Load tests of this browser: kept to compare with ----------
const LOADS = (() => {
  let list = store.get('loads', []);
  const save = () => { store.set('loads', list); tell('loads'); };
  return {
    all: () => list,
    on: (t) => list.filter(r => sameSwitch(targetOf(r.target), t)),
    before: (r) => list.filter(x => x.id !== r.id && x.at < r.at && x.target === r.target && x.goal === r.goal),   // what a run can be compared with: the same goal on the same switch
    add(r) { list = [r, ...list.filter(x => x.id !== r.id)].slice(0, 20); save(); return r.id; },
    set(id, x) { const r = list.find(y => y.id === id); if (r) { Object.assign(r, x); save(); } },
    remove(id) { list = list.filter(r => r.id !== id); save(); },
  };
})();

// ---------- Results: every run, and the evidence of one ----------
let rsSel = null, rsVs = null;      // the run on the sheet, and the one it is compared with

/** Runs of test cases (kept by the agent) and load tests (kept in this browser), newest first. */
function rsItems() {
  const here = activeTarget(), on = (label) => { const t = targetOf(label); return t === here ? '' : ', ' + (t ? t.name : String(label || '').replace(/ \([^)]*\)$/, '')); };
  const cases = RUNS.all().map(r => {
    const s = r.summary || {}, total = s.total || 0, pass = s.pass || 0, going = r.status === 'RUNNING';
    return { id: r.id, at: RUNS.startOf(r), what: plural(total, 'test case') + on(r.target), result: going ? 'Running' : `${r.stopped ? 'Stopped, ' : ''}${pass} of ${total} passed`, kind: going ? 'none' : pass === total ? 'ok' : s.fail ? 'bad' : 'warn' };
  });
  const loads = LOADS.all().map(r => ({ id: r.id, at: r.at, what: r.name + on(r.target), result: r.verdict, kind: r.ok ? 'ok' : r.stopped ? 'warn' : 'bad' }));
  return [...cases, ...loads].sort((a, b) => b.at - a.at);
}

function rsList() {
  const items = rsItems();
  if (RUNS.read() && !items.some(i => i.id === rsSel)) rsSel = (items[0] || {}).id || null;   // until then the run the address names may still be on its way
  $('rsList').innerHTML = items.map(i => `<li class="${i.id === rsSel ? 'on' : ''}"><button type="button" data-run="${escapeHtml(i.id)}"${i.id === rsSel ? ' aria-current="true"' : ''}>${mk(i.kind)}<span class="nm"><b>${escapeHtml(i.what)}</b><span>${escapeHtml(i.result)}</span></span><time>${whenOf(i.at)}</time></button></li>`).join('')
    || '<li class="quiet pad">No runs yet. Test cases and load tests are listed here.</li>';
}

async function rsOpen(sub) {
  const open = sub === 'open';
  $('rsRuns').hidden = open;
  $('rsOpen').hidden = !open;
  $('rsTabs').querySelectorAll('a').forEach(a => { if ((a.dataset.sub === 'open') === open) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
  $('rsHelp').href = open ? 'help.html#open' : 'help.html#runs';
  if (open) { openText(); renderAuthTable(); return; }
  if (sub && sub !== rsSel) { rsSel = sub; rsVs = null; }
  if (RUNS.all().length || LOADS.all().length) rsList();
  await RUNS.load();
  if (view !== 'results') return;
  rsList();
  rsSheet();
}

/** The line above the open transactions, here and on the overview. */
function openWords() {
  const n = authRows.length, doubt = authRows.filter(r => r.inDoubt).length;
  if (!n) return 'Nothing is open.';
  return `${inWords(n)} ${n === 1 ? 'transaction still holds' : 'transactions still hold'} money on test accounts.${doubt ? ` ${doubt === n ? (n === 1 ? 'It' : 'All of them') : inWords(doubt) + ' of them'} got no answer.` : ''}`;
}
function openText() {
  $('rsOpenN').textContent = authRows.length;
  $('rsOpen').classList.toggle('none', !authRows.length);
  $('otText').textContent = openWords();
  $('otReverseAll').hidden = authRows.length < 1;
  $('otReverseAll').disabled = !!otRun;
  $('otReverseAll').textContent = authRows.length === 1 ? 'Reverse it' : 'Reverse all';
}
async function reverseAll() {
  authRows.forEach(r => otSelected.add(r.rrn));
  renderAuthTable();
  await otBulk('reverse');
  otSelected.clear();
  renderAuthTable();
}
$('otReverseAll').addEventListener('click', reverseAll);
onSp('open', openText);

/** What a case came to in a run: 'ok', 'bad', 'warn' (no answer), or null when it wasn't run. And the answer that decided it. */
function caseResult(run, id) {
  const c = run && run.cases.find(x => x.caseId === id);
  if (!c || (c.status !== 'PASS' && c.status !== 'FAIL')) return null;
  const bad = c.steps.find(s => s.status !== 'PASS');
  return { s: c.status === 'PASS' ? 'ok' : bad && noAnswer(bad) && !c.steps.some(s => s.status === 'FAIL') ? 'warn' : 'bad', step: bad };
}
const gotWords = (s) => (!s ? '' : noAnswer(s) ? 'No answer' : s.status === 'SKIPPED' ? 'Skipped' : s.status === 'ERROR' ? 'Not sent' : `${s.actual} ${codeWord(s.actual)}`);

/** The top of a sheet: what came out, of what, and what can be done with it. */
const sheetHead = (title, sub, acts) => `<div class="sh-h"><div><h2>${escapeHtml(title)}</h2><span>${escapeHtml(sub)}</span></div><div class="v-acts no-print">${acts}</div></div>`;
/** Who tested it, and a line for who checked it. */
const signLines = (tester, at, review) => `<div class="sh-sign"><div><span>${escapeHtml(tester || '')}</span><small>Tested by, ${escapeHtml(at)}</small></div>${review}</div>`;
const compareButtons = (list, on) => (list.length ? `<div class="picks no-print" role="group" aria-label="Compared with"><b>Compared with</b>${list.map(o => `<button type="button" data-vs="${escapeHtml(o.id)}" aria-pressed="${o.id === on}">${escapeHtml(o.name)}</button>`).join('')}</div>` : '');
/** Earlier runs named by their day: with the time where a day has two, and by the time alone on the day of the run itself. */
function dayNames(list, at) {
  const days = list.map(r => dateOf(r.at)), own = dateOf(at);
  return list.map((r, i) => ({ id: r.id, name: days[i] === own ? timeOf(r.at) : days.filter(d => d === days[i]).length > 1 ? `${days[i]}, ${timeOf(r.at)}` : days[i] }));
}

async function rsSheet() {
  const id = rsSel, box = $('rsSheet');
  if (!id) { box.innerHTML = ''; return; }
  const load = LOADS.all().find(r => r.id === id);
  if (load) { rsLoadSheet(load); return; }
  let run;
  try { run = await RUNS.get(id); } catch (e) { if (rsSel === id) box.innerHTML = `<p>${escapeHtml(e.message)}</p>`; return; }
  if (rsSel !== id) return;
  // Compared with an earlier run of the same switch that had most of these cases
  const start = RUNS.startOf(run), older = RUNS.all().filter(r => r.id !== id && r.status !== 'RUNNING' && r.target === run.target && RUNS.startOf(r) < start && (r.summary || {}).total >= run.cases.length / 2).slice(0, 4);
  const vsId = older.some(r => r.id === rsVs) ? rsVs : (older[0] || {}).id;
  let vs = null;
  if (vsId) try { vs = await RUNS.get(vsId); } catch (e) { /* its evidence is gone: no comparison */ }
  if (rsSel === id) rsRunSheet(run, dayNames(older.map(r => ({ id: r.id, at: RUNS.startOf(r) })), start), vs);
}

/** Every step of a run, case by case: what went out, and what was expected and came back side by side. */
function stepsTable(run) {
  const kindOf = (st) => ({ PASS: 'ok', FAIL: 'bad', ERROR: 'bad', SKIPPED: 'warn' })[st] || 'none';
  return run.cases.map(c => {
    const pending = (c.definition || []).length - c.steps.length;
    return `<tbody><tr class="case"><th colspan="5" scope="rowgroup">${mk(kindOf(c.status))}<span>${escapeHtml(c.name)}</span> <span class="mono">${escapeHtml(c.caseId)}</span></th></tr>` + c.steps.map(s => {
      const kind = kindOf(s.status), more = (s.error ? `<span class="${kind === 'bad' ? 'bad-t' : 'warn-t'}">${escapeHtml(s.error)}</span> ` : '') + uatMoney(s, run.targetId);
      return `<tr${more ? ' class="on"' : ''}><td><b>${escapeHtml(ACTION_NAMES[s.action] || s.action)}</b>${s.sourceName ? ` <span class="quiet">as ${escapeHtml(s.sourceName)}</span>` : ''}${s.rrn ? `<small class="mono">RRN ${escapeHtml(s.rrn)}</small>` : ''}${s.parentRrn && s.parentRrn !== s.rrn ? `<small class="mono" title="${escapeHtml(s.parentSource || 'the latest approved step above')}">of ${escapeHtml(s.parentRrn)}</small>` : ''}<small class="mono tech">${escapeHtml([[s.mti, s.respMti].filter(Boolean).join(' to '), s.procCode].filter(Boolean).join(', '))}</small></td>
        <td class="mono">${escapeHtml(s.from || '')}${s.fromRole ? `<small>${escapeHtml(s.fromRole)}</small>` : ''}${s.to ? `<br>to ${escapeHtml(s.to)}` : ''}</td>
        <td class="num">${s.amount ? `${escapeHtml(s.amount)} ${escapeHtml(CCY_ALPHA[s.currency] || s.currency || '')}` : ''}${s.approvedAmount ? `<small>approved for ${escapeHtml(s.approvedAmount)}</small>` : ''}</td>
        <td class="mono">${escapeHtml(expectLabel(s.expect || ''))}</td>
        <td><span class="got">${mk(kind)}<span><b class="mono">${escapeHtml(noAnswer(s) ? 'None' : s.actual || '')}</b><small>${s.latencyMs != null ? num(s.latencyMs) + ' ms' : escapeHtml(s.status === 'SKIPPED' ? 'Skipped' : s.status === 'ERROR' ? 'Not sent' : '')}</small></span></span></td></tr>${more ? `<tr><td colspan="5" class="more-t">${more}</td></tr>` : ''}`;
    }).join('') + (pending > 0 ? `<tr><td colspan="5" class="quiet">${plural(pending, 'step')} not sent</td></tr>` : '') + '</tbody>';
  }).join('');
}

function rsRunSheet(run, older, vs) {
  const going = run.status === 'RUNNING', all = run.cases, now = new Map(all.map(c => [c.caseId, caseResult(run, c.caseId)])), passed = all.filter(c => (now.get(c.caseId) || {}).s === 'ok').length;
  const t = targetOf(run.target), start = RUNS.startOf(run), end = Date.parse(String(run.finishedAt || '').replace(' ', 'T')) || start;
  const rows = [];
  let same = 0, left = 0;
  for (const c of all) {
    const n = now.get(c.caseId), w = caseResult(vs, c.caseId);
    if (!n) { left++; continue; }
    if (n.s === 'ok' && (!w || w.s === 'ok')) { same++; continue; }
    rows.push({ id: c.caseId, name: c.name, was: !vs ? '' : !w ? 'Not run' : w.s === 'ok' ? 'Passed' : w.s === 'warn' ? 'No answer' : 'Failed', kind: n.s, now: n.s === 'ok' ? 'Fixed' : `${w && w.s !== 'ok' ? 'Still fails' : w ? 'Fails now' : 'Failed'}: ${gotWords(n.step)}`, rank: n.s === 'ok' ? 2 : w && w.s !== 'ok' ? 1 : 0 });
  }
  rows.sort((a, b) => a.rank - b.rank);
  const report = AGENT.link('/api/uat/report?id=' + encodeURIComponent(run.id)), csv = (f) => escapeHtml(AGENT.link(`/api/uat/export?${f}id=` + encodeURIComponent(run.id)));
  const name = older.find(o => vs && o.id === vs.id), seal = run.seal, review = run.review;
  const canSign = agentAtLeast('1.6.0') && !going && !(seal && seal.ok !== true);
  $('rsSheet').innerHTML = sheetHead(going ? `Running ${all.filter(c => c.status === 'PASS' || c.status === 'FAIL').length + 1} of ${all.length}` : all.length === 1 ? (all[0].status === 'PASS' ? 'The case passed' : all[0].status === 'FAIL' ? 'The case failed' : 'The case was not finished') : `${passed} of ${all.length} cases pass`,
    `${t ? t.name : String(run.target || '').replace(/ \([^)]*\)$/, '')}, ${dateOf(start)} ${timeOf(start)}`,
    going ? '' : `<details class="drop-menu"><summary class="b">More</summary><div class="drop-body"><a href="${csv('')}">Save as CSV</a><a href="${csv('format=bank&')}">Save as a bank test sheet</a>${moneyOn(run.targetId) ? '<button type="button" data-do="money">Check the money side again</button>' : ''}<button type="button" data-do="again">Run these cases again</button><button type="button" data-do="delete">Delete this run</button></div></details><a class="b main" href="${escapeHtml(report)}" target="_blank" rel="noopener">Print</a>`)
    + `<div class="sh-strip" role="img" aria-label="${passed} of ${all.length} passed">${all.map(c => `<i class="${(now.get(c.caseId) || { s: 'none' }).s}" title="${escapeHtml(c.caseId)}"></i>`).join('')}</div>`
    + (going ? '' : `<div class="sh-cmp">${compareButtons(older, vs && vs.id)}
      ${rows.length ? `<div class="over"><table class="tb"><thead><tr><th scope="col" style="width:44%">Case</th>${vs ? `<th scope="col" style="width:20%">${escapeHtml(name ? name.name : 'Before')}</th>` : ''}<th scope="col">This run</th></tr></thead><tbody>${rows.map(r => `<tr><th scope="row"><a href="#cases/${encodeURIComponent(r.id)}">${escapeHtml(r.name)}</a> <span class="tech mono">${escapeHtml(r.id)}</span></th>${vs ? `<td>${r.was}</td>` : ''}<td class="now ${r.kind === 'ok' ? 'ok-t' : r.kind === 'warn' ? 'warn-t' : 'bad-t'}">${escapeHtml(r.now)}</td></tr>`).join('')}</tbody></table></div>` : ''}
      <span class="quiet">${[same ? (rows.length ? `The other ${same} passed${vs ? ' both times' : ''}.` : `${left ? inWords(same) : 'All'} passed${vs ? ', as before' : ''}.`) : '', left ? `${inWords(left)} ${left === 1 ? 'was' : 'were'} not run${run.stopped ? ': the run was stopped' : ''}.` : ''].filter(Boolean).join(' ')}</span></div>`)
    + sealLine(seal, going)
    + (going ? '' : signLines(run.tester, `${dateOf(end)} ${timeOf(end)}`, review ? `<div><span>${escapeHtml(review.by)}</span><small>Reviewed by, ${escapeHtml(whenLong(review.at))}</small></div>`
      : canSign ? '<div><span><input type="text" id="rsReviewer" placeholder="Your name" aria-label="Reviewed by" maxlength="80" autocomplete="name"><button type="button" class="t-link" data-do="sign">Sign</button></span><small>Reviewed by</small></div>' : '<div><span></span><small>Reviewed by</small></div>'))
    + (all.some(c => c.steps.length) ? `<details class="more no-print"><summary>Every step</summary><div class="over" tabindex="0" role="region" aria-label="Every step of the run"><table class="tb run-table"><thead><tr><th scope="col">Step</th><th scope="col">Account</th><th scope="col" class="num">Amount</th><th scope="col">Expect</th><th scope="col">Got</th></tr></thead>${stepsTable(run)}</table></div></details>` : '');
}
/** Whether the evidence was edited since the run. Runs from before SwitchProof 1.6 carry no seal. */
function sealLine(seal, going) {
  if (going || (!seal && !agentAtLeast('1.6.0'))) return '';
  const [kind, words] = !seal ? ['warn', 'Not sealed, as runs from before SwitchProof 1.6'] : seal.ok ? ['ok', 'Not edited since the run'] : seal.ok === false ? ['bad', 'Edited after the run: do not sign it'] : ['warn', 'Sealed on another PC or account, so it can\'t be checked here'];
  return `<div class="sh-detail"><span class="checks"><span>${mk(kind)}${words}</span></span>${seal ? `<span class="tech mono">SHA-256 ${escapeHtml((seal.hash || '').replace(/(.{4})(?=.)/g, '$1 '))}</span>` : ''}</div>`;
}
const whenLong = (s) => { const t = typeof s === 'number' ? s : Date.parse(String(s).replace(' ', 'T')); return t ? `${dateOf(t)} ${timeOf(t)}` : ''; };

function rsLoadSheet(r) {
  const older = LOADS.before(r).slice(0, 4), vs = older.find(x => x.id === rsVs) || older[0] || null;
  const ms = (v) => (v == null ? '' : num(v) + ' ms'), names = dayNames(older, r.at);
  const time = (x, v) => (x.lost < x.sent ? ms(v) : '');   // a run nobody answered has no answer time, not one of 0 ms
  const rows = r.goal === 'limit' ? [['Keeps up to', (x) => (x.best ? `${num(x.best)} a second` : 'Nothing')], ['95% within', (x) => time(x, x.lat.p95)], ['Half within', (x) => time(x, x.lat.p50)]]
    : [['95% within', (x) => time(x, x.lat.p95), (x) => x.lat.p95 > x.limit], ['Half within', (x) => time(x, x.lat.p50)], ['Slowest', (x) => time(x, x.lat.max)], ['No answer', (x) => num(x.lost), (x) => x.lost / x.sent >= 0.001], ['Pace', (x) => (x.held ? `${perSec(x.held)} a second` : ''), (x) => x.rate && x.held < x.rate * 0.95]];
  const t = targetOf(r.target);
  $('rsSheet').innerHTML = sheetHead(r.verdict, `${r.what}. ${dateOf(r.at)} ${timeOf(r.at)}`, '<details class="drop-menu"><summary class="b">More</summary><div class="drop-body"><button type="button" data-do="reload">Use these settings again</button><button type="button" data-do="delete">Delete this run</button></div></details><button type="button" class="b main" data-do="print">Print</button>')
    + `<div class="checks">${checkMarks(r.checks)}</div><div class="ld-chart" id="rsChart"></div>`
    + `<div class="sh-cmp">${compareButtons(names, vs && vs.id)}<div class="over"><table class="tb"><thead><tr><th scope="col" style="width:40%">Measure</th>${vs ? `<th scope="col" style="width:28%">${escapeHtml(names.find(n => n.id === vs.id).name)}</th>` : ''}<th scope="col">This run</th></tr></thead><tbody>${rows.map(([name, v, bad]) => `<tr><th scope="row">${name}</th>${vs ? `<td>${v(vs)}</td>` : ''}<td class="now${bad && bad(r) ? ' bad-t' : ''}">${v(r)}</td></tr>`).join('')}</tbody></table></div>
      <span class="quiet">Limits: 95% within ${num(r.limit)} ms, fewer than 1 in 1,000 without an answer.</span></div>`
    + `<div class="sh-back"><h3 class="h3">What came back</h3><div class="came">${cameBack(r.codes || {})}</div></div>`
    + signLines(r.tester || $('uatTester').value.trim(), `${dateOf(r.at)} ${timeOf(r.at)}`, '<div><span></span><small>Reviewed by</small></div>')
    + '<span class="quiet no-print">Load tests are kept in this browser, the last twenty.</span>';
  runChart($('rsChart'), { points: (r.points || []).map(([from, len, sent, answered, v]) => ({ from, len, sent, answered, ms: v })), limit: r.limit, total: Math.max(1, r.secs), title: r.verdict });
  if (t) $('rsSheet').dataset.target = t.id;
}

$('rsList').addEventListener('click', (e) => {
  const b = e.target.closest('[data-run]');
  if (!b) return;
  rsVs = null;
  showView('results', b.dataset.run);
  if ($('rsSheet').getBoundingClientRect().top > innerHeight * 0.7) $('rsSheet').scrollIntoView({ block: 'start' });   // below the list on a narrow screen
});
$('rsSheet').addEventListener('click', async (e) => {
  const v = e.target.closest('[data-vs]'), b = e.target.closest('[data-do]'), id = rsSel;
  if (v) { rsVs = v.dataset.vs; rsSheet(); return; }
  if (!b) return;
  const load = LOADS.all().find(r => r.id === id), what = b.dataset.do, menu = b.closest('details');
  if (menu) menu.open = false;
  if (what === 'print') window.print();
  else if (what === 'reload' && load) {
    const t = activeTarget(), was = load.set;
    ldSet.goal = load.goal; ldSet.limit = load.limit;
    if (was) {
      ldSet.own[load.goal] = was.own; ldSet.file = was.file; mix = was.mix;
      if (was.amount) { $('amount').value = was.amount; $('amount').dispatchEvent(new Event('input')); }
      if (sameSwitch(targetOf(load.target), t)) { store.set('ldFrom.' + t.id, was.from); store.set('ldTo.' + t.id, was.to); store.set('ldCcy.' + t.id, was.ccy === switchCcy() ? null : was.ccy); ldAccountsOf = null; }
    } else if (load.goal !== 'limit') ldSet.own[load.goal] = { ...(ldSet.own[load.goal] || {}), count: load.sent, rate: load.rate };
    ldKeep();
    mixChanged();
    showView('load');
  } else if (what === 'delete') {
    if (!confirm(load ? 'Delete this load test from the list? It is kept nowhere else.' : `Permanently delete ${id} and its evidence file? This cannot be undone.`)) return;
    if (load) LOADS.remove(id);
    else { try { await uatApi('/api/uat/runs/delete', { id }); RUNS.forget(id); loadCaseResults(); } catch (err) { toast(err.message, 'bad'); return; } }
    rsSel = null;
    showView('results');
  } else if (what === 'again') {
    const run = await RUNS.get(id), ids = run.cases.map(c => c.caseId).filter(x => uatCases.some(c => c.id === x));
    if (!ids.length) { toast('These cases are no longer in the library.', 'bad'); return; }
    showView('uat');
    startUatRun(ids);
  } else if (what === 'money') { const run = await recheckMoney(id); if (run) { RUNS.keep(run); rsSheet(); } }
  else if (what === 'sign') {
    const by = $('rsReviewer').value.trim();
    if (!by) { $('rsReviewer').focus(); return; }
    try { const run = await uatApi('/api/uat/review', { id, by }); RUNS.keep(run); rsSheet(); toast('Signed', 'ok'); } catch (err) { toast(err.message, 'bad'); }
  }
});
$('rsSheet').addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.id === 'rsReviewer') { const b = $('rsSheet').querySelector('[data-do="sign"]'); if (b) b.click(); } });
const rsDraw = () => { if (view === 'results' && viewSub !== 'open') { rsList(); rsSheet(); } };
onSp('loads targets', rsDraw);
document.addEventListener('sp:uat', async (e) => {
  const run = e.detail;
  if (view !== 'results' || !run) return;
  if (run.status !== 'RUNNING') { await RUNS.load(); rsDraw(); } else if (run.id === rsSel) rsSheet();
});
document.addEventListener('toggle', (e) => {   // a menu opens to the side that has room for it
  if (!e.target.matches('details.drop-menu[open]')) return;
  const b = e.target.querySelector('.drop-body');
  b.classList.remove('start');
  b.classList.toggle('start', b.getBoundingClientRect().left < 8);
}, true);
document.addEventListener('click', (e) => {   // a menu closes when something else is clicked
  document.querySelectorAll('details.drop-menu[open]').forEach(d => { if (!d.contains(e.target) || e.target.closest('.drop-body')) d.open = false; });
});

// ---------- Overview: what is left before sign-off ----------
const ovStep = (s) => `<li class="${s.state}"><div class="tl-line" aria-hidden="true"><span class="tl-dot">${MARKS[s.state] && s.state !== 'none' ? `<svg viewBox="0 0 16 16"><path d="${MARKS[s.state]}"/></svg>` : ''}</span></div>
  <div class="tl-b"><div class="tl-row"><div class="tl-t"><h2>${escapeHtml(s.title)}</h2>${s.text ? `<span>${escapeHtml(s.text)}</span>` : ''}${s.tech ? `<span class="tech mono">${escapeHtml(s.tech)}</span>` : ''}</div>${s.act || ''}</div>${s.body || ''}</div></li>`;
const ovGo = (act, words, cls) => `<button type="button" class="${cls || 't-link'}" data-act="${act}">${escapeHtml(words)}</button>`;

/** The newest run of every case in the library, when there is one; and whether it passed. */
function ovWhole() {
  const t = activeTarget();
  for (const r of RUNS.on(t)) {
    const full = RUNS.cached().find(x => x.id === r.id);
    if (full && full.status !== 'RUNNING' && !wasEdited(full) && uatCases.every(c => full.cases.some(x => x.caseId === c.id))) return full;
  }
  return null;
}

function ovSwitch(t) {
  if (online === false) return { state: 'bad', title: "SwitchProof isn't running on this PC", text: 'Start it from the Windows menu.' };
  if (!t) return { state: 'wait', title: 'Your switch', text: 'Where it is, and how it speaks.', act: ovGo('add', 'Add your switch', 'b main') };
  const [s] = stateOf(t), a = answerOf(t), seen = swLast(t), issues = uatViewIssues();
  const tech = [`${t.host}:${t.port}`, profileOf(t).name, targetSetting(t, 'tls') === 'on' ? 'TLS' : ''].filter(Boolean).join(', ');
  if (s === 'bad') return { state: 'bad', title: 'The switch does not answer', text: stateOf(t)[1] + '.', tech: a.why || tech, act: ovGo('check', 'Find out why', 'b main') };
  if (s === 'wait') return { state: 'wait', title: 'Does the switch answer?', text: 'Not checked yet.', tech, act: ovGo('check', 'Check it', 'b main') };
  if (issues.length) return { state: 'warn', title: 'The switch answers', text: `But ${issues.length > 1 ? 'the card and the acquirer are' : `the ${issues[0].what} is`} still the sample that came with SwitchProof.`, tech, act: '<button type="button" class="b" data-set-card>Use your own</button>' };
  return { state: 'ok', title: 'The switch answers', text: `${a.ms != null ? `In ${fmtDur(a.ms)}, ` : ''}${ago(a.okAt)}`, tech, act: ovGo('check', seen ? 'Check again' : 'Check it') };
}

function ovCases() {
  const all = uatCases, title = 'Test cases', states = all.map(c => ({ c, st: caseState(c) })), n = (s) => states.filter(x => x.st.s === s).length;
  if (uatRunning && ucLive) { const done = ucLive.cases.filter(c => c.status === 'PASS' || c.status === 'FAIL').length; return { state: 'busy', title, text: `Running ${Math.min(ucLive.cases.length, done + 1)} of ${ucLive.cases.length}`, act: ovGo('cases', 'Watch') }; }
  if (!casesLoaded) return { state: 'wait', title, text: online === false ? '' : 'Loading…' };
  if (!all.length) return { state: 'wait', title, text: 'None yet. Write one, or import a spreadsheet.', act: ovGo('cases', 'Add test cases', 'b') };
  const ok = n('ok'), look = all.filter(needsLook), rest = all.length - ok - look.length;
  if (ok === all.length) return { state: 'ok', title, text: all.length === 1 ? 'It passes.' : `All ${all.length} pass.`, act: ovGo('cases', 'Open') };
  if (!look.length && !ok) return { state: 'wait', title, text: `${plural(all.length, 'case')}, not run yet.`, act: ovGo('cases', 'Run them', 'b main') };
  const failing = states.filter(x => needsLook(x.c) && x.st.r).map(({ c, st }) => ({ c, step: st.changed ? null : st.r.c.steps.find(s => s.status !== 'PASS'), st }));
  const body = failing.length ? `<div class="over"><table class="tb box"><thead><tr><th scope="col" style="width:43%">Case</th><th scope="col" style="width:27%">Expected</th><th scope="col">Got</th></tr></thead><tbody>${failing.slice(0, 5).map(({ c, step, st }) => `<tr><th scope="row"><a href="#cases/${encodeURIComponent(c.id)}">${escapeHtml(c.name)}</a></th><td>${step ? codeText(expectWords(step.expect || okCode())) : ''}</td><td class="${st.changed ? 'quiet' : st.s === 'warn' ? 'warn-t' : 'bad-t'}">${st.changed ? 'Changed since its run' : codeText(gotWords(step))}</td></tr>`).join('')}${failing.length > 5 ? `<tr><td colspan="3" class="quiet">and ${failing.length - 5} more</td></tr>` : ''}</tbody></table></div>` : '';
  const words = [`${ok} of ${all.length} pass.`, look.length ? `${inWords(look.length)} ${look.length === 1 ? 'needs' : 'need'} a look.` : '', rest > 0 ? `${inWords(rest)} ${rest === 1 ? 'was' : 'were'} not run yet.` : ''].filter(Boolean).join(' ');
  return { state: n('bad') ? 'bad' : 'warn', title, text: words, body, act: look.length ? ovGo('look', look.length === 1 ? 'Look at it' : `Look at the ${look.length < 10 ? inWords(look.length).toLowerCase() : look.length}`, 'b main') : ovGo('cases', 'Run the rest', 'b main') };
}
/** "61 Over the limit" with the code in the machine's own letters. */
const codeText = (w) => escapeHtml(w).replace(/^((?:Not )?)([0-9A-Z]{2,4})(?= )/, '$1<span class="mono">$2</span>');

function ovLoad(t) {
  const title = 'Load', r = LOADS.on(t)[0];
  if (ld && ld.status === 'RUNNING' && ld.targetId === (t || {}).id) return { state: 'busy', title, text: ldJudge(ld).verdict, act: ovGo('load', 'Watch') };
  if (!r) return { state: 'wait', title, text: 'Not run yet.', act: ovGo('load', 'Run a load test', 'b') };
  const p95 = r.lat.p95, limit = `Your limit is ${num(r.limit)} ms.`;
  const text = r.goal === 'limit' ? `${r.verdict}. ${limit}` : r.ok ? `95% answered within ${num(p95)} ms${r.rate ? ` at ${perSec(r.rate)} a second` : ''}. ${limit}` : `${r.verdict}.${p95 != null ? ` 95% took up to ${num(p95)} ms.` : ''} ${limit}`;
  return { state: r.ok ? 'ok' : r.stopped ? 'warn' : 'bad', title, text, tech: `${num(r.sent)} sent${r.lat.p99 != null ? `, 99% within ${num(r.lat.p99)} ms, slowest ${num(r.lat.max)} ms` : ''}`, act: ovGo('run:' + r.id, 'Open the run') };
}

function ovOpenStep() {
  const n = authRows.length, title = 'Open transactions';
  if (!n) return { state: 'ok', title, text: 'Nothing is open.' };
  return { state: otRun ? 'busy' : 'warn', title, text: otRun ? 'Reversing…' : openWords(), tech: 'RRN ' + authRows.slice(0, 3).map(r => r.rrn).join(', ') + (n > 3 ? '…' : ''), act: otRun ? '' : `<div class="acts">${ovGo('open', 'See them')}${ovGo('reverse', n === 1 ? 'Reverse it' : n < 10 ? `Reverse all ${inWords(n).toLowerCase()}` : 'Reverse all', 'b')}</div>` };
}

function ovDraw() {
  if (view !== 'main') return;
  const t = activeTarget(), steps = [ovSwitch(t), ovCases(), ovLoad(t), ovOpenStep()], names = ['the switch', 'the test cases', 'the load test', 'open transactions'];
  const left = steps.map((s, i) => (s.state === 'ok' ? null : names[i])).filter(Boolean), whole = left.length ? null : ovWhole(), one = whole && whole.cases.every(c => c.status === 'PASS');
  steps.push(left.length ? { state: 'wait', title: 'Sign-off', text: 'Waits for ' + (left.length > 1 ? left.slice(0, -1).join(', ') + ' and ' + left[left.length - 1] : left[0]) + '.', act: '<button type="button" class="b dash" disabled>Print evidence</button>' }
    : whole && whole.review ? { state: 'ok', title: 'Sign-off', text: `Reviewed by ${whole.review.by}, ${whenLong(whole.review.at)}.`, act: ovGo('print', 'Print evidence', 'b main') }
    : one ? { state: 'wait', title: 'Sign-off', text: 'Everything passed. Print the evidence and have it signed.', act: ovGo('print', 'Print evidence', 'b main') }
    : { state: 'wait', title: 'Sign-off', text: 'Everything passed, but not in one run. Run all the cases once more to have them on one sheet.', act: ovGo('cases', 'Go to the cases', 'b main') });
  $('ovHead').textContent = online === false ? "SwitchProof isn't running" : !t ? 'Start with your switch' : !left.length ? 'Ready for sign-off' : `${inWords(left.length)} ${left.length === 1 ? 'thing' : 'things'} left before sign-off`;
  const last = t ? Math.max((swSeen[t.id] || {}).at || 0, ...RUNS.on(t).slice(0, 1).map(RUNS.startOf), ...LOADS.on(t).slice(0, 1).map(r => r.at)) : 0;
  $('ovSub').textContent = last ? `Last tested ${isToday(last) ? 'today at ' + timeOf(last) : 'on ' + dateOf(last)}` : '';
  $('ovSteps').innerHTML = steps.map(ovStep).join('');
  ovSide(t);
}

/** The runs that had most of the library: how many cases passed, and what changed since the one before. */
function ovSide(t) {
  const runs = t ? RUNS.on(t).filter(r => r.status !== 'RUNNING' && (r.summary || {}).total > 1 && r.summary.total >= uatCases.length / 2).slice(0, 8).reverse() : [];
  $('ovSide').hidden = runs.length < 2;
  if (runs.length < 2) return;
  const last = runs[runs.length - 1], total = last.summary.total, day = (r) => (isToday(RUNS.startOf(r)) ? 'Today' : dateOf(RUNS.startOf(r)));
  $('ovBarsHead').textContent = `Cases passed, last ${inWords(runs.length).toLowerCase()} runs`;
  $('ovBars').setAttribute('aria-label', `Cases passed in the last ${runs.length} runs: ` + runs.map(r => `${r.summary.pass} of ${r.summary.total}`).join(', '));
  $('ovBars').innerHTML = runs.map((r, i) => `<div title="${escapeHtml(`${day(r)} ${timeOf(RUNS.startOf(r))}: ${r.summary.pass} of ${r.summary.total}`)}"><span>${i === 0 || i === runs.length - 1 ? r.summary.pass : ''}</span><span style="height:${Math.max(2, Math.round(r.summary.pass / r.summary.total * 96))}px"></span></div>`).join('');
  $('ovBarsFrom').textContent = day(runs[0]);
  $('ovBarsTo').textContent = `${day(last)}, of ${total}`;
  const full = (r) => RUNS.cached().find(x => x.id === r.id), a = full(runs[runs.length - 2]), b = full(last);
  $('ovChanges').hidden = true;
  if (!a || !b) { if (!ovSide.asked || ovSide.asked !== last.id) { ovSide.asked = last.id; Promise.all([RUNS.get(runs[runs.length - 2].id), RUNS.get(last.id)]).then(ovDraw, () => {}); } return; }
  const fixed = [], broke = [];
  for (const c of b.cases) { const n = caseResult(b, c.caseId), w = caseResult(a, c.caseId); if (n && w && n.s !== w.s) { if (n.s === 'ok') fixed.push(c.name); else if (w.s === 'ok') broke.push(c.name); } }
  if (!fixed.length && !broke.length) return;
  const some = (list) => list.slice(0, 4).join(', ') + (list.length > 4 ? ` and ${list.length - 4} more` : '');
  $('ovChanges').hidden = false;
  $('ovChangesHead').textContent = `Since the run ${isToday(RUNS.startOf(a)) ? 'at ' + timeOf(RUNS.startOf(a)) : 'on ' + dateOf(RUNS.startOf(a))}`;
  $('ovChangesBody').innerHTML = (fixed.length ? `<div class="chg"><b class="ok-t">${mk('ok')}Fixed</b><span>${escapeHtml(some(fixed))}</span></div>` : '') + (broke.length ? `<div class="chg"><b class="bad-t">${mk('bad')}Failing now</b><span>${escapeHtml(some(broke))}</span></div>` : '');
}

function ovOpen() { ovDraw(); loadCaseResults(); }
onSp('targets cases results open plan loads answer conn uat', ovDraw);
$('ovSteps').addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const act = b.dataset.act;
  if (act === 'add') { showView('switch'); swAdd(true); }
  else if (act === 'check') { showView('switch'); swRun(); $('swCheck').scrollIntoView({ block: 'nearest' }); }
  else if (act === 'cases') showView('uat');
  else if (act === 'look') { ucShow = 'look'; ucSel = (uatCases.find(needsLook) || {}).id; showView('uat', ucSel); }
  else if (act === 'load') showView('load');
  else if (act === 'open') showView('results', 'open');
  else if (act === 'reverse') reverseAll();
  else if (act === 'print') { const r = ovWhole(); if (r) window.open(AGENT.link('/api/uat/report?id=' + encodeURIComponent(r.id)), '_blank', 'noopener'); }
  else if (act.startsWith('run:')) showView('results', act.slice(4));
});

// ---------- Start ----------
renderMix();
onTypeChanged();
renderBar();
AGENT.ready.then((info) => {
  showAgentVersion(info);
  refreshLicense();
  setInterval(refreshLicense, 6 * 60 * 60 * 1000);
  started = true;
  const at = viewOfHash();
  if (at) showView(at.v, at.sub); else showView(store.get('page', 'main'));
  if (uatRunId) openRun(uatRunId);
  loadTargets();
  loadCases();
  loadAuthorizations();
  setInterval(loadAuthorizations, 5000);
  ldResume();
});
