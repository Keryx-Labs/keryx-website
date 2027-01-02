'use strict';
const $ = (s) => document.querySelector(s),
  $$ = (s) => [...document.querySelectorAll(s)];
const page = document.body.dataset.page,
  app = new URL(window.KERYX_ORIGIN).origin;
// Height at which First Contact activates: new lineup, dollar prices.
const FIRST_CONTACT_DAA = 189350000;
// Height at which Ignition activates: models published on chain. Null while it is not scheduled.
const IGNITION_DAA = null;
const fmt = (n, d = 0) => Number(n).toLocaleString('en-US', { maximumFractionDigits: d });
const api = async (path, wait = 8500) => {
  const result = await fetch(app + '/api/v1/' + path, {
    cache: 'no-store',
    signal: AbortSignal.timeout(wait),
    credentials: 'omit',
  });
  if (!result.ok) {
    const body = await result.json().catch(() => ({}));
    throw Object.assign(Error('HTTP ' + result.status), {
      status: result.status,
      reason: body.message || body.error,
    });
  }
  return result.json();
};
const modelNames = {
  'kev-4b': 'Kev 4B',
  'glide-9b': 'GLiDE 9B',
  'gemma-4-26b-a4b': 'Gemma-4 26B A4B',
  'gemma-4-26b-a4b-iq3m': 'Gemma-4 26B A4B',
  'cerno-27b': 'Cerno 27B',
  'inkling-2-mini': 'Inkling 2 Mini',
  'inkling-2-mini-q6k': 'Inkling 2 Mini',
  'qwen3.8-27b-turbo': 'Qwen3.8 27B TURBO',
  'qwen4-35b-a3b': 'Qwen4 35B A3B',
  'ling-3.2-air': 'Ling 3.2 air',
  'glm-5.3-flash': 'GLM-5.3 Flash',
  'deepseek-v4.1-flash': 'DeepSeek-V4.1 Flash',
  'deepseek-v4.1-flash-1214': 'DeepSeek-V4.1 Flash 1214',
  'qwen3.5-9b-abliterated': 'Qwen3.5 9B',
  'glm-4-9b-0414': 'GLM-4 9B',
  'gemma-4-12b-abliterated': 'Gemma-4 12B',
  'qwen3.6-27b': 'Qwen3.6 27B',
  'qwen3.8-27b': 'Qwen3.8 27B',
  'kimi-linear-48b': 'Kimi-Linear 48B',
  'deepseek-v4-flash': 'DeepSeek-V4 Flash',
  'qwen3-8b-abliterated': 'Qwen3 8B',
  'mistral-7b-v0.3': 'Mistral 7B v0.3',
};
const modelName = (m) =>
  (Object.hasOwn(modelNames, m) ? modelNames[m] : String(m)).replace(/[<>&"]/g, '');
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
// Highlights the step opened last, or the first one still open.
function markStep(last) {
  const steps = $$('.steps details');
  const index = steps[last]?.open ? last : steps.findIndex((e) => e.open);
  $$('.flow>div').forEach((el, i) => el.classList.toggle('chosen', index === i));
}
$$('.steps details').forEach((el, i) => (el.ontoggle = () => markStep(i)));
markStep(0);
if ($('#print')) $('#print').onclick = () => window.print();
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
