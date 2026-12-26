// The help guide: one topic at a time, a search over all of them, and links from the console that land on their topic.
// Hidden topics are hidden="until-found", so the browser's own search (Ctrl+F) still finds them. Browsers that don't know
// it, and pages without scripts, show every topic one after the other.
(() => {
  const $ = (id) => document.getElementById(id), q = $('hpQ'), hits = $('hpHits'), none = $('hpNone'), next = $('hpNext'), toc = document.querySelector('.hp-toc');
  const topics = [...document.querySelectorAll('.hp-sec')], single = 'onbeforematch' in HTMLElement.prototype;
  const nameOf = (s) => { const h = s.querySelector('h2').cloneNode(true); h.querySelectorAll('.hp-plan').forEach((p) => p.remove()); return h.textContent.trim(); };
  const topicOf = (el) => el && el.closest('.hp-sec');
  const targetOf = (hash) => { try { return hash.length > 1 ? $(decodeURIComponent(hash.slice(1))) : null; } catch (e) { return null; } };
  let now = null, found = null;
  document.documentElement.classList.toggle('one-topic', single);

  function show(topic) {
    now = topic || topics[0];
    for (const s of topics) if (!single || s === now) s.removeAttribute('hidden'); else s.setAttribute('hidden', 'until-found');
    for (const a of toc.querySelectorAll('a')) { if (single && topicOf(targetOf(a.hash)) === now && a.hash === '#' + now.id) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current'); }
    const after = topics[topics.indexOf(now) + 1];
    next.hidden = !single || !after;
    if (after) { const a = document.createElement('a'); a.className = 'more'; a.href = '#' + after.id; a.textContent = nameOf(after); next.replaceChildren('Next: ', a); }
    hits.hidden = none.hidden = true;
  }
  function go(el) {   // to a topic, or to a place inside one
    if (found) { found.classList.remove('hp-found'); found = null; }
    q.value = '';
    show(topicOf(el));
    if (el) el.scrollIntoView({ behavior: 'instant' }); else scrollTo({ top: 0, behavior: 'instant' });
  }

  // ---------- search ----------
  const rows = (s) => [...s.querySelectorAll('p, li, tr, dt, h3')].filter((e) => !e.querySelector('p, li, tr') && !e.closest('.hp-start'));
  const textOf = (e) => (e.cells ? [...e.cells].map((c) => c.textContent.trim()).join(': ') : e.tagName === 'DT' ? `${e.textContent}: ${e.nextElementSibling.textContent}` : e.textContent).replace(/\s+/g, ' ').trim();
  const book = topics.map((s) => ({ s, name: nameOf(s), all: `${s.textContent} ${s.dataset.k || ''}`.toLowerCase(), rows: null }));
  function excerpt(text, word) {
    const at = Math.max(0, text.toLowerCase().indexOf(word)), from = at > 60 ? text.indexOf(' ', at - 50) + 1 : 0, out = document.createElement('span'), m = document.createElement('mark');
    const cut = text.slice(from, from + 130), k = cut.toLowerCase().indexOf(word);
    if (k < 0) { out.textContent = cut; return out; }
    m.textContent = cut.slice(k, k + word.length);
    out.append((from ? '\u2026' : '') + cut.slice(0, k), m, cut.slice(k + word.length) + (from + 130 < text.length ? '\u2026' : ''));
    return out;
  }
  function search() {
    const words = q.value.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return show(now);
    const list = book.filter((b) => words.every((w) => b.all.includes(w))).map((b) => {
      b.rows = b.rows || rows(b.s).map((e) => ({ e, t: textOf(e) }));
      const rank = words.some((w) => b.name.toLowerCase().includes(w)) ? 0 : words.every((w) => (b.s.dataset.k || '').includes(w)) ? 1 : 2, row = b.rows.find((r) => words.every((w) => r.t.toLowerCase().includes(w))) || b.rows.find((r) => r.t.toLowerCase().includes(words[0])) || b.rows[0];
      return { b, row, rank };
    }).sort((x, y) => x.rank - y.rank);
    for (const s of topics) s.setAttribute('hidden', single ? 'until-found' : '');
    next.hidden = true;
    scrollTo({ top: 0, behavior: 'instant' });
    hits.replaceChildren(...list.map(({ b, row }) => {
      const li = document.createElement('li'), a = document.createElement('a');
      a.href = '#' + b.s.id; a.textContent = b.name; li.append(a);
      if (row) li.append(excerpt(row.t, words.find((w) => row.t.toLowerCase().includes(w)) || words[0]));
      a.addEventListener('click', (e) => { if (!row || e.ctrlKey || e.metaKey || e.shiftKey) return; e.preventDefault(); history.pushState(null, '', a.hash); go(row.e); found = row.e; found.classList.add('hp-found'); });
      return li;
    }));
    hits.hidden = !list.length;
    none.hidden = !!list.length;
  }
  q.addEventListener('input', search);
  q.addEventListener('keydown', (e) => { if (e.key === 'Enter') { const a = hits.querySelector('a'); if (a && !hits.hidden) a.click(); } else if (e.key === 'Escape' && q.value) { q.value = ''; show(now); } });

  // ---------- ways to a topic ----------
  addEventListener('hashchange', () => go(targetOf(location.hash)));
  addEventListener('popstate', () => { if (topicOf(targetOf(location.hash)) !== now) go(targetOf(location.hash)); });
  for (const s of topics) s.addEventListener('beforematch', () => show(s));   // Ctrl+F found something in a hidden topic
  document.addEventListener('click', (e) => {   // a link to the topic that is already in the address
    const a = e.target.closest && e.target.closest('a[href^="#"]');
    if (a && !e.defaultPrevented && a.hash === location.hash && targetOf(a.hash)) { e.preventDefault(); go(targetOf(a.hash)); }
  });
  show(topicOf(targetOf(location.hash)));
  if (targetOf(location.hash)) targetOf(location.hash).scrollIntoView({ behavior: 'instant' });

  // The topic list can be taller than the window: it moves with the page until its end shows, and stays there.
  new ResizeObserver(() => toc.style.setProperty('--toc', toc.offsetHeight + 'px')).observe(toc);
  // It stands beside the text on a wide screen, and folds away on a narrow one.
  const narrow = matchMedia('(max-width: 900px)');
  narrow.addEventListener('change', () => { toc.open = !narrow.matches; });
  toc.addEventListener('click', (e) => { if (e.target.closest('a') && narrow.matches) toc.open = false; });
})();
