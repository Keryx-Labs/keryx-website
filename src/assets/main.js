'use strict';
const $ = (s) => document.querySelector(s),
  $$ = (s) => [...document.querySelectorAll(s)];
const page = document.body.dataset.page,
  app = new URL(window.KERYX_ORIGIN).origin;
const fmt = (n, d = 0) => Number(n).toLocaleString('en-US', { maximumFractionDigits: d });
const api = async (path) => {
  const result = await fetch(app + '/api/v1/' + path, {
    cache: 'no-store',
    signal: AbortSignal.timeout(8500),
    credentials: 'omit',
  });
  if (!result.ok) throw Error('HTTP ' + result.status);
  return result.json();
};
const menu = $('#menu');
const nav = $('#nav');
function mobile(open) {
  menu.setAttribute('aria-expanded', String(open));
  menu.setAttribute('aria-label', open ? 'Close menu' : 'Menu');
  nav.classList.toggle('open', open);
}
menu.onclick = () => mobile(!nav.classList.contains('open'));
document.addEventListener('click', (e) => {
  if (!e.target.closest('header') || e.target.closest('a')) mobile(false);
});
document.addEventListener('focusin', (e) => {
  if (!e.target.closest('header')) mobile(false);
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && nav.classList.contains('open')) {
    mobile(false);
    menu.focus();
  }
});
matchMedia('(max-width:980px)').addEventListener('change', () => mobile(false));
window.addEventListener('pageshow', () => mobile(false));
function activate() {
  const target = document.getElementById(location.hash.slice(1));
  if (target?.matches('details')) target.open = true;
}
window.addEventListener('hashchange', activate);
activate();
function markStep() {
  const index = $$('.steps details').findIndex((e) => e.open);
  $$('.flow>div').forEach((el, i) => el.classList.toggle('chosen', index === i));
}
$$('.steps details').forEach((el) => (el.ontoggle = markStep));
markStep();
if ($('#print')) $('#print').onclick = () => window.print();
if ($('[data-app]')) {
  const btn = $('[data-app]');
  btn.href = app + '/' + btn.dataset.app;
  $('.host').textContent = new URL(app).host;
  if (
    new URL(btn.href).host === location.host &&
    location.pathname.replace(/(\/index\.html|\/)$/, '') === new URL(btn.href).pathname
  ) {
    btn.hidden = true;
    $('.note').textContent =
      'The standalone app needs a separate service address. Please contact the site operator.';
  }
}
if (page === 'infer') {
  // Rate in 1e-10 USD per KRX; the initial network rate until the API reports one.
  let rate = 3800000;
  const krx = (sompi) => fmt(sompi / 1e8, 4) + ' KRX';
  // First Contact height: fixed model prices below it, the dollar grid from it.
  const GATE = 189350000;
  const select = $('#model'),
    grid = select.innerHTML;
  let live = null;
  function estimateFixed() {
    const val = $('#priority'),
      base = Number(select.value);
    $('#minfee').textContent = base.toFixed(2) + ' KRX';
    $('#netfee').textContent = '0.30 KRX';
    $('#total').textContent =
      val.value && val.validity.valid
        ? (base + 0.3 + val.valueAsNumber).toLocaleString('en-US', {
            minimumFractionDigits: 2,
            maximumFractionDigits: 8,
          }) + ' KRX'
        : 'Enter a valid fee';
  }
  function setEra(daa) {
    const now = daa >= GATE;
    if (now === live) return;
    live = now;
    select.innerHTML = live ? grid : $('#models-h18').innerHTML;
    $('#tokens').hidden = !live;
    $('#fixed').hidden = live;
    $('#rate').hidden = !live;
    $('#minlabel').textContent = live ? 'Paid to miners' : 'Model minimum';
    $('#feelabel').textContent = live ? 'Network fee, burned' : 'Network fee';
    estimate();
  }
  function estimate() {
    if (!live) return estimateFixed();
    const prompt = $('#prompt'),
      answer = $('#answer');
    const valid = prompt.value && answer.value && prompt.validity.valid && answer.validity.valid;
    const fits = valid && prompt.valueAsNumber + answer.valueAsNumber + 512 <= 65536;
    if (!fits) {
      $('#minfee').textContent = $('#netfee').textContent = '—';
      $('#total').textContent = valid ? 'Over the 64k context' : 'Enter valid token counts';
      return;
    }
    // A request pays for at least 1,000 prompt tokens; an answer token costs six prompt tokens.
    const units = Math.max(prompt.valueAsNumber, 1000) + answer.valueAsNumber * 6;
    const price = Math.ceil((Number($('#model').value) * units * 1e7) / rate);
    const fee = Math.ceil(price / 10);
    $('#minfee').textContent = krx(price - fee);
    $('#netfee').textContent = krx(fee);
    $('#total').textContent = krx(price) + ' · $' + ((price * rate) / 1e18).toFixed(6);
  }
  function showRate(live) {
    $('#rate').textContent =
      '1 KRX = $' + (rate / 1e10).toFixed(5) + (live ? ' · network rate' : ' · initial network rate');
  }
  select.onchange = $('#prompt').oninput = $('#answer').oninput = $('#priority').oninput = estimate;
  showRate(false);
  const forced = Number(new URLSearchParams(location.search).get('daa'));
  setEra(forced || snapshot.info.last_daa_score);
  if (!forced)
    api('info')
      .then((info) => setEra(info.last_daa_score))
      .catch(() => {});
  api('krx-rate')
    .then((r) => {
      if (!r.active || !(r.rate > 0)) return;
      rate = r.rate;
      showRate(true);
      estimate();
    })
    .catch(() => {});
}
function updateMetrics(info, saved) {
  const values = {
    daa: fmt(info.last_daa_score),
    hashrate: fmt(info.hashrate_hps / 1e6, 2),
    ai: fmt(info.total_real_inferences),
    reward: fmt(info.block_reward_krx, 4),
  };
  $$('[data-stat]').forEach((e) => (e.textContent = values[e.dataset.stat]));
  $('#source').textContent = saved ? 'Network snapshot · ' + snapshot.date : '';
}
if (page === 'home') {
  updateMetrics(snapshot.info, true);
  const load = () =>
    api('info')
      .then((info) => updateMetrics(info, false))
      .catch(() => updateMetrics(snapshot.info, true));
  load();
  setInterval(() => {
    if (!document.hidden) load();
  }, 30000);
}
const originalLink = $('[data-original]');
if (originalLink) {
  if (location.origin === app) originalLink.remove();
  else originalLink.href = app + '/' + originalLink.dataset.original;
}
