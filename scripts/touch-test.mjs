import puppeteer from 'puppeteer-core';

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PORT = process.env.PORT ?? 7345;
const URL = `http://localhost:${PORT}/?date=2027-04-11`;

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader'],
});

const errors = [];
const page = await browser.newPage();
page.on('pageerror', (e) => errors.push('pageerror: ' + (e.stack || e.message)));
await page.setViewport({ width: 390, height: 740, isMobile: true, hasTouch: true });
await page.goto(URL, { waitUntil: 'networkidle2', timeout: 60000 });
await page.waitForFunction(() => !document.getElementById('boot').classList.contains('show'), {
  timeout: 30000,
});
await page.evaluate(() => document.getElementById('bPlay').click());
await new Promise((r) => setTimeout(r, 500));
console.log('overlays:', JSON.stringify(await page.evaluate(() => {
  const st = (id) => document.getElementById(id).classList.contains('show');
  const c = document.getElementById('c').getBoundingClientRect();
  const topEl = document.elementFromPoint(195, 380);
  return { start: st('start'), win: st('win'), help: st('help'), boot: st('boot'),
           canvas: [c.width, c.height], topElementAt195_380: topEl && (topEl.id || topEl.tagName) };
})));

const cdp = await page.createCDPSession();
const zoomNow = () => page.evaluate(() => window.__sq.zoom);
const touch = (type, points) =>
  cdp.send('Input.dispatchTouchEvent', {
    type,
    touchPoints: points.map(([x, y], n) => ({ x, y, id: n })),
  });

await page.evaluate(() => {
  window.__ev = { down: 0, move: 0, up: 0, maxPointers: 0 };
  const live = new Set();
  const c = document.getElementById('c');
  c.addEventListener('pointerdown', (e) => {
    window.__ev.down++; live.add(e.pointerId);
    window.__ev.maxPointers = Math.max(window.__ev.maxPointers, live.size);
  });
  c.addEventListener('pointermove', () => window.__ev.move++);
  c.addEventListener('pointerup', (e) => { window.__ev.up++; live.delete(e.pointerId); });
  c.addEventListener('pointercancel', (e) => live.delete(e.pointerId));
});

// Sweep taps across the middle of the screen to find the build deck.
const boxesBeforeTap = await page.evaluate(() => window.__sq.boxes);
const hits = [];
for (let y = 300; y <= 460; y += 20) {
  for (let x = 120; x <= 270; x += 25) {
    const b0 = await page.evaluate(() => window.__sq.boxes);
    await page.touchscreen.tap(x, y);
    await new Promise((r) => setTimeout(r, 90));
    const b1 = await page.evaluate(() => window.__sq.boxes);
    if (b1 > b0) hits.push([x, y]);
  }
}
const boxesAfterFirstTap = await page.evaluate(() => window.__sq.boxes);
console.log('tap hits:', hits.length, JSON.stringify(hits.slice(0, 6)));

const before = await zoomNow();

// Two fingers, spreading apart: zoom in.
await touch('touchStart', [[160, 380], [230, 380]]);
for (let q = 1; q <= 6; q++) {
  const d = 35 + q * 18;
  await touch('touchMove', [[195 - d, 380], [195 + d, 380]]);
  await new Promise((r) => setTimeout(r, 40));
}
await touch('touchEnd', []);
await new Promise((r) => setTimeout(r, 200));
const afterSpread = await zoomNow();

// Two fingers, pinching together: zoom back out.
await touch('touchStart', [[60, 380], [330, 380]]);
for (let q = 1; q <= 6; q++) {
  const d = 135 - q * 18;
  await touch('touchMove', [[195 - d, 380], [195 + d, 380]]);
  await new Promise((r) => setTimeout(r, 40));
}
await touch('touchEnd', []);
await new Promise((r) => setTimeout(r, 200));
const afterPinch = await zoomNow();

// A pinch must never be mistaken for a tap that places a box.
const boxesAfterGestures = await page.evaluate(() => window.__sq.boxes);

console.log(
  JSON.stringify(
    {
      zoomStart: before,
      afterSpread,
      afterPinch,
      spreadZoomedIn: afterSpread > before + 0.05,
      pinchZoomedOut: afterPinch < afterSpread - 0.05,
      boxesBeforeTap,
      boxesAfterFirstTap,
      tapPlacesBox: boxesAfterFirstTap > boxesBeforeTap,
      boxesAfterGestures,
      pinchPlacedNothing: boxesAfterGestures === boxesAfterFirstTap,
    },
    null,
    1,
  ),
);
await page.screenshot({ path: '.screenshots/shot-pinch.png' });
console.log('events:', JSON.stringify(await page.evaluate(() => window.__ev)));
console.log('errors:', errors.length ? errors : 'none');
await browser.close();
