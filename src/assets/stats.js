(() => {
  const tabs = {
    hash: ['1h', '24h', '7d', '30d', 'History'],
    ai: ['24h', '7d', '30d', 'All'],
    tiers: ['1h', '24h', '7d'],
    chain: ['Payout address', 'Escrow key'],
  };
  const initial = { hash: '24h', ai: '7d', tiers: '24h', chain: 'Payout address' },
    selection = { ...initial };
  const urls = {
    info: 'info',
    tip: 'blocks?limit=1&offset=0',
    geo: 'peers/geo',
    peers: 'peers/connected',
    hash: 'hashrate-history',
    ai: 'infer/stats',
    tiers: 'stats/tier-share',
    strikes: 'service-strikes/summary',
    reserve: 'tier-reserve',
    brackets: 'holder-reward/summary',
    chain: 'chain-concentration',
  };
  const cache = {},
    errors = new Set(),
    revision = {},
    expanded = {};
  const note = (s) => '<div class="note">' + s + '</div>';
  const summary = (o) =>
    '<div class="kpis">' +
    Object.entries(o)
      .map(([k, v]) => '<div><span>' + k + '</span><b>' + v + '</b></div>')
      .join('') +
    '</div>';
  const pct = (v, all = 1) => (all ? fmt((100 * v) / all, 2) + '%' : '—');
  const ms = (n) => (n == null ? '—' : n < 1000 ? '&lt; 1 s' : fmt(n / 1000, 1) + ' s');
  const tiny = (s) =>
    s
      ? '<span class="code" title="' +
        safe(s) +
        '">' +
        safe(s.slice(0, 12)) +
        '…' +
        safe(s.slice(-7)) +
        '</span>'
      : '—';
  const bar = (v) =>
    '<div class="barTrack"><i style="width:' + Math.min(100, Math.max(0, v)) + '%"></i></div>';
  const showAll = (k, n, limit) =>
    n > limit
      ? '<button class="textlink moreRows" data-more="' +
        k +
        '">' +
        (expanded[k] ? 'Show fewer' : 'Show all ' + n) +
        '</button>'
      : '';
  const mh = (v) =>
    v >= 1e12
      ? fmt(v / 1e12, 3) + ' TH/s'
      : v >= 1e9
        ? fmt(v / 1e9, 3) + ' GH/s'
        : fmt(v / 1e6, 2) + ' MH/s';
  const when = (t) => new Date(t).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
  const tiers = [
    '8 GB · Kev 4B',
    '12 GB · GLiDE 9B',
    '16 GB · Gemma-4 26B A4B',
    '24 GB · Inkling 2 Mini',
    '32 GB · Qwen3.8 27B TURBO',
    '80 GB · Ling 3.2 air',
    '96 GB · GLM-5.3 Flash',
    '141 GB · DeepSeek-V4.1 Flash',
  ];
  // Chart periods used by the public Stats page. Transition gaps follow its timeline.
  const eras = [
    ['kHeavyHash', 0, Date.UTC(2026, 5, 27) - 1],
    ['PoM v1', Date.UTC(2026, 5, 27), Date.UTC(2026, 6, 23, 5, 30)],
    ['PoM v2', Date.UTC(2026, 6, 25), Date.UTC(2026, 7, 15, 15, 27)],
    ['PoM v3', Date.UTC(2026, 7, 15, 21, 43), Date.UTC(2026, 7, 20)],
    ['PoM v4', Date.UTC(2026, 7, 21), Date.UTC(2026, 9, 30, 14, 34, 8) - 1],
    ['PoM v5', Date.UTC(2026, 9, 30, 15, 45), Infinity],
  ];
  let era = 5;
  function history(h) {
    const pts = h.points,
      vals = pts.map((p) => p.hashrate_hps);
    if (!pts.length) return note('No samples for this period.');
    return (
      summary({
        'Latest sample': mh(vals.at(-1)),
        Low: mh(Math.min(...vals)),
        Average: mh(vals.reduce((a, b) => a + b) / vals.length),
        Peak: mh(Math.max(...vals)),
      }) +
      '<div id="chart"></div>' +
      note(fmt(pts.length) + ' samples · Hover or use the arrow keys to inspect a point.')
    );
  }
  function peerList(d) {
    const list = d.peers.slice().sort((a, b) => b.connected_ms - a.connected_ms),
      n = list.filter((x) => x.outbound).length;
    const duration = (t) =>
      t >= 86400000
        ? Math.floor(t / 86400000) + 'd ' + Math.floor((t / 3600000) % 24) + 'h'
        : t >= 3600000
          ? Math.floor(t / 3600000) + 'h ' + Math.floor((t / 60000) % 60) + 'm'
          : Math.floor(t / 60000) + 'm';
    return (
      summary({
        'Explorer node': 'keryxd ' + safe(d.server_version),
        Connected: list.length,
        Inbound: list.length - n,
        Outbound: n,
      }) +
      note('Peers of the official explorer. The globe includes only nodes with location data.') +
      table(
        ['Node', 'Location', 'Client', 'Protocol', 'Latency', 'Direction', 'State', 'Connected'],
        list
          .slice(0, expanded.peers ? undefined : 10)
          .map((p) => [
            safe(p.id),
            safe(p.country || 'Unknown'),
            safe((p.user_agent || '').split('/').filter(Boolean)[0] || '—').replace(':', ' '),
            'v' + fmt(p.protocol_version),
            p.ping_ms == null ? '—' : fmt(p.ping_ms) + ' ms',
            p.outbound ? 'Outbound' : 'Inbound',
            p.ibd ? 'Syncing' : 'Relaying',
            duration(p.connected_ms),
          ]),
      ) +
      showAll('peers', list.length, 10)
    );
  }
  function inference(d) {
    const a = d.totals,
      bs = d.buckets,
      high = Math.max(1, ...bs.map((b) => b.requests));
    const bars = bs.length
      ? '<div class="histogram">' +
        bs
          .map(
            (b) =>
              '<div title="' +
              when(b.bucket_ms) +
              ' · ' +
              fmt(b.answered) +
              ' of ' +
              fmt(b.requests) +
              ' answered" style="height:' +
              (100 * b.requests) / high +
              '%"><i style="height:' +
              (b.requests ? (100 * b.answered) / b.requests : 0) +
              '%"></i></div>',
          )
          .join('') +
        '</div><div class="axis"><span>' +
        when(bs[0].bucket_ms) +
        '</span><span>' +
        when(bs.at(-1).bucket_ms) +
        '</span></div>' +
        note(
          'Requests per ' +
            d.bucket_ms / 3600000 +
            'h · Peak ' +
            fmt(high) +
            ' · Green shows answered requests.',
        )
      : '';
    const byScript = new Map((cache.chain?.by_address?.producers || []).map((p) => [p.key, p.address]));
    return (
      summary({
        Requests: fmt(a.requests),
        Answered: fmt(a.answered) + ' · ' + pct(a.answered, a.requests),
        'Median answer': ms(a.median_delay_ms),
        Sealed: fmt(a.sealed) + ' · ' + pct(a.sealed, a.requests),
        'Offered to miners': krx(a.rewards_sompi) + ' KRX',
        Fees: krx(a.fees_sompi) + ' KRX',
      }) +
      bars +
      table(
        ['Model', 'Requests', 'Answered', 'Share answered', 'Median time', 'Rewards (KRX)'],
        d.models.map((m) => [
          safe(m.model),
          fmt(m.requests),
          fmt(m.answered),
          pct(m.answered, m.requests),
          ms(m.median_delay_ms),
          krx(m.rewards_sompi),
        ]),
      ) +
      '<h4>Responders</h4>' +
      table(
        ['Payout address or key', 'Paid answers', 'Share'],
        d.responders.map((m) => [
          byScript.get(m.spk) ? ref('address', byScript.get(m.spk)) : tiny(m.spk || m.escrow_pubkey),
          fmt(m.paid_answers),
          pct(m.paid_answers, a.answered),
        ]),
      ) +
      '<h4>Latest requests</h4>' +
      table(
        ['Time (UTC)', 'Model', 'Reward (KRX)', 'Privacy', 'Status', 'Transaction'],
        d.recent.map((m) => [
          dateTime(m.timestamp_ms),
          safe(m.model),
          krx(m.inference_reward),
          m.sealed ? 'Sealed · ' + fmt(m.sealed_recipients) + ' miners' : 'Public',
          m.answered
            ? 'Answered in ' +
              ms(m.delay_ms) +
              (m.sealed ? ' · ' + fmt(m.sealed_answers) + ' answers' : '')
            : 'Unanswered',
          ref('tx', m.tx_id),
        ]),
      ) +
      note('Figures use public transaction metadata. Sealed prompts and responses stay encrypted.')
    );
  }
  function concentration(data) {
    const addr = selection.chain === initial.chain,
      d = addr ? data.by_address : data.by_escrow;
    const ps = d.producers.slice().sort((a, b) => b.block_share - a.block_share);
    return (
      summary({
        Blocks: fmt(d.blocks),
        'Chain blocks': fmt(d.chain_blocks),
        Unpaid: pct(d.network_red_rate),
        'DAA range': fmt(d.daa_from) + ' – ' + fmt(d.daa_to),
      }) +
      note(
        'Chain share divided by block share. A ratio of 1× indicates proportional representation. Payout addresses can represent pools. Miner versions are self-reported.',
      ) +
      table(
        [selection.chain, 'Block share', 'Chain share', 'Ratio', 'Miner', 'Unpaid', 'Self-ref'],
        ps
          .slice(0, expanded.chain ? undefined : 12)
          .map((p) => [
            addr && p.address ? ref('address', p.address) : tiny(p.key),
            pct(p.block_share),
            pct(p.chain_share),
            p.ratio == null ? '—' : fmt(p.ratio, 2) + '×',
            safe(p.miner_version || '—') +
              (p.miner_versions > 1 ? ' +' + fmt(p.miner_versions - 1) : ''),
            p.red_rate == null ? '—' : pct(p.red_rate),
            p.self_ref == null ? '—' : pct(p.self_ref),
          ]),
      ) +
      showAll('chain', ps.length, 12)
    );
  }
  const renderers = {
    info: (d) =>
      summary({
        'Current hashrate': mh(d.hashrate_hps),
        'DAA score': fmt(d.last_daa_score),
        'Total blocks': fmt(d.total_blocks),
        Transactions: fmt(d.total_txs),
        'AI inferences': fmt(d.total_real_inferences),
        Reward: fmt(d.block_reward_krx, 4) + ' KRX',
      }),
    tip: ([b]) =>
      b
        ? 'Latest block ' +
          ref('block', b.hash) +
          ' · Difficulty ' +
          fmt(b.difficulty, 2) +
          ' · Blue score ' +
          fmt(b.blue_score)
        : 'No recent block',
    peers: peerList,
    hash: history,
    ai: inference,
    chain: concentration,
    tiers: (d) =>
      summary({
        Blocks: fmt(d.total_blocks),
        Unclassified: fmt(d.unknown_tier_blocks),
        'DAA range': fmt(d.since_daa) + ' – ' + fmt(d.to_daa),
      }) +
      table(
        ['Tier', 'Model', 'Blocks', 'Share', 'Distribution'],
        d.tiers.map((t) => [
          'T' + fmt(t.tier),
          tiers[t.tier] || '—',
          fmt(t.blocks),
          fmt(t.pct, 2) + '%',
          bar(t.pct),
        ]),
      ),
    strikes: (d) =>
      note('Miners active over the last 24 hours and all current suspensions.') +
      summary({
        'Active miners': fmt(d.active_miners),
        'Struck miners': fmt(d.struck_one_miss + d.struck_two_plus),
        '1 miss': fmt(d.struck_one_miss),
        '2+ misses': fmt(d.struck_two_plus),
        Suspended: fmt(d.suspended),
      }),
    reserve: (d) => {
      if (!d.active) return note('Tier reserve inactive.');
      const reserve = d.reserve_sompi / 1e8,
        ask = d.ask_average_sompi / 1e8;
      return (
        summary({
          Reserve: fmt(reserve, 2) + ' KRX',
          'Bonus paid': pct(ask ? Math.min(1, reserve / (600 * ask)) : 1),
          'Average ask per block': fmt(ask, 4) + ' KRX',
          'DAA score': fmt(d.daa_score),
        }) +
        bar(reserve / 3600) +
        note(
          pct(reserve, 360000) +
            ' of the 360,000 KRX cap. A balance of ' +
            fmt(ask * 600, 2) +
            ' KRX covers 600 average bonuses. Excess above the cap is burned.',
        )
      );
    },
    brackets: (d) =>
      summary({
        'Active miners': fmt(d.active_miners),
        'On probation': fmt(d.probation),
        Unknown: fmt(d.unknown),
      }) +
      note('Reward applied to each active miner’s most recent block.') +
      table(
        ['Reward', 'Miners', 'Share', 'Distribution'],
        d.brackets.map((b) => [
          fmt(b.bps / 100, 2) + '%',
          fmt(b.miners),
          pct(b.miners, d.active_miners),
          bar((100 * b.miners) / (d.active_miners || 1)),
        ]),
      ),
  };
  function render(k) {
    let data = cache[k];
    if (!data) return;
    if (k === 'geo') {
      atlas.update(data);
      return;
    }
    const el = $(['info', 'tip'].includes(k) ? '#' + k : '#' + k + ' .content');
    const left = [...el.querySelectorAll('.scroll')].map((e) => e.scrollLeft);
    let before = '';
    if (k === 'hash' && selection.hash === 'History') {
      const [label, from, to] = eras[era];
      data = { points: data.points.filter((p) => p.timestamp_ms >= from && p.timestamp_ms <= to) };
      before =
        '<label id="eraLabel" for="era">Protocol era</label><select id="era">' +
        eras
          .map(
            ([v], i) =>
              '<option value="' + i + '" ' + (i === era ? 'selected' : '') + '>' + v + '</option>',
          )
          .join('') +
        '</select>' +
        note('Each era uses a different proof of work. The chart excludes transition windows.');
    }
    el.innerHTML = before + renderers[k](data);
    if (before)
      $('#era').onchange = (e) => {
        era = Number(e.target.value);
        render('hash');
        $('#era').focus({ preventScroll: true });
      };
    el.querySelectorAll('.scroll').forEach((e, i) => (e.scrollLeft = left[i] || 0));
    if (k === 'hash') {
      redraw = null;
      const divisor = before && era === 0 ? 1e12 : 1e6;
      if (data.points.length)
        chart(
          data.points.map((p) => [when(p.timestamp_ms), p.hashrate_hps / divisor]),
          divisor === 1e12 ? 'TH/s' : 'MH/s',
        );
    }
    if (k === 'chain' && cache.ai) render('ai');
  }
  function select(k, v) {
    selection[k] = v;
    $$('#' + k + ' .options button').forEach((b) =>
      b.setAttribute('aria-pressed', String(b.textContent === v)),
    );
  }
  for (const [k, values] of Object.entries(tabs)) {
    const box = $('#' + k + ' .options');
    for (const v of values) {
      const b = document.createElement('button');
      b.textContent = v;
      box.append(b);
      b.onclick = () => {
        select(k, v);
        if (k === 'chain') {
          expanded.chain = false;
          render(k);
        } else fetchPart(k);
      };
    }
    select(k, selection[k]);
  }
  $('.stats').addEventListener('click', (e) => {
    const k = e.target.dataset.more;
    if (!k) return;
    expanded[k] = !expanded[k];
    render(k);
    if (!expanded[k]) $('#' + k).scrollIntoView();
  });
  async function fetchPart(k) {
    const n = (revision[k] = (revision[k] || 0) + 1);
    const value = selection[k];
    const url =
      urls[k] +
      (value && k !== 'chain' ? '?period=' + (value === 'History' ? 'all' : value.toLowerCase()) : '');
    const section = $('#' + k + ' .content');
    if (section) section.setAttribute('aria-busy', 'true');
    try {
      const d = await api(url);
      if (n !== revision[k]) return;
      cache[k] = d;
      render(k);
      errors.delete(k);
    } catch {
      if (n !== revision[k]) return;
      errors.add(k);
      if (k in tabs && k !== 'chain') select(k, initial[k]);
      cache[k] = sample[k];
      render(k);
    } finally {
      if (n === revision[k] && section) section.removeAttribute('aria-busy');
    }
    if (n !== revision[k]) return;
    const name = (key) =>
      $('#' + key + ' h3')?.textContent || { geo: 'Globe', info: 'Overview', tip: 'Latest block' }[key];
    $('#status').textContent = errors.size
      ? 'Saved data · ' + sample.date + ' · ' + [...errors].map(name).join(', ')
      : '';
    $('#geoNote').textContent = errors.has('geo')
      ? 'Snapshot · ' + sample.date
      : 'Refreshes every 30 seconds';
  }
  function refresh() {
    if (!document.hidden) Object.keys(urls).forEach(fetchPart);
  }
  refresh();
  setInterval(refresh, 30000);
  window.addEventListener('online', refresh);
  document.addEventListener('visibilitychange', refresh);
})();
