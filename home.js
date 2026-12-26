// Home page: the drawn cash machine. Three withdrawals against a made-up switch, and what each side sees.
// Without this script the page shows the first one, finished.
(() => {
  const $ = (id) => document.getElementById(id), scr = $('demoScr'), log = $('demoLog'), says = $('demoSays');
  if (!scr) return;
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const SHOWS = {
    cash: { key: 'Withdraw 50.00', head: 'Take your cash', text: '50.00 USD', cash: true, slip: 'WITHDRAWAL\n50.00 USD\nAUTH 731045', expect: 'Expected 00, got 00',
      log: [['', '0200', 'Withdraw 50.00 USD', 'F3 010000, F11 004217'], ['in ok', '0210', 'Approved', 'F39 00, F38 731045, in 41 ms']] },
    poor: { key: 'Ask for too much', head: 'Not enough money', text: 'Nothing was taken from your account.', slip: 'WITHDRAWAL\n9,000.00 USD\nDECLINED 51', expect: 'Expected 51, got 51',
      log: [['', '0200', 'Withdraw 9,000.00 USD', 'F3 010000, F11 004218'], ['in no', '0210', 'Not enough money', 'F39 51, in 39 ms']] },
    lost: { key: 'Lose the answer', head: 'Sorry, no cash', text: 'Nothing was taken from your account.', slip: 'WITHDRAWAL\n50.00 USD\nREVERSED', expect: 'Account back where it was',
      log: [['', '0200', 'Withdraw 50.00 USD', 'F3 010000, F11 004219'], ['none', '', 'No answer in 40 seconds', 'Did the switch take the money?'], ['', '0400', 'Take it back', 'F90 names the first message'], ['in ok', '0410', 'Reversed', 'F39 00, in 44 ms']] },
  };
  const wait = (ms) => new Promise((r) => setTimeout(r, calm ? 60 : ms));
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
  let turn = 0;

  function keys(done) {
    const box = el('div', 'scr-b');
    for (const [id, s] of Object.entries(SHOWS)) {
      if (id === done) continue;
      const b = el('button', '', s.key);
      b.type = 'button';
      b.addEventListener('click', () => play(id));
      box.append(b);
    }
    return box;
  }
  function screen(head, text, more) { scr.replaceChildren(el('p', 'scr-h', head), ...(text ? [el('p', 'scr-t', text)] : []), ...(more ? [more] : [])); }

  async function play(id) {
    const s = SHOWS[id], me = ++turn;
    $('demoCash').classList.remove('on');
    $('demoSlip').classList.remove('on');
    log.classList.remove('first');
    log.replaceChildren();
    says.style.visibility = 'hidden';
    const busy = el('div', 'scr-wait');
    busy.append(el('i'));
    screen('One moment', '', busy);
    for (const [cls, mti, what, small] of s.log) {
      const li = el('li', cls);
      if (mti) li.append(el('b', '', mti), ' ');
      li.append(el('span', 'w', what), el('small', '', small));
      log.append(li);
      await wait(cls === 'none' ? 1100 : 750);
      if (me !== turn) return;
    }
    says.replaceChildren(el('span', '', s.expect), el('b', '', 'Passed'));
    says.style.visibility = '';
    $('demoSlip').firstElementChild.textContent = s.slip;
    $('demoSlip').classList.add('on');
    $('demoCash').classList.toggle('on', !!s.cash);
    screen(s.head, s.text, keys(id));
  }
  $('demoKeys').replaceWith(keys('cash'));
})();
