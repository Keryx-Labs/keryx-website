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
  const folds = ['hash', 'ai', 'tiers', 'strikes', 'brackets', 'chain', 'peers'];
  const isOpen = (k) => $('#' + (k === 'reserve' ? 'tiers' : k)).open;
  let goal = location.hash.slice(1);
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
  // Card and model of each tier.
  const tiersH18 = [
    '8 GB · Kev 4B',
    '12 GB · GLiDE 9B',
    '16 GB · Gemma-4 26B A4B',
    '24 GB · Inkling 2 Mini',
    '32 GB · Qwen3.8 27B TURBO',
    '80 GB · Ling 3.2 air',
    '96 GB · GLM-5.3 Flash',
    '141 GB · DeepSeek-V4.1 Flash',
  ];
  const tiersFirstContact = [
    '8 GB · Kev 4B',
    '12 GB · GLiDE 9B',
    '16 GB · Gemma-4 26B A4B',
    '24 GB · Cerno 27B',
    '32 GB · Inkling 2 Mini',
    '48 GB · Qwen4 35B A3B',
    '80 GB · Ling 3.2 air',
    '96 GB · GLM-5.3 Flash',
    '141 GB · DeepSeek-V4.1 Flash 1214',
  ];
  // Models published on chain, oldest first.
  let publishedModels = [];
  const loadPublished = () => {
    if (IGNITION_DAA === null) return;
    api('reward-grids')
      .then((d) => (publishedModels = d.active ? d.models : []))
      .catch(() => {});
  };
  // Minimum memory in a model publication, in MB.
  const publishedVram = (payload) => {
    const at = 2 * 1280,
      bytes = payload.slice(at, at + 8).match(/../g) || [];
    return bytes.reduce((sum, b, i) => sum + parseInt(b, 16) * 256 ** i, 0);
  };
  // Card and model of each tier at a height.
  const lineupAt = (daa) => {
    if (daa < FIRST_CONTACT_DAA) return tiersH18;
    const lineup = tiersFirstContact.slice();
    for (const m of publishedModels)
      if (m.from_daa <= daa)
        lineup[m.tier] =
          fmt(Math.round(publishedVram(m.payload) / 1000)) +
          ' GB · ' +
          modelName(m.name.toLowerCase() in modelNames ? m.name.toLowerCase() : m.name);
    return lineup;
  };
  // Every tier of the lineup live at the end of the period, at 0 when it mined nothing.
  const tierRows = (d) => {
    const lineup = lineupAt(d.to_daa),
      mined = new Map(d.tiers.map((t) => [t.tier, t]));
    return [...new Set([...lineup.keys(), ...mined.keys()])]
      .sort((a, b) => a - b)
      .map((tier) => ({ tier, name: lineup[tier] || '—', blocks: 0, pct: 0, ...mined.get(tier) }));
  };
  // Chart periods used by the public Stats page. Transition gaps follow its timeline.
  // The last entry is the API period with a series of its own, finer than the all-time one.
  const eras = [
    ['kHeavyHash', 0, Date.UTC(2026, 5, 27) - 1],
    ['PoM v1', Date.UTC(2026, 5, 27), Date.UTC(2026, 6, 23, 5, 30)],
    ['PoM v2', Date.UTC(2026, 6, 25), Date.UTC(2026, 7, 15, 15, 27), 'era-v3'],
    ['PoM v3', Date.UTC(2026, 7, 15, 21, 43), Date.UTC(2026, 7, 20), 'era-v4'],
    ['PoM v4', Date.UTC(2026, 7, 21), Date.UTC(2026, 9, 30, 14, 34, 8) - 1],
    ['PoM v5', Date.UTC(2026, 9, 30, 15, 45), Infinity, 'era-v6'],
  ];
  let era = 5;
  function history(h) {
    const pts = h.points,
      vals = pts.map((p) => p.hashrate_hps);
    if (!pts.length) return note('No samples for this period.');
    return (
      summary({
        'Latest sample': mh(vals.at(-1)),
        Average: mh(vals.reduce((a, b) => a + b) / vals.length),
        Peak: mh(Math.max(...vals)),
      }) + '<div id="chart"></div>'
    );
  }
  const flag = (code) =>
    /^[A-Za-z]{2}$/.test(code)
      ? String.fromCodePoint(...[...code.toUpperCase()].map((c) => 0x1f1a5 + c.charCodeAt(0)))
      : '🏴';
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
            '<span class="flag">' + flag(p.country_code) + '</span>' + safe(p.country || 'Unknown'),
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
  const delayHelp =
    'Time between the block that carries the request and the block that carries its first answer. It is not the wait seen by the requester.';
  // A request still unanswered after this long will not be: its service window is over.
  const unansweredAfter = 20 * 60000;
  const duration = (n) => {
    if (n == null || n < 60000) return ms(n);
    const s = Math.round(n / 1000);
    return s < 3600
      ? Math.floor(s / 60) + ' min ' + String(s % 60).padStart(2, '0') + ' s'
      : Math.floor(s / 3600) + ' h ' + String(Math.floor((s % 3600) / 60)).padStart(2, '0') + ' min';
  };
  const ago = (n) => {
    const s = Math.max(0, Math.round(n / 1000)),
      m = Math.floor(s / 60),
      h = Math.floor(m / 60);
    return s < 60
      ? s + 's ago'
      : m < 60
        ? m + 'm ago'
        : h < 48
          ? h + 'h ' + (m % 60) + 'm ago'
          : Math.floor(h / 24) + 'd ago';
  };
  const tile = (label, value, sub = '', title = '') =>
    '<div' +
    (title ? ' title="' + title + '"' : '') +
    '><span>' +
    label +
    '</span><b>' +
    value +
    '</b><small>' +
    sub +
    '</small></div>';
  // Columns of requests, empty periods included so the time axis stays even.
  function requestColumns(d) {
    const step = d.bucket_ms,
      known = new Map(d.buckets.map((b) => [b.bucket_ms, b]));
    if (!d.buckets.length || !(step > 0)) return '';
    const oldest = d.buckets[0].bucket_ms,
      first = d.since_ms > 0 ? Math.min(oldest, Math.floor(d.since_ms / step) * step + step) : oldest,
      last = Math.floor(d.now_ms / step) * step,
      list = [];
    for (let t = first; t <= last && list.length < 400; t += step)
      list.push(known.get(t) || { bucket_ms: t, requests: 0, answered: 0 });
    if (list.length < 2) return '';
    const w = Math.max(260, $('#ai .content').clientWidth),
      h = 230,
      left = 34,
      floor = h - 26,
      high = Math.max(1, ...list.map((b) => b.requests)),
      y = (v) => floor - (v / high) * (floor - 12),
      band = (w - left) / list.length,
      width = Math.max(1, Math.min(34, band - 2)),
      every = Math.max(1, Math.ceil(list.length / Math.min(8, Math.floor((w - left) / 75))));
    const levels =
      high <= 4 ? Array.from({ length: high + 1 }, (_, i) => i) : [0, Math.ceil(high / 2), high];
    const label = (t) => timeLabel(t, step < 864e5 ? 864e5 : 7 * 864e5);
    return (
      '<div class="readout" aria-live="polite"></div>' +
      `<svg class="columns" role="img" aria-label="Inference requests over time" viewBox="0 0 ${w} ${h}">` +
      levels
        .map(
          (v) =>
            `<path d="M${left} ${y(v)}H${w}"/><text x="${left - 9}" y="${y(v) + 4}" text-anchor="end">${v}</text>`,
        )
        .join('') +
      list
        .map((b, i) => {
          const x = left + i * band,
            top = y(b.requests),
            r = Math.min(4, width / 2, floor - top),
            from = x + (band - width) / 2;
          const text = `${label(b.bucket_ms)} UTC · ${fmt(b.requests)} request${b.requests === 1 ? '' : 's'} · ${fmt(b.answered)} answered`;
          return (
            `<g data-text="${text}">` +
            (b.requests
              ? `<path class="column" d="M${from} ${floor}V${top + r}q0 ${-r} ${r} ${-r}h${width - 2 * r}q${r} 0 ${r} ${r}V${floor}Z"/>`
              : '') +
            (i % every === 0
              ? `<text x="${x + band / 2}" y="${h - 6}" text-anchor="middle">${label(b.bucket_ms)}</text>`
              : '') +
            `<rect x="${x}" y="0" width="${band}" height="${floor}" fill="transparent"/></g>`
          );
        })
        .join('') +
      '</svg>'
    );
  }
  function inference(d) {
    const a = d.totals,
      busiest = Math.max(1, ...d.models.map((m) => m.requests));
    const responder = (m) => {
      const address = scriptAddress(m.spk);
      if (!address) return tiny(m.escrow_pubkey || m.spk);
      return ref('address', address);
    };
    const status = (m) => {
      if (m.answered)
        return (
          '<span class="ok">✓ answered' +
          (m.delay_ms == null ? '' : ' in ' + duration(m.delay_ms)) +
          '</span>' +
          (m.sealed_answers > 1 ? ' · ' + fmt(m.sealed_answers) + ' answers' : '')
        );
      return m.timestamp_ms != null && d.now_ms - m.timestamp_ms > unansweredAfter
        ? '✕ unanswered'
        : '… pending';
    };
    return (
      '<div class="tiles">' +
      tile('Requests', fmt(a.requests)) +
      tile('Answered', pct(a.answered, a.requests), fmt(a.answered) + ' of ' + fmt(a.requests)) +
      tile(
        'Median answer time',
        duration(a.median_delay_ms),
        'request block to answer block',
        delayHelp,
      ) +
      tile('Sealed requests', pct(a.sealed, a.requests), fmt(a.sealed) + ' end-to-end encrypted') +
      tile('Offered to miners', krx(a.rewards_sompi) + ' KRX', 'rewards locked by requests') +
      '</div>' +
      requestColumns(d) +
      '<div class="duo"><div>' +
      table(
        ['Model', 'Requests', 'Answered', hint('Median time', delayHelp), 'Rewards (KRX)'],
        d.models.map((m) => [
          '<b>' +
            modelName(m.model) +
            '</b><i class="load" style="width:' +
            (100 * m.requests) / busiest +
            '%"></i>',
          fmt(m.requests),
          pct(m.answered, m.requests),
          duration(m.median_delay_ms),
          '<span title="' +
            krx(m.rewards_sompi) +
            ' KRX">' +
            (m.rewards_sompi / 1e8).toLocaleString('en-US', {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            }) +
            '</span>',
        ]),
      ) +
      '</div><div>' +
      table(
        [
          hint(
            'Responder',
            'Payout address of the responder, or its escrow key when none of its blocks is indexed.',
          ),
          hint(
            'Paid answers',
            'Answers paid a reward. The reward is drawn among the credited answers and counted once minted, about 12 h after the request.',
          ),
          'Share',
        ],
        d.responders.map((m) => [responder(m), fmt(m.paid_answers), pct(m.paid_answers, a.answered)]),
      ) +
      '</div></div>' +
      '<div class="latest">' +
      table(
        ['Latest requests', 'Model', 'Reward', 'Status', 'Request'],
        d.recent.map((m) => [
          m.timestamp_ms == null
            ? 'DAA ' + fmt(m.daa_score)
            : '<span title="' + when(m.timestamp_ms) + '">' + ago(d.now_ms - m.timestamp_ms) + '</span>',
          '<b>' + modelName(m.model) + '</b>',
          m.inference_reward ? krx(m.inference_reward) + ' KRX' : '—',
          status(m),
          ref('tx', m.tx_id),
        ]),
      ) +
      '</div>'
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
        [
          hint(
            selection.chain,
            addr
              ? 'Address paid by the blocks, read from the coinbase payload.'
              : 'Escrow key announced in the coinbase. It follows a miner across its payout addresses.',
          ),
          hint(
            'Block share',
            'Share of all blocks of the window, paid or not. This is the number that matches the hashrate.',
          ),
          hint(
            'Chain share',
            'Share of the selected chain. Rewards do not depend on it: a merged block off the selected chain is paid the same.',
          ),
          hint(
            'Ratio',
            'Chain share divided by block share. Well above 1: very well connected. Well below 1: its blocks arrive late. A sign of connectivity, not of pay.',
          ),
          hint(
            'Miner',
            'Miner version announced in the coinbase. Self-declared, not proof of what really runs.',
          ),
          hint(
            'Unpaid',
            'Share of its blocks merged too late to be rewarded. This is what costs the miner.',
          ),
          hint(
            'Self-ref',
            'Share of its blocks built directly on one of its own. Compare it to the chain share: every miner builds on its own fresh block, so small producers always read high.',
          ),
        ],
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
    peers: peerList,
    hash: history,
    ai: inference,
    chain: concentration,
    tiers: (d) => {
      const rows = tierRows(d),
        widest = Math.max(1, ...rows.map((t) => t.pct));
      return (
        summary({
          Blocks: fmt(d.total_blocks),
          'DAA range': fmt(d.since_daa) + ' – ' + fmt(d.to_daa),
        }) +
        table(
          ['Tier', 'Model', 'Blocks', 'Share', 'Distribution'],
          rows.map((t) => [
            'T' + fmt(t.tier),
            t.name,
            fmt(t.blocks),
            fmt(t.pct, 2) + '%',
            bar((100 * t.pct) / widest),
          ]),
        )
      );
    },
    strikes: (d) => {
      const pending = d.suspension_pending || 0,
        struck = d.struck_one_miss + d.struck_two_plus,
        lineup = lineupAt(d.virtual_daa_score);
      const cells = [
        [
          'Active miners',
          d.active_miners,
          'good',
          'Payout addresses that produced at least one of the last 20,000 blocks, about 40 minutes.',
        ],
        [
          'Struck miners',
          struck,
          'warn',
          'Active miners that missed a request of their tier and have not answered one since. Answering any request clears it.',
        ],
        [
          '1 miss',
          d.struck_one_miss,
          'warn',
          'One miss in a row: part of the pending escrow claims burned. Answering the next request clears it.',
        ],
        [
          '2 misses',
          d.struck_two_plus,
          'warn',
          'Two misses in a row: all pending claims burned. One more miss suspends.',
        ],
        [
          'Pending',
          pending,
          'warn',
          'Three misses in a row: the suspension is pronounced and starts once the third miss is final.',
        ],
        [
          'Suspended',
          d.suspended,
          'bad',
          'All miners currently suspended: the miner cut of their blocks is burned until the suspension ends.',
        ],
      ];
      return (
        note('Strikes of miners active in the last 24 hours, and all current suspensions.') +
        '<div class="kpis">' +
        cells
          .map(
            ([label, n, tone, help]) =>
              `<div title="${help}"><span>${label}</span><b${n > 0 && tone ? ` class="${tone}"` : ''}>${n == null ? '—' : fmt(n)}</b></div>`,
          )
          .join('') +
        '</div>' +
        (d.tiers || [])
          .map((t) => {
            const parts = [
              [t.suspended, 'suspended', 'bad'],
              [t.suspension_pending, 'suspension pending', 'warn'],
              [t.struck_two_plus, 'with 2 misses', 'warn'],
              [t.struck_one_miss, 'with 1 miss', 'warn'],
            ].filter(([n]) => n > 0);
            return (
              '<div class="strikeTier"><b class="' +
              (parts[0]?.[2] || '') +
              '">T' +
              fmt(t.tier) +
              ' · ' +
              (lineup[t.tier]?.split(' · ')[1] || '—') +
              '</b><span>' +
              parts.map(([n, label, tone]) => `<i class="${tone}">${fmt(n)} ${label}</i>`).join('') +
              '</span></div>'
            );
          })
          .join('')
      );
    },
    reserve: (d) => {
      if (!d.active) return note('Tier reserve inactive.');
      const reserve = d.reserve_sompi / 1e8,
        ask = d.ask_average_sompi / 1e8;
      return (
        note(
          'Tiers below 100% leave the rest of their miner cut to the reserve. The reserve pays the part above 100% of the larger tiers.',
        ) +
        summary({
          Reserve: fmt(reserve) + ' KRX',
          'Of the 360,000 KRX cap': pct(reserve, 360000),
          'Bonus paid at': pct(ask ? Math.min(1, reserve / (600 * ask)) : 1),
          'Average bonus per block': fmt(ask, 4) + ' KRX',
        }) +
        bar(reserve / 3600) +
        note(
          'Bonuses are paid in full above ' +
            fmt(ask * 600) +
            ' KRX, 600 blocks of the average bonus. Inflow above the cap is burned.',
        )
      );
    },
    brackets: (d) =>
      summary({
        [hint(
          'Active miners',
          'Payout addresses that produced at least one of the last 20,000 blocks, about 40 minutes.',
        )]: fmt(d.active_miners),
        [hint(
          'On probation',
          'Active miners whose bracket is judged on their recent production rate, after a pause or a new address.',
        )]: fmt(d.probation),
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
  // Figure shown next to a title.
  const count = (n, one) => fmt(n) + ' ' + one + (n === 1 ? '' : 's');
  const peeks = {
    // The eras of History end in the past: the title keeps the current hashrate.
    hash: (d) =>
      selection.hash === 'History' || !d.points.length ? null : mh(d.points.at(-1).hashrate_hps),
    ai: (d) =>
      count(d.totals.requests, 'request') + (selection.ai === 'All' ? '' : ' in ' + selection.ai),
    tiers: (d) => count(d.tiers.filter((t) => t.blocks > 0).length, 'active tier'),
    strikes: (d) => count(d.struck_one_miss + d.struck_two_plus, 'struck miner'),
    brackets: (d) => count(d.brackets.find((b) => b.bps === 10000)?.miners || 0, 'miner') + ' at 100%',
    chain: (d) =>
      'Top address ' +
      fmt(100 * Math.max(0, ...d.by_address.producers.map((p) => p.block_share)), 1) +
      '%',
    peers: (d) => count(d.peers.length, 'peer'),
  };
  function render(k) {
    let data = cache[k];
    if (!data) return;
    if (k === 'geo') {
      atlas.update(data);
      return;
    }
    const figure = peeks[k]?.(data);
    if (figure) $('#' + k + ' .peek').textContent = figure;
    // Drawn on opening: a chart needs the width of its section.
    if (!isOpen(k)) return;
    const el = $('#' + k + ' .content');
    const left = [...el.querySelectorAll('.scroll')].map((e) => e.scrollLeft);
    let before = '';
    if (k === 'hash' && selection.hash === 'History') {
      const [label, from, to] = eras[era];
      // A kHeavyHash bucket reaching past the end of its era averages in the collapse that follows.
      const end = (p, i) => (era === 0 ? (data.points[i + 1] ?? p) : p).timestamp_ms;
      data = { points: data.points.filter((p, i) => p.timestamp_ms >= from && end(p, i) <= to) };
      before =
        '<label id="eraLabel" for="era">Algorithm</label><select id="era">' +
        eras
          .map(
            ([v], i) =>
              '<option value="' + i + '" ' + (i === era ? 'selected' : '') + '>' + v + '</option>',
          )
          .join('') +
        '</select>' +
        note('Hashrates of different algorithms are not comparable. Transition windows are left out.');
    }
    el.innerHTML = before + renderers[k](data);
    if (before)
      $('#era').onchange = (e) => {
        era = Number(e.target.value);
        fetchPart('hash').then(() => $('#era')?.focus({ preventScroll: true }));
      };
    el.querySelectorAll('.scroll').forEach((e, i) => (e.scrollLeft = left[i] || 0));
    if (k === 'hash') {
      redraw = null;
      const divisor = before && era === 0 ? 1e12 : 1e6;
      if (data.points.length)
        chart(
          data.points.map((p) => [when(p.timestamp_ms), p.hashrate_hps / divisor]),
          divisor === 1e12 ? 'TH/s' : 'MH/s',
          data.points.map((p) => p.timestamp_ms),
        );
    }
  }
  function select(k, v) {
    selection[k] = v;
    $$('#' + k + ' .options button').forEach((b) =>
      b.setAttribute('aria-pressed', String(b.textContent === v)),
    );
  }
  $('#ai .content').onpointermove = (e) => {
    const line = $('#ai .readout');
    if (line) line.textContent = e.target.closest('.columns g')?.dataset.text || '';
  };
  $('#ai .content').onpointerleave = () => {
    const line = $('#ai .readout');
    if (line) line.textContent = '';
  };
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
      (value && k !== 'chain'
        ? '?period=' + (value === 'History' ? eras[era][3] || 'all' : value.toLowerCase())
        : '');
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
    // The section named in the address was too short to reach the top before its content.
    if (goal === k) {
      goal = '';
      $('#' + k).scrollIntoView();
    }
    const name = (key) => $('#' + key + ' :is(h3, h4)')?.textContent || { geo: 'Globe' }[key];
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
  // Open sections last for the visit, so coming back from a record finds them again.
  const memory = 'keryx-stats-open';
  function unfold(k) {
    render(k);
    if (k === 'tiers') render('reserve');
  }
  try {
    for (const k of JSON.parse(sessionStorage.getItem(memory)) || [])
      if (folds.includes(k)) $('#' + k).open = true;
  } catch {
    // Nothing usable was stored.
  }
  for (const k of folds)
    $('#' + k).addEventListener('toggle', () => {
      if (isOpen(k)) unfold(k);
      try {
        sessionStorage.setItem(memory, JSON.stringify(folds.filter(isOpen)));
      } catch {
        // Storage refused: the sections start folded again.
      }
    });
  $('.jump').addEventListener('click', (e) => {
    const k = e.target.closest('a')?.hash.slice(1);
    if (!k) return;
    $('#' + k).open = true;
    unfold(k);
  });
  loadPublished();
  setInterval(loadPublished, 60000);
  refresh();
  setInterval(refresh, 30000);
  window.addEventListener('online', refresh);
  document.addEventListener('visibilitychange', refresh);
})();
