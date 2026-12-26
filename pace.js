// The calculator on the load testing page: how many transactions a second a payday's busiest hour needs.
(() => {
  const $ = (id) => document.getElementById(id), form = $('pace');
  if (!form) return;
  const num = (id, least) => Math.max(least, Number($(id).value) || 0);
  function sum() {
    const hour = num('cDay', 0) * Math.min(100, num('cHour', 0)) / 100 / 3600;
    const need = Math.ceil(Math.round(hour * num('cPay', 1) * (1 + num('cRoom', 0) / 100) * 1000) / 1000);
    const wait = Math.max(1, Math.round(need * num('cMs', 1) / 1000));
    $('cOut').textContent = need.toLocaleString('en-US');
    const b = document.createElement('b');
    b.textContent = need === 1 ? 'transaction a second' : 'transactions a second';
    $('cSays').replaceChildren(b, need ? `, with ${wait.toLocaleString('en-US')} waiting for an answer at once.` : '.');
  }
  form.addEventListener('input', sum);
  form.addEventListener('submit', (e) => { e.preventDefault(); sum(); });
  sum();
})();
