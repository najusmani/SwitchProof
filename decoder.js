// The message decoder page: shows what iso8583.js read. Nothing typed here leaves the browser or enters the address.
// tools/site/tables.mjs uses view() as well, to write the first example into the page.
const DECODER = (() => {
  const I = typeof ISO8583 === 'object' ? ISO8583 : require('./iso8583.js');
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
  const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);

  const EXAMPLES = [
    ['Withdrawal', '0200 7238440008808000 164000001234567899 010000 000000005000 1225140906 004217 140906 1225 6011 051 635914004217 ATM00042 840'],
    ['Its answer', '0210 723800000E808000 164000001234567899 010000 000000005000 1225140906 004217 140906 1225 635914004217 731045 00 ATM00042 840'],
    ['Declined, in EBCDIC', 'F0F2F1F0F3F2F3F8F0F0F0F0F0C1F8F0F8F0F0F0F0F1F0F0F0F0F0F0F0F0F0F0F9F0F0F0F0F0F1F2F2F5F1F4F1F1F3F0F0F0F4F2F1F8F1F4F1F1F3F0F1F2F2F5F6F3F5F9F1F4F0F0F4F2F1F8F5F1C1E3D4F0F0F0F4F2F8F4F0'],
    ['Sale with chip data', '01007224048028A0820016400000123456789900000000000000725012251412090042202912007100344000001234567899D29121010000000000363335393134303034323230504F533030303432434F524E45522053484F502020202020202020202020204255524E4142592020202020204243434138343000659F2608A1B2C3D4E5F607189F2701809F360200419F3704112233449505000000800082021C009A032612259C01005F2A0208409F02060000000072509F1A020840'],
    ['Reversal, packed', '0400F2200000088080000000004004000000164000001234567899010000000000005000122514095000421936333539313430303432313741544D303030343238343002000042171225140906000000123450000000000012303030313233343536303031'],
    ['1993, declined', '31323130303000000A80800030313030303030303030303030303530303030303432313732363132323531343039303636333539313430303432313731313641544D3030303432383430'],
  ];

  /** The message in one line: what was asked, or how it was answered. */
  function headline(r) {
    const f = Object.fromEntries(r.fields.map((x) => [x.n, x])), sum = f[4] && f[4].words && !/^0(\.0+)? /.test(f[4].words) ? ', ' + f[4].words : '';
    if (r.type.answer && f[39]) return `${I.APPROVED.has(f[39].value.trim()) ? 'Approved' : f[39].words}${sum}`;
    if (r.type.kind === 'network management') return f[70] && f[70].words ? cap(f[70].words) : r.type.name;
    if (r.type.kind === 'reversal') return `Reversal${sum}`;
    return (f[3] && f[3].words ? f[3].words : r.type.name) + sum;
  }
  const WORDS = { ascii: 'ASCII', ebcdic: 'EBCDIC' };
  function written(r) {
    const w = r.way, out = [r.source === 'hex' ? 'pasted as hex' : 'pasted as text', WORDS[w.chars], w.numbers === 'bcd' ? 'packed digits' : 'digits as text', w.bitmap === 'hex' ? 'bitmap in hex signs' : 'binary bitmap'];
    if (w.lengths !== 'text') out.push(w.lengths === 'bcd' ? 'packed lengths' : 'binary lengths');
    return out.join(', ') + (r.skipped.length ? `. Left out at the start: ${r.skipped.join(', ')}` : '') + '.';
  }
  function rows(r, cards) {
    const out = [`<tr><th scope="row">Type</th><td><b>Message type</b></td><td class="v">${r.mti}</td><td class="q">${esc(r.type.name)}</td></tr>`,
      `<tr><th scope="row">Bitmap</th><td><b>Which fields follow</b></td><td class="v">${r.bitmap}</td><td class="q">${r.present.join(', ')}</td></tr>`];
    for (const f of r.fields) {
      const v = cards ? f.value : I.shown(f), hid = !cards && v !== f.value;
      const chip = f.tags ? `<span class="tlv">${f.tags.map((t) => `<b>${t.tag}</b><span>${!cards && t.card ? '<span class="empty">hidden</span>' : t.value}${t.name ? ` <span class="q">${esc(t.name)}</span>` : ''}</span>`).join('')}</span>` : '';
      out.push(`<tr><th scope="row"><a href="iso-8583-fields.html#f${f.n}">${f.n}</a></th><td><b>${esc(f.name)}</b></td><td class="v">${chip || (v.trim() ? esc(v) : '<span class="empty">blank</span>')}</td><td class="q">${esc(cap(f.words) || (hid ? 'Partly hidden' : ''))}</td></tr>`);
    }
    return out.join('\n');
  }
  function view(r, cards) {
    if (r.empty) return '<h2>Nothing to read yet</h2><p>Paste a message above, or take one of the examples.</p>';
    const table = r.mti ? `\n<div class="scroller"><table class="ref stack dec"><thead><tr><th scope="col">Field</th><th scope="col">Name</th><th scope="col">Value</th><th scope="col">In words</th></tr></thead><tbody>\n${rows(r, cards)}\n</tbody></table></div>` : '';
    if (!r.ok) return `<h2>${esc(r.error)}</h2><p>${r.mti ? 'What came before it is below. Your switch probably writes this field, or the ones before it, in another way: see <a href="#not-read">When it doesn\'t read</a>.' : 'See <a href="#not-read">When it doesn\'t read</a>.'}</p>${table}`;
    return `<h2>${esc(headline(r))}</h2><p>${esc(r.type.name)}, ${esc(r.type.edition)}. ${cap(written(r))}</p>${r.left > 0 ? `<p class="spare">${r.left} byte${r.left > 1 ? 's are' : ' is'} left over at the end. A length above may be wrong, or the message has a trailer. See <a href="#not-read">When it doesn't read</a>.</p>` : ''}${table}`;
  }
  /** The table as text for a spreadsheet or a ticket, with card data hidden unless it is shown. */
  const plain = (r, cards) => [['Field', 'Name', 'Value', 'In words'], ['Type', 'Message type', r.mti, r.type.name], ['Bitmap', '', r.bitmap, ''],
    ...r.fields.map((f) => [f.n, f.name, cards ? f.value : I.shown(f), f.words])].map((x) => x.join('\t')).join('\r\n');
  return { view, plain, headline, EXAMPLES };
})();
if (typeof module === 'object') module.exports = DECODER;
if (typeof document === 'object') (() => {
  const $ = (id) => document.getElementById(id), box = $('decIn'), out = $('decOut');
  if (!box) return;
  let last = null, timer = 0;
  const set = () => Object.fromEntries([...document.querySelectorAll('#decHow select')].map((s) => [s.name, s.value]).filter(([, v]) => v));
  function read() {
    last = ISO8583.read(box.value, set());
    out.className = 'dec-sum' + (last.ok || last.empty ? '' : ' bad');
    out.innerHTML = DECODER.view(last, $('decCard').checked);
    $('decCopy').hidden = !last.mti;
  }
  box.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(read, 160); });
  $('dec').addEventListener('submit', (e) => { e.preventDefault(); read(); });
  $('dec').addEventListener('change', read);
  document.querySelectorAll('[data-ex]').forEach((b) => b.addEventListener('click', () => {
    box.value = b.dataset.ex;
    document.querySelectorAll('#decHow select').forEach((s) => { s.value = ''; });
    read();
  }));
  $('decCopy').addEventListener('click', async () => {
    const b = $('decCopy'), was = b.textContent;
    try { await navigator.clipboard.writeText(DECODER.plain(last, $('decCard').checked)); b.textContent = 'Copied'; } catch { b.textContent = 'The browser did not allow it'; }
    setTimeout(() => { b.textContent = was; }, 1800);
  });
  read();
})();
