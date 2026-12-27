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
      markStep(i);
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
  const logs = [...terminal.querySelectorAll('.progress span,.answer')];
  // The latest answered requests, read from the chain; saved ones until they load.
  let requests = snapshot.inferences,
    current = 0,
    original = '',
    timer,
    visible = false;
  const wait = (ms) =>
    ms < 60000
      ? fmt(ms / 1000, 1) + ' s'
      : Math.floor(ms / 60000) + ' min ' + Math.floor((ms / 1000) % 60) + ' s';
  const since = (t) => {
    const min = Math.max(1, Math.floor((Date.now() - t) / 60000));
    return min < 60
      ? min + ' min ago'
      : min < 2880
        ? Math.floor(min / 60) + ' h ago'
        : Math.floor(min / 1440) + ' days ago';
  };
  function fill() {
    const r = requests[current % requests.length],
      count = (n, word) => fmt(n) + ' ' + word + (n === 1 ? '' : 's');
    original = `${r.max_tokens ? 'Text' : 'Decision'} request to ${modelName(r.model)}, ${since(r.timestamp_ms)}`;
    prompt.textContent = original;
    logs[0].textContent = 'Sealed to ' + count(r.sealed_recipients, 'miner');
    logs[1].textContent = 'First answer after ' + wait(r.delay_ms);
    logs[2].textContent = count(r.sealed_answers, 'answer') + ' on-chain';
    logs[3].textContent = `Reward ${fmt(r.inference_reward / 1e8, 4)} KRX, fee ${fmt(r.priority_fee / 1e8, 4)} KRX burned. `;
    const link = document.createElement('a');
    link.className = 'textlink';
    link.href = './detail/?tx=' + encodeURIComponent(r.tx_id);
    link.textContent = 'View transaction';
    logs[3].append(link);
  }
  const refresh = () =>
    api('infer/stats?period=7d')
      .then((d) => {
        const list = d.recent.filter((r) => r.sealed && r.answered && r.delay_ms != null);
        if (!list.length) return;
        const first = requests === snapshot.inferences;
        requests = list;
        if (first) {
          current = 0;
          const running = terminal.classList.contains('running');
          cancel();
          fill();
          if (running) replay();
        }
      })
      .catch(() => {});
  cancel = () => {
    clearTimeout(timer);
    terminal.classList.remove('running');
    prompt.textContent = original;
    logs.forEach((el) => el.classList.remove('done'));
    chips.forEach((el) => el.classList.remove('transfer'));
  };
  function replay() {
    cancel();
    terminal.classList.add('running');
    let i = 0;
    function step() {
      if (i <= original.length) prompt.textContent = original.slice(0, i);
      else {
        const n = i - original.length - 1;
        if (n >= logs.length) {
          cancel();
          timer = setTimeout(next, 6000);
          return;
        }
        chips.forEach((el, k) => el.classList.toggle('transfer', n === k));
        logs[n].classList.add('done');
      }
      timer = setTimeout(step, i++ < original.length ? 44 : 710);
    }
    step();
  }
  function next() {
    if (!visible || document.hidden) {
      timer = setTimeout(next, 2000);
      return;
    }
    // Reading or following the link holds the current request.
    if (terminal.matches(':hover, :focus-within') && document.activeElement?.id !== 'replay') {
      timer = setTimeout(next, 2000);
      return;
    }
    advance();
  }
  function advance() {
    current = (current + 1) % requests.length;
    cancel();
    fill();
    if (!paused) replay();
  }
  fill();
  refresh();
  setInterval(() => {
    if (!document.hidden) refresh();
  }, 60000);
  terminal.querySelector('#replay').onclick = advance;
  new IntersectionObserver(
    (entries) => {
      const entered = entries[0].isIntersecting && !visible;
      visible = entries[0].isIntersecting;
      if (entered && !paused && !terminal.classList.contains('running')) replay();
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
