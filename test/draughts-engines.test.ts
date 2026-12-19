import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { Manager } from '../core/manager.ts';
import { Registry, type Entry, type NewEntry } from '../core/registry.ts';
import { openSession } from '../core/session.ts';
import { DRAUGHTS_START as D, draughts, toHubPos } from '../shared/games/draughts.ts';
import type { ClientMsg, ServerMsg } from '../shared/types.ts';
import { dfake, fake, hubScript, logOf, posix, script, tmp, until, writeExe, failure } from './support/util.ts';

type Msg<T extends ServerMsg['t']> = Extract<ServerMsg, { t: T }>;
function setup(...entries: NewEntry[]) {
  const reg = new Registry(tmp()), got: ServerMsg[] = [];
  for (const e of entries) reg.put(e);
  reg.update(d => ({ ...d, threads: Math.min(d.threads, 4) }));
  const s = openSession(reg, new Manager(reg), m => got.push(m));
  const all = <T extends ServerMsg['t']>(t: T) => got.filter((m): m is Msg<T> => m.t === t);
  const wait = <T extends ServerMsg['t']>(t: T, ok: (m: Msg<T>) => boolean = () => true) => until(() => all(t).find(ok), `messaggio ${t}`, 15000);
  const analyse = (job: number, o: Partial<Extract<ClientMsg, { t: 'analyse' }>> = {}) =>
    s.receive({ t: 'analyse', job, fen: D, moves: [], engines: entries.map(e => e.id), multipv: 2, movetime: 300, game: 'draughts', ...o });
  return { reg, s, all, wait, analyse };
}
const legalIn = (fen: string, pv: string[]) => { for (const u of pv) { const st = draughts.play(fen, u); if (!st) return false; fen = st.fen; } return true; };
const uci = (fen: string, ...sans: string[]) => sans.reduce<{ f: string; u: string[] }>((a, s) => { const u = draughts.fromSan(a.f, s)!; return { f: draughts.play(a.f, u)!.fen, u: [...a.u, u] }; }, { f: fen, u: [] });
// 32-28 19-23 28x19: Black must recapture (14x23 or 13x24).
const MID = uci(D, '32-28', '19-23', '28x19');

test('draughts analysis with a Hub engine: positions, moves and scores translated; the best move is the line\'s', async () => {
  const dir = tmp(), lh = join(dir, 'h'), ls = join(dir, 's');
  const t = setup(dfake('scan', '--log', lh), fake('sf', 'Stockfish 19', '--log', ls));
  assert.deepEqual(t.all('hello')[0].aux, { chess: 'sf', draughts: 'scan' });
  assert.deepEqual(t.all('hello')[0].engines.find(e => e.id === 'scan')?.game, 'draughts');
  t.analyse(1, { moves: MID.u });
  await t.wait('status', m => m.engine === 'scan' && m.job === 1 && m.status === 'done');
  const snap = t.all('snap').filter(m => m.engine === 'scan' && m.job === 1).at(-1)!;
  assert.ok(snap.snap.lines.length >= 1);
  for (const l of snap.snap.lines) assert.ok(legalIn(MID.f, l.pv), l.pv.join(' '));
  // Black must capture: the line starts with a capture, written with the captured pieces at the end.
  assert.ok(draughts.play(MID.f, snap.snap.lines[0].pv[0])!.san.includes('x'));
  const log = logOf(lh);
  assert.ok(log.includes('hub') && log.includes('init') && log.includes('set-param name=variant value=normal'));
  assert.ok(log.includes(`pos pos=${toHubPos(MID.f)}`), 'position after the last irreversible move, without moves');
  assert.ok(log.some(l => /^level move-time=0\.3$/.test(l)) && log.includes('go analyze'));
  assert.ok(!logOf(ls).some(l => l.startsWith('position')), 'Stockfish gets no draughts positions');
  t.s.close();
});

test('draughts: threat, cross-check and review with the Hub engine', async () => {
  const t = setup(dfake('scan'));
  t.s.receive({ t: 'threat', job: 1, fen: D, game: 'draughts' });
  const th = await t.wait('threat');
  assert.ok(th.threat, th.reason);
  const m = draughts.fromSan(D, '32-28')!;
  t.s.receive({ t: 'verify', job: 2, fen: D, move: m, game: 'draughts' });
  assert.equal((await t.wait('verify')).move, m);
  t.s.receive({ t: 'review', job: 3, fen: D, moves: MID.u, nodes: 10_000, game: 'draughts' });
  await t.wait('review-end');
  assert.deepEqual(t.all('review').map(x => x.point.ply).sort(), [0, 1, 2, 3]);
  t.s.close();
});

test('draughts against the computer: the Hub engine answers with a legal move, at full strength', async () => {
  const t = setup(dfake('scan'));
  assert.equal(t.all('hello')[0].engines[0].strength, undefined);
  t.s.receive({ t: 'play', job: 1, fen: D, moves: MID.u, opponent: { kind: 'engine', id: 'scan' }, game: 'draughts' });
  const a = await t.wait('played');
  assert.ok(a.move && legalIn(MID.f, [a.move]), String(a.move));
  t.s.close();
});

test('Hub engine added from disk: recognised by name or by trying, started with "hub", becomes a draughts engine', { skip: !posix }, async () => {
  const reg = new Registry(tmp()), m = new Manager(reg), log = join(reg.dir, 'l');
  await m.addCustom(writeExe(join(reg.dir, 'scan'), hubScript('--name', 'Scan', '--log', log)));
  assert.deepEqual(m.state().tasks, []);
  const e = reg.data.engines[0];
  assert.deepEqual([e.name, e.game, e.dialect, e.args], ['Scan 3.0', 'draughts', { hub: true }, ['hub']]);
  assert.ok(logOf(log).includes('go analyze'), 'tested in Hub');
  assert.ok(!logOf(log).includes('uci'), 'recognised by name: no UCI attempts');
  // Under another name it is found by trying: neither UCI nor USI answers, Hub does.
  await m.addCustom(writeExe(join(reg.dir, 'engine'), hubScript('--name', 'Draughty')));
  assert.deepEqual(m.state().tasks, []);
  assert.deepEqual([reg.data.engines[1].name, reg.data.engines[1].game], ['Draughty 3.0', 'draughts']);
  // A UCI engine stays a chess engine.
  await m.addCustom(writeExe(join(reg.dir, 'mine'), script('Mine 1')));
  assert.equal(reg.data.engines[2].game, undefined);
});

test('a file named scan that does not answer in Hub: the error says what is wrong with the Hub protocol', { skip: !posix }, async () => {
  const reg = new Registry(tmp()), m = new Manager(reg);
  await m.addCustom(writeExe(join(reg.dir, 'scan'), '#!/bin/sh\nexit 3\n'));
  assert.match(failure(m.state().tasks), /looks like Scan, but it does not answer as a Hub engine \(.+\)/);
  assert.equal(reg.data.engines.length, 0);
});
