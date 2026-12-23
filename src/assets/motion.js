(() => {
  'use strict';
  const doc = document.documentElement;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  let paused = reduce.matches;
  let cancel = () => {};
  function mode(value) {
    paused = value;
    doc.classList.toggle('still', paused);
    if (paused) cancel();
    document.dispatchEvent(new CustomEvent('keryx-motion', { detail: paused }));
  }
  mode(paused);
  reduce.addEventListener('change', (e) => mode(e.matches));
  if (!document.querySelector('.flow')) return;
  const sections = [...document.querySelectorAll('main section')];
  const appear = new IntersectionObserver(
    (entries) => {
      for (const item of entries) {
        if (item.isIntersecting) {
          item.target.classList.add('present');
          appear.unobserve(item.target);
        }
      }
    },
    { rootMargin: '0px 0px -3% 0px' },
  );
  sections.forEach((s) => appear.observe(s));
  const chips = [...document.querySelectorAll('.flow>div')],
    steps = [...document.querySelectorAll('.steps details')];
  const rack = document.querySelector('.flow');
  chips.forEach((chip, i) => {
    const layer = document.createElement('button');
    layer.className = 'chip-hit';
    layer.setAttribute('aria-label', 'Show ' + steps[i].querySelector('summary').lastChild.textContent);
    const icon = chip.querySelector('svg');
    const face = document.createElement('span');
    face.className = 'chip';
    face.append(icon);
    layer.append(face);
    chip.prepend(layer);
    layer.onclick = () => {
      steps[i].open = true;
    };
  });
  rack.addEventListener('pointermove', (e) => {
    if (paused || e.pointerType !== 'mouse') return;
    const box = rack.getBoundingClientRect();
    rack.style.setProperty('--tilt', ((e.clientX - box.left) / box.width - 0.5) * 25 + 'deg');
  });
  rack.onpointerleave = () => rack.style.setProperty('--tilt', '0deg');
  const terminal = document.querySelector('.console'),
    prompt = terminal.querySelector('#prompt');
  const original = prompt.textContent,
    logs = [...terminal.querySelectorAll('.progress span,.answer')];
  let timer,
    seen = false;
  cancel = () => {
    clearTimeout(timer);
    terminal.classList.remove('running');
    prompt.textContent = original;
    logs.forEach((el) => el.classList.remove('done'));
    chips.forEach((el) => el.classList.remove('transfer'));
  };
  function replay() {
    cancel();
    seen = true;
    terminal.classList.add('running');
    let i = 0;
    function step() {
      if (i <= original.length) prompt.textContent = original.slice(0, i);
      else {
        const n = i - original.length - 1;
        if (n >= logs.length) {
          cancel();
          return;
        }
        chips.forEach((el, k) => el.classList.toggle('transfer', n === k));
        logs[n].classList.add('done');
      }
      timer = setTimeout(step, i++ < original.length ? 44 : 710);
    }
    step();
  }
  terminal.querySelector('#replay').onclick = replay;
  new IntersectionObserver(
    (entries) => {
      if (entries[0].isIntersecting && !paused && !seen) replay();
    },
    { threshold: 0.45 },
  ).observe(terminal);
  // The sealed text keeps changing, and the audit keeps drawing other points.
  const cipher = document.querySelector('#cipher'),
    audit = document.querySelector('#audit'),
    cells = [...audit.children];
  let shown = false;
  new IntersectionObserver((entries) => (shown = entries[0].isIntersecting)).observe(audit);
  const hex = () => Math.floor(Math.random() * 16).toString(16);
  setInterval(() => {
    if (paused || !shown || document.hidden) return;
    const text = [...cipher.textContent];
    for (let i = 0; i < 9; i++) text[Math.floor(Math.random() * text.length)] = hex();
    cipher.textContent = text.join('');
  }, 130);
  setInterval(() => {
    if (paused || !shown || document.hidden) return;
    audit.classList.add('live');
    const drawn = new Set(Array.from({ length: 6 }, () => Math.floor(Math.random() * cells.length)));
    cells.forEach((c, i) => c.classList.toggle('drawn', drawn.has(i)));
  }, 1500);
  // A walk through the weights: each position is derived from the last one.
  const walk = document.querySelector('#walk'),
    tiles = [...walk.children],
    count = document.querySelector('#walkCount');
  let near = false,
    at = 37,
    reads = 1;
  const trail = [];
  new IntersectionObserver((entries) => (near = entries[0].isIntersecting)).observe(walk);
  function read() {
    at = (at * 73 + reads * 31 + 17) % tiles.length;
    trail.unshift(at);
    if (trail.length > 9) trail.pop();
    tiles.forEach((el, i) => {
      const age = trail.indexOf(i);
      el.style.setProperty('--heat', age < 0 ? 0 : 1 - age / 9);
      el.classList.toggle('now', age === 0);
    });
    count.textContent = 'read ' + reads++;
  }
  for (let i = 0; i < 9; i++) read();
  setInterval(() => {
    if (!paused && near && !document.hidden) read();
  }, 260);
  const stars = document.createElement('div');
  stars.className = 'field';
  stars.setAttribute('aria-hidden', 'true');
  for (let i = 0; i < 62; i++) {
    const dot = document.createElement('i');
    dot.style.cssText =
      'left:' +
      Math.random() * 100 +
      '%;top:' +
      Math.random() * 100 +
      '%;animation-delay:-' +
      Math.random() * 15 +
      's;animation-duration:' +
      (7 + Math.random() * 12) +
      's';
    stars.append(dot);
  }
  document.querySelector('.stage').prepend(stars);
})();
