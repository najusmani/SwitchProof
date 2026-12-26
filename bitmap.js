// The bitmap calculator: hex to field numbers, and back, as you type or tick.
(() => {
  const form = document.getElementById('bitmap');
  if (!form) return;
  const hex = document.getElementById('bmHex'), says = document.getElementById('bmSays'), second = document.getElementById('bmSecond');
  const boxes = [...form.querySelectorAll('.bits input')];
  const NAME = Object.fromEntries(ISO8583.FIELDS.map((f) => [f.n, f.name]));
  function tell(on) {
    says.replaceChildren(...(on.length ? on.flatMap((n) => { const a = document.createElement('a'); a.href = '#f' + n; a.textContent = `${n} ${NAME[n]}`; return [a, ' ']; }) : ['No field is on.']));
  }
  function fromHex() {
    const h = hex.value.replace(/0x|[\s:.-]/gi, '');
    if (!/^[0-9a-f]*$/i.test(h) || (h.length !== 16 && h.length !== 32)) {
      says.textContent = /[^0-9a-f]/i.test(h) ? 'Only 0 to 9 and A to F.' : h.length ? `${h.length} signs. A bitmap has 16, or 32 with a second one.` : 'Type a bitmap, or tick fields.';
      return;
    }
    if (h.length === 16 && parseInt(h[0], 16) & 8) { says.textContent = 'The first bit is on, so a second bitmap of 16 more signs belongs to it.'; }
    const on = new Set(ISO8583.fieldsOf(h));
    boxes.forEach((b) => { b.checked = on.has(+b.value); });
    second.hidden = h.length === 16 && ![...on].some((n) => n > 64);
    if (!(h.length === 16 && parseInt(h[0], 16) & 8)) tell([...on]);
  }
  function fromBoxes() {
    const on = boxes.filter((b) => b.checked).map((b) => +b.value);
    hex.value = ISO8583.bitmapOf(on);
    tell(on);
  }
  hex.addEventListener('input', fromHex);
  form.addEventListener('change', (e) => { if (e.target !== hex) fromBoxes(); });
  form.addEventListener('submit', (e) => e.preventDefault());
  document.getElementById('bmMore').addEventListener('click', () => { second.hidden = !second.hidden; });
  document.getElementById('bmNone').addEventListener('click', () => { boxes.forEach((b) => { b.checked = false; }); fromBoxes(); });
  fromHex();
})();
