import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Humans } from '../core/human.ts';
import { Manager } from '../core/manager.ts';
import { Registry, type Entry, type NewEntry } from '../core/registry.ts';
import { openSession } from '../core/session.ts';
import type { ServerMsg } from '../shared/types.ts';
import { humanNote, humanRows, ilPct } from '../src/lib/human.ts';
import { posOf } from '../shared/games/chess.ts';
import { START, alive, logOf, maias, tmp, until } from './support/util.ts';

type Human = Extract<ServerMsg, { t: 'human' }>;
function setup(entries: NewEntry[]) {
  const reg = new Registry(tmp()), got: ServerMsg[] = [];
  for (const e of entries) reg.put(e);
  const s = openSession(reg, new Manager(reg), m => got.push(m));
  const humans = () => got.filter((m): m is Human => m.t === 'human');
  return { reg, got, s, humans, ask: (job: number, fen = START, moves: string[] = []) => s.receive({ t: 'human', job, fen, moves }), reply: (job: number) => until(() => humans().find(m => m.job === job), `risposta ${job}`) };
}

test('each level answers with its own numbers, in Elo order, with a single lc0', async () => {
  const d = tmp(), log = join(d, 'log'), t = setup(maias(d, [1900, 1100, 1500], '--log', log));
  assert.deepEqual(t.got.find(m => m.t === 'hello')!.levels, [1100, 1500, 1900]);
  t.ask(1); const r = await t.reply(1);
  assert.deepEqual(r.levels.map(l => [l.elo, l.moves.a2a3]), [[1100, 44], [1500, 60], [1900, 76]]);
  assert.equal(Object.keys(r.levels[0].moves).length, 20);
  t.ask(2); assert.deepEqual((await t.reply(2)).levels, r.levels, 'same position, same numbers');
  assert.equal(logOf(log).filter(l => l.startsWith('pid')).length, 1);
  t.s.close(); await until(() => !alive(log).length, 'chiuso');
});
test('it gets the history, and castling comes back in standard notation', async () => {
  const d = tmp(), log = join(d, 'log'), t = setup(maias(d, [1500], '--log', log));
  t.ask(1, START, ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1c4', 'f8c5']);
  const m = (await t.reply(1)).levels[0].moves; assert.ok('e1g1' in m && !('e1h1' in m));
  assert.ok(logOf(log).some(l => l.startsWith('position') && l.endsWith('moves e2e4 e7e5 g1f3 b8c6 f1c4 f8c5')));
  t.s.close();
});
test('scrolling fast only the last position counts; a finished game is not asked', async () => {
  const d = tmp(), log = join(d, 'log'), t = setup(maias(d, [1100, 1300, 1500, 1700, 1900], '--log', log));
  for (let i = 1; i <= 8; i++) t.ask(i);
  await t.reply(8); assert.deepEqual(t.humans().map(m => m.job), [8]);
  assert.ok(logOf(log).filter(l => l === 'go nodes 1').length <= 13);
  t.ask(9, START, ['f2f3', 'e7e5', 'g2g4', 'd8h4']); t.ask(10); await t.reply(10); assert.ok(!t.humans().some(m => m.job === 9));
  t.s.close();
});
test('a removed net disappears from the levels; an lc0 that dies explains it without a red error', async () => {
  const d = tmp(), t = setup(maias(d, [1100, 1500], '--crash-on', '4P3'));
  t.ask(1, START, ['e2e4']); assert.match((await t.reply(1)).reason!, /Maia does not answer: exited with code 3/);
  t.ask(2); assert.equal((await t.reply(2)).levels.length, 2, 'restarts by itself');
  t.reg.remove('net-maia-1100'); assert.deepEqual(t.got.filter(m => m.t === 'hello').at(-1)!.levels, [1500]);
  t.ask(3); assert.equal((await t.reply(3)).levels.length, 1);
  assert.ok(!t.got.some(m => m.t === 'error')); t.s.close();
});
test('rows: the moves really played, with the best always on top', () => {
  const l = [{ elo: 1100, moves: { a: 60, b: 30, c: 4, d: 0 } }, { elo: 1900, moves: { a: 20, b: 70, c: 6, d: 1 } }];
  assert.deepEqual(humanRows(l, 'd'), ['d', 'b', 'a', 'c']); assert.deepEqual(humanRows(l, 'd', 2), ['d', 'b']); assert.deepEqual(humanRows(l), ['b', 'a', 'c']); assert.deepEqual(humanRows([], undefined), []);
});
test('the sentence: trap, hard, easy, progression', () => {
  const lv = (...p: [number, Record<string, number>][]) => p.map(([elo, moves]) => ({ elo, moves })), say = (l: ReturnType<typeof lv>, c: [string, number][] = []) => humanNote(l, 'x', new Map([['x', 0], ...c]), u => u.toUpperCase());
  assert.equal(say(lv([1100, { y: 60, x: 10 }], [1900, { x: 60, y: 20 }]), [['y', 22]]), 'Tricky position: at 1100 the most played move is Y, which costs 22 points.');
  assert.match(say(lv([1100, { y: 60 }], [1900, { y: 50 }]), [['y', 22]]), /at every level/);
  assert.match(say(lv([1100, { y: 90, x: 2 }], [1900, { y: 80, x: 9 }])), /hard to find/);
  assert.match(say(lv([1100, { x: 80 }], [1900, { x: 95 }])), /almost everyone/);
  assert.equal(say(lv([1100, { x: 20 }], [1900, { x: 55 }])), 'X is found by 20% at 1100 and 55% at 1900.');
  assert.equal(say(lv([1500, { x: 20 }])), 'X is found by 20% at 1500.'); assert.deepEqual([0, 1, 8, 11, 18, 80, 89, 90].map(ilPct), ['lo 0%', "l'1%", "l'8%", "l'11%", 'il 18%', "l'80%", "l'89%", 'il 90%']); assert.equal(humanNote([], 'x', new Map(), u => u), '');
});

const at = (p: string) => fileURLToPath(new URL('../engines/' + p, import.meta.url)), lc0 = at('lc0-0.32.1'), net = (e: number) => at(`nets/maia-${e}.pb.gz`);
test('REAL Lc0 and Maia: numbers equal to those of a fresh process for each net', { skip: !(existsSync(lc0) && [1100, 1500, 1900].every(e => existsSync(net(e)))) && 'engines/lc0-0.32.1 or engines/nets/ missing' }, async () => {
  const h = new Humans(lc0, []), m = ['e2e4', 'e7e5', 'd1h5', 'b8c6', 'f1c4', 'g8f6'], pos = posOf('r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4');
  for (const [elo, mate] of [[1900, 89.48], [1100, 58.98], [1500, 85.55], [1900, 89.48]] as const) {
    const r = await h.ask(net(elo), START, m, pos);
    assert.ok(Math.abs(r.h5f7 - mate) < 0.5, `${elo}: ${r.h5f7}`); // scholar's mate
    assert.ok(Math.abs(Object.values(r).reduce((a, b) => a + b, 0) - 100) < 0.5);
  }
  h.dispose();
});
test('if lc0 is updated while answering, it retries with the new one', async () => {
  const d = tmp(), l1 = join(d, '1'), l2 = join(d, '2'), t = setup(maias(d, [1100, 1500], '--log', l1));
  t.ask(1);
  for (const e of maias(d, [1100, 1500], '--log', l2)) t.reg.put(e);
  assert.equal((await t.reply(1)).levels.length, 2);
  assert.ok(logOf(l2).includes('go nodes 1'), 'the new one answers');
  assert.ok(!logOf(l1).includes('go nodes 1'), 'the old one does not search');
  t.s.close(); await until(() => !alive(l1).length && !alive(l2).length, 'chiusi');
});
