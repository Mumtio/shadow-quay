/*
 * The listing photograph has to show the walls.
 *
 * Everything on the quay arrives by animation and the walls arrive last, so
 * a picture taken on a timer used to race them: some sketches were listed
 * with a photograph of open water. This takes one the instant the page is
 * up — the worst moment there is — and one a long way after the arrival has
 * finished, and insists the two are the same picture.
 */
import puppeteer from 'puppeteer-core';
import { writeFileSync, mkdirSync } from 'node:fs';
// PORT lets a second harness run beside a stale one.
const HOST=`http://localhost:${process.env.PORT??7337}`;

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const OUT = '.screenshots/shot-test';
mkdirSync(OUT, { recursive: true });

const b = await puppeteer.launch({
  executablePath: CHROME, headless: true,
  args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader'],
});
const errs = [];
const p = await b.newPage();
p.on('pageerror', e => errs.push('pageerror: ' + (e.stack || e.message)));
p.on('console', m => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
await p.setViewport({ width: 900, height: 700 });

await p.goto(`${HOST}/?date=2027-04-11`, { waitUntil: 'domcontentloaded' });
// The earliest moment the game can be asked for anything at all.
await p.waitForFunction(() => window.__sq && window.__sq.puzzle, { timeout: 30000 });

const save = (name, dataUrl) => {
  const head = /^data:image\/(png|jpeg);base64,/.exec(dataUrl || '');
  if (!head) return null;
  const file = `${OUT}/${name}.${head[1] === 'png' ? 'png' : 'jpg'}`;
  writeFileSync(file, Buffer.from(dataUrl.slice(head[0].length), 'base64'));
  return file;
};

const opBefore = await p.evaluate(() => window.__sq.wallOp());
const clockAt = await p.evaluate(() => window.__sq.clock().since);
const early = await p.evaluate(() => window.__sq.shot());
const opAfterSettle = await p.evaluate(() => window.__sq.wallOp());
save('early', early);

// Now let the arrival finish on its own and take the same picture again.
await p.waitForFunction(() => window.__sq.clock().since > 4, { timeout: 60000 });
const late = await p.evaluate(() => window.__sq.shot());
save('late', late);

/* How different are the two photographs? Decoded in the page, where there
 * is a canvas to decode them with. */
const diff = await p.evaluate(async (a, c) => {
  const load = src => new Promise((res, rej) => {
    const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = src;
  });
  const [ia, ic] = await Promise.all([load(a), load(c)]);
  const W = 160, H = Math.round(W * ia.height / ia.width);
  const px = im => {
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const g = cv.getContext('2d'); g.drawImage(im, 0, 0, W, H);
    return g.getImageData(0, 0, W, H).data;
  };
  const da = px(ia), dc = px(ic);
  let sum = 0, worst = 0;
  for (let n = 0; n < da.length; n += 4) {
    const d = (Math.abs(da[n] - dc[n]) + Math.abs(da[n + 1] - dc[n + 1]) + Math.abs(da[n + 2] - dc[n + 2])) / 3;
    sum += d; if (d > worst) worst = d;
  }
  return { mean: +(sum / (da.length / 4)).toFixed(2), worst };
}, early, late);

const opts = Object.values(opAfterSettle);
const lateOp = await p.evaluate(() => window.__sq.wallOp());

// Four walls stand around the quay and the two nearest the camera fade out
// of the way, so a settled scene is exactly two of them at full strength.
const standing = opts.filter(o => o >= 0.99).length;
const pass =
  standing === 2 &&
  opts.filter(o => o > 0.01).length === 2 &&
  diff.mean < 6 &&                        // the early photograph is the late one
  errs.length === 0;

console.log(JSON.stringify({
  clockAtEarlyShot: clockAt,
  wallOpBeforeSettle: opBefore,
  wallOpAtCapture: opAfterSettle,
  wallOpLate: lateOp,
  wallsStandingAtCapture: standing,
  earlyVsLate: diff,
  errors: errs,
  pass,
}, null, 2));

await b.close();
process.exit(pass ? 0 : 1);
