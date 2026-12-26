// Public pages: the menu, a referral link's code, and "Open the console" for someone who is signed in. The pages work without it.
(() => {
  // A referral link (?ref=CODE) lands here first. The console reads the code when an account is created (agent.js has
  // the same rules: the first link opened counts, for 30 days).
  const q = new URLSearchParams(location.search);
  if (q.has('ref')) {
    const code = (q.get('ref') || '').trim().toUpperCase();
    try {
      const had = JSON.parse(localStorage.getItem('ss.ref') || 'null');
      if (/^[A-HJ-NP-Z2-9]{6}$/.test(code) && !(had && Date.now() - had.at < 30 * 86400e3)) localStorage.setItem('ss.ref', JSON.stringify({ code, at: Date.now() }));
    } catch (e) { /* storage unavailable */ }
    q.delete('ref');
    history.replaceState(null, '', location.pathname + (q.toString() ? '?' + q : '') + location.hash);
  }

  const menu = document.getElementById('site-menu');
  if (!menu) return;

  // Wide: a row, whose two sheets hang from their button. Narrow: one sheet holds everything, opened as it is.
  const wide = matchMedia('(min-width: 920px)'), subs = [...menu.querySelectorAll('.sub')];
  const fit = () => {
    if (wide.matches) { menu.removeAttribute('popover'); subs.forEach((s) => s.setAttribute('popover', '')); }
    else { subs.forEach((s) => s.removeAttribute('popover')); menu.setAttribute('popover', ''); }
  };
  fit();
  wide.addEventListener('change', fit);
  for (const s of subs) {
    s.addEventListener('beforetoggle', (e) => {
      if (e.newState !== 'open') return;
      const b = menu.querySelector(`[popovertarget="${s.id}"]`).getBoundingClientRect(), bar = document.querySelector('.top').getBoundingClientRect();
      s.style.setProperty('--x', Math.max(12, Math.min(b.left - 10, innerWidth - 360)) + 'px');
      s.style.setProperty('--y', bar.bottom + 'px');
    });
  }
  addEventListener('scroll', () => subs.forEach((s) => { if (s.matches('[popover]') && s.matches(':popover-open')) s.hidePopover(); }), { passive: true });

  // The console keeps its sign-in in this browser: whoever has one gets a way in instead of "Start free". So does the
  // copy of these pages that SwitchProof serves on its own PC (port 8787), where there is no sign-in.
  let inside = location.port === '8787';
  try { inside = inside || Object.keys(localStorage).some((k) => /^sb-.+-auth-token$/.test(k)); } catch (e) { /* storage unavailable */ }
  if (inside) {
    document.querySelectorAll('[data-start]').forEach((a) => { a.textContent = 'Open the console'; a.href = 'app.html'; });
    document.querySelectorAll('.signin, .menu .only-narrow').forEach((a) => { a.hidden = true; });
  }
})();
