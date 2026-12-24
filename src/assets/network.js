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
// A label explained on hover.
const hint = (label, help) => '<span class="hint" title="' + help + '">' + label + '</span>';
const lines = (data) =>
  Object.entries(data)
    .map(([k, v]) => '<div class="record"><span>' + k + '</span><div>' + v + '</div></div>')
    .join('');
const copyable = (id) =>
  '<span class="copyValue">' +
  safe(id) +
  '</span> <button class="textlink copyId" type="button">Copy</button>';
const highlights = (id, data) =>
  write(
    id,
    '<div class="highlights">' +
      Object.entries(data)
        .map(([k, v]) => '<div><span>' + k + '</span><b>' + v + '</b></div>')
        .join('') +
      '</div>',
  );
const route = (key, val) => '../detail/?' + key + '=' + encodeURIComponent(val);
// Badge naming a known address, on the pages that load the names.
const nameTag = (address) => {
  const name = typeof addressLabel === 'function' && addressLabel(address);
  return name ? ' <span class="tag">' + safe(name) + '</span>' : '';
};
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
      '</a>' +
      (key === 'address' ? nameTag(val) : '')
    : '—';
const full = (key, val) =>
  '<a href="' + route(key, val) + '">' + safe(val) + '</a>' + (key === 'address' ? nameTag(val) : '');
const krx = (sompi) => fmt(sompi / 1e8, 8);
const dateTime = (t) => new Date(t).toLocaleString('en-GB', { timeZone: 'UTC', hour12: false });
// Age of a row, kept current by the ticker below.
const age = (ms) => {
  const s = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  return s < 60
    ? s + 's ago'
    : s < 3600
      ? Math.floor(s / 60) + 'm ago'
      : s < 86400
        ? Math.floor(s / 3600) + 'h ago'
        : Math.floor(s / 86400) + 'd ago';
};
const ageCell = (ms) =>
  '<time data-at="' + Number(ms) + '" title="' + dateTime(ms) + ' UTC">' + age(ms) + '</time>';
setInterval(() => {
  if (!document.hidden) $$('time[data-at]').forEach((e) => (e.textContent = age(Number(e.dataset.at))));
}, 1000);
const aiTag = '<span class="tag">AI</span>';
const blockType = (b) =>
  '<span data-hash="' + safe(b.hash) + '">' + (b.is_chain_block ? 'Chain' : 'DAG') + '</span>';
const blocksTable = (rows) =>
  table(
    ['DAA score', 'Block hash', 'Transactions', 'Type', 'Time (UTC)', 'Age'],
    rows.map((b) => [
      fmt(b.daa_score),
      ref('block', b.hash),
      fmt(b.tx_count),
      blockType(b),
      dateTime(b.timestamp_ms),
      ageCell(b.timestamp_ms),
    ]),
  );
// What a transaction is. An AI answer and a part of a long prompt spend nothing, as a coinbase,
// so the shape of their payload tells them apart.
function txKind(t) {
  const hex = t.payload_hex || '',
    size = hex.length / 2;
  if (!t.is_coinbase) return size >= 52 ? 'request' : 'transfer';
  if (t.outputs_count) return 'coinbase';
  const signed = size === 78 || size === 174 || (size > 174 && hex.startsWith('80', 348));
  if (signed && hex.startsWith('1220', 80)) return 'answer';
  // A coinbase payload opens with a 64-bit score, whose upper half is zero.
  return size > 33 && !hex.startsWith('00000000', 8) ? 'part' : 'coinbase';
}
const txNames = {
  transfer: 'Transfer',
  coinbase: 'Coinbase',
  request: 'AI request',
  answer: 'AI answer',
  part: 'AI request part',
};
const txType = (t) =>
  (['request', 'answer', 'part'].includes(txKind(t)) ? aiTag + ' ' : '') +
  txNames[txKind(t)].replace('AI r', 'R').replace('AI a', 'A') +
  (t.spends_escrow && !t.is_coinbase ? ' <span class="tag">Escrow</span>' : '');
const txTable = (rows) =>
  table(
    ['Transaction ID', 'Block', 'Type', 'Amount (KRX)'],
    rows.map((t) => [ref('tx', t.tx_id), ref('block', t.block_hash), txType(t), krx(t.total_out_sompi)]),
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
      if (page === 'blocks' || page === 'transactions') {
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
let emissionInfo = null,
  allPeriods = false;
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
        // The first page also carries the top 100 of the supply chart.
        data(
          'richlist?limit=' + (index ? 50 : 100) + '&offset=' + index * 50,
          index === 0 ? 'richlist' : undefined,
        ),
      ]);
      if (request !== seq) return;
      if (saved && index > 0) throw Error();
      const list = saved ? records.richlist : r,
        rich = { ...list, entries: list.entries.slice(0, 50) },
        supply = saved ? snapshot.info : info,
        total = supply.total_supply_krx;
      if (!index) supplySplit(list, supply);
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
    } else if (page === 'emission') {
      const info = emissionInfo || (await data('info', 'info'));
      if (request !== seq) return;
      // Kept between the views and pages of the schedule.
      if (!saved) emissionInfo = info;
      emission(info);
    } else if (page === 'detail') await detail();
    displayedIndex = index;
    if (saved)
      statusBox.textContent =
        page === 'explorer' ? 'Some data is from the snapshot of ' + snapshot.date + '.' : fallback;
  } catch (e) {
    if (request !== seq) return;
    if (page === 'detail') return recordError(e);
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
// UTC label of a time axis covering `span` milliseconds.
function timeLabel(ms, span) {
  const day = { month: 'short', day: 'numeric' },
    hour = { hour: '2-digit', minute: '2-digit', hour12: false };
  const parts = span < 1.5 * 864e5 ? hour : span < 4 * 864e5 ? { ...day, ...hour } : day;
  return new Date(ms).toLocaleString('en-US', { ...parts, timeZone: 'UTC' });
}
// `times`: timestamp of each point, for a dated axis. `second`: a dashed series { values, label, main }.
function chart(points, unit, times, second) {
  redraw = () => chart(points, unit, times, second);
  const target = $('#chart');
  const w = Math.max(target.clientWidth, 260),
    h = 245,
    offset = 64;
  const vals = points.map((p) => p[1]),
    low = Math.min(...vals, ...(second?.values || [])),
    high = Math.max(...vals, ...(second?.values || [])),
    range = high - low || 1;
  const x = (i) => offset + (i * (w - offset - 6)) / Math.max(1, points.length - 1);
  const y = (v) => 14 + ((high - v) / range) * (h - 36);
  const trace = (list) =>
    list.map((v, i) => (i ? 'L' : 'M') + x(i).toFixed(2) + ' ' + y(v).toFixed(2)).join('');
  const path = trace(vals),
    dashed = second ? `<path class="second" d="${trace(second.values)}"/>` : '';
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
  const ticks = times && times.length > 1 ? Math.min(times.length, 6, Math.floor((w - offset) / 95)) : 0;
  for (let i = 0; i < ticks; i++) {
    const at = Math.round((i * (times.length - 1)) / (ticks - 1));
    grid +=
      `<path stroke="#27382d" d="M${x(at)} 14V${h - 22}"/>` +
      `<text x="${x(at)}" y="${h - 4}" text-anchor="${i === ticks - 1 ? 'end' : i ? 'middle' : 'start'}">` +
      timeLabel(times[at], times.at(-1) - times[0]) +
      '</text>';
  }
  const ends = ticks
    ? ''
    : `<div class="head note"><span>${points[0][0]}</span><span>${points.at(-1)[0]}</span></div>`;
  target.innerHTML = `<svg role="img" aria-label="${unit} over time" viewBox="0 0 ${w} ${h}"><defs><linearGradient id="area" x2="0" y2="1"><stop stop-color="#51f27c" stop-opacity=".28"/><stop offset="1" stop-color="#51f27c" stop-opacity=".01"/></linearGradient></defs>${grid}<path fill="url(#area)" d="${path} V${h - 22} H${offset}Z"/><path stroke="#30ff67" stroke-width="2" fill="none" d="${path}"/>${dashed}<circle fill="#51f27c" r="4" cx="${x(vals.length - 1)}" cy="${y(vals.at(-1))}"/></svg>${ends}<div class="note" role="status"></div>`;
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
    target.lastElementChild.textContent =
      points[i][0] +
      ' · ' +
      (second ? second.main + ' ' : '') +
      fmt(vals[i], 4) +
      ' ' +
      unit +
      (second ? ' · ' + second.label + ' ' + fmt(second.values[i], 4) + ' ' + unit : '');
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
// Ring and bars splitting the mined supply between ranks, escrow and burn.
function supplySplit(list, info) {
  const total = info.total_supply_krx,
    count = list.entries.length,
    held = (from, to) => list.entries.slice(from, to).reduce((s, e) => s + e.balance_sompi, 0) / 1e8;
  const parts = [
    ['#1', held(0, 1), '#33ff8b'],
    ['#2–10', held(1, 10), '#14f576'],
    ['#11–50', held(10, 50), '#10c65f'],
    ['#51–100', held(50, 100), '#0f994b'],
    ['Others', total - held(0, count) - info.total_escrow_krx - info.burned_krx, '#0e7139'],
    ['Escrow', info.total_escrow_krx, '#1d5a38'],
    ['Burned', info.burned_krx, '#33463a'],
  ]
    .filter(([, krx]) => krx > 0)
    .map(([label, krx, color]) => ({ label, krx, color, share: krx / total }));
  if (!(total > 0) || !parts.length) return;
  const at = (turn, r) =>
    (90 + r * Math.sin(turn * 2 * Math.PI)).toFixed(3) +
    ' ' +
    (90 - r * Math.cos(turn * 2 * Math.PI)).toFixed(3);
  let turn = 0;
  const ring = parts.map((p, i) => {
    const from = turn,
      to = (turn += Math.min(p.share, 0.9999)),
      large = p.share > 0.5 ? 1 : 0;
    return `<path data-part="${i}" fill="${p.color}" d="M${at(from, 86)}A86 86 0 ${large} 1 ${at(to, 86)}L${at(to, 54)}A54 54 0 ${large} 0 ${at(from, 54)}Z"/>`;
  });
  const box = $('#supplySplit .shareRing');
  box.innerHTML =
    '<svg viewBox="0 0 180 180" role="img" aria-label="Split of the mined supply">' +
    ring.join('') +
    '<text x="90" y="88"></text><text x="90" y="106"></text></svg><div>' +
    parts
      .map(
        (p, i) =>
          `<div class="shareRow" data-part="${i}"><i style="background:${p.color}"></i><span>${p.label}</span>` +
          `<div class="barTrack"><i style="width:${100 * p.share}%;background:${p.color}"></i></div>` +
          `<em>${fmt(p.krx)} KRX</em><b>${(100 * p.share).toFixed(2)}%</b></div>`,
      )
      .join('') +
    '</div>';
  const [name, value] = box.querySelectorAll('text');
  const show = (i) => {
    name.textContent = i == null ? 'Mined' : parts[i].label;
    value.textContent = i == null ? fmt(total / 1e6, 1) + ' M' : (100 * parts[i].share).toFixed(2) + '%';
    box
      .querySelectorAll('[data-part]')
      .forEach((e) => e.classList.toggle('dim', i != null && Number(e.dataset.part) !== i));
    document.dispatchEvent(new CustomEvent('share', { detail: i }));
  };
  box.onpointerover = (e) => {
    const part = e.target.closest('[data-part]');
    show(part ? Number(part.dataset.part) : null);
  };
  box.onpointerleave = () => show(null);
  show(null);
  document.dispatchEvent(new CustomEvent('shares', { detail: parts.map((p) => p.share) }));
  $('#supplySplit').hidden = false;
}
function emission(info) {
  const genesis = 1778425200000,
    monthMs = 2629800000,
    // The reward steps down each time this many DAA pass, ten per second.
    monthDaa = 26298000,
    // Days of downtime since genesis, which push every later date back.
    downtime = 3 * 864e5,
    live = info !== snapshot.info,
    // Dates to come are counted from the current DAA score.
    startOf = (m) =>
      live && m * monthDaa > info.last_daa_score
        ? info.seen + (m * monthDaa - info.last_daa_score) * 100
        : genesis + (m ? downtime + m * monthMs : 0);
  if (live) info.seen ??= Date.now();
  let total = 0;
  const months = [],
    years = [];
  for (let m = 0; ; m++) {
    const atomic = Math.floor(5400000000 * 2 ** (-m / 48));
    if (!atomic) break;
    const rate = atomic / 1e8,
      amount = rate * 2629800;
    total += amount;
    const month = {
      rate,
      block: Math.ceil(atomic / 10) / 1e8,
      amount,
      total,
      start: startOf(m),
      daa: m * monthDaa,
    };
    months.push(month);
    if (m % 12 === 0) years.push({ ...month, amount: 0 });
    years.at(-1).amount += amount;
    years.at(-1).total = total;
  }
  const mined = info.total_supply_krx,
    burnShare = mined > 0 ? info.burned_krx / mined : 0,
    kept = 1 - burnShare,
    billion = (v) => fmt(v / 1e9, 3) + ' B';
  const tile = (label, value, sub) =>
    '<div><span>' + label + '</span><b>' + value + '</b><small>' + sub + '</small></div>';
  write(
    '#highlights',
    '<div class="tiles">' +
      tile('Max after burns', '~' + billion(total * kept) + ' KRX', 'if burns keep their pace') +
      tile('Max supply', billion(total) + ' KRX', 'gross, over ' + years.length + ' years') +
      tile(
        'Burned so far',
        fmt(100 * burnShare, 1) + '%',
        billion(info.burned_krx) + ' of ' + billion(mined) + ' mined',
      ) +
      tile('Circulating', billion(info.circulating_supply_krx) + ' KRX', 'mined minus burned') +
      tile('Block reward', fmt(info.block_reward_krx, 4) + ' KRX', 'lowered every month') +
      tile('Halving', 'every 4 years', fmt((100 * years[3].total) / total) + '% mined by year 4') +
      '</div>',
  );
  const totals = [0, ...years.slice(0, 48).map((v) => v.total / 1e9)];
  chart(
    totals.map((v, i) => [i ? 'End of year ' + i : 'Genesis', v]),
    'billion KRX',
    undefined,
    { main: 'mined', label: 'net of burns', values: totals.map((v) => v * kept) },
  );
  write(
    '#legend',
    '<span class="mined">Mined</span><span class="net">Net of burns, if ' +
      fmt(100 * burnShare, 1) +
      '% keeps being burned as so far</span>',
  );
  write(
    '#milestones',
    [1, 2, 3, 4, 5, 6, 8, 10, 12, 15, 20, 30, 50, 75, 100, years.length]
      .map((y) => {
        const share = (100 * years[y - 1].total) / total;
        return `<div title="Year ${y}: ${billion(years[y - 1].total)} KRX mined, ${billion(years[y - 1].total * kept)} net of burns"><b>${fmt(share)}%</b><i style="height:${share}%"><u style="height:${100 * kept}%"></u></i><span>Y${y}</span></div>`;
      })
      .join(''),
  );
  const annual = active('.panel:has(#schedule)') === 'Yearly';
  const rows = annual ? years : months,
    brief = annual ? 15 : 36,
    shownRows = allPeriods ? rows : rows.slice(0, brief);
  const date = (t) =>
    new Date(t).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', year: 'numeric' });
  const cells = (list) => '<tr>' + list.map((v) => '<td>' + v + '</td>').join('') + '</tr>';
  const divider = (text, halving) =>
    `<tr class="divider${halving ? ' halving' : ''}"><td colspan="8">${text}</td></tr>`;
  // Years are grouped by halving, months by year.
  const heading = (at) => {
    const halving = at / (annual ? 4 : 48);
    if (Number.isInteger(halving))
      return divider(
        halving
          ? `Halving ${halving} · ${annual ? `years ${at + 1} to ${at + 4}` : `year ${at / 12 + 1}`} · ${fmt(rows[at].block, 8)} KRX per block`
          : annual
            ? 'Genesis · years 1 to 4'
            : 'Genesis · year 1',
        true,
      );
    return !annual && at % 12 === 0 ? divider('Year ' + (at / 12 + 1)) : '';
  };
  const body = shownRows
    .map(
      (r, at) =>
        heading(at) +
        cells([
          at + 1,
          date(r.start),
          fmt(r.daa),
          fmt(r.block, 8),
          fmt(r.amount),
          fmt(r.total),
          fmt(r.total * kept),
          fmt((100 * r.total) / total, annual ? 2 : 3) + '%',
        ]),
    )
    .join('');
  const tail =
    divider(`Tail emission · after ${new Date(startOf(months.length)).getUTCFullYear()}`, true) +
    cells([
      'Tail',
      '—',
      fmt(months.length * monthDaa),
      '0.00000001',
      '≈ ' + fmt(1e-7 * 2629800, 2) + ' / month',
      '—',
      '—',
      '—',
    ]);
  write(
    '#schedule',
    '<div class="scroll"><table><thead><tr>' +
      [
        annual ? 'Year' : 'Month',
        'Start',
        'Start DAA',
        'KRX / block',
        'Period KRX',
        'Total mined',
        'Net of burns (est.)',
        'Share',
      ]
        .map((c) => '<th>' + c + '</th>')
        .join('') +
      '</tr></thead><tbody>' +
      body +
      tail +
      '</tbody></table></div>',
  );
  const next = months.find((m) => m.daa > info.last_daa_score);
  write(
    '#nextCut',
    live && next
      ? 'The block reward steps down every month. Next: <b>DAA ' +
          fmt(next.daa) +
          '</b>, around ' +
          new Date(next.start).toLocaleDateString('en-US', {
            timeZone: 'UTC',
            day: 'numeric',
            month: 'long',
            year: 'numeric',
          }) +
          ', from ' +
          fmt(info.block_reward_krx, 4) +
          ' to ' +
          fmt(next.block, 4) +
          ' KRX.'
      : 'The block reward steps down every month.',
  );
  const more = $('#allRows');
  more.hidden = false;
  more.textContent = allPeriods
    ? 'Show less'
    : 'Show all ' + fmt(rows.length) + (annual ? ' years' : ' months');
  more.onclick = () => {
    allPeriods = !allPeriods;
    emission(info);
    if (!allPeriods) more.scrollIntoView({ block: 'center' });
  };
}
function recordError(error) {
  const refused = error?.status >= 400 && error.status < 500 && error.status !== 429;
  write(
    '#details',
    '<p>' +
      (refused ? safe(error.reason || 'Record not found.') : 'The network could not be reached.') +
      '</p>' +
      (refused ? '' : '<button class="btn" id="again">Try again</button>'),
  );
  if (!refused) $('#again').onclick = () => detail().catch(recordError);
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
  if (key === 'address') return addressRecord(id);
  const body = {};
  let extra = '',
    record = null;
  if (key === 'block') {
    const b = await api('blocks/' + id);
    Object.assign(body, {
      Hash: copyable(id),
      'Time (UTC)': dateTime(b.timestamp_ms),
      'DAA score': fmt(b.daa_score),
      Type: b.is_chain_block ? 'Chain' : 'DAG',
      'Blue score': fmt(b.blue_score),
      Bits: '0x' + b.bits.toString(16),
      Difficulty: fmt(b.difficulty, 3),
      Parents: b.parents.map((v) => ref('block', v)).join(' · '),
      Children: b.children.map((v) => ref('block', v)).join(' · '),
      Transactions: fmt(b.tx_count),
    });
    const tx = await api('blocks/' + id + '/txs').catch(() => null);
    if (tx) extra = txTable(tx);
  } else {
    record = await api('transactions/' + id);
    const t = record,
      kind = txKind(t),
      accepted = t.is_accepted ?? t.block?.is_chain_block ?? false;
    Object.assign(body, {
      'Transaction ID': copyable(t.tx_id),
      Type: txNames[kind],
      Status:
        '<span class="tag' +
        (accepted ? '' : ' off') +
        '">' +
        (accepted ? 'Accepted' : 'Not accepted') +
        '</span>',
      Block: full('block', t.block_hash),
      'DAA score': t.block ? fmt(t.block.daa_score) : '—',
      'Time (UTC)': t.block ? dateTime(t.block.timestamp_ms) : '—',
      Confirmations: t.confirmations > 0 ? fmt(t.confirmations) : '—',
      'Total output': krx(t.total_out_sompi) + ' KRX',
    });
    if (kind === 'part') body['Part of request'] = full('tx', t.payload_hex.slice(0, 64));
    const none = {
      coinbase: 'New coins',
      answer: 'Signed answer, spends nothing',
      part: 'Part of a long prompt, spends nothing',
    }[kind];
    const side = (title, rows, empty) =>
      '<section><h3>' +
      title +
      (rows.length > 1 ? ' <small>' + fmt(rows.length) + '</small>' : '') +
      '</h3>' +
      (rows.length
        ? rows.slice(0, 12).join('') +
          (rows.length > 12
            ? '<details><summary>Show ' +
              fmt(rows.length - 12) +
              ' more</summary>' +
              rows.slice(12).join('') +
              '</details>'
            : '')
        : '<p>' + empty + '</p>') +
      '</section>';
    const line = (who, amount) =>
      '<div class="txLine"><div>' + who + '</div><b>' + amount + '</b></div>';
    extra =
      '<div class="txSides">' +
      side(
        'From',
        (t.inputs || []).map((v) =>
          line(
            v.address ? full('address', v.address) : safe(v.prev_tx_id) + ':' + fmt(v.prev_output_index),
            v.amount_sompi > 0 ? '−' + krx(v.amount_sompi) : '',
          ),
        ),
        none || 'No input data',
      ) +
      side(
        'To',
        (t.outputs || []).map((o) =>
          line(
            o.address ? full('address', o.address) : '<span class="tag">Escrow</span>',
            '+' + krx(o.amount_sompi),
          ),
        ),
        'No outputs',
      ) +
      '</div>' +
      (kind === 'request' || kind === 'answer' ? '<div id="tx-app"></div>' : '') +
      (t.payload_hex
        ? '<details class="rawPayload"><summary>Raw payload · ' +
          fmt(t.payload_hex.length / 2) +
          ' bytes</summary><pre>' +
          safe(t.payload_hex) +
          '</pre></details>'
        : '');
  }
  write('#details', '<h3>' + { tx: 'Transaction', block: 'Block' }[key] + '</h3>' + lines(body) + extra);
  $$('#details .copyId').forEach((button) => {
    button.onclick = async () => {
      const value = button.parentElement.querySelector('.copyValue');
      try {
        await navigator.clipboard.writeText(value.textContent);
        button.textContent = 'Copied';
        clearTimeout(button.resetTimer);
        button.resetTimer = setTimeout(() => (button.textContent = 'Copy'), 2000);
      } catch {
        const range = document.createRange();
        range.selectNodeContents(value);
        const selection = getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
      }
    };
  });
  if ($('#tx-app')) {
    window.keryxTx = { tx: record, kind: txKind(record) };
    const script = document.createElement('script');
    script.src = $('script[src*="network.js"]').src.replace('network.js', 'transaction-app.js');
    document.body.append(script);
  }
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
const hasStream = ['explorer', 'blocks', 'transactions'].includes(page);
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
    ? ['DAA score', 'Block hash', 'Txs', 'Type', 'Age']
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
            blockType(b),
            ageCell(b.timestamp_ms),
          ]
        : [short('tx', b.tx_id), krx(b.total_out_sompi), txType(b), short('block', b.block_hash)],
    ),
  );
}
// New rows enter one at a time, so a feed shows the pace of the network.
const flows = {};
function enterRow(id) {
  const flow = flows[id],
    body = $(id + ' tbody'),
    row = flow.queue.shift();
  if (!row || !body) {
    flow.timer = 0;
    return;
  }
  if ($(id).matches(':active') || $(id).querySelector('a:focus-visible')) {
    flow.queue.unshift(row);
    flow.timer = setTimeout(enterRow, 250, id);
    return;
  }
  const holder = document.createElement('div');
  holder.innerHTML = flow.build([row]);
  const tr = holder.querySelector('tbody tr');
  tr.classList.add('enter');
  setTimeout(() => tr.classList.remove('enter'), 1000);
  // Blocks arrive out of order: each one takes its place by DAA score.
  const after =
    row.daa_score === undefined
      ? body.firstElementChild
      : [...body.rows].find((r) => Number(r.cells[0].textContent.replaceAll(',', '')) <= row.daa_score);
  body.insertBefore(tr, after || null);
  while (body.rows.length > 20) body.lastElementChild.remove();
  flow.timer = setTimeout(enterRow, flow.queue.length > 3 ? 80 : 250, id);
}
function paintFeed(id, rows, key, build) {
  const el = $(id);
  // Only defer a table for an actual press or keyboard interaction, never for hover.
  if (el.matches(':active') || el.querySelector('a:focus-visible')) return;
  const flow = (flows[id] ||= { seen: new Set(), queue: [], timer: 0 });
  flow.build = build;
  const fresh = rows.filter((r) => !flow.seen.has(key(r)));
  if (
    !el.querySelector('tbody tr') ||
    fresh.length === rows.length ||
    paused ||
    index > 0 ||
    flow.queue.length + fresh.length > 60 ||
    document.documentElement.classList.contains('still')
  ) {
    clearTimeout(flow.timer);
    flow.timer = 0;
    flow.queue = [];
    flow.seen = new Set(rows.map(key));
    const x = el.firstElementChild?.scrollLeft || 0;
    el.innerHTML = build(rows);
    el.firstElementChild.scrollLeft = x;
    return;
  }
  fresh.forEach((r) => flow.seen.add(key(r)));
  flow.queue.push(...fresh.reverse());
  if (flow.seen.size > 500) flow.seen = new Set([...rows, ...flow.queue].map(key));
  if (!flow.timer) flow.timer = setTimeout(enterRow, 0, id);
}
function paintList() {
  clearTimeout(listTimer);
  listTimer = null;
  if (page !== 'transactions')
    paintFeed(
      '#blocks',
      recent,
      (b) => b.hash,
      page === 'explorer' ? (rows) => feedTable(rows, true) : blocksTable,
    );
  if (page !== 'blocks')
    paintFeed(
      '#transactions',
      recentTx,
      (t) => t.tx_id,
      page === 'explorer' ? (rows) => feedTable(rows, false) : txTable,
    );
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
    const daa = page === 'explorer' && $('[data-stat=daa]');
    if (daa) daa.textContent = fmt(tip);
  } else latest = 0;
  formatFeed();
  if (paused) paintList();
  else if (!listTimer) listTimer = setTimeout(paintList, 180);
}
// The stream sends a block once, before the network settles whether it joins the chain.
let settling = false;
async function settleTypes() {
  if (page === 'transactions' || settling || paused || index || document.hidden || !liveChannel.fresh())
    return;
  settling = true;
  const rows = await api('blocks?limit=60').catch(() => []);
  settling = false;
  if (!Array.isArray(rows)) return;
  const chain = new Map(rows.map((b) => [b.hash, b.is_chain_block]));
  for (const b of [...recent, ...(flows['#blocks']?.queue || [])])
    if (chain.has(b.hash)) b.is_chain_block = chain.get(b.hash);
  $$('#blocks [data-hash]').forEach((e) => {
    if (chain.has(e.dataset.hash)) e.textContent = chain.get(e.dataset.hash) ? 'Chain' : 'DAG';
  });
}
async function refreshRows(request) {
  waiting = request;
  try {
    const [b, t] = await Promise.all([
      api('blocks?limit=20&offset=' + (page === 'transactions' ? 0 : index * 20)),
      page === 'blocks' ? [] : api('transactions?limit=20&offset=' + index * 20),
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
    if (page !== 'explorer') {
      pager((page === 'blocks' ? b : t).length < 20 ? index + 1 : Infinity);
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
      if (page !== 'explorer') pager(1);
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
  const change = market?.change_24h_pct;
  const card = (title, icon, rows) =>
    '<div><h4><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    icon +
    '</svg>' +
    title +
    '</h4>' +
    rows
      .map(
        ([k, v, on, stat]) =>
          '<p><span>' +
          k +
          '</span><b' +
          (on ? ' class="on"' : '') +
          (stat ? ' data-stat="' + stat + '"' : '') +
          '>' +
          v +
          '</b></p>',
      )
      .join('') +
    '</div>';
  write(
    '#supply',
    '<div class="figures">' +
      card('Coin supply', '<circle cx="12" cy="12" r="9" /><path d="M10 8v8m5-8-4 4 4 4" />', [
        ['Total mined', fmt(i.total_supply_krx) + ' KRX', 1],
        ['Burned', fmt(i.burned_krx) + ' KRX'],
        ['Circulating', fmt(i.circulating_supply_krx) + ' KRX'],
        ['Max after burns (est.)', fmt(i.max_supply_krx) + ' KRX'],
        ['Mined', fmt(i.mined_pct, 2) + ' %'],
      ]) +
      card('Network', '<path d="m12 2 10 5-10 5L2 7zM2 12l10 5 10-5M2 17l10 5 10-5" />', [
        ['DAA score', fmt(tip || i.last_daa_score), 1, 'daa'],
        ['Hashrate', fmt(i.hashrate_hps / 1e6, 2) + ' MH/s', 1],
        ['Block reward', fmt(i.block_reward_krx, 2) + ' KRX'],
        ['AI inferences', fmt(i.total_real_inferences), 1],
        ['Algorithm', 'Proof of Model'],
      ]) +
      card('Market data', '<path d="M2 12h5l3-9 4.5 18 3-9H22" />', [
        ['Symbol', 'KRX / USDT'],
        ['Price', usd(market?.price_usd, 8), 1],
        ['24h %', change != null ? (change >= 0 ? '+' : '') + fmt(change, 2) + ' %' : '—'],
        ['Volume 24h', usd(market?.volume_24h_usd)],
        ['Market cap', usd(market?.market_cap_usd), 1],
      ]) +
      '</div>',
  );
}
function toggleStream() {
  clearTimeout(listTimer);
  listTimer = null;
  for (const flow of Object.values(flows)) {
    clearTimeout(flow.timer);
    flow.timer = 0;
    // Rows that never entered the table: the next paint starts over.
    if (flow.queue.length) flow.seen.clear();
    flow.queue = [];
  }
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
  setInterval(settleTypes, 2000);
  if (page === 'explorer') setInterval(figures, 10000);
}
if (page !== 'stats') load();
if (page === 'distribution')
  setInterval(() => {
    if (!document.hidden) load();
  }, 300000);
