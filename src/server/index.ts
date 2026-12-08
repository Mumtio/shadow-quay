/* =====================================================================
   Shadow Quay — server
   ---------------------------------------------------------------------
   Owns the three things the client must not be trusted with: which day it
   is, whether a build really matches, and everybody's streaks.
   ===================================================================== */

import { createServer, context, getServerPort, media, redis, reddit } from '@devvit/web/server';
import { RichTextBuilder } from '@devvit/shared-types/richtext/RichTextBuilder.js';
import type { IncomingMessage, ServerResponse } from 'node:http';

import {
  CUSTOM_MAX_N,
  CUSTOM_MIN_N,
  GRADE_LABEL,
  checkCustomSolid,
  customPuzzle,
  formatSeconds,
  gradeFor,
  msUntilNextDay,
  packCells,
  puzzleFor,
  randomName,
  resultCard,
  STARTERS,
  unpackCells,
  utcDateString,
  verifySolution,
  type Cell,
  type CustomLevel,
  type Grade,
  type Puzzle,
} from '../shared/puzzle.js';

/** The scenes a hand-made sketch may be set in. Anything else falls back. */
const THEMES = ['quay', 'blossom'];

/** Somebody's score, posted to be beaten. */
type Challenge = { by: string; boxes: number; seconds: number };

/* ---------- small helpers -------------------------------------------- */

const DAY_MS = 86400000;

function previousDate(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d) - DAY_MS).toISOString().slice(0, 10);
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    // A build is a few kB, but a share also carries a picture of it, which
    // is a few hundred. Anything past a megabyte is not a real request.
    if (size > 1024 * 1024) throw new Error('payload too large');
    chunks.push(chunk as Buffer);
  }
  if (!chunks.length) return {};
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/**
 * Devvit refuses a nonempty response that arrives without a Content-Length, so
 * every reply is measured up front rather than left to chunked encoding.
 *
 * The headers go on with `setHeader` rather than inside `writeHead`: the
 * deployed runtime does not reliably pick up the header object form, which is
 * what made installs fail with a null Content-Length.
 */
function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body ?? {});
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('content-length', Buffer.byteLength(text, 'utf8'));
  res.setHeader('cache-control', 'no-store');
  res.statusCode = status;
  res.end(text);
}

const asInt = (v: unknown, fallback = 0): number => {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? Math.floor(n) : fallback;
};

/* ---------- redis keys ----------------------------------------------- */

/**
 * Scores hang off a scope rather than a date, because a hand-made sketch is
 * not a day: every custom post keeps its own board under its own post id,
 * while the dailies keep theirs under the date as they always have.
 */
const K = {
  /** Which post holds a given day, so the cron never posts twice. */
  post: (date: string) => `post:${date}`,
  /** Everyone who finished that sketch, scored by boxes used (lower is better). */
  board: (scope: string) => `board:${scope}`,
  /** How many finished it. */
  solvers: (scope: string) => `solvers:${scope}`,
  /** How many finished it in par or better. */
  parOrBetter: (scope: string) => `parcount:${scope}`,
  /** Per-player record for one sketch. */
  result: (scope: string, user: string) => `res:${scope}:${user}`,
  /** Per-player career: streak, best streak, last day solved, days played. */
  player: (user: string) => `player:${user}`,
  /* --- the hub's raw material --------------------------------------- *
   * A hand-made sketch lives entirely inside its own post, which is what
   * keeps it cheap. The hub, though, has to list sketches it is not
   * standing in, so publishing also drops a copy here: an id in a sorted
   * set to enumerate, a card's worth of detail to draw, and a counter to
   * rank by. Nothing here is load-bearing — lose it all and every post
   * still plays, the hub just has nothing to show.
   */
  /** Every published sketch's post id, scored by when it went up. */
  made: 'made:ids',
  /** What the hub needs to draw one sketch's card. */
  madeCard: (postId: string) => `made:${postId}`,
  /** How many times a post has been opened. */
  plays: (postId: string) => `plays:${postId}`,
  /** Set once the hand-carved sketches have been put up. */
  startersPosted: 'made:starters',
  /** A day's puzzle, frozen the first time it is drawn. */
  puzzle: (date: string) => `puzzle:${date}`,
};

/**
 * A day's puzzle, exactly as it was first served. The generator is free to
 * change between uploads; a day that has already been played must not change
 * with it, or the same post ends up holding two different sketches.
 */
async function dailyPuzzle(date: string): Promise<Puzzle> {
  try {
    const saved = await redis.get(K.puzzle(date));
    if (saved) {
      const p = JSON.parse(saved) as Puzzle;
      if (p && p.date === date && p.targets && p.n) return p;
    }
  } catch (err) {
    console.error('could not read the saved puzzle for', date, err);
  }
  const fresh = puzzleFor(date);
  try {
    // First one in wins, so two players arriving together still agree.
    await redis.set(K.puzzle(date), JSON.stringify(fresh), { nx: true });
    const saved = await redis.get(K.puzzle(date));
    if (saved) return JSON.parse(saved) as Puzzle;
  } catch (err) {
    console.error('could not save the puzzle for', date, err);
  }
  return fresh;
}

/* ---------- the day in play ------------------------------------------ */

/**
 * Which puzzle this request is about. A post pins its own date when it is
 * created, so yesterday's post keeps yesterday's sketch and stays playable.
 */
async function puzzleForRequest(): Promise<{
  puzzle: Puzzle;
  today: string;
  isToday: boolean;
  isPractice: boolean;
  /** Where this sketch's scores live. */
  scope: string;
  /** Set when the post holds a sketch somebody built by hand. */
  custom: CustomLevel | null;
  /** Set when the post is somebody's score, put up to be beaten. */
  challenge: Challenge | null;
}> {
  const today = utcDateString();
  const data = context.postData ?? {};

  const challenge =
    data['challenge'] === '1' && typeof data['by'] === 'string'
      ? { by: data['by'], boxes: asInt(data['chBoxes']), seconds: asInt(data['chSeconds']) }
      : null;

  // A hand-made sketch travels inside its own post and belongs to no day.
  const packed = data['level'];
  if (typeof packed === 'string' && packed.length) {
    const n = asInt(data['n'], 0);
    const check = checkCustomSolid(n, unpackCells(packed));
    if (check.ok) {
      const themeRaw = typeof data['theme'] === 'string' ? data['theme'] : 'quay';
      const level: CustomLevel = {
        n,
        cells: check.cells,
        theme: THEMES.includes(themeRaw) ? themeRaw : 'quay',
        title: typeof data['title'] === 'string' && data['title'] ? data['title'] : 'A hand-made sketch',
        author: typeof data['by'] === 'string' ? data['by'] : '',
      };
      return {
        puzzle: customPuzzle(level),
        today,
        isToday: false,
        isPractice: true,
        scope: `c:${context.postId ?? 'unknown'}`,
        custom: level,
        challenge,
      };
    }
  }

  const pinned = data['date'];
  const date = typeof pinned === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(pinned) ? pinned : today;
  const isPractice = data['practice'] === '1';
  // Neither a practice sketch nor a challenge is ever "today": both keep
  // their own board, and neither can move anybody's streak.
  const aside = isPractice || !!challenge;
  return {
    puzzle: await dailyPuzzle(date),
    today,
    isToday: date === today && !aside,
    isPractice,
    scope: aside ? `p:${context.postId ?? date}` : date,
    custom: null,
    challenge,
  };
}

/** The board sizes a hand-made sketch may use, for the builder's size picker. */
const CUSTOM_SIZES = Array.from(
  { length: CUSTOM_MAX_N - CUSTOM_MIN_N + 1 },
  (_, q) => CUSTOM_MIN_N + q,
);

/** Everything the client needs to draw a puzzle, minus the answer. */
function publicPuzzle(p: Puzzle) {
  return {
    date: p.date,
    dayNumber: p.dayNumber,
    name: p.name,
    n: p.n,
    targets: p.targets,
    par: p.par,
    anchors: p.anchors,
    blockers: p.blockers,
  };
}

/* ---------- player + community reads --------------------------------- */

type PlayerState = {
  streak: number;
  bestStreak: number;
  daysPlayed: number;
  lastSolved: string | null;
};

async function readPlayer(user: string | undefined): Promise<PlayerState> {
  const empty: PlayerState = { streak: 0, bestStreak: 0, daysPlayed: 0, lastSolved: null };
  if (!user) return empty;
  const h = await redis.hGetAll(K.player(user));
  if (!h || !Object.keys(h).length) return empty;
  return {
    streak: asInt(h['streak']),
    bestStreak: asInt(h['bestStreak']),
    daysPlayed: asInt(h['daysPlayed']),
    lastSolved: h['lastSolved'] ?? null,
  };
}

type DayResult = {
  boxes: number;
  hints: number;
  seconds: number;
  grade: Grade;
  /** The build as submitted, so the card can be drawn again later. */
  cells: Cell[];
} | null;

/*
 * Builds are stored as "i.j.k i.j.k ...", the same packing a hand-made level
 * travels in — see packCells / unpackCells in the shared module. A 6x6x6
 * board tops out at a couple of kilobytes that way, small enough to keep
 * beside the score and enough to redraw the card later.
 */

async function readResult(date: string, user: string | undefined): Promise<DayResult> {
  if (!user) return null;
  const h = await redis.hGetAll(K.result(date, user));
  if (!h || !Object.keys(h).length) return null;
  return {
    boxes: asInt(h['boxes']),
    hints: asInt(h['hints']),
    seconds: asInt(h['seconds']),
    grade: (h['grade'] as Grade) ?? 'solved',
    cells: unpackCells(h['cells']),
  };
}

async function readCommunity(date: string, limit = 10) {
  const [solvers, parOrBetter, top] = await Promise.all([
    redis.get(K.solvers(date)),
    redis.get(K.parOrBetter(date)),
    redis.zRange(K.board(date), 0, limit - 1, { by: 'rank' }),
  ]);
  return {
    solvers: asInt(solvers),
    parOrBetter: asInt(parOrBetter),
    leaders: (top ?? []).map((m) => ({ name: m.member, boxes: Math.round(m.score) })),
  };
}

/* ---------- streaks --------------------------------------------------- */

/**
 * Advance the player's streak. Only today's sketch can extend a streak —
 * catching up on the archive is welcome but does not rewrite history.
 */
async function bumpStreak(user: string, date: string, isToday: boolean): Promise<PlayerState> {
  const before = await readPlayer(user);
  const daysPlayed = before.daysPlayed + 1;

  if (!isToday) {
    await redis.hSet(K.player(user), { daysPlayed: String(daysPlayed) });
    return { ...before, daysPlayed };
  }

  const streak = before.lastSolved === previousDate(date) ? before.streak + 1 : 1;
  const bestStreak = Math.max(before.bestStreak, streak);
  const next: PlayerState = { streak, bestStreak, daysPlayed, lastSolved: date };
  await redis.hSet(K.player(user), {
    streak: String(streak),
    bestStreak: String(bestStreak),
    daysPlayed: String(daysPlayed),
    lastSolved: date,
  });
  return next;
}

/** A quiet streak badge beside the player's name. Never worth failing a solve over. */
async function tryStreakFlair(user: string, streak: number): Promise<void> {
  try {
    const subredditName = context.subredditName;
    if (!subredditName || streak < 2) return;
    await reddit.setUserFlair({
      subredditName,
      username: user,
      text: `${streak}-day streak`,
      backgroundColor: '#e6a63c',
      textColor: 'dark',
    });
  } catch {
    /* flair is a nicety; a locked-down subreddit must not break the game */
  }
}

/* ---------- pictures of a build --------------------------------------
   The client can draw its own build, but a Reddit comment carries markdown
   and a post card carries a URL, so a drawing has to become a hosted image
   before either can show it.
   ---------------------------------------------------------------------- */

/** As much PNG as is worth sending: well under the body cap, well over need. */
const SHOT_LIMIT = 900 * 1024;

function readShot(body: Record<string, unknown>): string | null {
  const shot = body['shot'];
  if (typeof shot !== 'string') return null;
  if (!/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(shot)) return null;
  if (shot.length > SHOT_LIMIT) {
    console.error(`drawing too large to upload: ${Math.round(shot.length / 1024)} kB`);
    return null;
  }
  return shot;
}

/**
 * Hand a drawing to Reddit's media service and get a URL back.
 *
 * Whether the service will take a data URI is the open question here — the
 * API asks for something "fetch-able" and says nothing either way. So this
 * never throws and never blocks: a picture that will not upload simply
 * leaves the caller to post the words-only version it already has.
 */
async function uploadShot(shot: string | null): Promise<string | null> {
  if (!shot) return null;
  try {
    const asset = await media.upload({ url: shot, type: 'image' });
    return asset.mediaUrl ?? null;
  } catch (err) {
    console.error('media upload refused the drawing', err);
    return null;
  }
}

/* ---------- the splash card ------------------------------------------
   Reddit draws a Devvit post as a card in the feed long before anyone
   opens it: a background, an icon, a heading, a line of copy and the
   button. All of it rides in the post's own data under `devvit.splash`,
   so the card can say what this particular sketch is rather than what
   the app is.
   ---------------------------------------------------------------------- */

type Splash = {
  title: string;
  description: string;
  buttonLabel?: string;
  theme?: string;
  /** A hosted picture to use instead of the painted scene. */
  background?: string | null;
};

/** The whole `devvit` block of a post's data. */
function splashData(s: Splash) {
  return {
    devvit: {
      splash: {
        appDisplayName: 'Shadow Quay',
        appIconUri: 'icon.png',
        backgroundUri: s.background || (s.theme === 'blossom' ? 'splash-blossom.png' : 'splash-quay.png'),
        buttonLabel: s.buttonLabel ?? "LET'S BUILD",
        title: s.title,
        description: s.description,
      },
    },
  };
}

/**
 * A post's data is capped at two kilobytes and a hand-made level has to fit
 * inside that budget alongside the card. Realistic solids are a few hundred
 * bytes, so this only ever fires on something pathological — but it fires
 * before Reddit does, with a sentence a builder can act on.
 */
const POST_DATA_LIMIT = 2048;
function postDataFits(data: unknown): boolean {
  return Buffer.byteLength(JSON.stringify(data ?? {}), 'utf8') < POST_DATA_LIMIT - 64;
}

/* ---------- posting --------------------------------------------------- */

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * See a post the app just made all the way into the feed.
 *
 * A post submitted through an app is exactly as liable to the subreddit's
 * spam filter as one typed into the box, and a filtered post is invisible
 * everywhere except the mod queue — which, from the builder's side, looks
 * precisely like a post that never happened. Reddit returns the post
 * either way, so the app cannot tell the difference without asking.
 *
 * It is a moderator where it is installed, so it asks, and lets its own
 * game posts through. The filter can also land a moment *after* the post
 * does, so one look is not enough; it checks again before giving up.
 *
 * Returns what actually became of the post, so whoever posted it can be
 * told the truth instead of being congratulated on nothing.
 */
type FeedState = 'live' | 'held' | 'unknown';
async function seeIntoFeed(postId: string, looks = 3): Promise<FeedState> {
  let clean = false;
  let held = false;
  for (let look = 0; look < looks; look++) {
    if (look) await sleep(700);
    try {
      const post = await reddit.getPostById(postId as `t3_${string}`);
      clean = !post.removed && !post.spam;
      // Clean is not the end of it on the first look, because the filter
      // can land a moment after the post does. Look again.
      if (clean) continue;
      held = true;
      await post.approve();
      clean = true;
    } catch (err) {
      console.error('could not see the post into the feed', err);
      return clean ? 'live' : 'unknown';
    }
  }
  if (held) console.log(`${postId} was filtered on the way in and has been approved`);
  return clean ? 'live' : 'held';
}

async function createDailyPost(date: string, subredditName: string): Promise<string> {
  const existing = await redis.get(K.post(date));
  if (existing) return existing;

  const puzzle = await dailyPuzzle(date);
  const post = await reddit.submitCustomPost({
    subredditName,
    title: `Shadow Quay #${puzzle.dayNumber} — ${puzzle.name}`,
    postData: {
      date,
      ...splashData({
        title: puzzle.name,
        description: `Sketch #${puzzle.dayNumber} \u00b7 par ${puzzle.par} boxes. Match all three shadows.`,
      }),
    },
    textFallback: {
      text:
        `Shadow Quay #${puzzle.dayNumber}: ${puzzle.name}. Stack boxes on the quay until ` +
        `their shadows match both walls and the deck — today's par is ${puzzle.par} boxes. ` +
        `Open this post in the Reddit app to play.`,
    },
  });

  await seeIntoFeed(post.id);
  // Keep the mapping for a good while so the archive stays coherent.
  await redis.set(K.post(date), post.id);
  await redis.expire(K.post(date), 60 * 60 * 24 * 120);
  return post.id;
}

/**
 * A one-off sketch that is not the sketch of the day: a different puzzle every
 * time, posted on demand, with no bearing on anyone's streak.
 *
 * It borrows a date far enough in the future that it will not collide with a
 * real daily for years, which is what makes each one a fresh puzzle.
 */
async function createPracticePost(subredditName: string): Promise<{ id: string; name: string }> {
  const offset = 500 + Math.floor(Math.random() * 3000);
  const date = new Date(Date.now() + offset * DAY_MS).toISOString().slice(0, 10);
  const puzzle = await dailyPuzzle(date);

  const post = await reddit.submitCustomPost({
    subredditName,
    title: `Shadow Quay — practice: ${puzzle.name}`,
    postData: {
      date,
      practice: '1',
      ...splashData({
        title: puzzle.name,
        description: `A practice sketch \u00b7 par ${puzzle.par} boxes. No streak at stake.`,
      }),
    },
    textFallback: {
      text:
        `A practice Shadow Quay: ${puzzle.name}. Stack boxes on the quay until their ` +
        `shadows match both walls and the deck — par is ${puzzle.par} boxes. ` +
        `Open this post in the Reddit app to play.`,
    },
  });
  await seeIntoFeed(post.id);
  return { id: post.id, name: puzzle.name };
}

/* ---------- routes ---------------------------------------------------- */

type Handler = (req: IncomingMessage, res: ServerResponse) => Promise<void>;

/*
 * Which generation of picture a sketch is carrying.
 *
 * The first batch was photographed on a timer, and the timer sometimes beat
 * the quay out of the water: those sketches are listed with a picture of
 * open sea and no walls in it. Stamping each picture with the pipeline that
 * took it means a sketch holding an older one counts as having none, and
 * the next person through the door quietly replaces it. Bump this whenever
 * the way a picture is taken changes.
 */
const SHOT_GEN = '2';

/**
 * Is this post a listed sketch that wants a picture?
 *
 * True when it has never had one, and also when the one it has was taken by
 * an older pipeline than the client now running.
 */
async function needsShot(): Promise<boolean> {
  const postId = context.postId;
  if (!postId) return false;
  try {
    const card = await redis.hGetAll(K.madeCard(postId));
    if (!card || card['shot'] === undefined) return false;
    return !card['shot'] || card['shotGen'] !== SHOT_GEN;
  } catch {
    return false;
  }
}

/** GET /api/init — the puzzle, the player's standing, and how the day is going. */
const handleInit: Handler = async (_req, res) => {
  const { puzzle, isToday, isPractice, scope, custom, challenge } = await puzzleForRequest();
  const user = context.username;
  const [player, mine, community] = await Promise.all([
    readPlayer(user),
    readResult(scope, user),
    readCommunity(scope),
  ]);

  sendJson(res, 200, {
    puzzle: publicPuzzle(puzzle),
    isToday,
    isPractice,
    custom: custom ? { theme: custom.theme, author: custom.author, title: custom.title } : null,
    challenge,
    // The pinned front door carries no sketch, so the client draws the hub
    // instead of the title card. Everything else about init still applies:
    // the hub opens today's sketch in place when nobody has posted it yet.
    isHub: context.postData?.['hub'] === '1',
    // A listed sketch whose thumbnail was never taken. The client offers one.
    wantShot: await needsShot(),
    canBuild: !!context.subredditName,
    customSizes: CUSTOM_SIZES,
    msUntilNextDay: msUntilNextDay(),
    me: {
      username: user ?? null,
      snoovatar: context.snoovatar ?? null,
      streak: player.streak,
      bestStreak: player.bestStreak,
      daysPlayed: player.daysPlayed,
      result: mine,
    },
    community,
  });
};

/** POST /api/solve — check a build, then record it. */
const handleSolve: Handler = async (req, res) => {
  const body = await readJson(req);
  const { puzzle, isToday, scope } = await puzzleForRequest();

  const rawCells = Array.isArray(body['cells']) ? body['cells'] : [];
  if (rawCells.length > 512) {
    sendJson(res, 400, { ok: false, reason: 'too many boxes' });
    return;
  }
  const cells = rawCells.map((c) =>
    Array.isArray(c) ? ([asInt(c[0], -1), asInt(c[1], -1), asInt(c[2], -1)] as Cell) : ([-1, -1, -1] as Cell),
  );

  const check = verifySolution(puzzle, cells);
  if (!check.ok) {
    sendJson(res, 200, { ok: false, reason: check.reason });
    return;
  }

  const hints = Math.max(0, Math.min(99, asInt(body['hints'])));
  const seconds = Math.max(0, Math.min(86400, asInt(body['seconds'])));
  const boxes = check.boxes;
  const grade = gradeFor(boxes, puzzle.par);
  const user = context.username;

  // Logged out: the build is valid and we say so, but there is nobody to credit.
  if (!user) {
    const community = await readCommunity(scope);
    sendJson(res, 200, {
      ok: true,
      boxes,
      par: puzzle.par,
      grade,
      gradeLabel: GRADE_LABEL[grade],
      anonymous: true,
      me: { streak: 0, bestStreak: 0, result: { boxes, hints, seconds, grade, cells } },
      community,
    });
    return;
  }

  const previous = await readResult(scope, user);
  const improved = !previous || boxes < previous.boxes;

  if (improved) {
    await redis.hSet(K.result(scope, user), {
      boxes: String(boxes),
      hints: String(hints),
      seconds: String(seconds),
      grade,
      cells: packCells(cells),
    });
    // Lower score wins, so the plain ascending leaderboard is already correct.
    await redis.zAdd(K.board(scope), { member: user, score: boxes });
  }

  let player = await readPlayer(user);
  if (!previous) {
    // First finish of this day: count it once, for the day and for the streak.
    await redis.incrBy(K.solvers(scope), 1);
    if (boxes <= puzzle.par) await redis.incrBy(K.parOrBetter(scope), 1);
    player = await bumpStreak(user, puzzle.date, isToday);
    await tryStreakFlair(user, player.streak);
  } else if (improved && previous.boxes > puzzle.par && boxes <= puzzle.par) {
    // They came back and got it under par — the day's par tally should reflect that.
    await redis.incrBy(K.parOrBetter(scope), 1);
  }

  const community = await readCommunity(scope);
  const best = improved ? { boxes, hints, seconds, grade, cells } : previous;

  sendJson(res, 200, {
    ok: true,
    boxes,
    par: puzzle.par,
    grade,
    gradeLabel: GRADE_LABEL[grade],
    improved,
    firstFinish: !previous,
    me: {
      username: user,
      streak: player.streak,
      bestStreak: player.bestStreak,
      daysPlayed: player.daysPlayed,
      result: best,
    },
    community,
  });
};

/** POST /api/share — drop the player's result into the post's comments. */
const handleShare: Handler = async (req, res) => {
  const { puzzle, scope, custom } = await puzzleForRequest();
  const user = context.username;
  const postId = context.postId;

  if (!user) {
    sendJson(res, 200, { ok: false, reason: 'Sign in to post your result.' });
    return;
  }
  if (!postId) {
    sendJson(res, 200, { ok: false, reason: 'No post to comment on.' });
    return;
  }

  const mine = await readResult(scope, user);
  if (!mine) {
    sendJson(res, 200, { ok: false, reason: 'Finish the sketch first.' });
    return;
  }

  const body = await readJson(req);
  const player = await readPlayer(user);
  const text = resultCard(puzzle, {
    custom: !!custom,
    boxes: mine.boxes,
    hints: mine.hints,
    seconds: mine.seconds,
    grade: mine.grade,
    streak: player.streak,
    cells: mine.cells,
  });

  /*
   * A picture of the build beats a grid of squares, so the drawing goes up
   * first and the comment is built as richtext around it. Two things can
   * stop that — the media service refusing a data URI, and a subreddit with
   * image comments switched off — and neither should cost anyone their
   * result, so each falls through to the markdown card instead.
   */
  const shotUrl = await uploadShot(readShot(body));
  const heading = `Shadow Quay ${custom ? '' : `#${puzzle.dayNumber} `}\u2014 ${puzzle.name}`;
  const tail = text.split('\n').pop() ?? '';

  let richtext: RichTextBuilder | null = null;
  if (shotUrl) {
    richtext = new RichTextBuilder()
      .paragraph((q) => q.text({ text: heading, formatting: [[1, 0, heading.length]] }))
      .image({ mediaUrl: shotUrl })
      .paragraph((q) => q.text({ text: tail.replace(/\*\*/g, '') }));
  }

  try {
    let comment;
    if (richtext) {
      try {
        comment = await reddit.submitComment({ id: postId, richtext });
      } catch (err) {
        console.error('image comment refused, falling back to the grid', err);
        comment = await reddit.submitComment({ id: postId, text });
        richtext = null;
      }
    } else {
      comment = await reddit.submitComment({ id: postId, text });
    }
    sendJson(res, 200, { ok: true, permalink: comment.permalink, picture: !!richtext });
  } catch (err) {
    sendJson(res, 200, { ok: false, reason: 'Reddit would not take the comment just now.' });
    console.error('submitComment failed', err);
  }
};

/**
 * POST /api/create-level — publish a sketch somebody built by hand.
 *
 * The solid rides inside the new post's own data, so a custom sketch needs
 * no storage of its own and keeps working for as long as the post does. The
 * post goes up under the app account with the builder credited in the title,
 * which keeps the app out of the business of posting as anybody else.
 */
const handleCreateLevel: Handler = async (req, res) => {
  const subredditName = context.subredditName;
  if (!subredditName) {
    sendJson(res, 200, { ok: false, reason: 'No subreddit to post to.' });
    return;
  }
  const user = context.username;
  if (!user) {
    sendJson(res, 200, { ok: false, reason: 'Sign in to Reddit to publish a sketch.' });
    return;
  }

  const body = await readJson(req);
  const n = asInt(body['n'], 0);
  const rawCells = Array.isArray(body['cells']) ? body['cells'] : [];
  if (rawCells.length > 512) {
    sendJson(res, 200, { ok: false, reason: 'That is more blocks than a sketch can hold.' });
    return;
  }
  const cells: Cell[] = rawCells.map((c) =>
    Array.isArray(c)
      ? ([asInt(c[0], -1), asInt(c[1], -1), asInt(c[2], -1)] as Cell)
      : ([-1, -1, -1] as Cell),
  );

  const check = checkCustomSolid(n, cells);
  if (!check.ok) {
    sendJson(res, 200, { ok: false, reason: check.reason });
    return;
  }

  const themeRaw = typeof body['theme'] === 'string' ? body['theme'] : 'quay';
  const theme = THEMES.includes(themeRaw) ? themeRaw : 'quay';
  const packed = packCells(check.cells);

  // A title the builder typed, trimmed to something a post can carry.
  const typed = typeof body['title'] === 'string' ? body['title'].replace(/\s+/g, ' ').trim() : '';
  const title = typed ? typed.slice(0, 60) : randomName(packed);

  const level: CustomLevel = { n, cells: check.cells, theme, title, author: user };
  const puzzle = customPuzzle(level);

  /*
   * The builder's own quay, with the solid left out of shot. It becomes the
   * post’s card in the feed and the sketch’s thumbnail on the front door —
   * which is why the hub never has to render anybody else’s sketch itself.
   * It is a nicety, so a refused upload costs the picture and nothing else.
   */
  const shotUrl = await uploadShot(readShot(body));

  const postData = {
    level: packed,
    n: String(n),
    theme,
    title,
    by: user,
    ...splashData({
      theme,
      background: shotUrl,
      title,
      description: `Built by u/${user} \u00b7 par ${puzzle.par} blocks. Can you match it?`,
    }),
  };
  if (!postDataFits(postData)) {
    sendJson(res, 200, { ok: false, reason: 'That sketch is too big to fit in a post. Try a smaller one.' });
    return;
  }

  try {
    const post = await reddit.submitCustomPost({
      subredditName,
      // The builder's own account, so the post is theirs and not the app's.
      runAs: 'USER',
      // Required whenever a post goes up as the user: the SDK throws
      // before it ever reaches Reddit if this is missing.
      userGeneratedContent: { text: `${title}, a sketch carved by u/${user}.` },
      title: `Shadow Quay — ${title}, by u/${user}`,
      postData,
      textFallback: {
        text:
          `A Shadow Quay sketch built by u/${user}: ${title}. Stack boxes until their ` +
          `shadows match both walls and the deck — par is ${puzzle.par} boxes. ` +
          `Open this post in the Reddit app to play.`,
      },
    });
    // Into the feed, past the spam filter if it took a swing at it.
    const feed = await seeIntoFeed(post.id);

    // Remember it for the hub. Best-effort on purpose: a sketch that posts
    // but does not get listed is a worse day for the hub, not for the builder.
    try {
      await Promise.all([
        redis.zAdd(K.made, { member: post.id, score: Date.now() }),
        redis.hSet(K.madeCard(post.id), {
          level: packed,
          n: String(n),
          theme,
          title,
          by: user,
          par: String(puzzle.par),
          shot: shotUrl ?? '',
          // Taken by the builder's own screen a moment ago, so it is already
          // of this generation and nobody needs to retake it.
          shotGen: SHOT_GEN,
        }),
      ]);
    } catch (err) {
      console.error('could not list the sketch on the hub', err);
    }

    sendJson(res, 200, {
      ok: true,
      par: puzzle.par,
      title,
      feed,
      url: `https://www.reddit.com/r/${subredditName}/comments/${post.id.replace('t3_', '')}/`,
    });
  } catch (err) {
    console.error('create level failed', err);
    sendJson(res, 200, { ok: false, reason: 'Reddit would not take that post just now.' });
  }
};

/**
 * POST /api/challenge — put your finished build up as its own post.
 *
 * The post carries the same sketch you just solved plus the score to beat,
 * so the card in the feed reads "9 boxes on The Amber Pier" and whoever
 * opens it is answering you rather than the calendar. A challenge is never
 * "today" for scoring purposes: it keeps its own board and cannot touch
 * anybody's streak, including the challenger's.
 */
const handleChallenge: Handler = async (req, res) => {
  const subredditName = context.subredditName;
  if (!subredditName) {
    sendJson(res, 200, { ok: false, reason: 'No subreddit to post to.' });
    return;
  }
  const user = context.username;
  if (!user) {
    sendJson(res, 200, { ok: false, reason: 'Sign in to Reddit to post a challenge.' });
    return;
  }

  const { puzzle, scope, custom } = await puzzleForRequest();
  const mine = await readResult(scope, user);
  if (!mine) {
    sendJson(res, 200, { ok: false, reason: 'Finish the sketch first.' });
    return;
  }

  const body = await readJson(req);
  // The card in the feed shows the quay as the challenger left it, when the
  // upload goes through; the painted scene is the fallback either way.
  const shotUrl = await uploadShot(readShot(body));

  // The card asks the question outright. The sketch is named beside it so a
  // feed of challenges does not read as a wall of identical titles.
  const ask = `Can you beat my ${mine.boxes} ${mine.boxes === 1 ? 'block' : 'blocks'} score?`;

  const theme = custom ? custom.theme : 'quay';
  const sketch: Record<string, string> = custom
    ? { level: packCells(custom.cells), n: String(custom.n), theme: custom.theme, title: custom.title }
    : { date: puzzle.date };

  const postData = {
    ...sketch,
    challenge: '1',
    by: user,
    chBoxes: String(mine.boxes),
    chSeconds: String(mine.seconds),
    ...splashData({
      theme,
      background: shotUrl,
      title: ask,
      description: `${puzzle.name} \u00b7 par ${puzzle.par} \u00b7 ${formatSeconds(mine.seconds)} \u00b7 set by u/${user}`,
      buttonLabel: 'BEAT THIS BUILD',
    }),
  };
  if (!postDataFits(postData)) {
    sendJson(res, 200, { ok: false, reason: 'That sketch is too big to post as a challenge.' });
    return;
  }

  try {
    const post = await reddit.submitCustomPost({
      subredditName,
      runAs: 'USER',
      // Required whenever a post goes up as the user: the SDK throws
      // before it ever reaches Reddit if this is missing.
      userGeneratedContent: {
        text: `${puzzle.name} solved in ${mine.boxes} ${mine.boxes === 1 ? 'block' : 'blocks'}.`,
      },
      title: `${ask} \u2014 ${puzzle.name}`,
      postData,
      textFallback: {
        text:
          `u/${user} solved ${puzzle.name} in ${mine.boxes} blocks (par ${puzzle.par}). ` +
          `Open this post in the Reddit app to try to go leaner.`,
      },
    });
    const feed = await seeIntoFeed(post.id);
    sendJson(res, 200, {
      ok: true,
      feed,
      url: `https://www.reddit.com/r/${subredditName}/comments/${post.id.replace('t3_', '')}/`,
    });
  } catch (err) {
    console.error('challenge post failed', err);
    sendJson(res, 200, { ok: false, reason: 'Reddit would not take that post just now.' });
  }
};

/* ---------- the hub --------------------------------------------------
   One pinned post is the community's front door. It holds no sketch of its
   own: it asks for its contents every time it opens, so it is still right
   tomorrow and never needs posting twice.
   ---------------------------------------------------------------------- */

/** How many sketches are weighed for the picks, and how many are shown. */
const PICKS_POOL = 24;
const PICKS_SHOWN = 4;

type Pick = {
  title: string;
  by: string;
  theme: string;
  plays: number;
  url: string;
  /** The picture taken on the builder's quay, if it survived the upload. */
  shot: string | null;
  /** Everything the client needs to render the sketch, minus the answer. */
  puzzle: ReturnType<typeof publicPuzzle>;
};

/** The sketches people actually open, newest-first within a tie. */
async function readPicks(subredditName: string): Promise<Pick[]> {
  let ids: string[] = [];
  try {
    const rows = await redis.zRange(K.made, 0, -1);
    ids = (rows ?? []).map((m) => (typeof m === 'string' ? m : m.member));
  } catch {
    return [];
  }
  // Newest first, so recency is what breaks a tie — including the tie at
  // zero plays that a brand-new community is entirely made of.
  const pool = ids.slice(-PICKS_POOL).reverse();

  const ranked = await Promise.all(
    pool.map(async (id, age) => ({
      id,
      age,
      plays: asInt(await redis.get(K.plays(id)).catch(() => null)),
    })),
  );
  ranked.sort((a, b) => b.plays - a.plays || a.age - b.age);

  const picks: Pick[] = [];
  for (const { id, plays } of ranked.slice(0, PICKS_SHOWN)) {
    const h = await redis.hGetAll(K.madeCard(id)).catch(() => null);
    if (!h || !h['level']) continue;

    /*
     * The hub draws each sketch as the game would, which means it needs the
     * whole puzzle — silhouettes, props and all — not just the solid. That
     * is the same work publishing already did, so it is simply done again
     * here rather than stored: a solid is small, and this keeps the card and
     * the post that opens from it guaranteed to agree.
     */
    const n = asInt(h['n']);
    const check = checkCustomSolid(n, unpackCells(h['level']));
    if (!check.ok) continue;
    const themeRaw = h['theme'] ?? 'quay';
    const level: CustomLevel = {
      n,
      cells: check.cells,
      theme: THEMES.includes(themeRaw) ? themeRaw : 'quay',
      title: h['title'] ?? 'A hand-made sketch',
      author: h['by'] ?? '',
    };

    picks.push({
      title: level.title,
      by: level.author,
      theme: level.theme,
      plays,
      url: `https://www.reddit.com/r/${subredditName}/comments/${id.replace('t3_', '')}/`,
      shot: h['shot'] || null,
      puzzle: publicPuzzle(customPuzzle(level)),
    });
  }
  return picks;
}

/**
 * GET /api/hub — everything the pinned post draws.
 *
 * Today's sketch is the headline. It is named and counted here rather than
 * carried in the post, so the pinned post shows today's puzzle on every day
 * it is opened without anybody touching it.
 */
const handleHub: Handler = async (_req, res) => {
  const subredditName = context.subredditName;
  const date = utcDateString();
  const puzzle = await dailyPuzzle(date);

  const [postId, community, picks] = await Promise.all([
    redis.get(K.post(date)).catch(() => null),
    readCommunity(date).catch(() => ({ solvers: 0, parOrBetter: 0, leaders: [] })),
    subredditName ? readPicks(subredditName) : Promise.resolve([]),
  ]);

  sendJson(res, 200, {
    subredditUrl: subredditName ? `https://www.reddit.com/r/${subredditName}` : null,
    today: {
      date,
      name: puzzle.name,
      puzzle: publicPuzzle(puzzle),
      solvers: community.solvers,
      parOrBetter: community.parOrBetter,
      // Null until the day's post exists; the hub then plays it in place.
      url:
        postId && subredditName
          ? `https://www.reddit.com/r/${subredditName}/comments/${postId.replace('t3_', '')}/`
          : null,
    },
    picks,
  });
};

/**
 * GET /api/browse — every sketch the community has, newest first.
 *
 * The front door shows four; this is the rest of them. It is capped rather
 * than paged: a list this long is already more than anybody scrolls, and a
 * cap keeps one open of this endpoint to a known number of reads.
 */
const BROWSE_MAX = 60;

const handleBrowse: Handler = async (_req, res) => {
  const subredditName = context.subredditName;
  if (!subredditName) {
    sendJson(res, 200, { sketches: [] });
    return;
  }
  let ids: string[] = [];
  try {
    const rows = await redis.zRange(K.made, 0, -1);
    ids = (rows ?? []).map((m) => (typeof m === 'string' ? m : m.member));
  } catch {
    sendJson(res, 200, { sketches: [] });
    return;
  }
  const newest = ids.slice(-BROWSE_MAX).reverse();

  const sketches = [];
  for (const id of newest) {
    const h = await redis.hGetAll(K.madeCard(id)).catch(() => null);
    if (!h || !h['level']) continue;
    sketches.push({
      title: h['title'] ?? 'A hand-made sketch',
      by: h['by'] ?? '',
      theme: h['theme'] ?? 'quay',
      par: asInt(h['par']),
      n: asInt(h['n']),
      shot: h['shot'] || null,
      plays: asInt(await redis.get(K.plays(id)).catch(() => null)),
      url: `https://www.reddit.com/r/${subredditName}/comments/${id.replace('t3_', '')}/`,
      mine: id === context.postId,
    });
  }
  sendJson(res, 200, { sketches, total: ids.length });
};

/** POST /api/random — somebody else's sketch, for the hub's dice button. */
const handleRandom: Handler = async (_req, res) => {
  const subredditName = context.subredditName;
  const fallback = subredditName ? `https://www.reddit.com/r/${subredditName}` : null;
  try {
    const rows = await redis.zRange(K.made, 0, -1);
    const ids = (rows ?? [])
      .map((m) => (typeof m === 'string' ? m : m.member))
      // Being sent back to the post you are already on reads as broken.
      .filter((id) => id !== context.postId);
    if (ids.length && subredditName) {
      const id = ids[Math.floor(Math.random() * ids.length)];
      sendJson(res, 200, {
        ok: true,
        url: `https://www.reddit.com/r/${subredditName}/comments/${id.replace('t3_', '')}/`,
      });
      return;
    }
  } catch {
    /* fall through to the community itself */
  }
  sendJson(res, 200, { ok: true, url: fallback });
};

/**
 * POST /api/shot — fill in a sketch's missing picture.
 *
 * Posts made by the server have no thumbnail: nothing was rendering when
 * they went up. Rather than leave them blank on the front door for good,
 * the first person to open one sends back what their own screen drew. It is
 * accepted once and only once, and only for a post that is actually a
 * listed sketch, so it cannot be used to put a picture anywhere else.
 */
const handleShot: Handler = async (req, res) => {
  const postId = context.postId;
  if (!postId) {
    sendJson(res, 200, { ok: false });
    return;
  }
  try {
    const card = await redis.hGetAll(K.madeCard(postId));
    // `shot` is undefined for a post that is not a listed sketch at all, so
    // this cannot be used to put a picture anywhere else. A sketch that
    // already has a current picture keeps it; one carrying a picture from an
    // older pipeline gives way to this one.
    if (!card || card['shot'] === undefined) {
      sendJson(res, 200, { ok: false });
      return;
    }
    if (card['shot'] && card['shotGen'] === SHOT_GEN) {
      sendJson(res, 200, { ok: false });
      return;
    }
    const body = await readJson(req);
    const url = await uploadShot(readShot(body));
    if (!url) {
      sendJson(res, 200, { ok: false });
      return;
    }
    await redis.hSet(K.madeCard(postId), { shot: url, shotGen: SHOT_GEN });
    sendJson(res, 200, { ok: true });
  } catch (err) {
    console.error('could not keep that picture', err);
    sendJson(res, 200, { ok: false });
  }
};

/** POST /api/played — count an open, so the picks can be ranked. Never blocks. */
const handlePlayed: Handler = async (_req, res) => {
  const postId = context.postId;
  if (postId) {
    try {
      await redis.incrBy(K.plays(postId), 1);
    } catch {
      /* a lost count is not worth an error */
    }
  }
  sendJson(res, 200, { ok: true });
};

/** POST /internal/cron/daily-post — a fresh sketch every morning. */
const handleDailyPost: Handler = async (_req, res) => {
  const subredditName = context.subredditName;
  if (!subredditName) {
    sendJson(res, 200, { ok: false, reason: 'no subreddit in context' });
    return;
  }
  const date = utcDateString();
  try {
    const postId = await createDailyPost(date, subredditName);
    sendJson(res, 200, { ok: true, postId, date });
  } catch (err) {
    console.error('daily post failed', err);
    sendJson(res, 500, { ok: false });
  }
};

/** POST /internal/menu/create-post — the same thing, on demand, for a mod. */
const handleMenuCreatePost: Handler = async (_req, res) => {
  const subredditName = context.subredditName;
  if (!subredditName) {
    sendJson(res, 200, { showToast: 'No subreddit context.' });
    return;
  }
  const date = utcDateString();
  try {
    const puzzle = await dailyPuzzle(date);
    const existing = await redis.get(K.post(date));
    const postId = await createDailyPost(date, subredditName);
    sendJson(res, 200, {
      navigateTo: `https://www.reddit.com/r/${subredditName}/comments/${postId.replace('t3_', '')}/`,
      showToast: existing
        ? `Today's sketch is already up: ${puzzle.name}.`
        : `Posted Shadow Quay #${puzzle.dayNumber} — ${puzzle.name}.`,
    });
  } catch (err) {
    console.error('menu create post failed', err);
    sendJson(res, 200, { showToast: 'Could not post the sketch.' });
  }
};

/** POST /internal/menu/practice-post — a fresh puzzle on demand, any time. */
const handleMenuPracticePost: Handler = async (_req, res) => {
  const subredditName = context.subredditName;
  if (!subredditName) {
    sendJson(res, 200, { showToast: 'No subreddit context.' });
    return;
  }
  try {
    const { id, name } = await createPracticePost(subredditName);
    sendJson(res, 200, {
      navigateTo: `https://www.reddit.com/r/${subredditName}/comments/${id.replace('t3_', '')}/`,
      showToast: `Posted a practice sketch: ${name}.`,
    });
  } catch (err) {
    console.error('practice post failed', err);
    sendJson(res, 200, { showToast: 'Could not post a practice sketch.' });
  }
};

/**
 * Put one sketch up as a community level, from the app account.
 *
 * The same shape of post the builder makes, minus the picture: nothing is
 * rendering here, so the thumbnail is filled in later by the first person
 * who opens it (see /api/shot). Returns null if the post did not take.
 */
async function postSketch(
  subredditName: string,
  level: CustomLevel,
): Promise<{ id: string; par: number } | null> {
  const puzzle = customPuzzle(level);
  const packed = packCells(level.cells);
  const postData = {
    level: packed,
    n: String(level.n),
    theme: level.theme,
    title: level.title,
    by: level.author,
    ...splashData({
      theme: level.theme,
      title: level.title,
      description: `A hand-carved sketch · par ${puzzle.par} blocks. Can you match it?`,
    }),
  };
  if (!postDataFits(postData)) {
    console.error(`"${level.title}" is too big to fit in a post`);
    return null;
  }
  try {
    const post = await reddit.submitCustomPost({
      subredditName,
      title: `Shadow Quay — ${level.title}`,
      postData,
      textFallback: {
        text:
          `A Shadow Quay sketch: ${level.title}. Stack boxes until their shadows match ` +
          `both walls and the deck — par is ${puzzle.par} boxes. ` +
          `Open this post in the Reddit app to play.`,
      },
    });
    // One look only: eight of these go up in a row behind a single menu
    // click, and the click should not sit there for half a minute.
    await seeIntoFeed(post.id, 1);
    await Promise.all([
      redis.zAdd(K.made, { member: post.id, score: Date.now() }),
      redis.hSet(K.madeCard(post.id), {
        level: packed,
        n: String(level.n),
        theme: level.theme,
        title: level.title,
        by: level.author,
        par: String(puzzle.par),
        // Nothing was rendering when this went up, so the first person
        // through the door sends one back (see /api/shot).
        shot: '',
        shotGen: '',
      }),
    ]);
    return { id: post.id, par: puzzle.par };
  } catch (err) {
    console.error(`could not post "${level.title}"`, err);
    return null;
  }
}

/**
 * POST /internal/menu/starter-posts — put the eight hand-carved sketches up.
 *
 * Meant to be run once on a new community, so there is something to play and
 * something for the front door to list before anybody has built anything.
 * Running it twice would simply post them again, so it refuses to.
 */
const handleMenuStarterPosts: Handler = async (_req, res) => {
  const subredditName = context.subredditName;
  if (!subredditName) {
    sendJson(res, 200, { showToast: 'No subreddit context.' });
    return;
  }
  if (await redis.get(K.startersPosted)) {
    sendJson(res, 200, { showToast: 'The starter sketches are already up.' });
    return;
  }
  // Claimed before the first post, so a second click while this one is still
  // working cannot put a second set of eight into the feed.
  await redis.set(K.startersPosted, '1');

  let done = 0;
  let first: string | null = null;
  for (const sk of STARTERS) {
    const check = checkCustomSolid(sk.n, unpackCells(sk.packed));
    if (!check.ok) {
      console.error(`starter "${sk.title}" is not a solid: ${check.reason}`);
      continue;
    }
    const posted = await postSketch(subredditName, {
      n: sk.n,
      cells: check.cells,
      theme: 'quay',
      title: sk.title,
      author: 'the harbour',
    });
    if (posted) {
      done++;
      first = first ?? posted.id;
    }
  }

  if (!done) {
    // Nothing went up, so let them try again rather than locking it out.
    await redis.del(K.startersPosted);
    sendJson(res, 200, { showToast: 'Could not post the starter sketches.' });
    return;
  }
  sendJson(res, 200, {
    navigateTo: first
      ? `https://www.reddit.com/r/${subredditName}/comments/${first.replace('t3_', '')}/`
      : undefined,
    showToast: `Posted ${done} starter ${done === 1 ? 'sketch' : 'sketches'}.`,
  });
};

/**
 * POST /internal/menu/hub-post — the community's front door, pinned.
 *
 * It deliberately carries no sketch: `hub` is the whole of its post data, so
 * the client knows to draw the hub and ask the server what goes in it. That
 * is what lets one pinned post still be right tomorrow.
 */
const handleMenuHubPost: Handler = async (_req, res) => {
  const subredditName = context.subredditName;
  if (!subredditName) {
    sendJson(res, 200, { showToast: 'No subreddit context.' });
    return;
  }
  try {
    const post = await reddit.submitCustomPost({
      subredditName,
      title: 'Shadow Quay — start here',
      postData: {
        hub: '1',
        ...splashData({
          title: 'Shadow Quay',
          description: "Today's sketch, the ones people are building, and a quay of your own.",
          buttonLabel: 'OPEN THE QUAY',
        }),
      },
      textFallback: {
        text:
          'Shadow Quay: a daily shadow-casting puzzle. Stack boxes until their shadows ' +
          'match both walls and the deck. Open this post in the Reddit app to play.',
      },
    });
    await seeIntoFeed(post.id);
    // Slot 1 is the top of the community, which is the point of this post.
    // Not being a moderator is not fatal — the toast says to pin it by hand.
    let pinned = true;
    try {
      await post.sticky(1);
    } catch {
      pinned = false;
    }
    sendJson(res, 200, {
      navigateTo: `https://www.reddit.com/r/${subredditName}/comments/${post.id.replace('t3_', '')}/`,
      showToast: pinned
        ? 'Posted and pinned to the top of the community.'
        : 'Posted. Pin it to the top of the community.',
    });
  } catch (err) {
    console.error('hub post failed', err);
    sendJson(res, 200, { showToast: 'Could not post the front door.' });
  }
};

/*
 * There is deliberately no onAppInstall trigger. Devvit builds the request
 * context before any handler runs, and that construction throws when the
 * subreddit is absent from the request metadata — which is the case for the
 * install trigger. The throw escapes the handler entirely, so the platform
 * sees a response with no body and refuses the install. Day one goes up from
 * the cron task or the moderator menu item instead, both of which carry a
 * subreddit and both of which can be retried.
 */

/* ---------- router ----------------------------------------------------- */

const ROUTES: Record<string, { method: 'GET' | 'POST'; run: Handler }> = {
  '/api/init': { method: 'GET', run: handleInit },
  '/api/solve': { method: 'POST', run: handleSolve },
  '/api/share': { method: 'POST', run: handleShare },
  '/api/create-level': { method: 'POST', run: handleCreateLevel },
  '/api/challenge': { method: 'POST', run: handleChallenge },
  '/api/hub': { method: 'GET', run: handleHub },
  '/api/browse': { method: 'GET', run: handleBrowse },
  '/api/random': { method: 'POST', run: handleRandom },
  '/api/played': { method: 'POST', run: handlePlayed },
  '/api/shot': { method: 'POST', run: handleShot },
  '/internal/cron/daily-post': { method: 'POST', run: handleDailyPost },
  '/internal/menu/create-post': { method: 'POST', run: handleMenuCreatePost },
  '/internal/menu/practice-post': { method: 'POST', run: handleMenuPracticePost },
  '/internal/menu/hub-post': { method: 'POST', run: handleMenuHubPost },
  '/internal/menu/starter-posts': { method: 'POST', run: handleMenuStarterPosts },
};

const server = createServer(async (req, res) => {
  const path = (req.url ?? '/').split('?')[0];
  const route = ROUTES[path];

  if (!route) {
    sendJson(res, 404, { error: 'no such endpoint' });
    return;
  }
  // Internal endpoints are always POSTed; the two client reads differ.
  if (req.method !== route.method && !(route.method === 'GET' && req.method === 'POST')) {
    sendJson(res, 405, { error: 'wrong method' });
    return;
  }

  try {
    await route.run(req, res);
  } catch (err) {
    console.error(`${path} failed`, err);
    if (!res.headersSent) sendJson(res, 500, { error: 'something went wrong on the quay' });
    else res.end();
  }
});

/*
 * Devvit assembles the request context outside this listener, and a request
 * carrying incomplete metadata makes that assembly throw. An unhandled throw
 * inside a request listener takes the whole process down with it, which would
 * end the game for everyone over a single malformed request. Log it, stay up.
 */
process.on('uncaughtException', (err) => {
  console.error('uncaught exception — server staying up', err);
});
process.on('unhandledRejection', (err) => {
  console.error('unhandled rejection', err);
});

server.listen(getServerPort());
