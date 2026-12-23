/* Each illustration is projected from 3D coordinates into the page header. */
(() => {
  'use strict';
  let canvas = $('.object');
  const button = $('.stopArt');
  let gpu = false;
  try {
    gpu = window.KeryxOptics?.exhibit(canvas, page, button);
  } catch (error) {
    console.warn(error);
    const alt = canvas.cloneNode(false);
    canvas.replaceWith(alt);
    canvas = alt;
  }
  if (!gpu) {
    const ctx = canvas.getContext('2d');
    const { sin, cos, abs, min, max, PI, hypot } = Math,
      T = 2 * PI;
    const mint = '#51ff82',
      blue = '#3f9a5e',
      white = '#e0ffe9';
    let w,
      h,
      time = 0,
      previous = 0,
      frame = 0,
      visible = true,
      tiltX = 0,
      tiltY = 0,
      wantX = 0,
      wantY = 0;
    let s = 1,
      ox = 0,
      oy = 0,
      az = 0,
      el = 0,
      roll = 0,
      series = [],
      blockSeed = 0,
      impulse = 0;
    let paused = document.documentElement.classList.contains('still');
    function color(hex, alpha) {
      return (
        hex +
        Math.round(max(0, min(1, alpha)) * 255)
          .toString(16)
          .padStart(2, '0')
      );
    }
    function camera(yaw, pitch, bank = 0) {
      az = yaw + tiltX;
      el = pitch + tiltY;
      roll = bank;
    }
    function proj(x, y, z) {
      const a = x * cos(az) + z * sin(az),
        b = z * cos(az) - x * sin(az);
      const c = y * cos(el) - b * sin(el),
        d = y * sin(el) + b * cos(el),
        k = 650 / (650 - d);
      return [
        ox + (a * cos(roll) - c * sin(roll)) * s * k,
        oy + (a * sin(roll) + c * cos(roll)) * s * k,
        d,
      ];
    }
    function path(list, c, l = 1, fill = null) {
      if (!list.length) return;
      ctx.beginPath();
      for (const p of list) ctx.lineTo(p[0], p[1]);
      if (fill) {
        ctx.closePath();
        ctx.fillStyle = fill;
        ctx.fill();
      }
      if (c) {
        ctx.strokeStyle = c;
        ctx.lineWidth = l;
        ctx.stroke();
      }
    }
    function dot(p, r, c, glow = 0) {
      if (glow) {
        const g = ctx.createRadialGradient(...p.slice(0, 2), 0, ...p.slice(0, 2), glow);
        g.addColorStop(0, color(c, 0.7));
        g.addColorStop(0.33, color(c, 0.18));
        g.addColorStop(1, color(c, 0));
        ctx.fillStyle = g;
        ctx.fillRect(p[0] - glow, p[1] - glow, glow * 2, glow * 2);
      }
      ctx.fillStyle = c;
      ctx.beginPath();
      ctx.arc(p[0], p[1], max(0.2, r), 0, T);
      ctx.fill();
    }
    function gradient(a, b, stops) {
      const g = ctx.createLinearGradient(a[0], a[1], b[0], b[1]);
      stops.forEach((v, i) => g.addColorStop(i / (stops.length - 1), v));
      return g;
    }
    function trail(a, b, c, t) {
      path([a, b], color(c, 0.39), 0.8);
      const k = t - Math.floor(t);
      dot([a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k], 1.5, c, 9);
    }
    function orbit(r, yaw, angle, phase, c = mint) {
      const get = (u) => {
        const x = r * cos(u),
          y = r * sin(u) * cos(angle);
        return [ox + s * (x * cos(yaw) - y * sin(yaw)), oy + s * (x * sin(yaw) + y * cos(yaw))];
      };
      path(
        Array.from({ length: 111 }, (_, i) => get((i / 110) * T)),
        color(c, 0.24),
        0.75,
      );
      dot(get(phase + time * 0.72), 1.7, c, 11);
    }
    function cube(x, y, z, r, col = mint, tall = r) {
      const p = [
        [-1, -1, -1],
        [1, -1, -1],
        [1, 1, -1],
        [-1, 1, -1],
        [-1, -1, 1],
        [1, -1, 1],
        [1, 1, 1],
        [-1, 1, 1],
      ].map(([a, b, c]) => proj(x + r * a, y + tall * b, z + r * c));
      const faces = [
        [0, 1, 2, 3],
        [7, 6, 5, 4],
        [4, 5, 1, 0],
        [3, 2, 6, 7],
        [0, 3, 7, 4],
        [5, 6, 2, 1],
      ];
      const center = proj(x, y, z);
      dot(center, 1, col, 2.7 * r * s);
      faces.forEach((ids, i) => {
        const f = ids.map((n) => p[n]),
          [a, b, d] = f;
        if ((b[0] - a[0]) * (d[1] - a[1]) > (b[1] - a[1]) * (d[0] - a[0])) return;
        const g = gradient(a, d, [color(col, i === 2 ? 0.8 : 0.48), '#042511ed', color(col, 0.38)]);
        path(f, color(col, 0.96), 1.1, g);
        const midX = (a[0] + d[0]) / 2,
          midY = (a[1] + d[1]) / 2;
        for (let n = 0; n < 3; n++)
          path(
            [...f, a].map((q) => [
              midX + (q[0] - midX) * (0.82 - n * 0.105),
              midY + (q[1] - midY) * (0.82 - n * 0.105),
            ]),
            color(col, n === 0 ? 0.55 : 0.13),
            0.65,
          );
      });
    }
    function chain() {
      const detail = page === 'detail',
        stack = page === 'blocks';
      if (detail || stack) {
        camera(time * 0.33 + 0.66, -0.41, 0.03);
        orbit(137, -0.21, 1.3, 1);
        orbit(128, 0.42, 1.1, 3, blue);
        const count = detail ? 1 : 4;
        for (let i = 0; i < count; i++) {
          const y = detail ? 0 : 45 - i * 32 + 4 * sin(time * 1.72 + i * 0.5) - impulse * 5;
          cube(0, y, 0, detail ? 52 : 54, i === 0 && stack ? blue : mint, detail ? 52 : 8);
        }
        return;
      }
      camera(-0.47 + sin(time * 0.53) * 0.21, -0.51, -0.22);
      const points = [];
      for (let i = -2; i <= 2; i++) {
        const x = i * 68,
          y = sin(time + i) * 8;
        points.push([x, y, 0, 15, mint]);
        if (i < 2)
          for (const d of [-1, 1]) points.push([x + 34, d * (41 + sin(i + time) * 8), d * 23, 8, blue]);
      }
      for (let i = 0; i < points.length - 1; i += 3) {
        for (const j of [1, 2, 3]) {
          const a = proj(...points[i]),
            b = proj(...points[i + j]);
          trail(a, b, points[i + j][4], time * 0.83 + i * 0.5 + j * 0.23);
          if (j !== 3) trail(b, proj(...points[i + 3]), blue, time * 0.83 + i * 0.5 + j * 0.23 + 0.5);
        }
      }
      points.sort((a, b) => proj(...a)[2] - proj(...b)[2]).forEach((p) => cube(...p));
    }
    function intelligence() {
      const index = $('#chat-app select')?.selectedIndex || 0;
      const radius = 77 + index * 1.1 + impulse * 6;
      camera(time * 0.34, 0.27 * cos(time * 0.41), -0.23);
      orbit(137, -0.34, 1.25, 4);
      orbit(120, 0.58, 1.2, 1, blue);
      const rings = 14 + index;
      for (let j = 0; j <= rings; j++) {
        const a = (PI * j) / rings,
          row = [];
        for (let i = 0; i <= 36; i++) {
          const b = (i * T) / 36 + 0.18 * sin(time * 1.2 + a * 3.1);
          const p = proj(radius * sin(a) * cos(b), radius * cos(a), radius * sin(a) * sin(b));
          row.push(p);
          if (i % 2 === 0 && j !== 0 && j !== rings)
            dot(p, p[2] > 0 ? 1.26 : 0.7, color(p[2] > 0 ? mint : blue, 0.45 + (0.37 * p[2]) / radius));
        }
        path(row, color(mint, 0.25), 0.8);
      }
      for (let i = 0; i < 19; i++) {
        const points = [];
        for (let j = 0; j <= rings; j++) {
          const a = (PI * j) / rings,
            b = (i * T) / 19 + 0.18 * sin(time * 1.2 + a * 3.1);
          points.push(proj(radius * sin(a) * cos(b), radius * cos(a), radius * sin(a) * sin(b)));
        }
        path(points, color(mint, 0.19), 0.8);
        if (i % 3 === 0) dot(points[Math.floor((time * 4 + i) % rings)], 1.9, mint, 12);
      }
      dot(proj(0, 0, 0), 4, mint, 80);
      cube(0, 0, 0, 19);
    }
    const emblem = new Image();
    if (page === 'wallet') {
      emblem.onload = () => request();
      emblem.src = '../assets/icon.png';
    }
    function coin() {
      camera(-0.55 + 0.47 * sin(time * 0.8), -0.2, -0.12);
      orbit(143, -0.31, 1.22, 2);
      orbit(122, 0.45, 1.21, 0.2, blue);
      const point = (r, u, z) => proj(r * cos(u), r * sin(u), z);
      const circle = (r, z) => Array.from({ length: 113 }, (_, i) => point(r, (T * i) / 112, z));
      const back = circle(80, -10);
      path(back, mint, 1.5, '#065c23');
      for (let i = 0; i < 104; i++)
        path([point(80, (i * T) / 104, -10), point(80, (i * T) / 104, 9)], color(mint, 0.66), 1.4);
      const face = circle(80, 10);
      path(
        face,
        '#d1ffde',
        1.8,
        gradient(face[64], face[12], ['#a8ffbe', '#14612b', '#072611', '#13632a', '#4aff7d']),
      );
      path(circle(74, 10), mint, 1.6, '#02371387');
      path(circle(66, 10), color(mint, 0.75), 0.7);
      for (let i = 0; i < 72; i++)
        path([point(69, (i * T) / 72, 10), point(72, (i * T) / 72, 10)], color(mint, 0.76));
      if (emblem.naturalWidth) {
        const o = proj(0, 0, 12),
          x = proj(57, 0, 12),
          y = proj(0, 57, 12);
        ctx.save();
        ctx.transform(x[0] - o[0], x[1] - o[1], y[0] - o[0], y[1] - o[1], o[0], o[1]);
        ctx.drawImage(emblem, -1, -1, 2, 2);
        ctx.restore();
      }
      dot(point(78, time * 0.85, 10), 2, white, 22);
    }
    function paper() {
      camera(0.5 + 0.13 * sin(time * 0.6), -0.7, -0.06);
      for (let j = 0; j < 4; j++) {
        const Y = 45 - j * 29 + 4 * sin(time * 1.7 + j * 0.52),
          P = (x, z) => proj(x, Y, z);
        const face = [P(-60, -76), P(60, -76), P(60, 76), P(-60, 76)];
        path(
          face,
          color(mint, 0.86),
          1.05,
          gradient(face[0], face[2], ['#43b765eb', '#062e16ea', '#0e5725db']),
        );
        for (let i = 0; i < 9; i++) {
          const z = -54 + i * 13;
          path(
            [P(-44, z), P(i === 0 ? 0 : i % 4 === 0 ? 18 : 39, z)],
            color(mint, i === 0 ? 0.99 : 0.45),
            i === 0 ? 4 : 1.35,
          );
        }
        dot(face[1], 1.6, mint, 11);
      }
    }
    function terrain() {
      camera(-0.38 + 0.1 * sin(time * 0.5), -0.52, -0.1);
      if (page === 'distribution') {
        const cols = [];
        for (let i = 0; i < 36; i++) {
          const x = ((i % 9) - 4) * 27,
            z = (Math.floor(i / 9) - 1.5) * 29;
          const val = series[i] || 0,
            H = 13 + 88 * Math.sqrt(val);
          cols.push([x, 32 - H / 2 + sin(time + i * 0.68) * 2, z, 10, i % 9 === 0 ? blue : mint, H / 2]);
        }
        cols.sort((a, b) => proj(...a)[2] - proj(...b)[2]).forEach((p) => cube(...p));
        return;
      }
      const hi = max(...series, 0),
        lo = series.length ? min(...series) : 0;
      for (let j = 0; j < 17; j++) {
        const z = j * 8 - 64,
          row = [];
        for (let i = 0; i < 65; i++) {
          const v = series.length
            ? (series[Math.round(((series.length - 1) * i) / 64)] - lo) / (hi - lo || 1)
            : 0.5;
          const x = i * 4.65 - 149,
            y = 31 - v * 83 + 8 * sin(i * 0.27 + j * 0.21 + time * 1.16);
          row.push(proj(x, y, z));
        }
        const shade = gradient(row[0], row[64], ['#0e6a31', '#3dff6e', '#8ff0aa']);
        ctx.globalAlpha = 0.28 + j * 0.041;
        path(row, shade, j === 16 ? 2 : 1, undefined);
        if (j % 4 === 0) dot(row[Math.floor((time * 12 + j * 4) % 65)], 1.9, mint, 13);
        ctx.globalAlpha = 1;
      }
    }
    function render(ts) {
      frame = 0;
      if (!visible || document.hidden || !w) return;
      if (previous && ts - previous < 31 && !paused) {
        request();
        return;
      }
      time += paused ? 0 : min(0.07, (ts - previous) * 0.001);
      previous = ts;
      tiltX += (wantX - tiltX) * 0.12;
      tiltY += (wantY - tiltY) * 0.12;
      impulse *= 0.945;
      ctx.clearRect(0, 0, w, h);
      ctx.lineJoin = 'round';
      for (let i = 0; i < 110; i++) {
        const x = ox + sin(i * 18.624) * s * 208,
          y = oy + sin(i * 23.572 + time * 0.06) * s * 105;
        ctx.fillStyle = color(mint, 0.29 + 0.2 * sin(time + i));
        ctx.fillRect(x, y, 1.4, 1.4);
      }
      if (['explorer', 'blocks', 'detail'].includes(page)) chain();
      else if (['home', 'infer', 'gateway'].includes(page)) intelligence();
      else if (page === 'wallet') coin();
      else if (page === 'whitepaper') paper();
      else terrain();
      if (!paused) request();
    }
    function request() {
      if (!frame && visible && !document.hidden) frame = requestAnimationFrame(render);
    }
    function resize() {
      w = canvas.clientWidth;
      h = canvas.clientHeight;
      const dpr = min(devicePixelRatio || 1, 2);
      canvas.width = w * dpr;
      canvas.height = h * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ox = w * 0.5;
      oy = h * (page === 'explorer' || page === 'blocks' ? 0.44 : 0.5);
      s = min(w / 357, h / 227);
      request();
    }
    function state() {
      if (!button) return request();
      button.setAttribute('aria-label', (button.title = paused ? 'Play animation' : 'Pause animation'));
      button
        .querySelector('path')
        .setAttribute('d', paused ? 'M6 3l14 9L6 21z' : 'M6 4h4v16H6zm8 0h4v16h-4z');
      request();
    }
    if (button)
      button.onclick = () => {
        paused = !paused;
        state();
      };
    matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', (e) => {
      paused = e.matches;
      state();
    });
    new ResizeObserver(resize).observe(canvas);
    new IntersectionObserver(([e]) => {
      visible = e.isIntersecting;
      request();
    }).observe(canvas);
    document.addEventListener('visibilitychange', request);
    canvas.onpointermove = (e) => {
      const b = canvas.getBoundingClientRect();
      wantX = ((e.clientX - b.left) / w - 0.5) * 0.8;
      wantY = ((e.clientY - b.top) / h - 0.5) * 0.52;
    };
    canvas.onpointerleave = () => {
      wantX = wantY = 0;
    };
    document.addEventListener('series', (e) => {
      series = e.detail;
      request();
    });
    document.addEventListener('newblocks', (e) => {
      if (e.detail[0]?.hash !== blockSeed) {
        blockSeed = e.detail[0]?.hash;
        if (!paused) impulse = 1;
      }
    });
    if ($('#chat-app'))
      $('#chat-app').addEventListener('change', () => {
        if (!paused) impulse = 1;
        request();
      });
    resize();
    state();
  }
  for (const p of $$('.inner .panel')) {
    p.addEventListener('pointermove', (e) => {
      if (button?.title === 'Play animation') return;
      const b = p.getBoundingClientRect();
      p.style.setProperty('--x', e.clientX - b.left + 'px');
      p.style.setProperty('--y', e.clientY - b.top + 'px');
    });
    p.onpointerleave = () => p.style.setProperty('--x', '-800px');
  }
  if (page === 'whitepaper') {
    const track = document.createElement('div');
    track.id = 'progress';
    document.body.append(track);
    const headings = $$('article :is(h2, h3, h4)[id]'),
      list = $('aside'),
      links = $$('aside a');
    function scroll() {
      const bounds = $('article').getBoundingClientRect();
      track.style.width =
        Math.max(0, Math.min(100, (100 * (innerHeight - bounds.top)) / bounds.height)) + '%';
      const heading = headings.filter((h) => h.getBoundingClientRect().top <= 156).at(-1);
      let link = links.find((l) => heading && l.hash === '#' + heading.id);
      // A folded subtitle is marked on its title.
      const chapter = link?.closest('.chapter');
      if (chapter && !chapter.classList.contains('open')) link = chapter.firstElementChild;
      if (link?.classList.contains('current')) return;
      links.forEach((l) => l.classList.toggle('current', l === link));
      // Keeps the current entry in sight without moving the page.
      if (link && list.scrollHeight > list.clientHeight)
        list.scrollTop = link.offsetTop - list.clientHeight / 2;
    }
    for (const title of $$('aside [aria-expanded]'))
      title.onclick = (e) => {
        const chapter = title.parentElement,
          open = !chapter.classList.contains('open');
        for (const c of $$('aside .chapter')) {
          c.classList.toggle('open', open && c === chapter);
          c.querySelector('[aria-expanded]')?.setAttribute('aria-expanded', open && c === chapter);
        }
        // Beside the text, opening a title also goes to it; above it, that would hide the menu.
        if (!open || getComputedStyle(list).position !== 'sticky') e.preventDefault();
        scroll();
      };
    window.addEventListener('scroll', scroll, { passive: true });
    scroll();
  }
})();
