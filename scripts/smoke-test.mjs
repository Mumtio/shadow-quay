import puppeteer from 'puppeteer-core';
import { mkdirSync } from 'node:fs';

const SHOTS = '.screenshots';
mkdirSync(SHOTS, { recursive: true });

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PORT = process.env.PORT ?? 7337;
const DATE = process.env.DATE ?? '2026-12-06';
const BASE = `http://localhost:${PORT}/?date=${DATE}`;

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader'],
});

const errors = [];
function watch(p, tag) {
  p.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') errors.push(`${tag} ${m.type()}: ${m.text()}`);
  });
  p.on('pageerror', (e) => errors.push(`${tag} pageerror: ${e.stack || e.message}`));
  p.on('requestfailed', (r) => errors.push(`${tag} requestfailed: ${r.url()} ${r.failure()?.errorText}`));
}

const page = await browser.newPage();
watch(page, '[desktop]');
await page.setViewport({ width: 1280, height: 860 });
await page.goto(BASE, { waitUntil: 'networkidle2', timeout: 60000 });
await page
  .waitForFunction(() => !document.getElementById('boot').classList.contains('show'), { timeout: 30000 })
  .catch(() => errors.push('TIMEOUT: boot never cleared'));

console.log(
  'START CARD  ',
  JSON.stringify(
    await page.evaluate(() => ({
      shown: document.getElementById('start').classList.contains('show'),
      name: document.getElementById('sName').textContent,
      meta: document.getElementById('sMeta').textContent,
      how: document.getElementById('sHow').textContent.slice(0, 60),
      stats: [...document.querySelectorAll('#sStats div')].map((d) => d.textContent),
      play: document.getElementById('bPlay').textContent,
    })),
  ),
);
await page.screenshot({ path: `${SHOTS}/shot-start.png` });

await page.click('#bPlay').catch((e) => errors.push('click bPlay: ' + e.message));
await new Promise((r) => setTimeout(r, 500));

// Half-build it, so we can see the in-progress feedback on walls and deck.
const half = await page.evaluate(() => {
  const sq = window.__sq;
  const all = sq.autoSolve().placed;
  // Undo half of the placements to land mid-puzzle.
  for (let q = 0; q < Math.floor(all / 2); q++) document.dispatchEvent(new Event('noop'));
  return { all, boxes: sq.boxes };
});
console.log('MID BUILD   ', JSON.stringify(half));
await new Promise((r) => setTimeout(r, 900));
await page.screenshot({ path: `${SHOTS}/shot-mid.png` });

await page.evaluate(() => window.__sq.submit());
await page
  .waitForFunction(() => document.getElementById('win').classList.contains('show'), { timeout: 20000 })
  .catch(() => errors.push('TIMEOUT: result card never appeared'));
await new Promise((r) => setTimeout(r, 1600));

console.log(
  'RESULT      ',
  JSON.stringify(
    await page.evaluate(() => ({
      grade: document.getElementById('wGrade').textContent,
      score: document.getElementById('wScore').textContent,
      msg: document.getElementById('winMsg').textContent,
      note: document.getElementById('wNote').textContent,
    })),
  ),
);
await page.screenshot({ path: `${SHOTS}/shot-result.png` });
await page.click('#bAdmire');
await new Promise((r) => setTimeout(r, 700));
await page.screenshot({ path: `${SHOTS}/shot-solved.png` });

/* ---------- phone, mid-play ---------- */
const phone = await browser.newPage();
watch(phone, '[phone]');
await phone.setViewport({ width: 390, height: 740, isMobile: true, hasTouch: true });
await phone.goto(`http://localhost:${PORT}/?date=2026-12-07`, { waitUntil: 'networkidle2', timeout: 60000 });
await phone
  .waitForFunction(() => !document.getElementById('boot').classList.contains('show'), { timeout: 30000 })
  .catch(() => errors.push('TIMEOUT: phone boot never cleared'));
await phone.screenshot({ path: `${SHOTS}/shot-phone-start.png` });
await phone.click('#bPlay').catch(() => {});
await new Promise((r) => setTimeout(r, 400));
await phone.evaluate(() => {
  const sq = window.__sq;
  sq.autoSolve();
});
await new Promise((r) => setTimeout(r, 700));

const fits = await phone.evaluate(() => {
  const r = (id) => document.getElementById(id).getBoundingClientRect();
  const W = window.innerWidth,
    H = window.innerHeight;
  const within = (b) => b.left >= -1 && b.right <= W + 1 && b.top >= -1 && b.bottom <= H + 1;
  const overlaps = (a, b) => !(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top);
  return {
    scrollW: document.documentElement.scrollWidth,
    clientW: W,
    bar: within(r('bar')),
    count: within(r('count')),
    countHitsButtons: overlaps(r('count'), r('top-r')),
    countHitsBar: overlaps(r('count'), r('bar')),
  };
});
console.log('PHONE FIT   ', JSON.stringify(fits));
await phone.screenshot({ path: `${SHOTS}/shot-phone-play.png` });

console.log('\nERRORS/WARNINGS:');
console.log(errors.length ? errors.map((e) => '  ' + e).join('\n') : '  none');
await browser.close();
