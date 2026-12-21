'use strict';
const statusBox = $('#status');
const safe = (x) =>
  String(x)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
const validHash = (s) => /^[a-f0-9]{64}$/i.test(s);
const validAddress = (s) => /^keryx(test)?:[a-z0-9]{12,120}$/i.test(s);
const write = (id, value) => ($(id).innerHTML = value);
const table = (cols, rows) =>
  '<div class="scroll"><table><thead><tr>' +
  cols.map((c) => '<th>' + c + '</th>').join('') +
  '</tr></thead><tbody>' +
  rows.map((r) => '<tr>' + r.map((v) => '<td>' + v + '</td>').join('') + '</tr>').join('') +
  '</tbody></table>' +
  (rows.length ? '' : '<p>No records found.</p>') +
  '</div>';
const lines = (data) =>
  Object.entries(data)
    .map(([k, v]) => '<div class="record"><span>' + k + '</span><div>' + v + '</div></div>')
    .join('');
const highlights = (id, data) =>
  write(
    id,
    '<div class="highlights">' +
      Object.entries(data)
        .map(([k, v]) => '<div><span>' + k + '</span><b>' + v + '</b></div>')
        .join('') +
      '</div>',
  );
const route = (key, val) => '../detail/index.html?' + key + '=' + encodeURIComponent(val);
const ref = (key, val) =>
  val
    ? '<a href="' +
      route(key, val) +
      '" title="' +
      safe(val) +
      '">' +
      safe(val.slice(0, 14)) +
      '…' +
      safe(val.slice(-8)) +
      '</a>'
    : '—';
const krx = (sompi) => fmt(sompi / 1e8, 8);
const dateTime = (t) => new Date(t).toLocaleString('en-GB', { timeZone: 'UTC', hour12: false });
const blocksTable = (rows) =>
  table(
    ['DAA score', 'Block hash', 'Transactions', 'Type', 'Time (UTC)'],
    rows.map((b) => [
      fmt(b.daa_score),
      ref('block', b.hash),
      fmt(b.tx_count),
      b.is_chain_block ? 'Chain' : 'DAG',
      dateTime(b.timestamp_ms),
    ]),
  );
const txTable = (rows) =>
  table(
    ['Transaction ID', 'Block', 'Type', 'Amount (KRX)'],
    rows.map((t) => [
      ref('tx', t.tx_id),
      ref('block', t.block_hash),
      t.is_coinbase ? 'Coinbase' : 'Transfer',
      krx(t.total_out_sompi),
    ]),
  );
let index = 0,
  paused = false,
  seq = 0,
  displayedIndex = 0,
  redraw = null;
const fallback = 'Showing a saved snapshot from ' + snapshot.date + '.';
const active = (parent) => $(parent + ' .options [aria-pressed=true]').textContent;
function pager(max) {
  $('#prev').disabled = !index;
  $('#next').disabled = index + 1 >= max;
  $('#counter').textContent = 'Page ' + (index + 1) + (Number.isFinite(max) ? ' of ' + max : '');
}
function pause(value) {
  paused = value;
  $('#pause').textContent = paused ? 'Resume' : 'Pause';
}
function fail(message) {
  statusBox.textContent = message + ' ';
  const retry = document.createElement('button');
  retry.textContent = 'Try again';
  retry.className = 'textlink';
  retry.onclick = load;
  statusBox.append(retry);
}
if ($('#search'))
  $('#search').onsubmit = (e) => {
    e.preventDefault();
    const q = $('#search input').value.trim();
    if (validAddress(q)) location.assign(route('address', q));
    else if (validHash(q)) location.assign(route('lookup', q));
    else $('#error').textContent = 'Enter a Keryx address or a 64-character hexadecimal hash.';
  };
if ($('#pause'))
  $('#pause').onclick = () => {
    pause(!paused);
    if (!paused) {
      index = 0;
      load();
    } else seq++;
    toggleStream();
  };
if ($('#prev'))
  for (const [id, diff] of [
    ['#prev', -1],
    ['#next', 1],
  ]) {
    $(id).onclick = () => {
      index += diff;
      if (page === 'blocks') {
        pause(true);
        toggleStream();
      }
      load();
      ($('.panel:has(#schedule)') || $('.panel')).scrollIntoView({ block: 'start' });
    };
  }
if (page !== 'stats')
  $$('.options button').forEach(
    (button) =>
      (button.onclick = () => {
        for (const b of button.parentElement.children)
          b.setAttribute('aria-pressed', String(b === button));
        if (button.closest('.panel').querySelector('#schedule')) index = 0;

        load();
      }),
  );
async function load() {
  const request = ++seq;
  let saved = false;
  async function data(endpoint, key) {
    try {
      return await api(endpoint);
    } catch (err) {
      if (key === undefined) throw err;
      saved = true;
      return key === 'info' ? snapshot.info : records[key];
    }
  }
  try {
    if (hasStream) return refreshRows(request);
    statusBox.textContent = '';
    if (page === 'distribution') {
      const [info, r] = await Promise.all([
        data('info', 'info'),
        data('richlist?limit=50&offset=' + index * 50, index === 0 ? 'richlist' : undefined),
      ]);
      if (request !== seq) return;
      if (saved && index > 0) throw Error();
      const rich = saved ? records.richlist : r,
        total = (saved ? snapshot.info : info).total_supply_krx;
      highlights('#highlights', {
        'Addresses with balance': fmt(rich.total_addresses),
        'Mined KRX': fmt(total),
        'Last update (UTC)': dateTime(rich.last_refresh_ms),
      });
      write(
        '#rich',
        table(
          ['Rank', 'Address', 'Balance (KRX)', 'Share'],
          rich.entries.map((e, j) => [
            j + 1 + index * 50,
            ref('address', e.address),
            krx(e.balance_sompi),
            fmt(e.balance_sompi / 1e6 / total, 4) + '%',
          ]),
        ),
      );
      const top = rich.entries[0]?.balance_sompi || 1;
      $$('#rich tbody tr').forEach((row, i) =>
        row.cells[3].style.setProperty('--pct', (rich.entries[i].balance_sompi / top) * 100 + '%'),
      );
      document.dispatchEvent(
        new CustomEvent('series', { detail: rich.entries.map((e) => e.balance_sompi / top) }),
      );
      pager(saved ? 1 : Math.ceil(rich.total_addresses / 50));
    } else if (page === 'emission') emission();
    else if (page === 'detail') await detail();
    displayedIndex = index;
    if (saved)
      statusBox.textContent =
        page === 'explorer' ? 'Some data is from the snapshot of ' + snapshot.date + '.' : fallback;
  } catch (e) {
    if (request !== seq) return;
    if (page === 'detail') return recordError();
    if (index !== displayedIndex && page !== 'emission') {
      index = displayedIndex;
      pager(Infinity);
      fail('The next set of records is unavailable. Showing the previous page.');
      return;
    }
    fail('Network data unavailable.');
  }
}
let resized;
window.addEventListener('resize', () => {
  clearTimeout(resized);
  resized = setTimeout(() => {
    if (redraw) redraw();
  }, 120);
});
function chart(points, unit) {
  redraw = () => chart(points, unit);
  const target = $('#chart');
  const w = Math.max(target.clientWidth, 260),
    h = 245,
    offset = 64;
  const vals = points.map((p) => p[1]),
    low = Math.min(...vals),
    high = Math.max(...vals),
    range = high - low || 1;
  const x = (i) => offset + (i * (w - offset - 6)) / Math.max(1, points.length - 1);
  const y = (v) => 14 + ((high - v) / range) * (h - 36);
  const path = vals.map((v, i) => (i ? 'L' : 'M') + x(i).toFixed(2) + ' ' + y(v).toFixed(2)).join('');
  let grid = '';
  for (let i = 0; i < 5; i++) {
    const v = high - (i * range) / 4;
    grid +=
      '<path stroke="#27382d" d="M' +
      offset +
      ' ' +
      y(v) +
      'H' +
      w +
      '"/><text y="' +
      (y(v) + 4) +
      '" x="0">' +
      fmt(v, 2) +
      '</text>';
  }
  target.innerHTML = `<svg role="img" aria-label="${unit} over time" viewBox="0 0 ${w} ${h}"><defs><linearGradient id="area" x2="0" y2="1"><stop stop-color="#51f27c" stop-opacity=".28"/><stop offset="1" stop-color="#51f27c" stop-opacity=".01"/></linearGradient></defs>${grid}<path fill="url(#area)" d="${path} V${h - 22} H${offset}Z"/><path stroke="#30ff67" stroke-width="2" fill="none" d="${path}"/><circle fill="#51f27c" r="4" cx="${x(vals.length - 1)}" cy="${y(vals.at(-1))}"/></svg><div class="head note"><span>${points[0][0]}</span><span>${points.at(-1)[0]}</span></div><div class="note" role="status"></div>`;
  const svg = target.querySelector('svg');
  let selected = vals.length - 1;
  svg.setAttribute('tabindex', '0');
  svg.onkeydown = (e) => {
    if (['ArrowLeft', 'ArrowRight'].includes(e.key)) {
      e.preventDefault();
      highlight(Math.max(0, Math.min(vals.length - 1, selected + (e.key === 'ArrowRight' ? 1 : -1))));
    }
  };
  function highlight(i) {
    selected = i;
    const dot = svg.querySelector('circle');
    dot.setAttribute('cx', x(i));
    dot.setAttribute('cy', y(vals[i]));
    target.lastElementChild.textContent = points[i][0] + ' · ' + fmt(vals[i], 4) + ' ' + unit;
  }
  svg.onpointermove = (e) =>
    highlight(
      Math.max(
        0,
        Math.min(
          vals.length - 1,
          Math.round(
            ((e.clientX - svg.getBoundingClientRect().left - offset) * (vals.length - 1)) /
              (w - offset - 6),
          ),
        ),
      ),
    );
  document.dispatchEvent(new CustomEvent('series', { detail: vals }));
  highlight(vals.length - 1);
}
function emission() {
  let total = 0;
  const months = [],
    years = [];
  for (let m = 0; ; m++) {
    const atomic = Math.floor(5400000000 * 2 ** (-m / 48));
    if (!atomic) break;
    const rate = atomic / 1e8,
      amount = rate * 2629800;
    total += amount;
    const month = { rate, block: Math.ceil(atomic / 10) / 1e8, amount, total };
    months.push(month);
    if (m % 12 === 0) years.push({ ...month, amount: 0 });
    years.at(-1).amount += amount;
    years.at(-1).total = total;
  }
  highlights('#highlights', {
    'Main phase': fmt(total) + ' KRX',
    'Initial rate': '5.4 KRX / block',
    'Block target': '10 blocks / s',
    Duration: months.length + ' months',
  });
  const tokens = active('.panel') === 'Total mined';
  chart(
    years.map((v, i) => ['Year ' + (i + 1), tokens ? v.total / 1e9 : v.rate]),
    tokens ? 'billion KRX' : 'KRX/s',
  );
  const annual = $$('.options [aria-pressed=true]')[1].textContent === 'Yearly';
  const rows = annual ? years : months,
    first = index * 12;
  write(
    '#schedule',
    table(
      [
        annual ? 'Year' : 'Month',
        'Start',
        'KRX / second',
        'KRX / block',
        'Period KRX',
        'Total mined',
        'Share',
      ],
      rows.slice(first, first + 12).map((r, i) => {
        const n = first + i,
          d = new Date(Date.UTC(2026, 4 + n * (annual ? 12 : 1), 10));
        return [
          n + 1,
          d.toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', year: 'numeric' }),
          fmt(r.rate, 8),
          fmt(r.block, 8),
          fmt(r.amount, 4),
          fmt(r.total),
          fmt((100 * r.total) / total, 2) + '%',
        ];
      }),
    ),
  );
  pager(Math.ceil(rows.length / 12));
}
let original = '';
function recordError() {
  write(
    '#details',
    '<p>Record not found or network unavailable.</p>' +
      (original && app !== location.origin
        ? '<a class="textlink" href="' + safe(original) + '">Check the original explorer</a>'
        : ''),
  );
}
async function detail() {
  const q = new URLSearchParams(location.search);
  let key = ['block', 'address', 'tx', 'lookup'].find((k) => q.has(k)),
    id = q.get(key);
  if (!key || !(key === 'address' ? validAddress(id) : validHash(id)))
    return write('#details', 'Enter a hash or Keryx address above.');
  if (key === 'lookup') {
    try {
      await api('blocks/' + id);
      key = 'block';
    } catch {
      key = 'tx';
    }
  }
  original = app + '/' + (key === 'block' ? 'blocks' : key) + '/' + encodeURIComponent(id);
  const body = {};
  let extra = '';
  if (key === 'block') {
    const b = await api('blocks/' + id);
    Object.assign(body, {
      Hash: safe(id),
      'Time (UTC)': dateTime(b.timestamp_ms),
      'DAA score': fmt(b.daa_score),
      Type: b.is_chain_block ? 'Chain' : 'DAG',
      'Blue score': fmt(b.blue_score),
      Difficulty: fmt(b.difficulty, 3),
      Parents: b.parents.map((v) => ref('block', v)).join(' · '),
      Children: b.children.map((v) => ref('block', v)).join(' · '),
      Transactions: fmt(b.tx_count),
    });
    const tx = await api('blocks/' + id + '/txs').catch(() => null);
    if (tx) extra = txTable(tx);
  } else if (key === 'address') {
    const a = await api('addresses/' + encodeURIComponent(id) + '?limit=20&offset=0');
    Object.assign(body, {
      Address: safe(id),
      'Total received': krx(a.total_received_sompi) + ' KRX',
      Transactions: fmt(a.total_tx_count),
    });
    extra = table(
      ['Recent transactions', 'Block', 'Change (KRX)'],
      a.transactions.map((t) => [
        ref('tx', t.tx_id),
        ref('block', t.block_hash),
        (t.is_spend ? '−' : '+') + krx(t.amount_sompi),
      ]),
    );
  } else {
    const t = await api('transactions/' + id);
    Object.assign(body, {
      'Transaction ID': safe(id),
      Block: ref('block', t.block_hash),
      Type: t.is_coinbase ? 'Coinbase' : 'Transfer',
      Confirmations: fmt(t.confirmations),
      Inputs: fmt(t.inputs_count),
      Outputs: fmt(t.outputs_count),
      'Total output': krx(t.total_out_sompi) + ' KRX',
    });
    extra = table(
      ['Output', 'Address', 'Amount (KRX)'],
      t.outputs.map((o) => [fmt(o.output_index), ref('address', o.address), krx(o.amount_sompi)]),
    );
  }
  write(
    '#details',
    '<h3>' +
      { address: 'Address', tx: 'Transaction', block: 'Block' }[key] +
      '</h3>' +
      lines(body) +
      extra +
      (app !== location.origin
        ? '<p><a class="textlink" href="' + safe(original) + '">Open original record</a></p>'
        : ''),
  );
}
let recent = [],
  recentTx = [],
  liveChannel,
  streaming = false,
  listTimer,
  latest = 0,
  waiting = 0,
  tip = 0,
  metadata = 0;
const hasStream = ['explorer', 'blocks'].includes(page);
function formatFeed() {
  const label = $('#streamLabel'),
    age = Date.now() - latest;
  label.textContent = paused
    ? 'Feed paused'
    : age < 4000
      ? streaming
        ? 'Live stream'
        : 'Live · 2s'
      : latest
        ? 'Reconnecting'
        : 'Connecting';
  label.classList.toggle('on', !paused && age < 4000);
  if ($('#lastTick'))
    $('#lastTick').textContent = latest ? 'Updated ' + new Date(latest).toLocaleTimeString('en-GB') : '';
}
function feedTable(rows, blocks) {
  const cols = blocks
    ? ['DAA score', 'Block hash', 'Txs', 'Type', 'Time (UTC)']
    : ['Transaction ID', 'Amount (KRX)', 'Type', 'Block'];
  const short = (kind, id) =>
    '<a href="' +
    route(kind, id) +
    '" title="' +
    safe(id) +
    '">' +
    safe(id.slice(0, 7)) +
    '…' +
    safe(id.slice(-5)) +
    '</a>';
  return table(
    cols,
    rows.map((b) =>
      blocks
        ? [
            fmt(b.daa_score),
            short('block', b.hash),
            fmt(b.tx_count),
            b.is_chain_block ? 'Chain' : 'DAG',
            new Date(b.timestamp_ms).toISOString().slice(11, 19),
          ]
        : [
            short('tx', b.tx_id),
            krx(b.total_out_sompi),
            b.is_coinbase ? 'Coinbase' : 'Transfer',
            short('block', b.block_hash),
          ],
    ),
  );
}
function paintList() {
  clearTimeout(listTimer);
  listTimer = null;
  // Only defer a table for an actual press or keyboard interaction, never for hover.
  function paint(id, html) {
    const el = $(id);
    if (el.matches(':active') || el.querySelector('a:focus-visible')) return;
    const x = el.firstElementChild?.scrollLeft || 0;
    el.innerHTML = html;
    el.firstElementChild.scrollLeft = x;
  }
  paint('#blocks', page === 'explorer' ? feedTable(recent, true) : blocksTable(recent));
  if (page === 'explorer') paint('#transactions', feedTable(recentTx, false));
  document.dispatchEvent(new CustomEvent('newblocks', { detail: recent }));
}
function accept(blocks, txs, live) {
  if (!blocks.length) return;
  const merge = live && !paused && latest > 0;
  recent = [...new Map([...(merge ? recent : []), ...blocks].map((b) => [b.hash, b])).values()]
    .sort((a, b) => b.daa_score - a.daa_score || b.timestamp_ms - a.timestamp_ms)
    .slice(0, 20);
  const known = new Set();
  recentTx = [...txs, ...(merge ? recentTx : [])]
    .filter(
      (t) => validHash(t.tx_id) && validHash(t.block_hash) && !known.has(t.tx_id) && known.add(t.tx_id),
    )
    .slice(0, 20);
  if (live) {
    latest = Date.now();
    statusBox.textContent = '';
    tip = Math.max(tip, recent[0].daa_score);
    if (page === 'explorer') $('[data-stat=daa]').textContent = fmt(tip);
  } else latest = 0;
  formatFeed();
  if (paused) paintList();
  else if (!listTimer) listTimer = setTimeout(paintList, 180);
}
async function refreshRows(request) {
  waiting = request;
  try {
    const [b, t] = await Promise.all([
      api('blocks?limit=20&offset=' + index * 20),
      page === 'explorer' ? api('transactions?limit=20&offset=0') : [],
    ]);
    if (
      request !== seq ||
      (!paused &&
        liveChannel.fresh() &&
        recent.length >= 20 &&
        (page === 'blocks' || recentTx.length >= 20))
    )
      return;
    if (!Array.isArray(b) || !Array.isArray(t)) throw Error();
    if (b.length) accept(b, t, true);
    else write('#blocks', blocksTable([]));
    if (page === 'blocks') {
      pager(b.length < 20 ? index + 1 : Infinity);
      displayedIndex = index;
    }
  } catch {
    if (request !== seq || liveChannel.fresh()) return;
    if (index !== displayedIndex) {
      index = displayedIndex;
      pager(Infinity);
      fail('Unable to fetch this page.');
      return;
    }
    if (!latest && !index) {
      accept(records.blocks, records.transactions, false);
      if (page === 'blocks') pager(1);
      statusBox.textContent = fallback;
      $('#streamLabel').textContent = 'Offline snapshot';
    } else statusBox.textContent = 'Last confirmed data shown. Reconnecting…';
  } finally {
    if (waiting === request) waiting = 0;
  }
}
async function figures() {
  if (page !== 'explorer' || paused || document.hidden) return;
  const n = ++metadata;
  const [info, market] = await Promise.all([
    api('info').catch(() => null),
    api('market').catch(() => null),
  ]);
  if (n !== metadata || paused) return;
  if (info) tip = Math.max(tip, info.last_daa_score);
  const i = info || snapshot.info;
  updateMetrics({ ...i, last_daa_score: tip || i.last_daa_score }, false);
  $('#source').textContent = info ? '' : 'Network metrics from ' + snapshot.date;
  const usd = (v, d = 2) => (v == null ? '—' : '$' + fmt(v, d));
  highlights('#supply', {
    'Mined KRX': fmt(i.total_supply_krx),
    'Burned KRX': fmt(i.burned_krx),
    'Circulating KRX': fmt(i.circulating_supply_krx),
    'Est. max KRX': fmt(i.max_supply_krx),
    'Mined share': fmt(i.mined_pct, 2) + '%',
    'KRX / USD': usd(market?.price_usd, 8),
    'Change · 24h': market?.change_24h_pct != null ? fmt(market.change_24h_pct, 2) + '%' : '—',
    'Volume · 24h': usd(market?.volume_24h_usd),
    'Market cap': usd(market?.market_cap_usd),
    Algorithm: 'Proof of Model',
  });
}
function toggleStream() {
  clearTimeout(listTimer);
  listTimer = null;
  liveChannel.enable(!paused && index === 0);
  if (!paused) figures();
  formatFeed();
}
if (hasStream) {
  liveChannel = blockStream(
    (items, txs) => {
      if (!paused && !index) accept(items, txs, true);
    },
    (on) => {
      streaming = on;
      formatFeed();
    },
  );
  toggleStream();
  if ($('#hold'))
    $('#hold').onclick = () => {
      paused = !paused;
      $('#hold').textContent = paused ? 'Resume feed' : 'Pause feed';
      if (paused) seq++;
      else load();
      toggleStream();
    };
  const resume = () => {
    if (!document.hidden && !paused) {
      toggleStream();
      load();
    }
  };
  document.addEventListener('visibilitychange', resume);
  window.addEventListener('online', resume);
  window.addEventListener('pagehide', () => {
    liveChannel.enable(false);
    clearTimeout(listTimer);
    listTimer = null;
  });
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) resume();
  });
  setInterval(() => {
    if (paused || document.hidden) return;
    if (latest) formatFeed();
    if (!waiting && (!liveChannel.fresh() || Date.now() - latest > 2500)) load();
  }, 2000);
  if (page === 'explorer') setInterval(figures, 10000);
}
if (page !== 'stats') load();
