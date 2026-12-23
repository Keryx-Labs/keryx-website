// Orthographic 3D projection. Coastlines from Natural Earth 1:110m land, public domain.
const atlas = (() => {
  const cv = $('#earth'),
    ctx = cv.getContext('2d'),
    box = $('#space'),
    menu = $('#country'),
    pin = $('#pin');
  const { sin, cos, PI, max, min, abs, sqrt } = Math,
    D = PI / 180,
    clamp = (x, a, b) => min(b, max(a, x));
  const vec = (lon, lat) => [cos(lat * D) * sin(lon * D), sin(lat * D), cos(lat * D) * cos(lon * D)];
  const mesh = coast.map((r) => r.map(([x, y]) => vec(x, y))),
    dots = [],
    grid = [];
  // Equal-distance dots on land, sampled by intersecting the coast with each latitude.
  for (let lat = -86; lat < 84; lat += 1.02) {
    const cuts = [];
    for (const ring of coast)
      for (let i = 1; i < ring.length; i++) {
        const [a, b] = ring[i - 1],
          [x, y] = ring[i];
        if (b > lat !== y > lat) cuts.push(a + ((lat - b) * (x - a)) / (y - b));
      }
    cuts.sort((a, b) => a - b);
    const step = 1.02 / cos(lat * D);
    for (let i = 0; i < cuts.length - 1; i += 2)
      for (let x = Math.ceil(cuts[i] / step) * step; x < cuts[i + 1]; x += step) dots.push(vec(x, lat));
  }
  for (let x = -180; x < 180; x += 15)
    grid.push(Array.from({ length: 91 }, (_, i) => vec(x, i * 2 - 90)));
  for (let y = -75; y <= 75; y += 15)
    grid.push(Array.from({ length: 181 }, (_, i) => vec(i * 2 - 180, y)));
  const stars = Array.from({ length: 200 }, () => [Math.random(), Math.random(), Math.random()]);
  let w,
    h,
    r,
    xx,
    yy,
    cc,
    ss,
    cp,
    sp,
    lon = 8,
    lat = 29,
    scale = 1,
    previous = 0,
    mode = 0,
    nodes = [],
    points = [],
    focus = '',
    visible = true,
    frame = 0;
  let stopped = document.documentElement.classList.contains('still'),
    target = null,
    cursor = null;
  const project = ([a, b, c]) => {
    const z = a * ss + c * cc;
    return [xx + r * (a * cc - c * ss), yy - r * (cp * b - sp * z), sp * b + cp * z];
  };
  function line(paths, color, width) {
    ctx.beginPath();
    for (const path of paths) {
      let start = true;
      for (const v of path) {
        const [x, y, z] = project(v);
        if (z < 0) {
          start = true;
          continue;
        }
        if (start) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
        start = false;
      }
    }
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke();
  }
  function orb(x, y, radius, fill, stroke) {
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, PI * 2);
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fill();
    }
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }
  function gradient(x, y, rad, stops) {
    const g = ctx.createRadialGradient(x, y, 0, x, y, rad);
    stops.forEach(([n, color]) => g.addColorStop(n, color));
    return g;
  }
  function draw(t) {
    frame = 0;
    if (!visible || !w || !h || document.hidden) return;
    if (t - previous < 31 && previous) {
      schedule();
      return;
    }
    const dt = min(65, t - previous);
    previous = t;
    if (target) {
      lon += (target.x - lon) * 0.14;
      lat += (target.y - lat) * 0.14;
      scale += (target.s - scale) * 0.14;
      if (abs(lon - target.x) + abs(lat - target.y) + abs(scale - target.s) < 0.025) target = null;
    } else if (!stopped && !cursor) lon += dt * 0.0033;
    cc = cos(lon * D);
    ss = sin(lon * D);
    cp = cos(lat * D);
    sp = sin(lat * D);
    xx = w * 0.5;
    yy = h * 0.474;
    r = min(w * 0.438, h * 0.421) * scale;
    ctx.clearRect(0, 0, w, h);
    for (const [x, y, a] of stars) {
      ctx.fillStyle = 'rgba(166,240,225,' + a * 0.55 + ')';
      ctx.fillRect(x * w, y * h, a + 0.5, a + 0.5);
    }
    orb(
      xx,
      yy,
      r * 1.22,
      gradient(xx, yy, r * 1.22, [
        [0, '#23fc6500'],
        [0.76, '#28fa6304'],
        [0.817, '#31f56e55'],
        [0.85, '#0dcd4b23'],
        [1, '#07b83f00'],
      ]),
    );
    orb(
      xx,
      yy,
      r,
      gradient(xx - r * 0.44, yy - r * 0.6, r * 1.62, [
        [0, '#0d5728'],
        [0.33, '#083b1d'],
        [0.7, '#06210f'],
        [1, '#020a05'],
      ]),
      '#49c073',
    );
    line(grid, '#6ed7932e', 0.7);
    ctx.fillStyle = '#52d87b95';
    const radius = clamp(r * 0.004, 0.65, 2.1);
    ctx.beginPath();
    for (const v of dots) {
      const [x, y, z] = project(v);
      if (z < 0) continue;
      const a = radius * (0.37 + 0.63 * z);
      ctx.moveTo(x + a, y);
      ctx.arc(x, y, a, 0, PI * 2);
    }
    ctx.fill();
    line(mesh, '#6ff6979c', 0.85);
    orb(
      xx,
      yy,
      r,
      gradient(xx, yy, r, [
        [0, '#00da4800'],
        [0.84, '#09c05500'],
        [0.964, '#24ef6425'],
        [1, '#4aff838a'],
      ]),
    );
    points = [];
    ctx.beginPath();
    for (const n of nodes) {
      if ((mode === 1 && !n.connected) || (mode === 2 && n.connected) || (focus && n.country !== focus))
        continue;
      const [x, y, z] = project(n.v);
      if (z <= 0) continue;
      points.push({ x, y, n });
      if (!n.connected) {
        ctx.moveTo(x + 2.3, y);
        ctx.arc(x, y, 2.3, 0, PI * 2);
      }
    }
    // A dark ring keeps these apart from the land dots.
    ctx.strokeStyle = '#03140a';
    ctx.lineWidth = 2.4;
    ctx.stroke();
    ctx.fillStyle = '#52cf62';
    ctx.fill();
    for (const { x, y, n } of points) {
      if (!n.connected) continue;
      const pulse = (t * 0.00058 + n.v[0] + 1) % 1;
      orb(
        x,
        y,
        14,
        gradient(x, y, 14, [
          [0, '#6dff9fc7'],
          [0.32, '#11ff4aa0'],
          [1, '#28ff5b00'],
        ]),
      );
      orb(x, y, 2.5, '#c8ffd7', '#1cff54');
      orb(x, y, 3 + pulse * 10, null, 'rgba(108,255,134,' + (0.82 - pulse * 0.8) + ')');
    }
    if (cursor) inspect(cursor);
    if (!stopped || target) schedule();
  }
  function schedule() {
    if (!frame && visible && !document.hidden) frame = requestAnimationFrame(draw);
  }
  function resize() {
    w = box.clientWidth;
    h = box.clientHeight;
    const d = min(devicePixelRatio || 1, 2);
    cv.width = Math.round(w * d);
    cv.height = Math.round(h * d);
    ctx.setTransform(d, 0, 0, d, 0, 0);
    schedule();
  }
  function inspect({ x, y }) {
    let best = 16,
      item;
    for (const p of points) {
      const d = Math.hypot(p.x - x, p.y - y);
      if (d < best) {
        best = d;
        item = p;
      }
    }
    pin.hidden = !item;
    if (!item) return;
    pin.textContent = item.n.country + ' · ' + (item.n.connected ? 'Connected' : 'Known');
    pin.style.left = clamp(item.x - pin.offsetWidth / 2, 4, w - pin.offsetWidth - 4) + 'px';
    pin.style.top = max(4, item.y - 47) + 'px';
  }
  function play(value) {
    stopped = !value;
    const btn = $('#spin');
    btn.setAttribute('aria-label', value ? 'Pause rotation' : 'Start rotation');
    btn.textContent = value ? 'Ⅱ' : '▶';
    if (value) {
      cursor = null;
      pin.hidden = true;
      target = null;
    }
    schedule();
  }
  function summary() {
    const matching = nodes.filter((n) => !focus || n.country === focus),
      on = matching.filter((n) => n.connected).length;
    $('#geoCounts').innerHTML =
      '<div><b>' +
      fmt(on) +
      '</b><span>Connected</span></div><div><b>' +
      fmt(matching.length - on) +
      '</b><span>Known</span></div>';
    $('#region').textContent = focus
      ? focus + ' · ' + fmt(matching.length) + ' mapped nodes'
      : new Set(nodes.map((n) => n.country)).size + ' countries · approximate locations';
    schedule();
  }
  function update(data) {
    nodes = data
      .filter((n) => Number.isFinite(n.lon) && Number.isFinite(n.lat))
      .map((n) => ({
        country: n.country || 'Unknown',
        connected: n.connected,
        v: vec(n.lon, n.lat),
        x: n.lon,
        y: n.lat,
      }));
    const countries = [...new Set(nodes.map((n) => n.country))].sort();
    if (!countries.includes(focus)) focus = '';
    if (document.activeElement !== menu) {
      menu.replaceChildren(new Option('All countries', ''), ...countries.map((c) => new Option(c, c)));
      menu.value = focus;
    }
    summary();
  }
  function center(x, y, s) {
    cursor = null;
    pin.hidden = true;
    const angle = x + 360 * Math.round((lon - x) / 360);
    if (document.documentElement.classList.contains('still')) {
      lon = angle;
      lat = y;
      scale = s;
      target = null;
    } else target = { x: angle, y, s };
    schedule();
  }
  menu.onchange = () => {
    focus = menu.value;
    summary();
    play(false);
    const list = nodes.filter((n) => n.country === focus);
    if (!list.length) {
      center(8, 29, 1);
      return;
    }
    const x = list.reduce((s, n) => s + n.v[0], 0),
      z = list.reduce((s, n) => s + n.v[2], 0);
    center(Math.atan2(x, z) / D, list.reduce((s, n) => s + n.y, 0) / list.length, 1.55);
  };
  $$('#filter button').forEach(
    (btn, i) =>
      (btn.onclick = () => {
        mode = i;
        for (const b of btn.parentElement.children) b.setAttribute('aria-pressed', String(b === btn));
        cursor = null;
        pin.hidden = true;
        schedule();
      }),
  );
  $('#spin').onclick = () => play(stopped);
  function zoom(k) {
    scale = clamp(scale * k, 0.75, 4);
    target = null;
    schedule();
  }
  $('#less').onclick = () => zoom(0.83);
  $('#more').onclick = () => zoom(1.2);
  $('#homeView').onclick = () => {
    menu.value = '';
    menu.onchange();
    $('#filter button').click();
  };
  function expand(value) {
    box.classList.toggle('maximized', value);
    document.body.classList.toggle('expandedEarth', value);
    $('#wide').setAttribute('aria-label', value ? 'Exit expanded globe' : 'Expand globe');
    $('#wide').textContent = value ? '×' : '⛶';
    resize();
  }
  $('#wide').onclick = () => expand(!box.classList.contains('maximized'));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && box.classList.contains('maximized')) expand(false);
  });
  cv.onkeydown = (e) => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', '+', '=', '-', ' '].includes(e.key)) return;
    e.preventDefault();
    if (e.key === ' ') return play(stopped);
    play(false);
    target = null;
    if (e.key.startsWith('Arrow')) {
      lon += e.key === 'ArrowRight' ? 8 : e.key === 'ArrowLeft' ? -8 : 0;
      lat = clamp(lat + (e.key === 'ArrowUp' ? 8 : e.key === 'ArrowDown' ? -8 : 0), -89, 89);
    } else zoom(e.key === '-' ? 0.83 : 1.2);
  };
  const fingers = new Map(),
    dist = () => {
      const [a, b] = [...fingers.values()];
      return Math.hypot(a.x - b.x, a.y - b.y);
    };
  const pos = (e) => ({ x: e.offsetX, y: e.offsetY });
  cv.onpointerdown = (e) => {
    fingers.set(e.pointerId, pos(e));
    cv.setPointerCapture(e.pointerId);
    play(false);
    target = null;
    cursor = pos(e);
  };
  cv.onpointermove = (e) => {
    const a = fingers.get(e.pointerId),
      b = pos(e);
    if (a) {
      cursor = null;
      pin.hidden = true;
      if (fingers.size === 2) {
        const old = dist();
        fingers.set(e.pointerId, b);
        if (old > 0) zoom(dist() / old);
      } else {
        lon -= ((b.x - a.x) * 63) / r;
        lat = clamp(lat + ((b.y - a.y) * 63) / r, -89, 89);
        fingers.set(e.pointerId, b);
      }
    } else cursor = b;
    schedule();
  };
  cv.onpointerup = cv.onpointercancel = (e) => {
    fingers.delete(e.pointerId);
    schedule();
  };
  cv.onpointerleave = (e) => {
    if (e.pointerType === 'mouse') {
      cursor = null;
      pin.hidden = true;
    }
  };
  cv.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      zoom(Math.exp(-e.deltaY * 0.0012));
    },
    { passive: false },
  );
  new ResizeObserver(resize).observe(box);
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    schedule();
  }).observe(box);
  document.addEventListener('visibilitychange', schedule);
  document.addEventListener('keryx-motion', (e) => play(!e.detail));
  resize();
  play(!stopped);
  return { update };
})();
