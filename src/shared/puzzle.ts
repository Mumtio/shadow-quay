/* =====================================================================
   Shadow Quay — daily puzzle generator
   ---------------------------------------------------------------------
   One sculpture per calendar day, derived purely from the date string, so
   every player in every timezone is handed exactly the same sketch.

   A puzzle is three silhouettes of one hidden solid — two standing walls
   and the deck they stand on, each lit from its own floodlight:
     A (green)  — from -z : rows follow height, columns follow x
     B (orange) — from -x : rows follow height, columns follow n-1-k
     D (deck)   — from above : rows follow k, columns follow x

   Two walls at right angles plus the plan view are three genuinely different
   questions about the same solid. A third and fourth wall would not be: a
   wall facing +x sees exactly what the -x wall sees, only backwards, so it
   asks nothing the first wall has not already asked.

   Matching all three is always possible by filling every cell that casts no
   wrong shadow, so nobody can get stuck. The real game is doing it in as
   few boxes as possible — par is the leanest solution the generator found.
   ===================================================================== */

export type Cell = [number, number, number]; // i (x), j (y), k (z)

export type Blocker = {
  t: 'pond' | 'car' | 'pillar' | 'gull';
  at: Cell;
  dir?: 'x' | 'z';
};

export type Anchor = {
  t: 'barrel' | 'birdhouse';
  at: Cell;
};

/** The two walls and the deck, in the order they are drawn and reported. */
export const SURFACES = ['A', 'B', 'D'] as const;
export type Surface = (typeof SURFACES)[number];
export type Targets = Record<Surface, number[]>;
/** The upright surfaces, which are the ones rows-by-height applies to. */
export const WALL_SURFACES = ['A', 'B'] as const;

/**
 * Where a cell falls on a given surface. A wall reads rows by height and
 * columns by its own view of the floor; the deck reads rows by depth, so its
 * grid is the quay seen from directly overhead.
 */
export function surfaceIndex(s: Surface, i: number, j: number, k: number, n: number): number {
  if (s === 'D') return k * n + i;
  const col = s === 'A' ? i : n - 1 - k;
  return j * n + col;
}

export type Puzzle = {
  date: string; // YYYY-MM-DD (UTC)
  dayNumber: number; // 1-based sketch number
  name: string;
  n: number; // grid is n x n x n
  /** Target silhouettes, indexed exactly as the renderer indexes its surfaces. */
  targets: Targets;
  /** Fewest boxes the generator could find, excluding the pre-placed anchors. */
  par: number;
  anchors: Anchor[];
  blockers: Blocker[];
};

/* ---------- deterministic RNG ---------------------------------------- */

function hashString(s: string): number {
  let h = 2166136261 >>> 0;
  for (let q = 0; q < s.length; q++) {
    h ^= s.charCodeAt(q);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function mulberry32(a: number): () => number {
  let s = a >>> 0;
  return function () {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ---------- dates ---------------------------------------------------- */

/** Day 1 of Shadow Quay. Sketch numbers count forward from here. */
const EPOCH_UTC = Date.UTC(2026, 10, 11); // 2026-11-11
const DAY_MS = 86400000;

export function utcDateString(at: Date = new Date()): string {
  return at.toISOString().slice(0, 10);
}

export function dayNumberFor(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  return Math.floor((Date.UTC(y, (m ?? 1) - 1, d ?? 1) - EPOCH_UTC) / DAY_MS) + 1;
}

/** Milliseconds until the next UTC midnight — used for the countdown. */
export function msUntilNextDay(now: Date = new Date()): number {
  const next = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
  return next - now.getTime();
}

/* ---------- names ---------------------------------------------------- */

const FIRST = [
  'Quiet', 'Salt', 'Low', 'Copper', 'Morning', 'Harbour', 'Lantern', 'Tin',
  'Grey', 'Little', 'Old', 'Patient', 'Folding', 'Hollow', 'Winter', 'Amber',
  'Tidal', 'Sleeping', 'Paper', 'Cedar', 'Glass', 'Rope', 'Iron', 'Linen',
];
const SECOND = [
  'Crane', 'Lantern', 'Bell', 'Ferry', 'Gull', 'Ladder', 'Bridge', 'Jetty',
  'Kettle', 'Chair', 'Arch', 'Lighthouse', 'Pier', 'Winch', 'Tower', 'Gate',
  'Mast', 'Shed', 'Beacon', 'Stair', 'Anchor', 'Hull', 'Window', 'Pavilion',
];

function nameFor(rnd: () => number): string {
  const a = FIRST[Math.floor(rnd() * FIRST.length)];
  const b = SECOND[Math.floor(rnd() * SECOND.length)];
  return 'The ' + a + ' ' + b;
}

/* ---------- geometry helpers ----------------------------------------- */

const key = (i: number, j: number, k: number) => i + ',' + j + ',' + k;

export const parseKey = (s: string): Cell => {
  const p = s.split(',');
  return [+p[0], +p[1], +p[2]];
};

const NB: Cell[] = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];

function projectionsOf(cells: Set<string>, n: number): Targets {
  const out = {} as Targets;
  for (const s of SURFACES) out[s] = new Array(n * n).fill(0);
  for (const key of cells) {
    const [i, j, k] = parseKey(key);
    for (const s of SURFACES) out[s][surfaceIndex(s, i, j, k, n)] = 1;
  }
  return out;
}

/** True when `cells` casts exactly the three target silhouettes. */
function matchesTargets(cells: Set<string>, n: number, t: Targets): boolean {
  const p = projectionsOf(cells, n);
  for (const s of SURFACES) {
    for (let q = 0; q < n * n; q++) if (p[s][q] !== t[s][q]) return false;
  }
  return true;
}

/** Every box must reach the deck through its neighbours, or it could never be built. */
function groundConnected(cells: Set<string>, n: number): boolean {
  if (cells.size === 0) return true;
  const seen = new Set<string>();
  const queue: Cell[] = [];
  for (const s of cells) {
    const c = parseKey(s);
    if (c[1] === 0) {
      seen.add(s);
      queue.push(c);
    }
  }
  while (queue.length) {
    const c = queue.pop()!;
    for (const d of NB) {
      const s = key(c[0] + d[0], c[1] + d[1], c[2] + d[2]);
      if (cells.has(s) && !seen.has(s)) {
        seen.add(s);
        queue.push(parseKey(s));
      }
    }
  }
  return seen.size === cells.size;
}

/* ---------- generation ----------------------------------------------- */

/** Grid size and sculpture mass follow the weekday, so the week has a rhythm. */
function shapeFor(date: string): { n: number; mass: number } {
  const [y, m, d] = date.split('-').map(Number);
  const dow = new Date(Date.UTC(y, (m ?? 1) - 1, d ?? 1)).getUTCDay();
  // Sun 0 .. Sat 6 — quick on Monday and Tuesday, one big one on Sunday.
  const n = [6, 4, 4, 5, 5, 5, 5][dow];
  const mass = n === 4 ? 13 : n === 5 ? 20 : 29;
  return { n, mass };
}

/** Random-walk a connected solid that stands on the deck. */
function growSolid(n: number, mass: number, rnd: () => number): Set<string> {
  const cells = new Set<string>();
  const start: Cell = [
    1 + Math.floor(rnd() * Math.max(1, n - 2)),
    0,
    1 + Math.floor(rnd() * Math.max(1, n - 2)),
  ];
  cells.add(key(start[0], start[1], start[2]));
  let guard = 0;
  while (cells.size < mass && guard++ < mass * 220) {
    // Pick a cell already in the solid and try to extend it.
    const list = [...cells];
    const from = parseKey(list[Math.floor(rnd() * list.length)]);
    const d = NB[Math.floor(rnd() * NB.length)];
    const c: Cell = [from[0] + d[0], from[1] + d[1], from[2] + d[2]];
    if (c[0] < 0 || c[1] < 0 || c[2] < 0 || c[0] >= n || c[1] >= n || c[2] >= n) continue;
    const s = key(c[0], c[1], c[2]);
    if (cells.has(s)) continue;
    // Keep it leaning on the deck rather than sprouting tall spindles.
    if (c[1] > 0 && rnd() < 0.3 * c[1]) continue;
    cells.add(s);
  }
  return cells;
}

/**
 * Strip every box the silhouettes do not need, in a random order, keeping the
 * solid buildable. Different orders settle on different minima, so we try a
 * handful and keep the leanest.
 */
function leanest(
  seed: Set<string>,
  n: number,
  targets: Targets,
  rnd: () => number,
  passes: number,
): Set<string> {
  let best: Set<string> | null = null;
  for (let p = 0; p < passes; p++) {
    const cells = new Set(seed);
    const order = [...cells];
    for (let q = order.length - 1; q > 0; q--) {
      const r = Math.floor(rnd() * (q + 1));
      const tmp = order[q];
      order[q] = order[r];
      order[r] = tmp;
    }
    for (const s of order) {
      cells.delete(s);
      if (!matchesTargets(cells, n, targets) || !groundConnected(cells, n)) cells.add(s);
    }
    if (!best || cells.size < best.size) best = cells;
  }
  return best ?? new Set(seed);
}

/** Cells that could belong to some valid solution — everything else is dead space. */
function candidateCells(n: number, t: Targets): Set<string> {
  const out = new Set<string>();
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < n; k++) {
        if (SURFACES.every((s) => t[s][surfaceIndex(s, i, j, k, n)])) out.add(key(i, j, k));
      }
    }
  }
  return out;
}

function density(grid: number[]): number {
  let on = 0;
  for (const v of grid) if (v) on++;
  return on / grid.length;
}

function shuffleInPlace<T>(a: T[], rnd: () => number): T[] {
  for (let q = a.length - 1; q > 0; q--) {
    const r = Math.floor(rnd() * (q + 1));
    const tmp = a[q];
    a[q] = a[r];
    a[r] = tmp;
  }
  return a;
}

/** Scatter harbour clutter through cells no solution could ever want. */
function placeBlockers(
  n: number,
  candidates: Set<string>,
  solution: Set<string>,
  rnd: () => number,
): Blocker[] {
  const out: Blocker[] = [];
  const free = (i: number, j: number, k: number) =>
    i >= 0 && j >= 0 && k >= 0 && i < n && j < n && k < n &&
    !candidates.has(key(i, j, k)) && !solution.has(key(i, j, k));

  const deck: Cell[] = [];
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < n; k++) if (free(i, 0, k)) deck.push([i, 0, k]);
  }
  shuffleInPlace(deck, rnd);

  const taken = new Set<string>();
  const claim = (cells: Cell[]) => {
    for (const c of cells) {
      if (taken.has(key(c[0], c[1], c[2])) || !free(c[0], c[1], c[2])) return false;
    }
    for (const c of cells) taken.add(key(c[0], c[1], c[2]));
    return true;
  };

  // A pillar needs a whole column of dead space — the nicest blocker when it fits.
  for (const cell of deck) {
    const col: Cell[] = [];
    for (let j = 0; j < n; j++) col.push([cell[0], j, cell[2]]);
    if (claim(col)) {
      out.push({ t: 'pillar', at: [cell[0], 0, cell[2]] });
      break;
    }
  }
  // A parked car covers two neighbouring deck cells.
  for (const cell of deck) {
    if (out.some((b) => b.t === 'car')) break;
    for (const dir of ['x', 'z'] as const) {
      const cells: Cell[] =
        dir === 'x'
          ? [[cell[0], 0, cell[2]], [cell[0] + 1, 0, cell[2]]]
          : [[cell[0], 0, cell[2]], [cell[0], 0, cell[2] + 1]];
      if (claim(cells)) {
        out.push({ t: 'car', at: [cell[0], 0, cell[2]], dir });
        break;
      }
    }
  }
  // One or two ponds.
  for (const c of deck) {
    if (out.filter((b) => b.t === 'pond').length >= 2) break;
    if (claim([c])) out.push({ t: 'pond', at: c });
  }
  // A gull hovering in dead air, somewhere above the deck.
  const air: Cell[] = [];
  for (let j = 1; j < n; j++) {
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < n; k++) if (free(i, j, k)) air.push([i, j, k]);
    }
  }
  shuffleInPlace(air, rnd);
  for (const c of air) {
    if (claim([c])) {
      out.push({ t: 'gull', at: c });
      break;
    }
  }
  return out;
}

/** Pick pre-placed boxes from the solution so the player always has a foothold. */
function placeAnchors(solution: Set<string>, rnd: () => number): Anchor[] {
  const cells = [...solution].map(parseKey);
  if (cells.length < 5) return [];
  const ground = cells.filter((c) => c[1] === 0);
  const high = cells.filter((c) => c[1] > 0);
  const out: Anchor[] = [];
  if (ground.length) {
    out.push({ t: 'barrel', at: ground[Math.floor(rnd() * ground.length)] });
  }
  // A birdhouse up in the air is the clearest possible hint that boxes may float.
  const far = high.filter((c) => !out.some((a) => a.at.join() === c.join()));
  if (far.length && solution.size >= 8) {
    out.push({ t: 'birdhouse', at: far[Math.floor(rnd() * far.length)] });
  }
  return out;
}

/** Build the one true puzzle for a given UTC date. */
export function puzzleFor(date: string): Puzzle {
  const { n, mass } = shapeFor(date);
  const base = hashString('shadow-quay:' + date);

  let solid = new Set<string>();
  let targets = {} as Targets;
  let rnd = mulberry32(base);

  // Keep drawing until the silhouettes are neither near-empty nor near-full:
  // that band is where the puzzle has room to be clever.
  for (let attempt = 0; attempt < 40; attempt++) {
    rnd = mulberry32((base + attempt * 0x9e3779b1) >>> 0);
    solid = growSolid(n, mass, rnd);
    targets = projectionsOf(solid, n);
    /*
     * The two walls want the band where a silhouette still has room to be
     * clever. The deck is judged on its own, looser band: a plan view is the
     * solid's footprint, so it fills up faster than a wall ever does and
     * holding it to the wall band would reject almost every sketch.
     */
    const walls = [density(targets.A), density(targets.B)];
    const ok =
      walls.every((d) => d >= 0.34 && d <= 0.72) &&
      density(targets.D) >= 0.3 &&
      density(targets.D) <= 0.85;
    if (ok || attempt === 39) break;
  }

  const solution = leanest(solid, n, targets, rnd, 14);
  const candidates = candidateCells(n, targets);
  const anchors = placeAnchors(solution, rnd);
  const blockers = placeBlockers(n, candidates, solution, rnd);

  return {
    date,
    dayNumber: dayNumberFor(date),
    name: nameFor(rnd),
    n,
    targets,
    par: Math.max(1, solution.size - anchors.length),
    anchors,
    blockers,
  };
}

/* ---------- levels people make themselves ----------------------------- */

/** The smallest and largest board a hand-made sketch may use. */
export const CUSTOM_MIN_N = 3;
export const CUSTOM_MAX_N = 6;
/** Below this a sketch is not a puzzle, it is a dot. */
export const CUSTOM_MIN_CELLS = 4;

export type CustomLevel = {
  n: number;
  cells: Cell[];
  theme: string;
  title: string;
  author: string;
};

/** Cells as "i.j.k i.j.k", which is what rides in a post's data. */
export function packCells(cells: readonly Cell[]): string {
  return cells.map((c) => `${c[0]}.${c[1]}.${c[2]}`).join(' ');
}

export function unpackCells(packed: string | undefined | null): Cell[] {
  if (!packed) return [];
  const out: Cell[] = [];
  for (const part of String(packed).split(' ')) {
    if (!part) continue;
    const bits = part.split('.');
    if (bits.length !== 3) continue;
    const c: Cell = [Number(bits[0]), Number(bits[1]), Number(bits[2])];
    if (c.every((v) => Number.isInteger(v))) out.push(c);
  }
  return out;
}

export type CustomCheck = { ok: true; cells: Cell[] } | { ok: false; reason: string };

/**
 * Everything a hand-made solid has to be before it can become a puzzle: on
 * the board, standing on the deck or on itself, and big enough to be worth
 * anyone's time. The same checks run again when a build is submitted, so
 * this is a courtesy to the builder rather than the only gate.
 */
export function checkCustomSolid(n: number, raw: readonly Cell[]): CustomCheck {
  if (!Number.isInteger(n) || n < CUSTOM_MIN_N || n > CUSTOM_MAX_N) {
    return { ok: false, reason: 'That board size is not one we build on.' };
  }
  const set = new Set<string>();
  for (const c of raw) {
    const [i, j, k] = c;
    if (![i, j, k].every((v) => Number.isInteger(v) && v >= 0 && v < n)) {
      return { ok: false, reason: 'A block is off the board.' };
    }
    set.add(key(i, j, k));
  }
  if (set.size < CUSTOM_MIN_CELLS) {
    return { ok: false, reason: `A sketch needs at least ${CUSTOM_MIN_CELLS} blocks.` };
  }
  if (set.size > n * n * n) return { ok: false, reason: 'Too many blocks.' };
  if (!groundConnected(set, n)) {
    return { ok: false, reason: 'Every block has to rest on the deck or touch another block.' };
  }
  return { ok: true, cells: [...set].map(parseKey) };
}

/**
 * Turn somebody's solid into a playable sketch.
 *
 * The silhouettes are simply what that solid casts. Par is then the leanest
 * build the solver can find that casts the same three — which is often fewer
 * blocks than the builder used, and is exactly the number worth beating.
 */
export function customPuzzle(level: CustomLevel): Puzzle {
  const n = level.n;
  const solid = new Set(level.cells.map((c) => key(c[0], c[1], c[2])));
  const targets = projectionsOf(solid, n);
  const rnd = mulberry32(hashString('shadow-quay:custom:' + packCells(level.cells)));
  const solution = leanest(solid, n, targets, rnd, 14);
  return {
    date: 'custom',
    dayNumber: 0,
    name: level.title,
    n,
    targets,
    par: Math.max(1, solution.size),
    anchors: [],
    blockers: [],
  };
}

/** A name for a sketch whose builder could not think of one. */
export function randomName(seed: string): string {
  return nameFor(mulberry32(hashString(seed)));
}

/* ---------- scoring --------------------------------------------------- */

export type Grade = 'masterwork' | 'par' | 'solved';

export function gradeFor(boxes: number, par: number): Grade {
  if (boxes < par) return 'masterwork';
  if (boxes === par) return 'par';
  return 'solved';
}

export const GRADE_LABEL: Record<Grade, string> = {
  masterwork: 'Masterwork',
  par: 'Shipshape',
  solved: 'Shadows aligned',
};

/**
 * Verify a submitted build server-side: it must cast exactly the three target
 * silhouettes, stand on the deck, dodge the clutter and keep the anchors.
 */
export function verifySolution(
  puzzle: Puzzle,
  cells: Cell[],
): { ok: boolean; reason?: string; boxes: number } {
  const { n } = puzzle;
  const set = new Set<string>();
  for (const c of cells) {
    if (!Array.isArray(c) || !Number.isInteger(c[0]) || !Number.isInteger(c[1]) || !Number.isInteger(c[2])) {
      return { ok: false, reason: 'malformed cell', boxes: 0 };
    }
    if (c[0] < 0 || c[1] < 0 || c[2] < 0 || c[0] >= n || c[1] >= n || c[2] >= n) {
      return { ok: false, reason: 'cell outside the quay', boxes: 0 };
    }
    set.add(key(c[0], c[1], c[2]));
  }

  for (const a of puzzle.anchors) {
    if (!set.has(key(a.at[0], a.at[1], a.at[2]))) {
      return { ok: false, reason: 'a fixed piece is missing', boxes: 0 };
    }
  }

  const blockedCells = new Set<string>();
  for (const b of puzzle.blockers) {
    const [i, j, k] = b.at;
    if (b.t === 'pillar') {
      for (let y = 0; y < n; y++) blockedCells.add(key(i, y, k));
    } else if (b.t === 'car') {
      blockedCells.add(key(i, 0, k));
      blockedCells.add(b.dir === 'z' ? key(i, 0, k + 1) : key(i + 1, 0, k));
    } else {
      blockedCells.add(key(i, j, k));
    }
  }
  for (const s of set) {
    if (blockedCells.has(s)) return { ok: false, reason: 'built through the clutter', boxes: 0 };
  }

  if (!groundConnected(set, n)) return { ok: false, reason: 'boxes are floating free', boxes: 0 };
  if (!matchesTargets(set, n, puzzle.targets)) {
    return { ok: false, reason: 'shadows do not match', boxes: 0 };
  }

  return { ok: true, boxes: set.size - puzzle.anchors.length };
}

/**
 * A compact emoji picture of the green wall's silhouette. Rows run top down,
 * so it reads the way the wall looks.
 */
export function silhouetteEmoji(puzzle: Puzzle): string {
  const { n, targets } = puzzle;
  const rows: string[] = [];
  for (let r = 0; r < n; r++) {
    let row = '';
    const j = n - 1 - r;
    for (let i = 0; i < n; i++) row += targets.A[j * n + i] ? '\u{1F7E8}' : '⬛';
    rows.push(row);
  }
  return rows.join('\n');
}

/* ---------- the shared card ------------------------------------------ */

/**
 * The colour ladder the result card is drawn with: one square per column of
 * the quay, shaded by how many boxes are stacked in it. The client paints
 * the same ladder in CSS, so what a player sees on their scorecard and what
 * lands in the comments are the same picture.
 */
const STACK_EMOJI = [
  '⬛', // nothing here
  '\u{1F7EB}', // 1 — brown
  '\u{1F7E7}', // 2 — orange
  '\u{1F7E8}', // 3 — yellow
  '\u{1F7E9}', // 4 — green
  '\u{1F7E6}', // 5 — blue
  '\u{1F7EA}', // 6 or more — violet
];

/** Boxes per column of the deck. Row 0 is the far side, as the client draws it. */
export function planOf(cells: readonly Cell[], n: number): number[] {
  const out = new Array<number>(n * n).fill(0);
  for (const c of cells) {
    const i = c[0];
    const k = c[2];
    if (i >= 0 && i < n && k >= 0 && k < n) out[(n - 1 - k) * n + i] += 1;
  }
  return out;
}

/** That plan, as rows of emoji. */
export function planEmoji(cells: readonly Cell[], n: number): string[] {
  const plan = planOf(cells, n);
  const rows: string[] = [];
  for (let r = 0; r < n; r++) {
    let row = '';
    for (let i = 0; i < n; i++) {
      row += STACK_EMOJI[Math.min(plan[r * n + i] ?? 0, STACK_EMOJI.length - 1)];
    }
    rows.push(row);
  }
  return rows;
}

/** How deep the deepest column goes, for the card's key. */
export function deepestStack(cells: readonly Cell[], n: number): number {
  return planOf(cells, n).reduce((a, b) => (b > a ? b : a), 0);
}

/** "2m 04s", the same way the scorecard puts it. */
export function formatSeconds(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  if (s < 60) return `${s}s`;
  return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`;
}

export type CardFacts = {
  boxes: number;
  hints: number;
  seconds: number;
  grade: Grade;
  streak: number;
  cells: readonly Cell[];
  /** A hand-made sketch has no day number and moves nobody's streak. */
  custom?: boolean;
};

/**
 * The comment a player posts when they share: their own build, seen from
 * above, rather than the silhouette everybody was handed. Two people who
 * solve the same sketch two different ways post two different cards.
 *
 * The grid goes in a one-column table rather than a code block. Reddit folds
 * single newlines together, so the rows need to be cells of something to stay
 * rows at all — and a code block, which was the obvious answer, renders emoji
 * in the monospace face: every square comes out the same flat grey. A table
 * keeps the line breaks, keeps the colour, and draws its own border, which is
 * what makes the comment read as a card instead of as a paragraph.
 */
export function resultCard(puzzle: Puzzle, f: CardFacts): string {
  const under = puzzle.par - f.boxes;
  const verdict =
    f.grade === 'masterwork'
      ? `${under} under par`
      : f.grade === 'par'
        ? 'level par'
        : `par is ${puzzle.par}`;

  const plan = planOf(f.cells, puzzle.n);
  const deepest = plan.reduce((x, y) => (y > x ? y : x), 0);
  const rows = planEmoji(f.cells, puzzle.n).map((r) => `| ${r} |`);

  // A key that lists colours the picture does not contain is noise, so it
  // names only the depths this build actually reaches, and only bothers at
  // all once something is stacked more than one high.
  const used = [...new Set(plan.filter((d) => d > 0).map((d) => Math.min(d, 6)))].sort(
    (x, y) => x - y,
  );
  const legend =
    deepest > 1
      ? [
          '',
          `*Colour is how many boxes are stacked in that column — ` +
            `${used.map((d) => `${STACK_EMOJI[d]} ${d}${d === 6 && deepest > 6 ? '+' : ''}`).join(' \u00b7 ')}.*`,
        ]
      : [];

  const tail = [
    `**${f.boxes} ${f.boxes === 1 ? 'box' : 'boxes'}** \u2014 ${verdict}`,
    formatSeconds(f.seconds),
    f.hints ? `${f.hints} hint${f.hints > 1 ? 's' : ''}` : 'no hints',
    f.streak > 1 ? `${f.streak}-day streak` : '',
  ].filter(Boolean);

  const heading = f.custom
    ? `**Shadow Quay \u2014 ${puzzle.name}**`
    : `**Shadow Quay #${puzzle.dayNumber} \u2014 ${puzzle.name}**`;

  return [
    heading,
    '',
    '| My build, from above |',
    '|:-:|',
    ...rows,
    ...legend,
    '',
    tail.join(' \u00b7 '),
  ].join('\n');
}

/* ---------- the starter sketches --------------------------------------
   The eight hand-carved solids the game was prototyped on. They are kept
   as packed solids rather than as puzzles: the silhouettes, the par and
   the props all fall out of the solid, so there is only ever one copy of
   the thing that matters and no chance of a level and its shadows drifting
   apart. A moderator posts them once to give a new community something to
   play before anybody has built anything.
   ---------------------------------------------------------------------- */

export type StarterSketch = { title: string; n: number; packed: string };

export const STARTERS: readonly StarterSketch[] = [
  { title: "First Steps", n: 3, packed: '0.0.1 1.0.1 1.1.1 2.0.1 2.1.1 2.2.1' },
  { title: "The Little Arch", n: 4, packed: '0.0.1 0.0.2 0.1.1 0.1.2 0.2.1 0.2.2 0.3.1 0.3.2 1.3.1 1.3.2 2.3.1 2.3.2 3.0.1 3.0.2 3.1.1 3.1.2 3.2.1 3.2.2 3.3.1 3.3.2' },
  { title: "Stone Bridge", n: 5, packed: '0.0.1 0.0.2 0.0.3 0.1.1 0.1.2 0.1.3 0.2.1 0.2.2 0.2.3 1.2.1 1.2.2 1.2.3 2.2.1 2.2.2 2.2.3 3.2.1 3.2.2 3.2.3 4.0.1 4.0.2 4.0.3 4.1.1 4.1.2 4.1.3 4.2.1 4.2.2 4.2.3' },
  { title: "Tiny House", n: 5, packed: '0.0.1 0.0.2 0.0.3 0.1.1 0.1.2 0.1.3 0.2.1 0.2.2 0.2.3 1.0.1 1.0.2 1.0.3 1.1.1 1.1.2 1.1.3 1.2.1 1.2.2 1.2.3 1.3.1 1.3.2 1.3.3 2.0.1 2.0.2 2.0.3 2.1.1 2.1.2 2.1.3 2.2.1 2.2.2 2.2.3 2.3.1 2.3.2 2.3.3 2.4.1 2.4.2 2.4.3 3.0.1 3.0.2 3.0.3 3.1.1 3.1.2 3.1.3 3.2.1 3.2.2 3.2.3 3.3.1 3.3.2 3.3.3 3.4.2 4.0.1 4.0.2 4.0.3 4.1.1 4.1.2 4.1.3 4.2.1 4.2.2 4.2.3' },
  { title: "Mushroom", n: 5, packed: '0.2.0 0.2.1 0.2.2 0.2.3 0.2.4 1.2.0 1.2.1 1.2.2 1.2.3 1.2.4 1.3.1 1.3.2 1.3.3 2.0.2 2.1.2 2.2.0 2.2.1 2.2.2 2.2.3 2.2.4 2.3.1 2.3.2 2.3.3 2.4.2 3.2.0 3.2.1 3.2.2 3.2.3 3.2.4 3.3.1 3.3.2 3.3.3 4.2.0 4.2.1 4.2.2 4.2.3 4.2.4' },
  { title: "Weathervane", n: 5, packed: '0.2.2 1.2.2 2.0.2 2.1.2 2.2.2 2.3.0 2.3.1 2.3.2 2.3.3 2.3.4 2.4.2 3.2.2 4.2.2' },
  { title: "Little Chair", n: 5, packed: '0.0.0 0.0.3 0.1.0 0.1.3 0.2.0 0.2.1 0.2.2 0.2.3 0.3.0 0.4.0 1.2.0 1.2.1 1.2.2 1.2.3 1.3.0 1.4.0 2.2.0 2.2.1 2.2.2 2.2.3 2.3.0 2.4.0 3.0.0 3.0.3 3.1.0 3.1.3 3.2.0 3.2.1 3.2.2 3.2.3 3.3.0 3.4.0' },
  { title: "Wishing Tree", n: 6, packed: '0.3.1 0.3.2 0.3.3 0.3.4 1.2.1 1.2.2 1.2.3 1.2.4 1.3.1 1.3.2 1.3.3 1.3.4 1.4.0 1.4.1 1.4.2 1.4.3 1.4.4 1.4.5 2.0.2 2.0.3 2.1.2 2.1.3 2.2.1 2.2.2 2.2.3 2.2.4 2.3.1 2.3.2 2.3.3 2.3.4 2.4.0 2.4.1 2.4.2 2.4.3 2.4.4 2.4.5 2.5.2 2.5.3 3.0.2 3.0.3 3.1.2 3.1.3 3.2.1 3.2.2 3.2.3 3.2.4 3.3.1 3.3.2 3.3.3 3.3.4 3.4.0 3.4.1 3.4.2 3.4.3 3.4.4 3.4.5 3.5.2 3.5.3 4.2.1 4.2.2 4.2.3 4.2.4 4.3.1 4.3.2 4.3.3 4.3.4 4.4.0 4.4.1 4.4.2 4.4.3 4.4.4 4.4.5 5.3.1 5.3.2 5.3.3 5.3.4' },
];
