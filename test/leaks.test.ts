import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { Manager } from '../core/manager.ts';
import { Registry } from '../core/registry.ts';
import { openSession } from '../core/session.ts';
import { rulesFor } from '../shared/games/index.ts';
import type { ServerMsg } from '../shared/types.ts';
import { START, alive, fake, maias, tmp, until } from './support/util.ts';

test('a long session asks every kind of question many times: engine processes do not pile up, and closing ends them all', { timeout: 120000 }, async () => {
  const d = tmp(), log = join(d, 'log'), reg = new Registry(d), got: ServerMsg[] = [];
  for (const e of [fake('sf', 'Stockfish 19', '--log', log), fake('other', 'Other 1', '--log', log), ...maias(d, [1500], '--log', log)]) reg.put(e);
  reg.update(x => ({ ...x, threads: 2 }));
  const s = openSession(reg, new Manager(reg), m => got.push(m));
  let job = 0;
  const answered = (j: number, t: ServerMsg['t']) => () => got.some(m => m.t === t && 'job' in m && m.job === j);
  const counts: number[] = [];
  for (let round = 1; round <= 8; round++) {
    // Analyses replaced before they end, then one that ends.
    for (let i = 0; i < 4; i++) s.receive({ t: 'analyse', job: ++job, fen: START, moves: i % 2 ? ['e2e4'] : [], engines: ['sf', 'other'], multipv: 2, movetime: 5000 });
    s.receive({ t: 'stop' });
    const a = ++job; s.receive({ t: 'analyse', job: a, fen: START, moves: ['d2d4'], engines: ['sf', 'other'], multipv: 2, movetime: 50 });
    await until(() => got.filter(m => m.t === 'status' && m.job === a && m.status === 'done').length === 2, 'analysis', 15000);
    // Quick questions crossing each other.
    const th = ++job, xr = ++job, ve = ++job, hu = ++job;
    s.receive({ t: 'threat', job: th, fen: START }); s.receive({ t: 'xray', job: xr, fen: START });
    s.receive({ t: 'verify', job: ve, fen: START, move: 'f2f3' }); s.receive({ t: 'human', job: hu, fen: START, moves: [] });
    await until(() => answered(th, 'threat')() && answered(xr, 'xray')() && answered(ve, 'verify')() && answered(hu, 'human')(), 'quick questions', 15000);
    // A review, stopped half way every other round.
    const rv = ++job; s.receive({ t: 'review', job: rv, fen: START, moves: ['e2e4', 'e7e5', 'g1f3'], nodes: 1000 });
    if (round % 2) s.receive({ t: 'review-stop' }); else await until(answered(rv, 'review-end'), 'review', 15000);
    // Games against Maia and against the engine, with and without the clock.
    for (const opponent of [{ kind: 'maia', elo: 1500 }, { kind: 'engine', id: 'sf', elo: 1500 }, { kind: 'engine', id: 'other' }] as const) {
      const p = ++job; s.receive({ t: 'play', job: p, fen: START, moves: ['e2e4'], opponent, ...(round % 3 ? {} : { clock: { wtime: 60000, btime: 60000, winc: 0, binc: 0 } }) });
      await until(answered(p, 'played'), 'move', 15000);
    }
    // A question in another game with no engine: it says so, and starts nothing.
    s.receive({ t: 'threat', job: ++job, fen: rulesFor('xiangqi').start, game: 'xiangqi' });
    await until(() => got.some(m => m.t === 'error'), 'no xiangqi engine');
    got.length = 0;
    counts.push(alive(log).length);
  }
  // Analysis (2), quick questions (1), Maia (1), opponents (2): once all have started, never more.
  assert.ok(Math.max(...counts) <= 6, `engines running per round: ${counts}`);
  assert.equal(Math.max(...counts.slice(2)), counts[2], `engines running per round: ${counts}`);
  s.close();
  await until(() => alive(log).length === 0, 'every engine closed', 10000);
});
