import { pathToFileURL } from 'node:url';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { buildSync } from 'esbuild';

const read = (file) => readFileSync('src/' + file, 'utf8');
const escape = (text) =>
  text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
function fill(template, values) {
  return template.replace(/{{(\w+)}}/g, (_, key) => {
    if (!Object.hasOwn(values, key)) throw new Error('Missing template variable ' + key);
    return values[key];
  });
}

function directory(page) {
  return page === 'home' ? '' : page + '/';
}

function renderPages() {
  const layout = read('layout.html');
  const pages = JSON.parse(read('pages.json'));
  const models = JSON.parse(read('models.json'));
  const rows = models
    .map(
      ({ name, task, memory, usd, reward, quant, flag }) =>
        '<tr>' +
        [name, task, memory, '$' + (usd / 1e5).toFixed(3), reward, quant, flag]
          .map((value) => '<td>' + escape(value) + '</td>')
          .join('') +
        '</tr>',
    )
    .join('\n');
  const options = models
    .map(({ name, task, usd }) => {
      if (!Number.isInteger(usd) || usd <= 0) throw new Error('Unexpected price for ' + name);
      return `<option value="${usd}">${escape(name)} · ${escape(task)}</option>`;
    })
    .join('\n');
  const optionsH18 = JSON.parse(read('models-h18.json'))
    .map(({ name, task, fee }) => {
      if (!/^\d+\.\d+$/.test(fee)) throw new Error('Unexpected fee for ' + name);
      return `<option value="${fee}">${escape(name)} · ${escape(task)}</option>`;
    })
    .join('\n');

  for (const [page, meta] of Object.entries(pages)) {
    const base = page === 'home' ? './' : '../';
    const active = ['blocks', 'detail'].includes(page) ? 'explorer' : page;
    const navigation = Object.entries(pages)
      .filter(([, route]) => route.nav)
      .map(
        ([id, route]) =>
          `<a href="${base}${directory(id)}index.html"${active === id ? ' aria-current="page"' : ''}>${escape(route.nav)}</a>`,
      )
      .join('\n');
    const scripts = ['settings', 'snapshot', 'main', 'motion', ...meta.scripts]
      .map((name) => `<script defer src="${base}assets/${name}.js?v=6"></script>`)
      .join('\n');
    const html = fill(layout, {
      page,
      base,
      navigation,
      scripts,
      home: page === 'home' ? '' : '../index.html',
      title: escape(meta.title),
      description: escape(meta.description),
      original: meta.original
        ? `<a data-original="${page}" href="https://keryx-labs.com/${page}">Original view</a>`
        : '',
      content: fill(read(`pages/${page}.html`), { models: rows, options, optionsH18 }),
    });
    const output = 'dist/' + directory(page);
    mkdirSync(output, { recursive: true });
    writeFileSync(output + 'index.html', html);
  }
  console.log(`Built ${Object.keys(pages).length} pages and /compare/ in dist/`);
}

export function build() {
  rmSync('dist', { recursive: true, force: true });
  for (const file of ['assets', 'compare', '.htaccess', 'robots.txt']) {
    cpSync('src/' + file, 'dist/' + file, { recursive: true });
  }
  buildSync({
    entryPoints: ['src/optics.js'],
    bundle: true,
    loader: { '.png': 'dataurl' },
    format: 'iife',
    target: 'es2020',
    minify: true,
    outfile: 'dist/assets/optics.js',
  });
  buildSync({
    entryPoints: { 'wallet-app': 'src/app/wallet.tsx', 'chat-app': 'src/app/chat.tsx' },
    bundle: true,
    jsx: 'automatic',
    alias: { '@': './src/app' },
    define: {
      'process.env.NODE_ENV': '"production"',
      'process.env.NEXT_PUBLIC_API_URL': 'window.KERYX_ORIGIN',
      'process.env.NEXT_PUBLIC_NETWORK': '""',
    },
    format: 'iife',
    target: 'es2020',
    minify: true,
    outdir: 'dist/assets',
  });
  cpSync('node_modules/three/LICENSE', 'dist/assets/three-LICENSE.txt');
  renderPages();
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) build();
