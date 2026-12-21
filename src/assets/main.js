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
  function estimate() {
    const val = $('#priority'),
      base = Number($('#model').value);
    $('#minfee').textContent = base.toFixed(2) + ' KRX';
    $('#total').textContent =
      val.value && val.validity.valid
        ? (base + 0.3 + val.valueAsNumber).toLocaleString('en-US', {
            minimumFractionDigits: 2,
            maximumFractionDigits: 8,
          }) + ' KRX'
        : 'Enter a valid fee';
  }
  $('#model').onchange = $('#priority').oninput = estimate;
  estimate();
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
