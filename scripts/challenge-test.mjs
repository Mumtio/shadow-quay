/**
 * Solve a sketch, put the build up as a challenge, then open the challenge
 * and check it reads as somebody's score rather than as another daily.
 *
 *   npm run serve        (in another terminal)
 *   npm run test:challenge
 */
import puppeteer from 'puppeteer-core';
import { mkdirSync } from 'node:fs';
mkdirSync('.screenshots', { recursive: true });

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PORT = process.env.PORT ?? 7337;
const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader'],
});
const errors = [];
const watch = (p) => {
  p.on('pageerror', (e) => errors.push('pageerror: ' + (e.stack || e.message)));
  p.on('console', (m) => m.type() === 'error' && errors.push('console: ' + m.text()));
};

// ---- solve the day's sketch, then challenge with it ---------------------
const page = await browser.newPage();
watch(page);
await page.setViewport({ width: 1100, height: 820 });
await page.goto(`http://localhost:${PORT}/?date=2026-12-18`, { waitUntil: 'networkidle2' });
await page.waitForFunction(() => !document.getElementById('boot').classList.contains('show'), { timeout: 30000 });
await page.evaluate(() => document.getElementById('bPlay').click());
await page.evaluate(() => {
  window.__sq.autoSolve();
  window.__sq.submit();
});
await page.waitForFunction(() => document.getElementById('win').classList.contains('show'), { timeout: 30000 });

// The card appears on local knowledge first and the buttons only unlock once
// the server has confirmed the solve, so wait for that rather than racing it.
await page.waitForFunction(() => !document.getElementById('bChallenge').disabled, { timeout: 30000 });

const offered = await page.evaluate(() => {
  const b = document.getElementById('bChallenge');
  return { shown: getComputedStyle(b).display !== 'none', disabled: b.disabled };
});
console.log('challenge offered:', offered);

const posted = await page.evaluate(async () => {
  document.getElementById('bChallenge').click();
  await new Promise((r) => setTimeout(r, 900));
  return document.getElementById('bChallenge').textContent;
});
console.log('after posting:', posted);
const link = await page.evaluate(async () => (await (await fetch('/api/challenge?date=2026-12-18', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).json()).url);
await page.close();

// ---- now open the challenge --------------------------------------------
const two = await browser.newPage();
watch(two);
await two.setViewport({ width: 1100, height: 820 });
await two.goto(link, { waitUntil: 'networkidle2' });
await two.waitForFunction(() => !document.getElementById('boot').classList.contains('show'), { timeout: 30000 });
await two.waitForFunction(() => window.__sq.clock().since > 3, { timeout: 120000 });
console.log('challenge card:', await two.evaluate(() => ({
  meta: document.getElementById('sMeta').textContent,
  chip: document.getElementById('sChallenge').textContent,
  chipShown: document.getElementById('sChallenge').classList.contains('show'),
  par: document.getElementById('sPar').textContent,
})));
await two.screenshot({ path: '.screenshots/shot-challenge.png' });
await two.close();

console.log(errors.length ? errors.join('\n') : 'no page errors');
await browser.close();
