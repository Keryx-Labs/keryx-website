/* Keryx DAG. Parent links and chain status come exclusively from /graph. */
(() => {
  'use strict';
  const canvas = $('#cosmos'),
    ctx = canvas.getContext('2d', { alpha: true }),
    host = $('#observatory');
  const { min, max, sin, cos, PI, abs } = Math,
    clamp = (v, l, h) => max(l, min(h, v));
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let motion = !reduced.matches && !document.documentElement.classList.contains('still');
  reduced.onchange = () => {
    motion = !reduced.matches;
  };
  const hash = (h) => typeof h === 'string' && /^[a-f0-9]{64}$/i.test(h);
  const valid = (b) =>
    b &&
    hash(b.hash) &&
    Number.isSafeInteger(b.daa_score) &&
    Number.isSafeInteger(b.tx_count) &&
    Number.isFinite(b.timestamp_ms) &&
    Array.isArray(b.parents) &&
    b.parents.every(hash);
  const route = (h) => '../detail/index.html?block=' + encodeURIComponent(h);
  const abbr = (h) => h.slice(0, 8) + '…' + h.slice(-6);
  const clock = (t) => new Date(t).toISOString().slice(11, 19) + ' UTC';

  let depth = 80,
    rows = [],
    nodes = new Map(),
    edges = [],
    projected = [],
    selected = null,
    hover = null,
    received = [],
    timer = 0,
    controller = null,
    revision = 0,
    freeze = false,
    pending = false,
    everOnline = false,
    source = 'connecting',
    lastChange = 0,
    lastSignature = '',
    lastRead = 0,
    streamOn = false;
  let width = 0,
    height = 0,
    ratio = 1,
    phone = false,
    az = -0.37,
    el = -0.41,
    zoom = 1,
    offX = 0,
    offY = 0,
    panning = false;
  let previous = 0,
    time = 0,
    hoverXY = null,
    held = null,
    pinch = null,
    keyboardIndex = -1;
  const fingers = new Map();
  let glBlocks = null;
  try {
    glBlocks = window.KeryxOptics?.blockRenderer(canvas);
  } catch (e) {
    console.warn(e);
  }
  let tracking = null,
    approach = 0;
  // The flat view shares the data, the buttons and the detail panel of this one.
  let isFlat = false;
  const flat = flatDag($('#flat'), {
    onSelect: (b) => (b && b.hash !== selected ? inspect(b.hash, b) : closeInfo()),
    onHover: (b, x, y) => (b ? showTip(b, x, y) : ($('#hoverInfo').hidden = true)),
  });
  function view(value) {
    isFlat = value;
    closeInfo();
    clearHover();
    host.classList.toggle('flatMode', isFlat);
    $$('#view button').forEach((el) =>
      el.setAttribute('aria-pressed', String((el.textContent === '2D') === isFlat)),
    );
    $('.desktopGuide').textContent =
      (isFlat ? 'Drag to move' : 'Drag to rotate') + ' · Scroll to zoom · Click a block to inspect';
    if (isFlat && rows.length) flat.ingest(rows);
    flat.show(isFlat);
    if (!isFlat) {
      previous = 0;
      resize();
      wake();
    }
    try {
      localStorage.setItem('keryx-dag', isFlat ? '2d' : '3d');
    } catch {}
  }
  $$('#view button').forEach((el) => (el.onclick = () => view(el.textContent === '2D')));
  function trackKey(id) {
    const n = nodes.get(id);
    if (!n) return;
    const left = !phone && n.screen?.x > width * 0.57;
    tracking = {
      node: n,
      left,
      near: new Set([
        id,
        ...n.b.parents,
        ...rows.filter((b) => b.parents.includes(id)).map((b) => b.hash),
      ]),
    };
    approach = motion ? 0 : 1;
    return left;
  }
  const colors = {
    chain: [48, 255, 103],
    other: [44, 138, 82],
    new: [148, 255, 92],
    focus: [205, 255, 170],
  };
  function rgb(col, a = 1) {
    return 'rgba(' + col.join(',') + ',' + a + ')';
  }
  function status() {
    const stale = source === 'stale',
      offline = source === 'saved';
    const badge = $('#sync');
    badge.textContent = freeze
      ? 'Paused'
      : source === 'live'
        ? 'Live'
        : offline
          ? 'Snapshot'
          : stale
            ? 'Reconnecting'
            : 'Connecting';
    badge.classList.toggle('on', !freeze && source === 'live');
    $('#lastRead').textContent = offline
      ? 'Saved · ' + snapshot.date
      : lastRead
        ? 'Graph · ' + clock(lastRead)
        : 'Waiting for network';
    $('#streamLabel').textContent = freeze
      ? 'Paused'
      : streamOn
        ? 'Live events'
        : source === 'live'
          ? 'Graph updates'
          : offline
            ? 'Snapshot'
            : 'Waiting for events';
    $('#streamLabel').classList.toggle('on', streamOn && !freeze);
    $('#notice').textContent = offline
      ? 'Offline snapshot · ' + snapshot.date
      : stale
        ? 'Graph delayed. Last confirmed blocks shown.'
        : source === 'connecting'
          ? 'Connecting to Keryx…'
          : '';
  }
  function feed(list, fromStream) {
    if (freeze || (!fromStream && streamOn && received.length)) return;
    const prev = new Set(received.map((b) => b.hash));
    const unique = new Map();
    for (const x of [...list, ...received])
      if (!unique.has(x.hash) && hash(x.hash) && Number.isSafeInteger(x.daa_score))
        unique.set(x.hash, x);
    received = [...unique.values()]
      .sort((a, b) => b.daa_score - a.daa_score || b.timestamp_ms - a.timestamp_ms)
      .slice(0, 4);
    const current = new Map([...$('#stream').children].map((a) => [a.dataset.hash, a]));
    const items = received.map((b) => {
      const a = current.get(b.hash) || document.createElement('a');
      a.dataset.hash = b.hash;
      a.className = (b.is_chain_block ? '' : 'parallel ') + (!prev.has(b.hash) ? 'fresh' : '');
      a.href = route(b.hash);
      a.innerHTML =
        '<span><i class="cubeMini"></i>' +
        fmt(b.daa_score) +
        '</span><small>' +
        abbr(b.hash) +
        ' · ' +
        fmt(b.tx_count) +
        ' tx</small>';
      return a;
    });
    if (!$('#stream').contains(document.activeElement) && !$('#stream').matches(':hover'))
      $('#stream').replaceChildren(...items);
  }
  const channel = blockStream(
    (items) => feed(items, true),
    (on) => {
      streamOn = on;
      status();
    },
  );
  function ingest(batch, initial) {
    const next = new Map(),
      list = [...batch].sort(
        (a, b) =>
          a.daa_score - b.daa_score || a.blue_score - b.blue_score || a.hash.localeCompare(b.hash),
      );
    const N = list.length,
      existing = list.filter((b) => nodes.has(b.hash)).length;
    const flow = initial || !existing ? 0 : (N - existing) / N;
    const intervals = new Map(),
      entries = [];
    const seen = new Set(list.map((b) => b.hash));
    const spacing = 970 / max(1, N - 1);
    // Reserve the central axis for the selected chain. Retain the lanes of surviving blocks.
    const lanes = [1, -1, 2, -2, 3, -3, 4, -4];

    list.forEach((b, i) => {
      const old = nodes.get(b.hash);
      let lane = 0;
      if (!b.is_chain_block) {
        const key = parseInt(b.hash.slice(4, 8), 16);
        if (old && old.lane) lane = old.lane;
        else {
          const score = (l) => (intervals.get(l) ?? -12) + ((key * (l + 12)) % 13) * 0.23;
          lane = lanes.reduce((a, l) => (score(l) < score(a) ? l : a), 1);
        }
        intervals.set(lane, i);
      }
      const seed = parseInt(b.hash.slice(0, 6), 16);
      const target = [
        (i - (N - 1) * 0.5) * spacing,
        lane * (32 + (seed % 4)),
        lane ? ((seed % 197) - 98) * 0.86 : 0,
      ];
      const state = {
        b,
        lane,
        target,
        pos: old ? old.pos.slice() : target.slice(),
        age: old ? old.age : 0,
        delay: 0,
      };
      if (!old) entries.push(state);
      next.set(b.hash, state);
    });
    entries.forEach((n, j) => {
      const fresh = flow > 0;
      n.delay = motion
        ? fresh
          ? (min(1.35, entries.length * 0.08) * j) / entries.length
          : (0.5 * j) / N
        : 0;
      n.age = motion ? -n.delay : 4;
      if (!fresh) n.pos = n.target.slice();
      else n.pos[0] += flow * 850 * Math.exp(-n.delay * 2.7);
      n.fresh = fresh;
    });
    for (const n of next.values()) if (nodes.has(n.b.hash)) n.fresh = nodes.get(n.b.hash).fresh;
    nodes = next;
    rows = list;
    if (isFlat) flat.ingest(list);
    edges = [];
    for (const n of nodes.values())
      for (const h of n.b.parents) {
        if (seen.has(h)) edges.push([nodes.get(h), n]);
      }
    const chains = rows.filter((b) => b.is_chain_block).length;
    $('#num').textContent = N;
    $('#chains').textContent = chains;
    $('#others').textContent = N - chains;
    $('#edges').textContent = edges.length;
    $('#tip').textContent = fmt(list.at(-1).daa_score);
    canvas.dataset.tip = list.at(-1).hash;
    canvas.dataset.size = N;
    if (hover && !nodes.has(hover)) clearHover();
    if (selected && !isFlat && !nodes.has(selected)) closeInfo();
  }
  async function refresh() {
    if (freeze || document.hidden || pending) return;
    pending = true;
    const id = ++revision,
      start = Date.now();
    controller = new AbortController();
    const active = controller;
    const timeout = setTimeout(() => active.abort(), 6000);
    try {
      const result = await fetch(app + '/api/v1/graph?limit=' + depth, {
        cache: 'no-store',
        credentials: 'omit',
        signal: controller.signal,
      });
      if (!result.ok) throw Error('Graph ' + result.status);
      const batch = await result.json();
      if (id !== revision || freeze) return;
      if (
        !Array.isArray(batch) ||
        !batch.length ||
        !batch.every(valid) ||
        new Set(batch.map((b) => b.hash)).size !== batch.length
      )
        throw Error('Unexpected graph data');
      const current = batch.map((b) => b.hash + Number(b.is_chain_block)).join('');
      if (current !== lastSignature) {
        lastChange = Date.now();
        lastSignature = current;
      }
      const stale = Date.now() - lastChange > 10500;
      if (!everOnline) received = [];
      ingest(batch, !everOnline || rows.length !== batch.length);
      source = stale ? 'stale' : 'live';
      everOnline = true;
      lastRead = Date.now();
      feed(batch, false);
      status();
    } catch {
      if (id !== revision || freeze) return;
      if (everOnline) source = 'stale';
      else {
        source = 'saved';
        if (depth > records.graph.length) {
          depth = records.graph.length;
          $$('#depth button').forEach((el) =>
            el.setAttribute('aria-pressed', String(Number(el.textContent) === depth)),
          );
        }
        const sample = records.graph.slice(-depth);
        if (rows.length !== sample.length) {
          ingest(sample, true);
          feed(sample, false);
        }
      }
      status();
    } finally {
      clearTimeout(timeout);
      if (id === revision) {
        pending = false;
        controller = null;
        if (!freeze && !document.hidden)
          timer = setTimeout(refresh, source === 'live' ? max(150, 2000 - (Date.now() - start)) : 4000);
      }
    }
  }
  function restart() {
    clearTimeout(timer);
    revision++;
    pending = false;
    controller?.abort();
    controller = null;
    channel.enable(!freeze);
    if (!document.hidden && !freeze) refresh();
  }
  function pause(value) {
    freeze = value;
    flat.pause(value);
    $('#freeze span').textContent = freeze ? 'Resume' : 'Pause';
    $('#freeze path').setAttribute('d', freeze ? 'M6 3l14 9L6 21z' : 'M6 4h4v16H6zm8 0h4v16h-4z');
    if (!freeze) {
      closeInfo();
      source = 'connecting';
      clearHover();
    } else
      for (const n of nodes.values()) {
        if (n.age < 0) n.pos = n.target.slice();
        n.age = max(n.age, 0.62);
      }
    status();
    restart();
  }
  $('#freeze').onclick = () => pause(!freeze);
  document.addEventListener('visibilitychange', restart);
  window.addEventListener('online', restart);
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) restart();
  });
  window.addEventListener('pagehide', () => {
    channel.enable(false);
    revision++;
    controller?.abort();
    clearTimeout(timer);
    pending = false;
  });
  $$('#depth button').forEach(
    (b) =>
      (b.onclick = () => {
        depth = Number(b.textContent);
        $$('#depth button').forEach((el) => el.setAttribute('aria-pressed', String(el === b)));
        reset();
        pause(false);
      }),
  );
  function closeInfo() {
    selected = null;
    flat.select(null);
    tracking = null;
    approach = 0;
    $('#focusBlock').hidden = true;
    keyboardIndex = -1;
  }
  function inspect(key, block) {
    const b = nodes.get(key)?.b || block;
    if (!b) return;
    if (!freeze && !isFlat) pause(true);
    selected = key;
    clearHover();
    flat.select(key);
    const children = rows.filter((q) => q.parents.includes(b.hash));
    const fields = {
      'DAA score': fmt(b.daa_score),
      'Blue score': fmt(b.blue_score),
      'Block type': b.is_chain_block ? 'Chain' : 'Parallel',
      Transactions: fmt(b.tx_count),
      Time: clock(b.timestamp_ms),
    };
    const list = (label, items) =>
      '<details><summary>' +
      label +
      ' (' +
      items.length +
      ')</summary>' +
      items.map((h) => '<a class="parentLink" href="' + route(h) + '">' + abbr(h) + '</a>').join('') +
      '</details>';
    $('#blockBody').innerHTML =
      '<div class="fullHash">' +
      key +
      '</div><button id="copyId">Copy hash</button>' +
      Object.entries(fields)
        .map(([k, v]) => '<div class="fieldRow"><span>' + k + '</span><b>' + v + '</b></div>')
        .join('') +
      list('Parents', b.parents) +
      list(
        'Children in view',
        children.map((b) => b.hash),
      ) +
      '<a class="btn primary" href="' +
      route(key) +
      '">View full block</a>';
    $('#focusBlock').hidden = false;
    $('#focusBlock').scrollTop = 0;
    $('#focusBlock').classList.toggle('left', !isFlat && trackKey(key));
    $('#copyId').onclick = async (e) => {
      const el = e.currentTarget;
      try {
        await navigator.clipboard.writeText(key);
        el.textContent = 'Copied';
      } catch {
        const range = document.createRange();
        range.selectNodeContents($('.fullHash'));
        const s = getSelection();
        s.removeAllRanges();
        s.addRange(range);
        el.textContent = 'Hash selected';
      }
    };
  }
  $('#closeInfo').onclick = () => {
    closeInfo();
    canvas.focus({ preventScroll: true });
  };
  function reset() {
    flat.reset();
    if (selected) closeInfo();
    az = -0.37;
    el = -0.41;
    offX = offY = 0;
    zoom = 1;
    clearHover();
  }
  function resize() {
    const w = canvas.clientWidth,
      h = canvas.clientHeight;
    if (!w || !h) return;
    width = w;
    height = h;
    phone = w < 680;
    ratio = min(devicePixelRatio || 1, 2, 2150 / w);
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  }
  new ResizeObserver(resize).observe(canvas);
  resize();
  // Orthogonal basis rotated in three dimensions, followed by perspective division.
  let cy, sy, cx, sx, cr, sr, sX, sY, baseScale;
  function camera() {
    const sway = motion ? sin(time * 0.34) * 0.036 : 0;
    cy = cos(az + sway);
    sy = sin(az + sway);
    cx = cos(el);
    sx = sin(el);
    cr = cos(-0.229);
    sr = sin(-0.229);
    baseScale = min(width * 0.00084, height * 0.00218) * zoom;
    sX = baseScale;
    sY =
      baseScale *
      (phone ? min(2.24, (height / width) * 1.48) : min(1.09, (height / (530 * baseScale)) * zoom));
  }
  function project(x, y, z) {
    const a = x * cy + z * sy,
      b = z * cy - x * sy,
      c = y * cx - b * sx,
      d = y * sx + b * cx;
    const perspective = 1140 / max(425, 1140 - d);
    return {
      x: width * 0.48 + offX + (a * cr - c * sr) * sX * perspective,
      y: height * (phone ? 0.475 : 0.5) + offY + (a * sr + c * cr) * sY * perspective,
      z: d,
      k: perspective,
    };
  }
  const stars = Array.from({ length: 260 }, (_, i) => [
    sin(483 * i) * 620,
    cos(i * 13.8) * 270,
    sin(i * 80) * 280,
    0.4 + 0.5 * abs(cos(i * 7)),
  ]);
  function backdrop() {
    ctx.lineWidth = 0.6;
    ctx.strokeStyle = 'rgba(78,187,112,.11)';
    ctx.beginPath();
    for (let i = -16; i <= 16; i++) {
      for (const axis of [0, 1]) {
        const a = axis ? project(i * 52, 193, -400) : project(-800, 193, i * 52);
        const b = axis ? project(i * 52, 193, 400) : project(800, 193, i * 52);
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
      }
    }
    ctx.stroke();
    ctx.fillStyle = 'rgba(129,243,157,.46)';
    for (const star of stars) {
      const p = project(star[0], star[1], star[2]);
      const s = star[3] * p.k * 1.45;
      ctx.fillRect(p.x, p.y, s, s);
    }
  }
  const sprites = new Map();
  function halo(p, r, color, alpha) {
    const key = color.join('.');
    if (!sprites.has(key)) {
      const c = document.createElement('canvas');
      c.width = c.height = 128;
      const g = c.getContext('2d'),
        h = g.createRadialGradient(64, 64, 0, 64, 64, 64);
      h.addColorStop(0, rgb(color, 0.85));
      h.addColorStop(0.28, rgb(color, 0.44));
      h.addColorStop(0.6, rgb(color, 0.12));
      h.addColorStop(1, rgb(color, 0));
      g.fillStyle = h;
      g.fillRect(0, 0, 128, 128);
      sprites.set(key, c);
    }
    ctx.globalAlpha = clamp(alpha, 0, 1);
    ctx.drawImage(sprites.get(key), p.x - r, p.y - r, 2 * r, 2 * r);
    ctx.globalAlpha = 1;
  }
  const vertices = [
    [-1, -1, -1],
    [1, -1, -1],
    [1, 1, -1],
    [-1, 1, -1],
    [-1, -1, 1],
    [1, -1, 1],
    [1, 1, 1],
    [-1, 1, 1],
  ];
  const faces = [
    [0, 1, 2, 3],
    [7, 6, 5, 4],
    [4, 5, 1, 0],
    [3, 2, 6, 7],
    [0, 3, 7, 4],
    [5, 6, 2, 1],
  ];
  function cube(p) {
    const { r, col, x, y, k } = p;
    const verts = vertices.map(([i, j, l]) => {
      const a = i * 0.58 + l * 0.815,
        b = l * 0.58 - i * 0.815;
      const X = a * cy + b * sy,
        B = b * cy - a * sy,
        Y = j * cx - B * sx,
        Z = j * sx + B * cx;
      return [x + r * (X * cr - Y * sr), y + r * (X * sr + Y * cr), Z];
    });
    const hot = p.active || p.isChain;
    halo(p, r * 5.7, col, p.opacity * (hot ? 0.8 : 0.34));
    ctx.lineJoin = 'round';
    for (const f of faces) {
      const [a, b, c, d] = f.map((n) => verts[n]);
      if ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) > 0) continue;
      const shade = clamp(
        0.65 -
          (a[1] + b[1] + c[1] + d[1] - 4 * y) / (r * 7) -
          (a[0] + b[0] + c[0] + d[0] - 4 * x) / (r * 18),
        0.16,
        1,
      );
      const grad = ctx.createLinearGradient(a[0], a[1], c[0], c[1]);
      grad.addColorStop(
        0,
        rgb(
          col.map((t) => min(255, t * shade + 45)),
          0.97,
        ),
      );
      grad.addColorStop(
        0.56,
        rgb(
          col.map((t) => t * shade * 0.6),
          0.96,
        ),
      );
      grad.addColorStop(
        1,
        rgb(
          col.map((t) => t * shade + 15),
          0.98,
        ),
      );
      ctx.globalAlpha = p.opacity;
      ctx.fillStyle = grad;
      ctx.strokeStyle = rgb(
        col.map((t) => min(255, t + (hot ? 90 : 48))),
        0.94,
      );
      ctx.lineWidth = hot ? 1.18 : 0.82;
      ctx.beginPath();
      ctx.moveTo(a[0], a[1]);
      ctx.lineTo(b[0], b[1]);
      ctx.lineTo(c[0], c[1]);
      ctx.lineTo(d[0], d[1]);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      if (r > 7) {
        const midX = (a[0] + c[0]) / 2,
          midY = (a[1] + c[1]) / 2;
        ctx.beginPath();
        for (const v of [a, b, c, d])
          ctx.lineTo(midX + (v[0] - midX) * 0.74, midY + (v[1] - midY) * 0.74);
        ctx.closePath();
        ctx.strokeStyle = rgb(col, 0.72);
        ctx.lineWidth = 0.72;
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
    if (p.active || p.flash > 0.12) {
      ctx.strokeStyle = rgb(col, p.active ? 0.9 : p.flash * 0.6);
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(x, y, r * (p.active ? 2.45 : 2 + 3 * (1 - p.flash)), 0, PI * 2);
      ctx.stroke();
    }
  }
  function drawLinks(focus) {
    ctx.lineCap = 'round';
    for (const [a, b] of edges) {
      const p = a.screen,
        q = b.screen;
      if (!p || !q) continue;
      const strong = p.isChain && q.isChain,
        highlight = p.active || q.active;
      const fade = focus && !highlight;
      const color = highlight ? colors.focus : strong ? colors.chain : colors.other;
      const alpha =
        (highlight ? 0.97 : strong ? 0.95 : 0.28) * min(p.opacity, q.opacity) * (fade ? 0.27 : 1);
      ctx.strokeStyle = rgb(color, alpha);
      ctx.lineWidth = (highlight ? 1.8 : strong ? 2.3 : 0.68) * clamp(baseScale, 0.72, 1.8);
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(q.x, q.y);
      ctx.stroke();
      if (!fade && (strong || highlight || q.flash > 0.5)) {
        const u =
          strong || highlight ? (time * 0.93 + a.b.daa_score * 0.13) % 1 : clamp(b.age * 2, 0, 1);
        const x = p.x + (q.x - p.x) * u,
          y = p.y + (q.y - p.y) * u;
        halo({ x, y }, strong ? 15 : 7, color, alpha * 0.85);
        ctx.fillStyle = rgb([215, 255, 222], alpha);
        ctx.beginPath();
        ctx.arc(x, y, strong ? 1.9 : 1.12, 0, PI * 2);
        ctx.fill();
      }
    }
  }
  function draw(nowMs) {
    const dt = previous ? min(0.085, (nowMs - previous) * 0.001) : 0.016;
    previous = nowMs;
    if (!freeze && motion) time += dt;
    ctx.clearRect(0, 0, width, height);
    camera();
    backdrop();
    const focus = selected || hover;
    if (tracking) approach = min(1, approach + dt * 1.65);
    const k = 1 - (1 - approach) ** 3;
    const anchor = tracking ? project(...tracking.node.pos) : null;
    const enlarge = tracking ? 1 + k * max(0, (phone ? 1.52 : 2.08) / zoom - 1) : 1;
    const radius =
      clamp(8.7 * Math.sqrt(80 / max(1, rows.length)), 5, 12) *
      max(0.51, min(width / 1150, height / 440)) *
      zoom;
    projected = [];
    for (const n of nodes.values()) {
      if (!freeze) n.age += dt;
      if (!motion) n.age = 4;
      if (n.age < 0) {
        n.screen = null;
        continue;
      }
      const mix = freeze ? 0 : motion ? 1 - Math.exp(-dt * 2.7) : 1;
      for (let i = 0; i < 3; i++) n.pos[i] += (n.target[i] - n.pos[i]) * mix;
      const appear = motion ? clamp(n.age / 0.44, 0, 1) : 1,
        drift = (1 - appear) ** 3;
      const p = project(n.pos[0] + drift * 49, n.pos[1] - drift * 28, n.pos[2] + drift * 70);
      if (anchor) {
        p.x =
          (p.x - anchor.x) * enlarge +
          anchor.x * (1 - k) +
          width * k * (phone ? 0.5 : tracking.left ? 0.67 : 0.33);
        p.y = (p.y - anchor.y) * enlarge + anchor.y * (1 - k) + height * k * (phone ? 0.275 : 0.5);
      }
      p.id = n.b.hash;
      p.active = p.id === focus;
      p.isChain = n.b.is_chain_block;
      p.flash = n.fresh ? clamp(1 - n.age / 1.26, 0, 1) : 0;
      p.col = p.active
        ? colors.focus
        : p.flash > 0.32
          ? colors.new
          : p.isChain
            ? colors.chain
            : colors.other;
      p.r =
        radius * enlarge * p.k * (p.isChain ? 1.31 : 0.87) * (p.active ? 1.42 : 1) * (1 - drift * 0.81);
      p.opacity = (1 - drift) * clamp(0.95 + p.z / 1170, 0.52, 1);
      if (tracking && !tracking.near.has(p.id)) p.opacity *= 1 - k * 0.84;
      n.screen = p;
      projected.push(p);
    }
    drawLinks(focus);
    projected.sort((a, b) => a.z - b.z);
    let shaded = false;
    if (glBlocks) {
      try {
        shaded = glBlocks(projected, width, height, ratio, az, el, -0.229, time);
      } catch (error) {
        console.warn(error);
        glBlocks = null;
        $('.webglBlocks')?.remove();
      }
    }
    for (const p of projected) {
      if (p.x < -90 || p.x > width + 90 || p.y < -90 || p.y > height + 90) continue;
      if (!shaded) {
        cube(p);
        continue;
      }
      halo(
        p,
        p.r * (p.isChain ? 5.8 : 4.7),
        p.col,
        p.opacity * (p.active ? 0.97 : p.isChain ? 0.77 : 0.43),
      );
      if (p.flash > 0.1 || p.active) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r * (p.active ? 2.45 : 2 + 3 * (1 - p.flash)), 0, PI * 2);
        ctx.lineWidth = p.active ? 1.4 : 1;
        ctx.strokeStyle = rgb(p.col, p.active ? 0.88 : p.flash * 0.63);
        ctx.stroke();
      }
    }
    canvas.dataset.renderer = shaded ? 'webgl2' : 'canvas';
    if (tracking && approach < 1) dirty = true;
    if (hoverXY && !selected && !held) showHover(...hoverXY);
  }
  let dirty = true,
    raf;
  function paint(ts) {
    if (document.hidden || isFlat) return (raf = null);
    if (!previous || ts - previous >= (phone ? 31 : 20) || dirty) {
      if ((!freeze && motion) || dirty) {
        dirty = false;
        draw(ts);
      }
    }
    if ((!freeze && motion) || dirty) raf = requestAnimationFrame(paint);
    else raf = null;
  }
  function wake() {
    dirty = true;
    if (!raf && !document.hidden && !isFlat) raf = requestAnimationFrame(paint);
  }
  const observer = new MutationObserver(wake);
  observer.observe($('#tip'), { childList: true });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      previous = 0;
      raf = null;
      wake();
    } else cancelAnimationFrame(raf);
  });
  function hit(x, y) {
    let id,
      closest = Infinity;
    for (const p of projected) {
      const d = Math.hypot(x - p.x, y - p.y);
      if (d < max(phone ? 13 : 9, p.r * 1.8) && d < closest) {
        id = p.id;
        closest = d;
      }
    }
    return id;
  }
  function clearHover() {
    hover = null;
    hoverXY = null;
    $('#hoverInfo').hidden = true;
    canvas.style.cursor = '';
    wake();
  }
  function showHover(x, y) {
    const id = hit(x, y),
      tip = $('#hoverInfo');
    if (hover !== id) wake();
    hover = id;
    if (!id) {
      tip.hidden = true;
      canvas.style.cursor = '';
      return;
    }
    canvas.style.cursor = 'pointer';
    showTip(nodes.get(id).b, x, y);
  }
  function showTip(b, x, y) {
    const tip = $('#hoverInfo'),
      width = tip.parentElement.clientWidth;
    tip.innerHTML =
      '<b>DAA ' + fmt(b.daa_score) + '</b>' + abbr(b.hash) + ' · ' + fmt(b.tx_count) + ' tx';
    tip.hidden = false;
    tip.style.left = clamp(x + 14, 6, width - tip.offsetWidth - 6) + 'px';
    tip.style.top = max(6, y - tip.offsetHeight - 12) + 'px';
  }
  function local(e) {
    const rect = canvas.getBoundingClientRect();
    return [e.clientX - rect.left, e.clientY - rect.top];
  }
  function magnify(k, x = width / 2, y = height / 2) {
    const value = clamp(zoom * k, 0.48, 5),
      r = value / zoom;
    offX = offX * r + (x - width * 0.48) * (1 - r);
    offY = offY * r + (y - height * 0.5) * (1 - r);
    zoom = value;
    wake();
  }
  $('#plus').onclick = () => (isFlat ? flat : { magnify }).magnify(1.24);
  $('#minus').onclick = () => (isFlat ? flat : { magnify }).magnify(1 / 1.24);
  $('#reset').onclick = reset;
  $('#mode').onclick = (e) => {
    panning = !panning;
    const btn = e.currentTarget;
    btn.setAttribute('aria-pressed', String(panning));
    btn.title = panning ? 'Switch to rotate' : 'Switch to pan';
    btn.setAttribute('aria-label', btn.title);
  };
  canvas.onwheel = (e) => {
    e.preventDefault();
    magnify(Math.exp(-clamp(e.deltaY, -150, 150) * 0.0019), ...local(e));
  };
  canvas.oncontextmenu = (e) => e.preventDefault();
  canvas.onpointerdown = (e) => {
    const [x, y] = local(e);
    canvas.setPointerCapture(e.pointerId);
    fingers.set(e.pointerId, [x, y]);
    held = {
      x,
      y,
      ox: offX,
      oy: offY,
      az,
      el,
      pan: panning || e.shiftKey || e.button !== 0,
      hit: hit(x, y),
      moved: false,
    };
    if (fingers.size > 1) {
      held.moved = true;
      pinch = null;
    }
    clearHover();
  };
  canvas.onpointermove = (e) => {
    const [x, y] = local(e);
    if (!held) {
      if (e.pointerType === 'mouse' && !selected) {
        hoverXY = [x, y];
        showHover(x, y);
      }
      return;
    }
    if (!fingers.has(e.pointerId)) return;
    fingers.set(e.pointerId, [x, y]);
    if (fingers.size > 1) {
      const [a, b] = fingers.values(),
        d = max(1, Math.hypot(a[0] - b[0], a[1] - b[1]));
      const mx = (a[0] + b[0]) / 2,
        my = (a[1] + b[1]) / 2;
      if (pinch) {
        magnify(d / pinch.d, mx, my);
        offX += mx - pinch.mx;
        offY += my - pinch.my;
      }
      pinch = { d, mx, my };
      return;
    }
    if (pinch) return;
    const dx = x - held.x,
      dy = y - held.y;
    if (Math.hypot(dx, dy) > 4) held.moved = true;
    if (held.pan) {
      offX = held.ox + dx;
      offY = held.oy + dy;
    } else {
      az = held.az + dx * 0.007;
      el = clamp(held.el + dy * 0.007, -1.47, 1.47);
    }
    wake();
  };
  function release(e) {
    if (!fingers.has(e.pointerId)) return;
    fingers.delete(e.pointerId);
    if (e.type === 'pointerup' && held && !held.moved) {
      if (held.hit) inspect(held.hit);
      else closeInfo();
    }
    if (!fingers.size) {
      held = null;
      pinch = null;
    }
    wake();
  }
  canvas.onpointerup = canvas.onpointercancel = canvas.onlostpointercapture = release;
  canvas.onpointerleave = clearHover;
  canvas.onkeydown = (e) => {
    switch (e.key) {
      case 'ArrowLeft':
      case 'ArrowRight':
        if (!rows.length) return;
        if (!freeze) pause(true);
        keyboardIndex = clamp(
          (keyboardIndex < 0 ? rows.length - 1 : keyboardIndex) + (e.key === 'ArrowRight' ? 1 : -1),
          0,
          rows.length - 1,
        );
        hover = rows[keyboardIndex].hash;
        hoverXY = null;
        canvas.setAttribute(
          'aria-label',
          'DAA ' + rows[keyboardIndex].daa_score + '. Enter to inspect.',
        );
        break;
      case 'Enter':
        if (hover) inspect(hover);
        break;
      case ' ':
        pause(!freeze);
        break;
      case '=':
      case '+':
        magnify(1.2);
        break;
      case '-':
        magnify(0.84);
        break;
      case 'Home':
        reset();
        break;
      default:
        return;
    }
    e.preventDefault();
    wake();
  };
  function immersive(open) {
    host.classList.toggle('immersive', open);
    const btn = $('#expandGraph');
    btn.title = open ? 'Exit full screen' : 'Full screen';
    btn.setAttribute('aria-label', btn.title);
    btn
      .querySelector('path')
      .setAttribute('d', open ? 'M5 5l14 14m-14 0L19 5' : 'M9 4H4v5m11-5h5v5M4 15v5h5m6 0h5v-5');
    if (open) canvas.focus({ preventScroll: true });
    else btn.focus({ preventScroll: true });
    resize();
    wake();
  }
  $('#expandGraph').onclick = () => immersive(!host.classList.contains('immersive'));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Tab' && host.classList.contains('immersive')) {
      const focusable = [...host.querySelectorAll('button,a,canvas,summary')].filter(
        (el) => el.offsetWidth > 0 && el.offsetHeight > 0,
      );
      if (e.shiftKey && document.activeElement === focusable[0]) {
        e.preventDefault();
        focusable.at(-1).focus();
      } else if (!e.shiftKey && document.activeElement === focusable.at(-1)) {
        e.preventDefault();
        focusable[0].focus();
      }
    }
    if (e.key === 'Escape') {
      if (selected) {
        closeInfo();
        wake();
      } else if (host.classList.contains('immersive')) immersive(false);
    }
  });
  new ResizeObserver(wake).observe(canvas);
  $('#freeze').addEventListener('click', wake);
  $('#closeInfo').addEventListener('click', wake);
  reduced.addEventListener('change', wake);
  let last = '3d';
  try {
    last = localStorage.getItem('keryx-dag');
  } catch {}
  if (last === '2d') view(true);
  status();
  restart();
  wake();
})();
