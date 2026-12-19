import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { AnalysisEngine, type Job } from '../core/engine.ts';
import type { EngineStatus, Snapshot } from '../shared/types.ts';
import { FAKE, START, alive, logOf, sleep, tmp, until } from './support/util.ts';

function setup(flags: string[] = [], options: Record<string, string> = {}, path = process.execPath) {
  const log = join(tmp(), 'log'), status: [number, EngineStatus, string?][] = [], snaps: [number, Snapshot][] = [];
  const en = new AnalysisEngine(path, [FAKE, '--log', log, ...flags], options, { status: (j, s, d) => status.push(d ? [j, s, d] : [j, s]), snap: (j, s) => snaps.push([j, s]) });
  const job = (id: number, over: Partial<Job> = {}): Job => ({ id, fen: START, moves: [], black: false, multipv: 2, movetime: 100, threads: 2, hash: 32, ...over });
  const done = (id: number) => until(() => status.some(([j, s]) => j === id && s === 'done'), `end of job ${id}`);
  return { en, log, status, snaps, job, done };
}

test('normal cycle: start, search, end, with the last snapshot complete', async () => {
  const t = setup();
  t.en.analyse(t.job(1)); await t.done(1);
  assert.deepEqual(t.status, [[1, 'starting'], [1, 'searching'], [1, 'done']]);
  const last = t.snaps.at(-1)![1];
  assert.equal(last.lines.length, 2);
  assert.equal(last.bestmove, last.lines[0].pv[0]);
  assert.deepEqual(t.en.caps, { multipv: true, wdl: true });
  t.en.dispose();
});
test('options arrive before the search and are not repeated unless they change', async () => {
  const t = setup([], { UCI_Elo: '1500' });
  t.en.analyse(t.job(1)); await t.done(1);
  t.en.analyse(t.job(2)); await t.done(2);
  t.en.analyse(t.job(3, { multipv: 4 })); await t.done(3);
  const l = logOf(t.log), count = (s: string) => l.filter(x => x === s).length;
  assert.ok(l.indexOf('setoption name UCI_Elo value 1500') < l.findIndex(x => x.startsWith('go')));
  assert.equal(count('setoption name UCI_Elo value 1500'), 1);
  assert.equal(count('setoption name MultiPV value 2'), 1);
  assert.equal(count('setoption name MultiPV value 4'), 1);
  assert.equal(count('uci'), 1, 'a single process for every search');
  t.en.dispose();
});
test('time, infinite and fixed nodes become the right go command', async () => {
  const t = setup();
  t.en.analyse(t.job(1, { nodes: 1 })); await t.done(1);
  t.en.analyse(t.job(2, { movetime: 120 })); await t.done(2);
  t.en.analyse(t.job(3, { movetime: null })); await until(() => logOf(t.log).includes('go infinite'), 'go infinite');
  assert.deepEqual(logOf(t.log).filter(l => l.startsWith('go')), ['go nodes 1', 'go movetime 120', 'go infinite']);
  t.en.dispose();
});
test('a new position interrupts the old one and they do not mix', async () => {
  const t = setup();
  t.en.analyse(t.job(1, { movetime: null })); await until(() => t.snaps.length, 'first snapshot');
  t.en.analyse(t.job(2, { moves: ['e2e4'], black: true })); await t.done(2);
  const from = t.snaps.findIndex(([j]) => j === 2);
  assert.ok(t.snaps.slice(from).every(([j]) => j === 2));
  assert.ok(t.snaps.slice(from).every(([, s]) => /[78]/.test(s.lines[0].pv[0][1])), 'only black moves');
  t.en.dispose();
});
test('it insists with those that ignore the first stops', async () => {
  const t = setup(['--deaf', '3']);
  t.en.analyse(t.job(1, { movetime: null })); await until(() => t.snaps.length, 'ricerca avviata');
  t.en.stop(); await t.done(1);
  assert.ok(logOf(t.log).filter(l => l === 'stop').length >= 4);
  t.en.dispose();
});
test('stopped while starting: no search starts', async () => {
  const t = setup(['--slow', '150']);
  t.en.analyse(t.job(1)); await sleep(30); t.en.stop(); await sleep(350);
  assert.ok(!logOf(t.log).some(l => l.startsWith('go')));
  t.en.dispose();
});
test('after a crash it says so, and restarts by itself at the next position', async () => {
  const t = setup(['--crash-on', '4P3']);
  t.en.analyse(t.job(1, { moves: ['e2e4'], black: true }));
  await until(() => t.status.some(([, s]) => s === 'crashed'), 'crash segnalato');
  assert.deepEqual(t.status.at(-1), [1, 'crashed', 'exited with code 3']);
  t.en.analyse(t.job(2)); await t.done(2);
  assert.ok(logOf(t.log).filter(l => l === 'setoption name MultiPV value 2').length === 2, 'the options are sent again to the new process');
  t.en.dispose();
});
test('closed at any moment: no error, no orphan process', async () => {
  for (const ms of [0, 40, 90, 150, 300]) {
    const t = setup(['--slow', '60']);
    t.en.analyse(t.job(1, { movetime: null })); await sleep(ms); t.en.dispose();
    await until(() => logOf(t.log).some(l => l.startsWith('pid')), 'processo nato');
    await until(() => !alive(t.log).length, `process closed (after ${ms} ms)`);
    assert.ok(!t.status.some(([, s]) => s === 'crashed'), `after ${ms} ms`);
  }
});
test('Maia: going back to a position already seen gives the same move as before', async () => {
  const t = setup(['--maia']), best = (id: number) => t.snaps.filter(([j]) => j === id).at(-1)![1].bestmove;
  t.en.analyse(t.job(1, { nodes: 1 })); await t.done(1);
  t.en.analyse(t.job(2, { nodes: 1, moves: ['e2e4'], black: true })); await t.done(2);
  t.en.analyse(t.job(3, { nodes: 1 })); await t.done(3);
  assert.equal(best(3), best(1));
  t.en.dispose();
});
