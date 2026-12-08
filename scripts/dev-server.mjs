/**
 * Local harness for Shadow Quay.
 *
 * Serves `dist/client` and stands in for the Devvit server: the same puzzle
 * generator and the same verification, with an in-memory store instead of
 * Redis and nobody's Reddit account involved. Useful for playing with the
 * game without a playtest subreddit.
 *
 *   npm run build && npm run serve      →  http://localhost:7337
 *
 * Pass a date to play any day's sketch:  http://localhost:7337/?date=2026-12-25
 * Add &practice=1 to see how a practice post is labelled.
 *
 * A post's data has no local equivalent, so a hand-made sketch rides in the
 * query string instead: publishing one from the builder prints the link that
 * plays it, exactly as the real server hands back a post url.
 */

import { createServer } from 'node:http';
import { mkdirSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';

import {
  GRADE_LABEL,
  checkCustomSolid,
  customPuzzle,
  gradeFor,
  msUntilNextDay,
  packCells,
  puzzleFor,
  randomName,
  resultCard,
  unpackCells,
  utcDateString,
  verifySolution,
} from '../src/shared/puzzle.ts';

const PORT = Number(process.env.PORT ?? 7337);
const ROOT = resolve(import.meta.dirname, '..', 'dist', 'client');
const PLAYER = process.env.DEV_USER ?? 'dev_player';
const SHOTS = '.screenshots/posted';

/*
 * What the live server would report about a post's standing in the feed.
 * ?feed=held or ?feed=unknown makes this harness act like a subreddit whose
 * spam filter grabbed the post, which is the case worth being able to see.
 */
const feedState = (url) => url.searchParams.get('feed') || 'live';

/**
 * Reddit's media service has no local equivalent, so an uploaded drawing is
 * written to disk instead and the file path stands in for the hosted URL.
 * That way the thing that would have been posted can actually be looked at.
 */
function keepShot(body, name) {
  const shot = typeof body?.shot === 'string' ? body.shot : null;
  const head = /^data:image\/(png|jpeg);base64,/.exec(shot ?? '');
  if (!head) return null;
  mkdirSync(SHOTS, { recursive: true });
  const file = `${SHOTS}/${name}.${head[1] === 'jpeg' ? 'jpg' : 'png'}`;
  writeFileSync(file, Buffer.from(shot.slice(head[0].length), 'base64'));
  console.log(`[media] saved ${file} (${Math.round(shot.length / 1024)} kB as sent)`);
  return file;
}

/** Stands in for Redis, for as long as the process lives. */
const store = {
  results: new Map(), // `${scope}:${user}` -> result
  board: new Map(), // scope -> Map(user -> boxes)
  player: new Map(), // user -> career
  made: [], // published sketches, oldest first, as the hub's picks
};

const THEMES = ['quay', 'blossom'];

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
};

/** Matches the real server, Content-Length and all, so local behaves like Reddit. */
const sendJson = (res, status, body) => {
  const buf = Buffer.from(JSON.stringify(body ?? {}), 'utf8');
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': String(buf.byteLength),
    'cache-control': 'no-store',
  });
  res.end(buf);
};

async function readBody(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    return {};
  }
}

function career(user) {
  return store.player.get(user) ?? { streak: 0, bestStreak: 0, daysPlayed: 0, lastSolved: null };
}

function community(scope, par) {
  const board = store.board.get(scope) ?? new Map();
  const rows = [...board.entries()].sort((a, b) => a[1] - b[1]);
  return {
    solvers: rows.length,
    parOrBetter: rows.filter(([, boxes]) => boxes <= par).length,
    leaders: rows.slice(0, 10).map(([name, boxes]) => ({ name, boxes })),
  };
}

function dateFrom(url) {
  const asked = url.searchParams.get('date');
  return asked && /^\d{4}-\d{2}-\d{2}$/.test(asked) ? asked : utcDateString();
}

/**
 * The same decision the real server makes from a post's data, taken from the
 * query string instead: which sketch this is, and where its scores live.
 */
function sketchFor(url) {
  const packed = url.searchParams.get('level');
  if (packed) {
    const n = Number(url.searchParams.get('n') ?? 0);
    const check = checkCustomSolid(n, unpackCells(packed));
    if (check.ok) {
      const themeRaw = url.searchParams.get('theme') ?? 'quay';
      const level = {
        n,
        cells: check.cells,
        theme: THEMES.includes(themeRaw) ? themeRaw : 'quay',
        title: url.searchParams.get('title') || 'A hand-made sketch',
        author: url.searchParams.get('by') || '',
      };
      return {
        puzzle: customPuzzle(level),
        date: 'custom',
        isToday: false,
        isPractice: true,
        scope: 'c:' + packed.slice(0, 40),
        custom: level,
        challenge: challengeFrom(url),
      };
    }
  }
  const date = dateFrom(url);
  const isPractice = url.searchParams.get('practice') === '1';
  const aside = isPractice || !!challengeFrom(url);
  return {
    puzzle: puzzleFor(date),
    date,
    isToday: date === utcDateString() && !aside,
    isPractice,
    scope: aside ? 'p:' + date + (isPractice ? ':practice' : ':challenge') : date,
    custom: null,
    challenge: challengeFrom(url),
  };
}

/** Somebody's score, posted to be beaten. */
function challengeFrom(url) {
  if (url.searchParams.get('challenge') !== '1') return null;
  const by = url.searchParams.get('by');
  if (!by) return null;
  return {
    by,
    boxes: Number(url.searchParams.get('chBoxes') ?? 0),
    seconds: Number(url.searchParams.get('chSeconds') ?? 0),
  };
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://localhost:${PORT}`);
  const path = url.pathname;

  /* ---------- the mock API ---------- */

  if (path === '/api/init') {
    const { puzzle, isToday, isPractice, scope, custom, challenge } = sketchFor(url);
    const me = career(PLAYER);
    sendJson(res, 200, {
      puzzle,
      isToday,
      isPractice,
      custom: custom ? { theme: custom.theme, author: custom.author, title: custom.title } : null,
      challenge,
      canBuild: true,
      // ?hub=1 stands in for the pinned post's `hub` post data.
      isHub: url.searchParams.get('hub') === '1',
      // ?shot=1 pretends this is a server-posted sketch with no picture yet,
      // so the backfill runs and drops its photograph in .screenshots/posted.
      wantShot: url.searchParams.get('shot') === '1',
      msUntilNextDay: msUntilNextDay(),
      me: {
        username: PLAYER,
        snoovatar: null,
        streak: me.streak,
        bestStreak: me.bestStreak,
        daysPlayed: me.daysPlayed,
        result: store.results.get(`${scope}:${PLAYER}`) ?? null,
      },
      community: community(scope, puzzle.par),
    });
    return;
  }

  if (path === '/api/solve') {
    const body = await readBody(req);
    const { puzzle, date, scope } = sketchFor(url);
    const cells = body.cells ?? [];
    const check = verifySolution(puzzle, cells);
    if (!check.ok) {
      sendJson(res, 200, { ok: false, reason: check.reason });
      return;
    }
    const boxes = check.boxes;
    const grade = gradeFor(boxes, puzzle.par);
    const key = `${scope}:${PLAYER}`;
    const previous = store.results.get(key) ?? null;
    const improved = !previous || boxes < previous.boxes;
    if (improved) {
      store.results.set(key, {
        boxes,
        hints: body.hints ?? 0,
        seconds: body.seconds ?? 0,
        grade,
        cells,
      });
      if (!store.board.has(scope)) store.board.set(scope, new Map());
      store.board.get(scope).set(PLAYER, boxes);
    }
    if (!previous) {
      const c = career(PLAYER);
      store.player.set(PLAYER, {
        streak: c.streak + 1,
        bestStreak: Math.max(c.bestStreak, c.streak + 1),
        daysPlayed: c.daysPlayed + 1,
        lastSolved: date,
      });
    }
    const me = career(PLAYER);
    sendJson(res, 200, {
      ok: true,
      boxes,
      par: puzzle.par,
      grade,
      gradeLabel: GRADE_LABEL[grade],
      improved,
      firstFinish: !previous,
      me: { username: PLAYER, ...me, result: store.results.get(key) },
      community: community(scope, puzzle.par),
    });
    return;
  }

  if (path === '/api/share') {
    const { puzzle, scope, custom } = sketchFor(url);
    const body = await readBody(req);
    const mine = store.results.get(`${scope}:${PLAYER}`);
    if (!mine) {
      sendJson(res, 200, { ok: false, reason: 'Finish the sketch first.' });
      return;
    }
    const shot = keepShot(body, 'comment-card');
    // Print the comment exactly as Reddit would receive it, so the card can
    // be read here rather than only on a live post.
    console.log('[share] ----------------------------------------');
    console.log(
      resultCard(puzzle, {
        boxes: mine.boxes,
        hints: mine.hints,
        seconds: mine.seconds,
        grade: mine.grade,
        streak: career(PLAYER).streak,
        cells: mine.cells ?? [],
        custom: !!custom,
      }),
    );
    console.log('[share] ----------------------------------------');
    sendJson(res, 200, { ok: true, permalink: '/dev/comment', picture: !!shot });
    return;
  }

  if (path === '/api/hub') {
    const { puzzle, date } = sketchFor(url);
    const com = community(date, puzzle.par);
    const picks = [...store.made]
      .reverse()
      .sort((a, b) => b.plays - a.plays)
      .slice(0, 4);
    sendJson(res, 200, {
      subredditUrl: `http://localhost:${PORT}/`,
      today: {
        date,
        name: puzzle.name,
        puzzle: {
          date: puzzle.date,
          dayNumber: puzzle.dayNumber,
          name: puzzle.name,
          n: puzzle.n,
          targets: puzzle.targets,
          par: puzzle.par,
          anchors: puzzle.anchors,
          blockers: puzzle.blockers,
        },
        solvers: com.solvers,
        parOrBetter: com.parOrBetter,
        // No real post exists locally, so the hub takes its "play it here"
        // branch — which is also what happens before the cron has run.
        url: null,
      },
      picks,
    });
    return;
  }

  if (path === '/api/browse') {
    sendJson(res, 200, {
      sketches: [...store.made].reverse().map((m) => ({
        title: m.title,
        by: m.by,
        theme: m.theme,
        par: m.puzzle.par,
        n: m.puzzle.n,
        shot: m.shot,
        plays: m.plays,
        url: m.url,
        mine: false,
      })),
      total: store.made.length,
    });
    return;
  }

  if (path === '/api/shot') {
    const file = keepShot(await readBody(req), 'backfill');
    sendJson(res, 200, { ok: !!file });
    return;
  }

  if (path === '/api/random') {
    const pool = store.made;
    sendJson(res, 200, {
      ok: true,
      url: pool.length ? pool[Math.floor(Math.random() * pool.length)].url : `http://localhost:${PORT}/`,
    });
    return;
  }

  if (path === '/api/played') {
    sendJson(res, 200, { ok: true });
    return;
  }

  if (path === '/api/create-level') {
    const body = await readBody(req);
    // Reddit's media service has no local equivalent, so the builder's
    // picture is written to disk and served straight back from there.
    const shotFile = keepShot(body, `sketch-${store.made.length + 1}`);
    const shotUrl = shotFile ? '/' + shotFile.split(/[\/]/).join('/') : null;
    const check = checkCustomSolid(Number(body.n ?? 0), body.cells ?? []);
    if (!check.ok) {
      sendJson(res, 200, { ok: false, reason: check.reason });
      return;
    }
    const packed = packCells(check.cells);
    const themeRaw = typeof body.theme === 'string' ? body.theme : 'quay';
    const theme = THEMES.includes(themeRaw) ? themeRaw : 'quay';
    const title = (typeof body.title === 'string' ? body.title : '').replace(/\s+/g, ' ').trim().slice(0, 60)
      || randomName(packed);
    const level = { n: Number(body.n), cells: check.cells, theme, title, author: PLAYER };
    const puzzle = customPuzzle(level);
    const link =
      `http://localhost:${PORT}/?level=${encodeURIComponent(packed)}&n=${body.n}` +
      `&theme=${theme}&title=${encodeURIComponent(title)}&by=${PLAYER}`;
    store.made.push({
      title,
      by: PLAYER,
      theme,
      shot: shotUrl,
      puzzle: {
        date: puzzle.date,
        dayNumber: puzzle.dayNumber,
        name: puzzle.name,
        n: puzzle.n,
        targets: puzzle.targets,
        par: puzzle.par,
        anchors: puzzle.anchors,
        blockers: puzzle.blockers,
      },
      // There is no post to open here, so a pick's play count is invented
      // once and kept, which is enough to see the ranking work.
      plays: Math.floor(Math.random() * 400),
      url: link,
    });
    console.log(`[level] ${PLAYER} published "${title}" — par ${puzzle.par}`);
    console.log(`[level] play it: ${link}`);
    sendJson(res, 200, { ok: true, par: puzzle.par, title, url: link, feed: feedState(url) });
    return;
  }

  if (path === '/api/challenge') {
    const { puzzle, scope, custom } = sketchFor(url);
    keepShot(await readBody(req), 'challenge-card');
    const mine = store.results.get(`${scope}:${PLAYER}`);
    if (!mine) {
      sendJson(res, 200, { ok: false, reason: 'Finish the sketch first.' });
      return;
    }
    const q = new URLSearchParams();
    if (custom) {
      q.set('level', packCells(custom.cells));
      q.set('n', String(custom.n));
      q.set('theme', custom.theme);
      q.set('title', custom.title);
    } else {
      q.set('date', puzzle.date);
    }
    q.set('challenge', '1');
    q.set('by', PLAYER);
    q.set('chBoxes', String(mine.boxes));
    q.set('chSeconds', String(mine.seconds));
    const link = `http://localhost:${PORT}/?${q}`;
    console.log(`[challenge] ${PLAYER}: ${mine.boxes} boxes on ${puzzle.name}`);
    console.log(`[challenge] play it: ${link}`);
    sendJson(res, 200, { ok: true, url: link, feed: feedState(url) });
    return;
  }

  if (path === '/api/follow') {
    sendJson(res, 200, { ok: true });
    return;
  }

  if (path.startsWith('/api/') || path.startsWith('/internal/')) {
    sendJson(res, 404, { error: 'no such endpoint' });
    return;
  }

  /* ---------- static files ---------- */

  // The pictures builders "uploaded". They live beside the project rather
  // than in the build, so they are served from their own root.
  if (path.startsWith(`/${SHOTS}/`)) {
    const shotRoot = resolve(import.meta.dirname, '..', SHOTS);
    const want = resolve(shotRoot, path.slice(SHOTS.length + 2));
    if (!want.startsWith(shotRoot)) {
      res.writeHead(403).end('no');
      return;
    }
    try {
      const body = await readFile(want);
      res.writeHead(200, { 'content-type': MIME[extname(want)] ?? 'application/octet-stream' });
      res.end(body);
    } catch {
      res.writeHead(404).end('no such picture');
    }
    return;
  }


  const rel = path === '/' ? 'index.html' : normalize(path).replace(/^[/\\]+/, '');
  const file = join(ROOT, rel);
  if (!file.startsWith(ROOT)) {
    res.writeHead(403).end('no');
    return;
  }
  try {
    const body = await readFile(file);
    res.writeHead(200, {
      'content-type': MIME[extname(file)] ?? 'application/octet-stream',
      'cache-control': 'no-store',
    });
    res.end(body);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain' }).end('not found');
  }
});

server.listen(PORT, () => {
  console.log(`Shadow Quay harness on http://localhost:${PORT}`);
  console.log(`serving ${ROOT} as u/${PLAYER}`);
});
