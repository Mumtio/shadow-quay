import {
  SURFACES,
  puzzleFor,
  surfaceIndex,
  verifySolution,
  type Cell,
  type Puzzle,
} from '../src/shared/puzzle.ts';

function density(g: number[]) {
  return g.filter(Boolean).length / g.length;
}

const K = (c: Cell) => c[0] + ',' + c[1] + ',' + c[2];
const NB: Cell[] = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];

function blockedOf(p: Puzzle): Set<string> {
  const out = new Set<string>();
  for (const b of p.blockers) {
    const [i, j, k] = b.at;
    if (b.t === 'pillar') for (let y = 0; y < p.n; y++) out.add(K([i, y, k]));
    else if (b.t === 'car') {
      out.add(K([i, 0, k]));
      out.add(b.dir === 'z' ? K([i, 0, k + 1]) : K([i + 1, 0, k]));
    } else out.add(K([i, j, k]));
  }
  return out;
}

/**
 * Plays the game the way a beginner would: repeatedly place a box anywhere it
 * is legal and casts no shadow outside the targets. If that always finishes the
 * puzzle, nobody can ever get stuck.
 */
function greedyFill(p: Puzzle): Cell[] {
  const { n, targets: t } = p;
  const blocked = blockedOf(p);
  const have = new Set<string>(p.anchors.map((a) => K(a.at)));
  const allowed = (c: Cell) => SURFACES.every((s) => !!t[s][surfaceIndex(s, c[0], c[1], c[2], n)]);
  const placeable = (c: Cell) => {
    if (c[0] < 0 || c[1] < 0 || c[2] < 0 || c[0] >= n || c[1] >= n || c[2] >= n) return false;
    const s = K(c);
    if (have.has(s) || blocked.has(s)) return false;
    if (c[1] === 0) return true;
    return NB.some((d) => have.has(K([c[0] + d[0], c[1] + d[1], c[2] + d[2]])));
  };
  let grew = true;
  while (grew) {
    grew = false;
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        for (let k = 0; k < n; k++) {
          const c: Cell = [i, j, k];
          if (allowed(c) && placeable(c)) {
            have.add(K(c));
            grew = true;
          }
        }
      }
    }
  }
  return [...have].map((s) => s.split(',').map(Number) as Cell);
}

let minPar = 999,
  maxPar = 0,
  badDensity = 0,
  unsolvable = 0,
  anchorInBlocker = 0;
const slack: number[] = [];
const rows: string[] = [];

const DAYS = 400;
for (let d = 0; d < DAYS; d++) {
  const date = new Date(Date.UTC(2026, 10, 25) + d * 86400000).toISOString().slice(0, 10);
  const p = puzzleFor(date);
  const ds = [density(p.targets.A), density(p.targets.B)];
  const deckDensity = density(p.targets.D);
  minPar = Math.min(minPar, p.par);
  maxPar = Math.max(maxPar, p.par);
  if (ds.some((x) => x < 0.25 || x > 0.72) || deckDensity < 0.25 || deckDensity > 0.9) badDensity++;

  // anchors must never sit inside a blocker
  const blocked = blockedOf(p);
  if (p.anchors.some((a) => blocked.has(K(a.at)))) anchorInBlocker++;

  // the beginner strategy must always finish the puzzle
  const filled = greedyFill(p);
  const v = verifySolution(p, filled);
  if (!v.ok) {
    unsolvable++;
    if (unsolvable <= 3) console.log('UNSOLVABLE', date, v.reason);
  } else {
    slack.push(v.boxes - p.par);
  }

  if (d < 10) {
    rows.push(
      `${date} n=${p.n} par=${String(p.par).padStart(2)} greedy=${String(v.boxes).padStart(2)} ` +
        `anch=${p.anchors.length} dens=${ds.map((x) => x.toFixed(2)).join(',')} ` +
        `deck=${deckDensity.toFixed(2)} "${p.name}"`,
    );
  }
}

slack.sort((a, b) => a - b);
console.log(rows.join('\n'));
console.log(`\npar range          ${minPar}..${maxPar}`);
console.log(`out-of-band dens   ${badDensity}/${DAYS}`);
console.log(`UNSOLVABLE days    ${unsolvable}/${DAYS}`);
console.log(`anchor in blocker  ${anchorInBlocker}/${DAYS}`);
console.log(
  `greedy-minus-par   min ${slack[0]}, median ${slack[Math.floor(slack.length / 2)]}, max ${slack[slack.length - 1]}`,
);
