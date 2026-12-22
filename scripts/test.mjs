import assert from 'node:assert/strict';
import { existsSync, readFileSync, mkdirSync, rmSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { serve } from './server.mjs';

const pages = JSON.parse(readFileSync('src/pages.json', 'utf8'));
const labels = Object.values(pages)
  .map((p) => p.nav)
  .filter(Boolean);
const previews = 'artifacts/previews';
rmSync(previews, { force: true, recursive: true });
mkdirSync(previews, { recursive: true });
const errors = [];
const { url, server } = await serve();
const chrome = process.env.CHROME_PATH
  ? { executablePath: process.env.CHROME_PATH }
  : { channel: 'chrome' };

async function open(browser, width, height) {
  const page = await browser.newPage({ viewport: { width, height }, reducedMotion: 'reduce' });
  page.setDefaultTimeout(12000);
  page.on('pageerror', (err) => errors.push(page.url() + ' ' + err.message));
  page.on('response', (resp) => {
    if (resp.url().startsWith(url + '/') && !resp.ok()) errors.push(resp.status() + ' ' + resp.url());
  });
  // Exercise the shipped network snapshots, independent of production availability.
  await page.route('**/*', (route) =>
    route
      .request()
      .url()
      .startsWith(url + '/')
      ? route.continue()
      : route.abort(),
  );
  return page;
}

async function checkPages(browser, size, width, height) {
  const page = await open(browser, width, height);
  for (const id of [...Object.keys(pages), 'compare']) {
    const path = id === 'home' ? '/' : '/' + id + '/';
    const response = await page.goto(url + path);
    assert.equal(response.status(), 200, path);
    await page.evaluate(() => document.fonts.ready);
    if (id !== 'compare') {
      assert.deepEqual(await page.locator('#nav a').allTextContents(), labels);
      assert.equal(await page.locator('#nav [aria-current=page]').count(), 1);
      assert.ok(await page.locator('header .brand img').evaluate((img) => img.naturalWidth > 0));
      if (size === 'mobile' && id === 'home') {
        await page.click('#menu');
        await page.locator('#nav a').first().waitFor();
        await page.keyboard.press('Escape');
        await page.locator('#nav a').first().waitFor({ state: 'hidden' });
      }
    }
    const ready = {
      graph: '#cosmos[data-size="80"]',
      explorer: '#transactions tbody tr',
      blocks: '#blocks tbody tr',
      stats: '#country option:nth-child(2)',
      distribution: '#rich tbody tr',
      emission: '#schedule tbody tr',
    };
    if (ready[id]) await page.locator(ready[id]).first().waitFor({ state: 'attached' });
    const { overflow, links } = await page.evaluate(() => ({
      overflow: document.documentElement.scrollWidth - innerWidth,
      links: [...document.querySelectorAll('a[href],link[href],img[src],script[src]')]
        .map((el) => new URL(el.href || el.src, location.href))
        .filter((link) => link.origin === location.origin)
        .map((link) => link.pathname),
    }));
    assert.ok(overflow <= 1, `${size} ${id} overflows by ${overflow}px`);
    for (const href of links) assert.ok(existsSync('dist' + href), id + ' links to missing ' + href);
    assert.deepEqual(errors, []);
    await page.screenshot({
      path: `${previews}/${size}-${id}.jpg`,
      quality: 85,
      animations: 'disabled',
    });
    if (id === 'graph') {
      await page.click('#freeze');
      assert.equal(await page.textContent('#freeze span'), 'Resume');
      await page.click('#freeze');
    }
    if (id === 'stats') await page.selectOption('#country', { index: 1 });
    if (id === 'infer') {
      await page.selectOption('#model', '1.00');
      await page.fill('#priority', '0.2');
      assert.equal(await page.textContent('#total'), '1.50 KRX');
      await page.goto(url + path + '?daa=189350000');
      await page.selectOption('#model', '800');
      await page.fill('#prompt', '2000');
      await page.fill('#answer', '500');
      assert.equal(await page.textContent('#total'), '0.1053 KRX · $0.000040');
    }
    if (id === 'wallet') {
      await page.locator('#wallet-app .kx-panel').waitFor();
      assert.equal(await page.textContent('#wallet-app h1'), 'Keryx Wallet');
    }
    if (id === 'infer') await page.locator('#chat-app .kx-panel').waitFor();
    if (id === 'compare') {
      await page.click('[data-view=mobile]');
      assert.equal(await page.getAttribute('[data-view=mobile]', 'aria-pressed'), 'true');
    }
    console.log(size, id, 'OK');
  }
  await page.close();
}

async function checkStream(browser) {
  const page = await open(browser, 1280, 800);
  await page.addInitScript(() => {
    window.EventSource = class extends EventTarget {
      constructor(url) {
        super();
        window.testStream = this;
        this.url = url;
      }
      close() {
        this.closed = true;
      }
    };
  });
  await page.goto(url + '/explorer/');
  await page.locator('#blocks tbody tr').first().waitFor();
  const hash = 'ab'.repeat(32);
  await page.evaluate((hash) => {
    const stream = window.testStream;
    if (stream.closed || !stream.url.endsWith('/api/v1/events')) throw Error('Expected event stream');
    const block = {
      hash,
      daa_score: 999999999,
      timestamp_ms: Date.now(),
      tx_count: 2,
      is_chain_block: true,
    };
    stream.dispatchEvent(
      new MessageEvent('live', { data: JSON.stringify({ blocks: [block], txs: [] }) }),
    );
  }, hash);
  await page.locator(`#blocks tr:first-child a[title="${hash}"]`).waitFor();
  await page.click('#hold');
  assert.equal(await page.evaluate(() => window.testStream.closed), true);
  console.log('Explorer received a simulated live block and paused');
}

let browser;
try {
  browser = await chromium.launch({ ...chrome, args: ['--disable-webgl'] });
  await checkPages(browser, 'desktop', 1440, 900);
  await checkPages(browser, 'mobile', 390, 844);
  await checkStream(browser);
  await browser.close();

  browser = await chromium.launch({
    ...chrome,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  const page = await open(browser, 960, 640);
  await page.goto(url + '/graph/');
  await page.locator('#cosmos[data-renderer="webgl2"][data-size="80"]').waitFor({ timeout: 30000 });
  await page.screenshot({ path: previews + '/webgl-dag.jpg' });
  console.log('WebGL 2 DAG OK');
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  server.close();
}
