/**
 * Renders the post-card art straight out of the game.
 *
 * Reddit draws a Devvit post as a splash card before anyone opens it: a
 * background, an icon, a title and a button. Rather than draw those by hand
 * they are screenshots of the real quay with the interface hidden, so the
 * card can never drift away from what the game actually looks like.
 *
 *   npm run serve        (in another terminal)
 *   npm run splash
 */
import puppeteer from 'puppeteer-core';
import { mkdirSync } from 'node:fs';

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PORT = process.env.PORT ?? 7337;
const OUT = 'src/client/public';
mkdirSync(OUT, { recursive: true });

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader'],
});

/** A level whose solid is pretty rather than puzzling, purely for the picture. */
const POSE = '1.0.1 2.0.1 1.0.2 2.0.2 1.1.1 2.1.2 1.2.1 0.0.1 3.0.2 1.0.3 2.0.0';

async function shoot(name, theme, width, height) {
  const page = await browser.newPage();
  await page.setViewport({ width, height, deviceScaleFactor: 1 });
  const url =
    `http://localhost:${PORT}/?level=${encodeURIComponent(POSE)}&n=4&theme=${theme}` +
    `&title=${encodeURIComponent('Shadow Quay')}&by=shadowquay`;
  await page.goto(url, { waitUntil: 'networkidle2', timeout: 60000 });
  await page.waitForFunction(() => !document.getElementById('boot').classList.contains('show'), {
    timeout: 30000,
  });
  // Dismiss the title card, then let the quay finish rising. The scene clock
  // runs on frames, not on wall time, so wait on the clock itself.
  await page.evaluate(() => document.getElementById('bPlay').click());
  await page.waitForFunction(() => window.__sq.clock().since > 4, { timeout: 120000 });
  // Stack the pose, so the card shows a quay with something on it.
  await page.evaluate((cells) => {
    cells.split(' ').forEach((c) => {
      const [i, j, k] = c.split('.').map(Number);
      window.__sq.place(i, j, k);
    });
  }, POSE);
  await new Promise((r) => setTimeout(r, 900));
  await page.evaluate(() => {
    document.getElementById('ui').style.display = 'none';
  });
  await new Promise((r) => setTimeout(r, 400));
  await page.screenshot({ path: `${OUT}/${name}.png` });
  await page.close();
  console.log(`${OUT}/${name}.png  ${width}x${height}`);
}

await shoot('splash-quay', 'quay', 1200, 800);
await shoot('splash-blossom', 'blossom', 1200, 800);
await shoot('icon', 'quay', 512, 512);

await browser.close();
