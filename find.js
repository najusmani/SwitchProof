// Filters a long table while you type: <form class="find" data-table="id"><input><output></output></form>
document.querySelectorAll('.find').forEach((form) => {
  const table = document.getElementById(form.dataset.table), input = form.querySelector('input'), out = form.querySelector('output');
  const rows = [...table.tBodies[0].rows], text = rows.map((r) => r.textContent.toLowerCase());
  function find() {
    const words = input.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    // a number means that code or field, not every row that mentions it
    const number = words.length === 1 && /^\d{1,3}$/.test(words[0]) ? words[0] : null;
    const exact = number && rows.some((r) => r.cells[0].textContent.trim().replace(/^0+(?=\d)/, '') === number.replace(/^0+(?=\d)/, ''));
    let n = 0;
    rows.forEach((r, i) => {
      const id = r.cells[0].textContent.trim();
      const hit = exact ? id.replace(/^0+(?=\d)/, '') === number.replace(/^0+(?=\d)/, '') : words.every((w) => text[i].includes(w));
      r.hidden = !hit;
      if (hit) n++;
    });
    out.textContent = !words.length ? '' : n ? `${n} of ${rows.length}` : 'Nothing found. Try another word.';
  }
  input.addEventListener('input', find);
  form.addEventListener('submit', (e) => e.preventDefault());
  // a link to one row shows it, whatever was typed before
  addEventListener('hashchange', () => { input.value = ''; find(); document.querySelector(location.hash + ':not(section)')?.scrollIntoView(); });
});
