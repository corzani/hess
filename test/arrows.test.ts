import test from 'node:test';
import assert from 'node:assert/strict';
import { arrowTags, engineArrows, oneArrowPerMove, layoutArrows, wallOf, wallRings, type Arrow } from '../src/lib/arrows.ts';
import { posOf } from '../shared/games/chess.ts';
import type { Line, Snapshot } from '../shared/types.ts';

const snap = (...l: [string, number][]): Snapshot => ({ lines: l.map(([m, cp], i): Line => ({ mp: i + 1, depth: 9, seldepth: 9, score: { cp }, pv: [m], pvDepth: 9 })), history: [], nodes: 0, nps: 0, hashfull: 0, tbhits: 0, time: 0 });
const sf = (...l: [string, number][]) => ({ slot: 1, snap: snap(...l) });

test('who leads: the best is the thickest, the bad ones are not drawn, and it holds for Black too', () => {
  const a = engineArrows(sf(['a', 100], ['b', 60], ['c', -300]), [], true);
  assert.deepEqual(a.map(x => x.uci), ['a', 'b']); assert.ok(a[0].width > a[1].width);
  assert.deepEqual(engineArrows(sf(['a', -100], ['b', -60], ['c', 300]), [], false).map(x => x.uci), ['a', 'b']);
});
test('the other engines always have their own, even on the same move; those that have not answered do not', () => {
  assert.deepEqual(engineArrows(sf(['e2e4', 30]), [{ slot: 2, move: 'e2e4' }, { slot: 3 }], true).map(x => [x.uci, x.color]), [['e2e4', 1], ['e2e4', 2]]);
  assert.deepEqual(engineArrows(undefined, [{ slot: 2 }], true), []);
});

/** For each arrow, how much stays visible after drawing all those above it: [whole, head]. */
function visible(arrows: Arrow[], flip = false) {
  const d = layoutArrows(arrows, flip), N = 40; // samples per square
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
  for (const flip of [false, true]) for (const v of visible(arrows, flip)) assert.ok(v.whole >= min && v.head >= min, `${what}: ${v.a.uci} of engine ${v.a.color} is ${Math.round(v.whole * 100)}% visible, head ${Math.round(v.head * 100)}%`);
}

test('the reported case: three bishops on the same diagonal plus Maia, all four are visible', () => {
  check([A('f8c5', 1, .2), A('f8b4', 1), A('f8d6', 1), A('f8c5', 2)], 'diagonale', .8);
});
test('same move for many engines, opposite directions, different starts on the same file, threat', () => {
  check([1, 2, 3, 4, 5, 6].map(n => A('e2e4', n, n === 1 ? .2 : .14)), 'six engines');
  check([A('d1d7', 1, .2), A('d7d1', 'threat', .17), A('d2d5', 2)], 'colonna', .8);
  check([A('a1a8', 1, .2), A('a1a2', 2), A('a1a3', 1), A('a1a4', 3)], 'torre');
  check([A('c4f7', 1, .2), A('f3g5', 1), A('h5f7', 2), A('g5f7', 3)], 'same arrival square', .5);
});
test('lanes do not change when an engine changes rank, and a single arrow stays centred', () => {
  const lanes = (x: Arrow[]) => Object.fromEntries(layoutArrows(x).map(d => [d.uci, Math.sign(d.points[3][0] - (d.uci.charCodeAt(2) - 96.5))]));
  assert.deepEqual(lanes([A('e2e4', 1, .14), A('e2e3', 1, .14)]), lanes([A('e2e3', 1, .14), A('e2e4', 1, .14)]));
  assert.equal(layoutArrows([A('e2e4', 1)])[0].points[3][0], 4.5);
});
test('real positions: any combination of three lines and two other engines stays readable', () => {
  let seed = 7; const rnd = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n, sq = (n: number) => 'abcdefgh'[n % 8] + (Math.floor(n / 8) + 1);
  for (const fen of ['rnb1kbnr/pppp1ppp/8/3Pq3/8/8/PPP1BPPP/RNBQK1NR b KQkq - 0 4', 'r1bqk1nr/pppp1ppp/2n5/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4', '3q2k1/8/8/8/3Q4/8/8/B2R3K w - - 0 1']) {
    const all = [...posOf(fen).allDests()].flatMap(([f, d]) => [...d].map(t => sq(f) + sq(t)));
    for (let i = 0; i < 60; i++) {
      const lines = [...new Set([0, 0, 0].map(() => all[rnd(all.length)]))];
      check([...lines.map((u, k) => A(u, 1, k ? .12 : .2)), A(all[rnd(all.length)], 2), A(lines[0], 3)], `${fen} #${i}`, .3);
    }
  }
});
test('duck chess: the arrow is the piece\'s move, and the wall\'s square is read from the second half', () => {
  assert.equal(wallOf('e2e4,e4d6'), 'd6');
  assert.equal(wallOf('a1a10,a10j10'), 'j10');
  assert.equal(wallOf('e2e4'), null);
  assert.equal(wallOf('P@e5'), null);
  // The arrow itself is drawn as for e2e4: it ends on e4, not on the duck's square.
  const [a] = layoutArrows([{ uci: 'e2e4,e4d6', color: 1, width: .2 }]), [b] = layoutArrows([{ uci: 'e2e4', color: 1, width: .2 }]);
  assert.deepEqual(a?.points, b?.points);
});

test('duck chess: each arrow and its ring carry the line number, so they read as a pair; two lines putting the duck on one square share it', () => {
  const a = engineArrows(sf(['e2e4,e4d6', 30], ['d2d4,d4d6', 25], ['g1f3,f3c6', 20]), [{ slot: 2, move: 'c2c4,c4h5' }], true);
  assert.deepEqual(a.map(x => x.tag), [1, 2, 3, 1]);
  const rings = wallRings(a);
  assert.deepEqual(rings.map(w => [w.sq, w.tags, w.rings.map(r => r.a.uci)]), [['d6', '1 2', ['e2e4,e4d6', 'd2d4,d4d6']], ['c6', '3', ['g1f3,f3c6']], ['h5', '1', ['c2c4,c4h5']]]);
  const d6 = rings[0]; assert.ok(d6 && d6.rings[0] && d6.rings[1] && d6.rings[1].r > d6.rings[0].r, 'one ring inside the other');
  // The arrow's number: in the bottom-right corner of the arrival square, not along the arrow; arrows to one square share "1,2".
  const at = (b: Arrow[], flip = false) => arrowTags(b, flip).map(g => [g.sq, g.text, g.a.uci, +g.x.toFixed(2), +g.y.toFixed(2)]);
  assert.deepEqual(at(a), [['e4', '1', 'e2e4,e4d6', 4.97, 4.97], ['d4', '2', 'd2d4,d4d6', 3.97, 4.97], ['f3', '3', 'g1f3,f3c6', 5.97, 5.97], ['c4', '1', 'c2c4,c4h5', 2.97, 4.97]]);
  assert.deepEqual(at([{ ...A('d3e4,e4c6', 2), tag: 2 }, { ...A('e2e4,e4d6', 1), tag: 1 }, { ...A('f3e4,e4c6', 1), tag: 3 }]), [['e4', '1,2,3', 'e2e4,e4d6', 4.97, 4.97]], 'same arrival: one label, best first, its colour');
  assert.deepEqual(at([{ ...A('e2e4,e4d6', 1), tag: 1 }], true), [['e4', '1', 'e2e4,e4d6', 3.97, 3.97]], 'flipped board: still bottom right as shown');
  assert.deepEqual(at([{ ...A('e2e4', 1), tag: 1 }]), [], 'no wall, no number');
});

test('duck chess: two lines moving the same piece the same way are one arrow with both numbers; each duck keeps its ring', () => {
  const a = engineArrows(sf(['g8f6,f6d7', 30], ['f6h5,h5h7', 25], ['g8f6,f6a6', 20]), [{ slot: 2, move: 'g8f6,f6b6' }], true);
  const one = oneArrowPerMove(a);
  assert.deepEqual(one.map(x => [x.uci, x.color, x.tag, x.also]), [['g8f6,f6d7', 1, 1, [3]], ['f6h5,h5h7', 1, 2, undefined], ['g8f6,f6b6', 2, 1, undefined]], 'another engine keeps its own arrow');
  assert.deepEqual(arrowTags(one).map(g => [g.sq, g.text]), [['f6', '1,3'], ['h5', '2']], 'one label with both numbers');
  assert.deepEqual(wallRings(a).map(w => [w.sq, w.tags]), [['d7', '1'], ['h7', '2'], ['a6', '3'], ['b6', '1']]);
  assert.equal(a.length, 4, 'the lines themselves are untouched');
  // Order does not matter: the best line leads the merged arrow.
  assert.deepEqual(oneArrowPerMove([{ ...A('g8f6,f6a6', 1, .1), tag: 3 }, { ...A('g8f6,f6d7', 1, .2), tag: 1 }]).map(x => [x.uci, x.tag, x.also, x.width]), [['g8f6,f6d7', 1, [3], .2]]);
  assert.deepEqual(oneArrowPerMove([A('e2e4', 1), A('e2e4', 1)]).length, 2, 'without walls nothing is merged');
});

test('a drop of the promoted side ("+L@e1") is drawn like any drop: a short arrow into the square', () => {
  const [plain] = layoutArrows([A('L@e1', 1)], false, 5, 5), [up] = layoutArrows([A('+L@e1', 1)], false, 5, 5);
  assert.deepEqual(up?.points, plain?.points);
});
