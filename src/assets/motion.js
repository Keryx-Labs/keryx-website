(() => {
  'use strict';
  const doc = document.documentElement;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  let paused = reduce.matches;
  try {
    paused = paused || sessionStorage.getItem('keryx-still') === 'true';
  } catch {}
  const toggle = document.querySelector('#motion');
  let cancel = () => {};
  function mode(value) {
    paused = value;
    doc.classList.toggle('still', paused);
    if (toggle) {
      toggle.title = paused ? 'Play motion' : 'Pause motion';
      toggle.setAttribute('aria-label', toggle.title);
      toggle
        .querySelector('path')
        .setAttribute('d', paused ? 'M6 3l14 9L6 21z' : 'M6 4h4v16H6zm8 0h4v16h-4z');
    }
    if (paused) cancel();
    document.dispatchEvent(new CustomEvent('keryx-motion', { detail: paused }));
  }
  mode(paused);
  reduce.addEventListener('change', (e) => mode(e.matches));
  if (toggle)
    toggle.onclick = () => {
      mode(!paused);
      try {
        sessionStorage.setItem('keryx-still', String(paused));
      } catch {}
    };
  if (!toggle) return;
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
