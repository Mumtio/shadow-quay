/**
 * Proves the quay actually makes a sound.
 *
 * Headless Chrome has no speakers, but it still renders the audio graph, so an
 * analyser on the master bus tells us whether anything is really coming out.
 * Checks the ambience, each one-shot effect, and that muting silences it.
 *
 *   npm run serve        (in another terminal)
 *   npm run test:audio
 */
import puppeteer from 'puppeteer-core';

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PORT = process.env.PORT ?? 7337;
const URL = `http://localhost:${PORT}/?date=2027-10-10`;

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  args: [
    '--no-sandbox',
    '--enable-unsafe-swiftshader',
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--autoplay-policy=no-user-gesture-required',
  ],
});

const errors = [];
const page = await browser.newPage();
page.on('pageerror', (e) => errors.push('pageerror: ' + (e.stack || e.message)));
page.on('console', (m) => {
  if (m.type() === 'error') errors.push('console: ' + m.text());
});
await page.setViewport({ width: 1100, height: 800 });
await page.goto(URL, { waitUntil: 'networkidle2', timeout: 60000 });
await page.waitForFunction(() => !document.getElementById('boot').classList.contains('show'), {
  timeout: 30000,
});

await page.evaluate(() => document.getElementById('bPlay').click());
await new Promise((r) => setTimeout(r, 1200));

console.log('state      ', JSON.stringify(await page.evaluate(() => window.__sq.audio.debug())));

/** Watch the master bus for a while and keep the loudest thing we saw. */
const peakOver = (ms, trigger) =>
  page.evaluate(
    async (ms, trigger) => {
      const a = window.__sq.audio;
      if (trigger) a[trigger]();
      let peak = 0;
      const until = performance.now() + ms;
      while (performance.now() < until) {
        peak = Math.max(peak, a.level());
        await new Promise((r) => setTimeout(r, 16));
      }
      return Number(peak.toFixed(4));
    },
    ms,
    trigger,
  );

const ambience = await peakOver(4000, null);
console.log('ambience   ', ambience, ambience > 0.001 ? 'AUDIBLE' : 'SILENT');

for (const fx of ['click', 'clickPrimary', 'remove', 'reject', 'win', 'wave']) {
  const peak = await peakOver(900, fx);
  console.log(`${fx.padEnd(11)}`, peak, peak > 0.001 ? 'AUDIBLE' : 'SILENT');
}

// Placing a box should ring, and placing a higher one should ring higher.
const placed = await page.evaluate(async () => {
  const a = window.__sq.audio;
  let peak = 0;
  a.place(0);
  a.place(4);
  const until = performance.now() + 900;
  while (performance.now() < until) {
    peak = Math.max(peak, a.level());
    await new Promise((r) => setTimeout(r, 16));
  }
  return Number(peak.toFixed(4));
});
console.log('place      ', placed, placed > 0.001 ? 'AUDIBLE' : 'SILENT');

// Muting must actually silence the output.
await page.evaluate(() => window.__sq.audio.setMuted(true));
await new Promise((r) => setTimeout(r, 500));
const muted = await peakOver(1200, 'win');
console.log('muted      ', muted, muted < 0.001 ? 'SILENT (correct)' : 'STILL AUDIBLE (bug)');

await page.evaluate(() => window.__sq.audio.setMuted(false));
await new Promise((r) => setTimeout(r, 400));
const unmuted = await peakOver(1500, null);
console.log('unmuted    ', unmuted, unmuted > 0.001 ? 'AUDIBLE' : 'SILENT');

console.log('\nerrors:', errors.length ? errors : 'none');
await browser.close();
