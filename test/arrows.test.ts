import test from 'node:test';
import assert from 'node:assert/strict';
import { engineArrows, layoutArrows, type Arrow } from '../src/lib/arrows.ts';
import { posOf } from '../shared/games/chess.ts';
import type { Line, Snapshot } from '../shared/types.ts';

const snap = (...l: [string, number][]): Snapshot => ({ lines: l.map(([m, cp], i): Line => ({ mp: i + 1, depth: 9, seldepth: 9, score: { cp }, pv: [m], pvDepth: 9 })), history: [], nodes: 0, nps: 0, hashfull: 0, tbhits: 0, time: 0 });
const sf = (...l: [string, number][]) => ({ slot: 1, snap: snap(...l) });

test('chi guida: la migliore è la più spessa, le pessime non si disegnano, e vale anche per il nero', () => {
  const a = engineArrows(sf(['a', 100], ['b', 60], ['c', -300]), [], true);
  assert.deepEqual(a.map(x => x.uci), ['a', 'b']); assert.ok(a[0].width > a[1].width);
  assert.deepEqual(engineArrows(sf(['a', -100], ['b', -60], ['c', 300]), [], false).map(x => x.uci), ['a', 'b']);
});
test('gli altri motori hanno sempre la loro, anche sulla stessa mossa; chi non ha risposto no', () => {
  assert.deepEqual(engineArrows(sf(['e2e4', 30]), [{ slot: 2, move: 'e2e4' }, { slot: 3 }], true).map(x => [x.uci, x.color]), [['e2e4', 1], ['e2e4', 2]]);
  assert.deepEqual(engineArrows(undefined, [{ slot: 2 }], true), []);
});

/** Per ogni freccia, quanta parte resta in vista dopo aver disegnato tutte quelle che le stanno sopra: [intera, punta]. */
function visible(arrows: Arrow[], flip = false) {
  const d = layoutArrows(arrows, flip), N = 40; // campioni per casa
  const inside = (pts: [number, number][], x: number, y: number) => { let c = false; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) { const [a, b] = pts[i], [e, f] = pts[j]; if (b > y !== f > y && x < ((e - a) * (y - b)) / (f - b) + a) c = !c; } return c; };
  return d.map((a, i) => {
    const part = (pts: [number, number][], over: [number, number][][]) => {
      const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]); let all = 0, free = 0;
      for (let x = Math.min(...xs); x < Math.max(...xs); x += 1 / N) for (let y = Math.min(...ys); y < Math.max(...ys); y += 1 / N) if (inside(pts, x, y)) { all++; if (!over.some(o => inside(o, x, y))) free++; }
      return free / all;
    };
    return { a, whole: part(a.points, [...d.slice(i + 1).map(o => o.points), ...d.filter(o => o !== a).map(o => o.head)]), head: part(a.head, d.slice(i + 1).map(o => o.head)) };
  });
}
const A = (uci: string, color: number | 'threat', width = .14): Arrow => ({ uci, color, width });
function check(arrows: Arrow[], what: string, min = .6) {
  for (const flip of [false, true]) for (const v of visible(arrows, flip)) assert.ok(v.whole >= min && v.head >= min, `${what}: ${v.a.uci} del motore ${v.a.color} si vede al ${Math.round(v.whole * 100)}%, punta ${Math.round(v.head * 100)}%`);
}

test('il caso segnalato: tre alfieri sulla stessa diagonale più Maia, si vedono tutti e quattro', () => {
  check([A('f8c5', 1, .2), A('f8b4', 1), A('f8d6', 1), A('f8c5', 2)], 'diagonale', .8);
});
test('stessa mossa per molti motori, versi opposti, partenze diverse sulla stessa colonna, minaccia', () => {
  check([1, 2, 3, 4, 5, 6].map(n => A('e2e4', n, n === 1 ? .2 : .14)), 'sei motori');
  check([A('d1d7', 1, .2), A('d7d1', 'threat', .17), A('d2d5', 2)], 'colonna', .8);
  check([A('a1a8', 1, .2), A('a1a2', 2), A('a1a3', 1), A('a1a4', 3)], 'torre');
  check([A('c4f7', 1, .2), A('f3g5', 1), A('h5f7', 2), A('g5f7', 3)], 'stessa casa d\'arrivo', .5);
});
test('le corsie non cambiano quando il motore cambia classifica, e una freccia sola resta centrata', () => {
  const lanes = (x: Arrow[]) => Object.fromEntries(layoutArrows(x).map(d => [d.uci, Math.sign(d.points[3][0] - (d.uci.charCodeAt(2) - 96.5))]));
  assert.deepEqual(lanes([A('e2e4', 1, .14), A('e2e3', 1, .14)]), lanes([A('e2e3', 1, .14), A('e2e4', 1, .14)]));
  assert.equal(layoutArrows([A('e2e4', 1)])[0].points[3][0], 4.5);
});
test('posizioni vere: qualunque combinazione di tre linee e due altri motori resta leggibile', () => {
  let seed = 7; const rnd = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n, sq = (n: number) => 'abcdefgh'[n % 8] + (Math.floor(n / 8) + 1);
  for (const fen of ['rnb1kbnr/pppp1ppp/8/3Pq3/8/8/PPP1BPPP/RNBQK1NR b KQkq - 0 4', 'r1bqk1nr/pppp1ppp/2n5/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4', '3q2k1/8/8/8/3Q4/8/8/B2R3K w - - 0 1']) {
    const all = [...posOf(fen).allDests()].flatMap(([f, d]) => [...d].map(t => sq(f) + sq(t)));
    for (let i = 0; i < 60; i++) {
      const lines = [...new Set([0, 0, 0].map(() => all[rnd(all.length)]))];
      check([...lines.map((u, k) => A(u, 1, k ? .12 : .2)), A(all[rnd(all.length)], 2), A(lines[0], 3)], `${fen} #${i}`, .3);
    }
  }
});
