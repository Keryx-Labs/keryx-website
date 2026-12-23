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

const site = 'https://keryx-labs.com/';
function directory(page) {
  return page === 'home' ? '' : page + '/';
}

// Table of contents of a page, from its numbered headings: a title holds its subtitles folded.
function contents(html) {
  const chapters = [];
  for (const [, level, id, title] of html.matchAll(/<h([234]) id="([^"]+)">(.*?)<\/h\1>/gs)) {
    const text = title.replace(/<[^>]+>/g, '').trim();
    if (level === '2') chapters.push({ id, text, subs: '' });
    else chapters.at(-1).subs += `<a class="level${level}" href="#${id}">${text}</a>`;
  }
  return chapters
    .map(
      ({ id, text, subs }) =>
        `<div class="chapter"><a class="level2" href="#${id}"${subs ? ' aria-expanded="false"' : ''}>${text}</a>` +
        (subs ? `<div class="subs">${subs}</div>` : '') +
        '</div>',
    )
    .join('');
}

function renderPages() {
  const layout = read('layout.html');
  const pages = JSON.parse(read('pages.json'));
  const models = JSON.parse(read('models.json'));
  const range = (key) => models[0][key].replace(' GB', '') + ' to ' + models.at(-1)[key];
  // Cost in USD of 1,000 requests: a prompt token counts once, an answer token six times.
  const cost = (usd, read, written) =>
    '$' + ((usd * (read + 6 * written)) / 1e8).toFixed(3).replace(/0$/, '');
  const rows = models
    .map(
      ({ name, decision, memory, usd, reward, quant, flag }) =>
        '<tr>' +
        [
          name + (decision ? ' (decision)' : ''),
          memory,
          '$' + (usd / 1e5).toFixed(3),
          reward,
          quant,
          flag,
        ]
          .map((value) => '<td>' + escape(value) + '</td>')
          .join('') +
        '</tr>',
    )
    .join('\n');

  for (const [page, meta] of Object.entries(pages)) {
    const base = page === 'home' ? './' : '../';
    const source = read(`pages/${page}.html`);
    const active = { blocks: 'explorer', detail: 'explorer' }[page] ?? page;
    const navigation = Object.entries(pages)
      .filter(([, route]) => route.nav)
      .map(
        ([id, route]) =>
          `<a href="${base}${directory(id)}"${active === id ? ' aria-current="page"' : ''}>${escape(route.nav)}</a>`,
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
      home: page === 'home' ? '' : '../',
      title: escape(meta.title),
      shareTitle: escape(page === 'home' ? 'Keryx: ' + meta.title : meta.title + ' · Keryx Labs'),
      // A record has one address per hash, so its page names no canonical one.
      canonical:
        page === 'detail'
          ? ''
          : `<link rel="canonical" href="${site}${directory(page)}" />\n    <meta property="og:url" content="${site}${directory(page)}" />`,
      description: escape(meta.description),
      content: fill(source, {
        models: rows,
        decisionCost: cost(models[0].usd, 1000, 0),
        answerCost: cost(models.at(-1).usd, 1000, 500),
        vramRange: range('memory'),
        rewardRange: range('reward'),
        contents: contents(source),
      }),
    });
    const output = 'dist/' + directory(page);
    mkdirSync(output, { recursive: true });
    writeFileSync(output + 'index.html', html);
  }
  console.log(`Built ${Object.keys(pages).length} pages in dist/`);
}

export function build() {
  rmSync('dist', { recursive: true, force: true });
  for (const file of ['assets', '.htaccess', 'robots.txt']) {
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
    entryPoints: {
      'wallet-app': 'src/app/wallet.tsx',
      'chat-app': 'src/app/chat.tsx',
      'gateway-app': 'src/app/gateway.tsx',
      'transaction-app': 'src/app/transaction.tsx',
    },
    bundle: true,
    jsx: 'automatic',
    alias: { '@': './src/app' },
    define: {
      'process.env.NODE_ENV': '"production"',
      'process.env.NEXT_PUBLIC_API_URL': 'window.KERYX_ORIGIN',
      'process.env.NEXT_PUBLIC_NETWORK': '""',
      'process.env.NEXT_PUBLIC_AGENT_SERVICE_URL': 'window.KERYX_AGENT_SERVICE',
      'process.env.NEXT_PUBLIC_X402_GATEWAY_URL': 'window.KERYX_X402_GATEWAY',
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
