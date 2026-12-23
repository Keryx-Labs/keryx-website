'use strict';
/* Flat view of the DAG: time runs to the right, the selected chain holds the centre line. */
function flatDag(canvas, { onSelect, onHover }) {
  const ctx = canvas.getContext('2d');
  const size = 7,
    laneHeight = 38,
    pxPerSecond = 160,
    // Miner clocks drift: a block sits at most this long after its newest parent.
    maxAhead = 1000,
    minGap = 8,
    laneGap = 16,
    history = 3000,
    // Blocks are shown at a fixed delay, longer than a poll, so each one is known before its turn.
    playbackDelay = 3000,
    maxWait = 6000,
    edgeDraw = 450,
    edgeGlow = 1600;
  let blocks = [],
    known = new Map(),
    origin = 0,
    lag = null,
    loaded = false,
    offsetX = 100,
    offsetY = 0,
    zoom = 1,
    width = 0,
    height = 0,
    selected = null,
    hovered = null,
    paused = false,
    running = false,
    frame = 0,
    last = 0,
    held = null,
    pinch = null;
  const fingers = new Map();
  const { min, max, abs, ceil, hypot, PI } = Math;

  // Lanes are visited away from the centre: 1, -1, 2, -2…
  function freeLane(x, self) {
    const taken = new Set();
    for (const o of blocks) if (o !== self && o.placed && abs(o.x - x) < laneGap) taken.add(o.lane);
    for (let i = 1; ; i++) {
      const lane = i % 2 ? ceil(i / 2) : -ceil(i / 2);
      if (!taken.has(lane)) return lane;
    }
  }
  // A block keeps its own clock, held within reach of its parents, or of its first child.
  function assignTimes(added) {
    added.sort(
      (a, b) =>
        a.b.blue_score - b.b.blue_score ||
        a.b.daa_score - b.b.daa_score ||
        a.b.hash.localeCompare(b.b.hash),
    );
    const orphans = [];
    for (const n of added) {
      let newest = -Infinity;
      for (const h of n.b.parents) {
        const p = known.get(h);
        if (p && p.time > 0) newest = max(newest, p.time);
      }
      if (newest === -Infinity) {
        n.time = n.b.timestamp_ms;
        orphans.push(n);
      } else n.time = min(max(n.b.timestamp_ms, newest), newest + maxAhead);
    }
    const firstChild = new Map();
    for (const n of added)
      for (const h of n.b.parents) firstChild.set(h, min(firstChild.get(h) ?? Infinity, n.time));
    for (const n of orphans) {
      const child = firstChild.get(n.b.hash);
      n.time = child === undefined ? max(n.time, origin) : min(max(n.time, child - maxAhead), child);
    }
  }
  // Placed once: later updates never move a block sideways.
  function place(added) {
    added.sort((a, b) => a.time - b.time || a.b.hash.localeCompare(b.b.hash));
    for (const n of added) {
      let x = ((n.time - origin) / 1000) * pxPerSecond;
      for (const h of n.b.parents) {
        const p = known.get(h);
        if (p?.placed) x = max(x, p.x + minGap);
      }
      n.x = x;
      n.lane = n.b.is_chain_block ? 0 : freeLane(x, n);
      n.y = n.lane * laneHeight;
      n.placed = true;
    }
  }
  function ingest(batch) {
    const now = performance.now(),
      added = [],
      moved = [];
    for (const b of batch) {
      const n = known.get(b.hash);
      if (n) {
        if (n.b.is_chain_block !== b.is_chain_block) moved.push(n);
        n.b = b;
      } else {
        const fresh = { b, x: 0, y: 0, lane: 0, time: 0, placed: false, addedAt: now };
        fresh.revealAt = loaded ? Infinity : now - edgeGlow;
        known.set(b.hash, fresh);
        added.push(fresh);
      }
    }
    if (known.size > history)
      for (const n of [...known.values()]
        .sort((a, b) => a.b.daa_score - b.b.daa_score)
        .slice(0, known.size - history))
        known.delete(n.b.hash);
    blocks = [...known.values()];
    assignTimes(added);
    if (!origin && added.length) origin = min(...added.map((n) => n.time));
    if (added.length) {
      const behind = Date.now() - max(...added.map((n) => n.time));
      lag = lag === null ? behind : lag + (behind - lag) * 0.2;
    }
    place(added);
    for (const n of moved) n.lane = n.b.is_chain_block ? 0 : freeLane(n.x, n);
    if (batch.length) loaded = true;
    if (paused) wake();
  }

  const curve = (p, q) => max(20, abs(q.x - p.x) * 0.5);
  // The first part `t` of a parent-to-child curve; returns where it ends.
  function growing(p, q, t) {
    const c = curve(p, q),
      mix = (a, b) => a + (b - a) * t;
    const x1 = mix(p.x, p.x + c),
      mx = mix(p.x + c, q.x - c),
      my = mix(p.y, q.y),
      x3 = mix(q.x - c, q.x);
    const ax = mix(x1, mx),
      ay = mix(p.y, my),
      bx = mix(mx, x3),
      by = mix(my, q.y);
    const hx = mix(ax, bx),
      hy = mix(ay, by);
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
    ctx.bezierCurveTo(x1, p.y, ax, ay, hx, hy);
    ctx.stroke();
    return [hx, hy];
  }
  function links(now, left, right) {
    const plain = new Path2D(),
      chain = new Path2D(),
      lit = new Path2D(),
      fresh = [];
    for (const q of blocks) {
      const age = now - q.revealAt;
      if (!(age >= 0)) continue;
      for (const h of q.b.parents) {
        const p = known.get(h);
        if (!p || p.opacity < 0.05 || max(p.x, q.x) < left || min(p.x, q.x) > right) continue;
        if (age < edgeGlow) fresh.push([p, q, age]);
        if (age < edgeDraw) continue;
        const focus = [selected, hovered].some((s) => s && (s === q.b.hash || s === h));
        const path = focus ? lit : q.b.is_chain_block && p.b.is_chain_block ? chain : plain;
        const c = curve(p, q);
        path.moveTo(p.x, p.y);
        path.bezierCurveTo(p.x + c, p.y, q.x - c, q.y, q.x, q.y);
      }
    }
    // Dense bundles of links brighten where they overlap.
    ctx.globalCompositeOperation = 'lighter';
    ctx.strokeStyle = 'rgba(120,255,160,.26)';
    ctx.lineWidth = 0.9;
    ctx.stroke(plain);
    ctx.strokeStyle = 'rgba(48,255,103,.85)';
    ctx.lineWidth = 1.6;
    ctx.stroke(chain);
    ctx.lineWidth = 1.4;
    for (const [p, q, age] of fresh) {
      const t = min(1, age / edgeDraw),
        glow = t < 1 ? 0.9 : 0.9 * (1 - (age - edgeDraw) / (edgeGlow - edgeDraw));
      ctx.strokeStyle = 'rgba(160,255,190,' + max(0, glow) + ')';
      const [x, y] = growing(p, q, 1 - (1 - t) ** 3);
      if (t < 1) {
        ctx.fillStyle = 'rgba(220,255,230,.95)';
        ctx.beginPath();
        ctx.arc(x, y, 2.2, 0, PI * 2);
        ctx.fill();
      }
    }
    ctx.globalCompositeOperation = 'source-over';
    ctx.strokeStyle = 'rgba(210,255,222,.95)';
    ctx.lineWidth = 1.8;
    ctx.stroke(lit);
  }
  function square(n) {
    const s = size * n.scale,
      half = s / 2,
      { x, y } = n;
    ctx.globalAlpha = n.opacity;
    if (n.glow > 0.02) {
      const g = half + 6 * n.glow;
      ctx.fillStyle = 'rgba(48,255,103,' + 0.35 * n.glow + ')';
      ctx.fillRect(x - g, y - g, g * 2, g * 2);
    }
    ctx.fillStyle = n.b.hash === hovered ? '#eaffef' : n.b.is_chain_block ? '#30ff67' : '#5fb87c';
    ctx.fillRect(x - half, y - half, s, s);
    if (n.b.hash === selected) {
      ctx.strokeStyle = '#eaffef';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(x - half - 4, y - half - 4, s + 8, s + 8);
    }
    ctx.globalAlpha = 1;
  }
  function paint(now) {
    frame = 0;
    if (!running || document.hidden) return;
    const dt = min(100, now - last);
    last = now;
    const playhead = lag === null ? null : Date.now() - lag - playbackDelay;
    let edge = 0;
    for (const n of blocks) {
      if (
        n.revealAt === Infinity &&
        ((playhead !== null && n.time <= playhead) || now - n.addedAt > maxWait)
      )
        n.revealAt = now;
      n.y += (n.lane * laneHeight - n.y) * (1 - 0.001 ** (dt / 1000));
      // A block pops in once its links have reached it.
      const age = now - n.revealAt - edgeDraw * 0.7;
      n.opacity = age >= 0 ? min(1, age / 200) : 0;
      n.scale = 0.5 + n.opacity * 0.5;
      n.glow = age >= 0 && age < 1500 ? 1 - age / 1500 : 0;
      edge = max(edge, n.x);
    }
    if (!paused && !held && playhead !== null && origin) {
      // Follows the playhead, without running away from the last block when updates stop.
      const at = min(((playhead - origin) / 1000) * pxPerSecond, edge + 60);
      offsetX += (width - at * zoom - 140 - offsetX) * (1 - 0.02 ** (dt / 1000));
    }
    ctx.clearRect(0, 0, width, height);
    ctx.save();
    ctx.translate(offsetX, offsetY + height / 2);
    ctx.scale(zoom, zoom);
    const left = -offsetX / zoom - size * 2,
      right = (width - offsetX) / zoom + size * 2;
    links(now, left, right);
    for (const n of blocks) if (n.opacity > 0.05 && n.x > left && n.x < right) square(n);
    ctx.restore();
    // Paused, the picture still settles, then rests until something changes.
    if (!paused || now - wokenAt < 2200) frame = requestAnimationFrame(paint);
  }
  let wokenAt = 0;
  function wake() {
    wokenAt = performance.now();
    if (!frame && running) {
      last = wokenAt;
      frame = requestAnimationFrame(paint);
    }
  }
  function fit() {
    const w = canvas.clientWidth,
      h = canvas.clientHeight;
    if (!w || !h) return;
    if (!width) offsetX = w - 200;
    width = w;
    height = h;
    const ratio = min(devicePixelRatio || 1, 2);
    canvas.width = Math.round(w * ratio);
    canvas.height = Math.round(h * ratio);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    wake();
  }
  new ResizeObserver(fit).observe(canvas);
  document.addEventListener('visibilitychange', wake);

  function hit(x, y) {
    const wx = (x - offsetX) / zoom,
      wy = (y - offsetY - height / 2) / zoom;
    let best = null,
      near = max(9, 13 / zoom);
    for (const n of blocks) {
      const d = n.opacity > 0.05 ? hypot(wx - n.x, wy - n.y) : Infinity;
      if (d < near) {
        near = d;
        best = n;
      }
    }
    return best;
  }
  function magnify(k, x = width / 2, y = height / 2) {
    const next = max(0.25, min(3, zoom * k)),
      r = next / zoom;
    offsetX = x - (x - offsetX) * r;
    offsetY = y - height / 2 - (y - height / 2 - offsetY) * r;
    zoom = next;
    wake();
  }
  const local = (e) => {
    const box = canvas.getBoundingClientRect();
    return [e.clientX - box.left, e.clientY - box.top];
  };
  function hover(n, x, y) {
    hovered = n?.b.hash ?? null;
    canvas.style.cursor = n ? 'pointer' : '';
    onHover(n?.b ?? null, x, y);
    wake();
  }
  canvas.onwheel = (e) => {
    e.preventDefault();
    magnify(Math.exp(-max(-150, min(150, e.deltaY)) * 0.0012), ...local(e));
  };
  canvas.onpointerdown = (e) => {
    const [x, y] = local(e);
    canvas.setPointerCapture(e.pointerId);
    fingers.set(e.pointerId, [x, y]);
    held = { x, y, ox: offsetX, oy: offsetY, hit: hit(x, y), moved: fingers.size > 1 };
    pinch = null;
    hover(null);
  };
  canvas.onpointermove = (e) => {
    const [x, y] = local(e);
    if (!held) {
      if (e.pointerType === 'mouse') hover(hit(x, y), x, y);
      return;
    }
    if (!fingers.has(e.pointerId)) return;
    fingers.set(e.pointerId, [x, y]);
    if (fingers.size > 1) {
      const [a, b] = fingers.values(),
        d = max(1, hypot(a[0] - b[0], a[1] - b[1]));
      if (pinch) magnify(d / pinch, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
      pinch = d;
      return;
    }
    if (pinch) return;
    if (hypot(x - held.x, y - held.y) > 4) held.moved = true;
    offsetX = held.ox + x - held.x;
    offsetY = held.oy + y - held.y;
    wake();
  };
  canvas.onpointerup =
    canvas.onpointercancel =
    canvas.onlostpointercapture =
      (e) => {
        if (!fingers.delete(e.pointerId)) return;
        if (e.type === 'pointerup' && held && !held.moved) onSelect(held.hit?.b ?? null);
        if (!fingers.size) held = pinch = null;
        wake();
      };
  canvas.onpointerleave = () => hover(null);
  canvas.onkeydown = (e) => {
    const step = { ArrowLeft: [80, 0], ArrowRight: [-80, 0], ArrowUp: [0, 60], ArrowDown: [0, -60] }[
      e.key
    ];
    if (step) {
      offsetX += step[0];
      offsetY += step[1];
      wake();
    } else if (e.key === '+' || e.key === '=') magnify(1.2);
    else if (e.key === '-') magnify(1 / 1.2);
    else return;
    e.preventDefault();
  };
  return {
    ingest,
    magnify,
    reset() {
      zoom = 1;
      offsetY = 0;
      wake();
    },
    pause(value) {
      paused = value;
      wake();
    },
    select(id) {
      selected = id;
      wake();
    },
    show(value) {
      running = value;
      if (value) fit();
      else {
        cancelAnimationFrame(frame);
        frame = 0;
      }
    },
  };
}
