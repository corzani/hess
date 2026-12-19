import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { loadFfish } from '../host/node/ffish.ts';
import { Manager } from '../core/manager.ts';
import { Registry, type Entry, type NewEntry } from '../core/registry.ts';
import { openSession } from '../core/session.ts';
import { SHOGI_START as S, shogi } from '../shared/games/shogi.ts';
import type { ClientMsg, ServerMsg } from '../shared/types.ts';
import { fake, logOf, posix, script, sfake, tmp, until, writeExe } from './support/util.ts';

type Msg<T extends ServerMsg['t']> = Extract<ServerMsg, { t: T }>;
function setup(...entries: NewEntry[]) {
  const reg = new Registry(tmp()), got: ServerMsg[] = [];
  for (const e of entries) reg.put(e);
  reg.update(d => ({ ...d, threads: Math.min(d.threads, 4) }));
  const s = openSession(reg, new Manager(reg), m => got.push(m));
  const all = <T extends ServerMsg['t']>(t: T) => got.filter((m): m is Msg<T> => m.t === t);
  const wait = <T extends ServerMsg['t']>(t: T, ok: (m: Msg<T>) => boolean = () => true) => until(() => all(t).find(ok), `messaggio ${t}`, 15000);
  const analyse = (job: number, o: Partial<Extract<ClientMsg, { t: 'analyse' }>> = {}) =>
    s.receive({ t: 'analyse', job, fen: S, moves: [], engines: entries.map(e => e.id), multipv: 2, movetime: 300, game: 'shogi', ...o });
  return { reg, s, all, wait, analyse };
}
test.before(() => loadFfish());
const legalIn = (fen: string, pv: string[]) => { for (const u of pv) { const st = shogi.play(fen, u); if (!st) return false; fen = st.fen; } return true; };
const MID = ['c3c4', 'g7g6', 'b2h8+', 'g9h8']; // each has a bishop in hand

test('shogi analysis: a USI engine and Fairy-Stockfish together, positions and moves translated, drops included', async () => {
  const dir = tmp(), lu = join(dir, 'u'), lf = join(dir, 'f'), ls = join(dir, 's');
  const t = setup(sfake('yane', 'usi', '--log', lu), sfake('fairy', 'fairy', '--log', lf), fake('sf', 'Stockfish 19', '--log', ls));
  assert.deepEqual(t.all('hello')[0].aux, { chess: 'sf', shogi: 'yane' });
  t.analyse(1, { moves: MID });
  const after = MID.reduce((f, m) => shogi.play(f, m)!.fen, S);
  for (const id of ['yane', 'fairy']) {
    const snap = (await t.wait('snap', m => m.engine === id && m.job === 1)).snap;
    assert.ok(snap.lines.length >= 1, id);
    for (const l of snap.lines) assert.ok(legalIn(after, l.pv), `${id}: ${l.pv.join(' ')} is legal in the app\'s notation`);
    assert.ok(snap.lines.some(l => l.pv[0].includes('@')), `${id}: propone un paracadutaggio`);
  }
  assert.ok(logOf(lu).includes('usi') && logOf(lu).some(l => l === 'position sfen lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1 moves 7g7f 3c3d 8h2b+ 3a2b'), 'the USI engine gets SFEN and USI moves');
  assert.ok(logOf(lu).some(l => /^go btime 0 wtime 0 byoyomi \d+/.test(l)), 'and the time as byoyomi');
  assert.ok(logOf(lf).includes('setoption name UCI_Variant value shogi'));
  assert.ok(!logOf(ls).some(l => l.startsWith('position')), 'Stockfish gets no shogi positions');
  t.s.close();
});

test('shogi: threat, cross-check and review with the USI engine', async () => {
  const t = setup(sfake('yane', 'usi'));
  t.s.receive({ t: 'threat', job: 1, fen: S, game: 'shogi' });
  const th = await t.wait('threat');
  assert.ok(th.threat, th.reason);
  t.s.receive({ t: 'verify', job: 2, fen: S, move: 'c3c4', game: 'shogi' });
  assert.equal((await t.wait('verify')).move, 'c3c4');
  t.s.receive({ t: 'review', job: 3, fen: S, moves: MID, nodes: 10_000, game: 'shogi' });
  await t.wait('review-end');
  assert.deepEqual(t.all('review').map(m => m.point.ply).sort(), [0, 1, 2, 3, 4]);
  t.s.close();
});

test('shogi against the computer: Fairy-Stockfish at reduced strength, the USI engine at full strength', async () => {
  const log = join(tmp(), 'f'), t = setup(sfake('yane', 'usi'), sfake('fairy', 'fairy', '--log', log));
  assert.deepEqual(t.all('hello')[0].engines.map(e => [e.id, e.strength]), [['yane', undefined], ['fairy', { min: 500, max: 2850 }]]);
  t.s.receive({ t: 'play', job: 1, fen: S, moves: ['c3c4'], opponent: { kind: 'engine', id: 'fairy', elo: 1400 }, game: 'shogi' });
  const a = await t.wait('played');
  assert.ok(a.move && legalIn(shogi.play(S, 'c3c4')!.fen, [a.move]));
  assert.ok(logOf(log).includes('setoption name UCI_Elo value 1400'));
  t.s.receive({ t: 'play', job: 2, fen: S, moves: MID, opponent: { kind: 'engine', id: 'yane' }, game: 'shogi' });
  const b = await t.wait('played', m => m.job === 2);
  assert.ok(b.move && legalIn(MID.reduce((f, m) => shogi.play(f, m)!.fen, S), [b.move]), String(b.move));
  t.s.close();
});

test('USI engine added from disk: recognised even though it does not answer "uci", and becomes a shogi engine', { skip: !posix }, async () => {
  const reg = new Registry(tmp()), m = new Manager(reg);
  const log = join(reg.dir, 'l');
  await m.addCustom(writeExe(join(reg.dir, 'yane'), script('YaneuraOu 9', '--usi', '--log', log)));
  assert.deepEqual(m.state().tasks, []);
  const e = reg.data.engines[0];
  assert.deepEqual([e.name, e.game, e.dialect], ['YaneuraOu 9', 'shogi', { usi: true }]);
  assert.ok(logOf(log).includes('usi') && logOf(log).some(l => l.startsWith('position sfen ')), 'tested in USI');
  // A UCI engine stays a chess engine.
  await m.addCustom(writeExe(join(reg.dir, 'mine'), script('Mine 1')));
  assert.equal(reg.data.engines[1].game, undefined);
});
