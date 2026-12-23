'use strict';
// Address record: balance, mining standing and history, each part loading on its own.
const HISTORY_ROWS = 20,
  // The API serves offsets up to 1,000.
  HISTORY_PAGES = 51,
  HISTORY_WAIT = 60000,
  SUSPENDED_AT = 3;
const tierModels = {
  before: [
    'Kev-4B',
    'GLiDE-9B',
    'Gemma-4-26B-A4B',
    'Inkling-2-Mini',
    'Qwen3.8-27B TURBO',
    'Ling-3.2-air',
    'GLM-5.3-Flash',
    'DeepSeek-V4.1-Flash',
  ],
  firstContact: [
    'Kev-4B',
    'GLiDE-9B',
    'Gemma-4-26B-A4B',
    'Cerno-27B',
    'Inkling-2-Mini',
    'Qwen4-35B-A3B',
    'Ling-3.2-air',
    'GLM-5.3-Flash',
    'DeepSeek-V4.1-Flash',
  ],
};
const tierModel = (tier, daa) =>
  (daa >= FIRST_CONTACT_DAA ? tierModels.firstContact : tierModels.before)[tier] || '—';
const whole = (sompi) => fmt((sompi || 0) / 1e8) + ' KRX';
const figureRow = (data) =>
  '<div class="highlights">' +
  Object.entries(data)
    .map(([k, v]) => '<div><span>' + k + '</span><b>' + v + '</b></div>')
    .join('') +
  '</div>';

function holderSection(h) {
  const keep = [5, 10, 20, 30, 40, 50, 60, 70, 80, 85, 90, 95, 100],
    top = h.full_bracket_ratio || 240,
    step = top / (keep.length - 1),
    now = (h.bracket_bps || 0) / 100,
    next = h.next_bracket;
  const data = {
    [hint(
      'Share of the miner cut kept',
      'Share of the base reward kept on each block mined, set by the holding ratio. The rest is burned.',
    )]: fmt(now) + '%',
    [hint(
      'Holding ratio',
      'Balance divided by a day of gross production. ' + fmt(top) + '× gives the full reward.',
    )]: fmt(h.ratio || 0, 1) + '× of ' + fmt(top) + '×',
    [hint(
      'Gross production (24 h)',
      'Base miner cut of the blocks mined in the last 24 h, before the tier and holder rewards and before any strike. It is not what reached the wallet.',
    )]: whole(h.production_24h_sompi),
  };
  if (h.ratio_probation)
    data[
      hint(
        'Production counted',
        'Production the node counts during the probation, instead of the 24 h total.',
      )
    ] = whole(h.production_effective_sompi);
  if (h.observed)
    data[hint('Model tier', 'Tier seen in the recent blocks of this address.')] =
      'T' + fmt(h.observed.tier) + ' · ' + safe(h.observed.tier_model || '—');
  const rows = keep.map((share, i) => [
    i ? '≥ ' + fmt(i * step) + ' days' : '&lt; ' + fmt(step) + ' days',
    share + '%' + (share === now ? ' <span class="tag">Now</span>' : ''),
  ]);
  return (
    '<section><h3>Holder reward</h3>' +
    figureRow(data) +
    '<p>' +
    (next
      ? 'Next step, ' +
        fmt(next.bps / 100) +
        '%: ' +
        whole(next.need_sompi) +
        ' more. Full reward: ' +
        whole(h.full_bracket_balance_sompi) +
        ' held.'
      : 'Full reward: the balance covers ' + fmt(top) + ' days of production.') +
    ' New coins count fully after 24 h.</p>' +
    (h.ratio_probation
      ? '<p>On probation: production is rising fast, so the node counts the last 3 h projected over a day.</p>'
      : '') +
    '<details><summary>All steps</summary>' +
    table(['Days of production held', 'Share kept'], rows) +
    '</details></section>'
  );
}

function standing(misses, suspended, pending) {
  const [label, tone] = suspended
    ? ['Suspended', 'bad']
    : pending
      ? ['Suspension pending', 'bad']
      : misses
        ? [fmt(misses) + ' of ' + SUSPENDED_AT + ' strikes', 'warn']
        : ['Serving', 'good'];
  return '<span class="tag ' + tone + '">' + label + '</span>';
}
const pendingBurns = (burns) =>
  burns.length
    ? '<span class="warn">' +
      fmt(burns.length) +
      ' · ' +
      krx(burns.reduce((sum, b) => sum + b.burned_sompi, 0)) +
      ' KRX</span>'
    : '—';

function serviceSection(s, served, income) {
  const now = s ? s.virtual_daa_score : 0,
    open = (until) => (until > now ? until : 0),
    data = {},
    burns = s ? s.pending_burns : [];
  if (s && !s.per_tier)
    data[
      hint(
        'Standing',
        'Requests missed in a row. Answering one resets the count, the third miss in a row suspends the address.',
      )
    ] = standing(
      s.consecutive_misses,
      open(s.suspended_until_daa_score),
      burns.some((b) => b.consecutive_misses >= SUSPENDED_AT),
    );
  if (served) {
    data[
      hint(
        'Requests answered',
        'Valid answers of this address, paid or not. Each one clears its strikes.',
      )
    ] = fmt(served.answered ?? served.served);
    data[
      hint(
        'Answers paid',
        'Answers paid a reward. The reward is drawn among the credited answers and counted once minted, about 12 h after the request.',
      )
    ] = fmt(served.served);
  }
  const logged = hint('Strikes logged', 'All misses recorded, whether or not they led to a suspension.'),
    burning = hint(
      'Pending burns',
      'Escrow claims already sentenced to burn, applied once the miss is final. Answering later requests does not cancel them.',
    );
  if (s) data[logged] = fmt(s.lifetime_strikes);
  if (burns.length) data[burning] = pendingBurns(burns);
  let tiers = '';
  if (s && s.per_tier) {
    const mined = income?.tier_base_sompi || [],
      total = mined.reduce((sum, v) => sum + v, 0),
      known = new Map((s.tiers || []).map((t) => [t.tier, t])),
      answered = new Map();
    for (const m of served?.by_model || [])
      if (m.tier != null) answered.set(m.tier, (answered.get(m.tier) || 0) + m.answered);
    // A suspension from before the per-tier rule covers every tier.
    const everywhere = [...known.values()].some((t) => open(t.suspended_until_daa_score))
      ? 0
      : open(s.suspended_until_daa_score);
    const rows = [];
    for (let tier = 0; tier < tierModels.firstContact.length; tier++) {
      const t = known.get(tier),
        own = burns.filter((b) => b.tier === tier);
      if (!t && !own.length && !mined[tier] && !answered.get(tier)) continue;
      const until = open(t?.suspended_until_daa_score) || everywhere;
      rows.push([
        'T' + tier + ' · ' + tierModel(tier, now),
        standing(
          t?.consecutive_misses || 0,
          until,
          own.some((b) => b.consecutive_misses >= SUSPENDED_AT),
        ) + (until ? ' until DAA ' + fmt(until) : ''),
        total ? fmt((100 * (mined[tier] || 0)) / total, 1) + '%' : '—',
        fmt(answered.get(tier) || 0),
        fmt(t?.lifetime_strikes || 0),
        pendingBurns(own),
      ]);
    }
    if (rows.length)
      tiers = table(
        [
          'Tier',
          hint('Standing', 'Requests missed in a row on this tier. The other tiers are not affected.'),
          hint(
            'Mined (24 h)',
            'Share of the base mining income of this address that comes from this tier.',
          ),
          hint(
            'Answered',
            'Requests to the model of this tier that this address answered, paid or not.',
          ),
          logged,
          burning,
        ],
        rows,
      );
  }
  const notes = [];
  if (tiers)
    notes.push(
      'Strikes count requests missed in a row on a tier. The 1st burns 10% of the pending escrow claims of the address (20 at least), the 2nd burns them all, the 3rd suspends that tier for about 24 h. Answering a request resets the count of its tier.<br>',
    );
  if (s && !s.per_tier && open(s.suspended_until_daa_score))
    notes.push('Suspended until DAA ' + fmt(s.suspended_until_daa_score) + '.');
  if (s?.last_strike_daa_score) notes.push('Last strike at DAA ' + fmt(s.last_strike_daa_score) + '.');
  return (
    '<section><h3>Inference service</h3>' +
    figureRow(data) +
    tiers +
    (notes.length ? '<p>' + notes.join(' ') + '</p>' : '') +
    '</section>'
  );
}

async function addressRecord(id) {
  const base = 'addresses/' + encodeURIComponent(id),
    get = (path, wait) => api(base + path, wait).catch(() => null);
  write(
    '#details',
    '<h3>Address</h3>' +
      lines({
        Address: safe(id) + nameTag(id),
        Balance: '<span id="balance">Loading…</span>',
        Transactions: '<span id="txCount">Loading…</span>',
      }) +
      '<div class="addressParts"><div id="holder"></div><div id="service"></div>' +
      '<section><h3>Transaction history</h3><div id="history"><p>Loading…</p></div>' +
      '<div class="historyPages" hidden><button class="btn" id="newer">Newer</button>' +
      '<span id="historyPage"></span><button class="btn" id="older">Older</button></div></section></div>',
  );
  get('/balance', HISTORY_WAIT).then((b) =>
    write('#balance', b ? krx(b.balance_sompi) + ' KRX' : 'Not available right now'),
  );
  const holder = get('/holder-reward', HISTORY_WAIT);
  holder.then((h) => h?.is_miner && write('#holder', holderSection(h)));
  Promise.all([
    get('/service-strikes', HISTORY_WAIT),
    get('/inferences-served', HISTORY_WAIT),
    holder,
  ]).then(([s, served, h]) => {
    if (s?.is_miner || served?.escrow_pubkeys?.length)
      write('#service', serviceSection(s, served, h?.income));
  });

  const kept = api('info')
    .then((i) => i.retention_days)
    .catch(() => null);
  let position = 0,
    asked = 0;
  async function history(quiet) {
    const turn = ++asked;
    let a;
    if (!quiet) $('#history').classList.add('loading');
    try {
      a = await api(
        base + '?limit=' + HISTORY_ROWS + '&offset=' + position * HISTORY_ROWS,
        HISTORY_WAIT,
      );
    } catch (error) {
      if (turn !== asked || quiet) return;
      $('#history').classList.remove('loading');
      if (error.status === 400) return recordError(error);
      write('#txCount', '—');
      write(
        '#history',
        '<p>The history could not be loaded.</p><button class="btn" id="again">Try again</button>',
      );
      $('#again').onclick = () => history();
      return;
    }
    const days = await kept;
    if (turn !== asked) return;
    $('#history').classList.remove('loading');
    const total = a.total_tx_count,
      last = total == null ? HISTORY_PAGES : Math.min(HISTORY_PAGES, Math.ceil(total / HISTORY_ROWS)),
      period = days ? ' in the last ' + fmt(days) + ' days' : '';
    write('#txCount', total == null ? 'Counting…' : fmt(total) + period);
    write(
      '#history',
      a.transactions.length
        ? table(
            ['DAA score', 'Transaction', 'Block', 'Change (KRX)'],
            a.transactions.map((t) => [
              fmt(t.daa_score),
              ref('tx', t.tx_id),
              ref('block', t.block_hash),
              (t.amount_sompi < 0 ? '−' : '+') + krx(Math.abs(t.amount_sompi)),
            ]),
          )
        : '<p>No transactions' + (period || ' found') + '.</p>',
    );
    $('.historyPages').hidden = last < 2;
    $('#newer').disabled = !position;
    $('#older').disabled = position + 1 >= last || a.transactions.length < HISTORY_ROWS;
    write('#historyPage', 'Page ' + fmt(position + 1) + (total == null ? '' : ' of ' + fmt(last)));
    if (total == null) setTimeout(() => turn === asked && history(true), 10000);
  }
  for (const [button, move] of [
    ['#newer', -1],
    ['#older', 1],
  ])
    $(button).onclick = () => {
      position += move;
      $('#newer').disabled = $('#older').disabled = true;
      history();
    };
  await history();
}
