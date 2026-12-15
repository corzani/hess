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
  const done = (id: number) => until(() => status.some(([j, s]) => j === id && s === 'done'), `fine del job ${id}`);
  return { en, log, status, snaps, job, done };
}

test('ciclo normale: avvio, ricerca, fine, con l\'ultima fotografia completa', async () => {
  const t = setup();
  t.en.analyse(t.job(1)); await t.done(1);
  assert.deepEqual(t.status, [[1, 'starting'], [1, 'searching'], [1, 'done']]);
  const last = t.snaps.at(-1)![1];
  assert.equal(last.lines.length, 2);
  assert.equal(last.bestmove, last.lines[0].pv[0]);
  assert.deepEqual(t.en.caps, { multipv: true, wdl: true });
  t.en.dispose();
});
test('le opzioni arrivano prima della ricerca e non si ripetono se non cambiano', async () => {
  const t = setup([], { UCI_Elo: '1500' });
  t.en.analyse(t.job(1)); await t.done(1);
  t.en.analyse(t.job(2)); await t.done(2);
  t.en.analyse(t.job(3, { multipv: 4 })); await t.done(3);
  const l = logOf(t.log), count = (s: string) => l.filter(x => x === s).length;
  assert.ok(l.indexOf('setoption name UCI_Elo value 1500') < l.findIndex(x => x.startsWith('go')));
  assert.equal(count('setoption name UCI_Elo value 1500'), 1);
  assert.equal(count('setoption name MultiPV value 2'), 1);
  assert.equal(count('setoption name MultiPV value 4'), 1);
  assert.equal(count('uci'), 1, 'un solo processo per tutte le ricerche');
  t.en.dispose();
});
test('tempo, infinito e nodi fissi diventano il comando go giusto', async () => {
  const t = setup();
  t.en.analyse(t.job(1, { nodes: 1 })); await t.done(1);
  t.en.analyse(t.job(2, { movetime: 120 })); await t.done(2);
  t.en.analyse(t.job(3, { movetime: null })); await until(() => logOf(t.log).includes('go infinite'), 'go infinite');
  assert.deepEqual(logOf(t.log).filter(l => l.startsWith('go')), ['go nodes 1', 'go movetime 120', 'go infinite']);
  t.en.dispose();
});
test('una posizione nuova interrompe quella vecchia e non si mescolano', async () => {
  const t = setup();
  t.en.analyse(t.job(1, { movetime: null })); await until(() => t.snaps.length, 'prima fotografia');
  t.en.analyse(t.job(2, { moves: ['e2e4'], black: true })); await t.done(2);
  const from = t.snaps.findIndex(([j]) => j === 2);
  assert.ok(t.snaps.slice(from).every(([j]) => j === 2));
  assert.ok(t.snaps.slice(from).every(([, s]) => /[78]/.test(s.lines[0].pv[0][1])), 'solo mosse del nero');
  t.en.dispose();
});
test('si insiste con chi ignora i primi stop', async () => {
  const t = setup(['--deaf', '3']);
  t.en.analyse(t.job(1, { movetime: null })); await until(() => t.snaps.length, 'ricerca avviata');
  t.en.stop(); await t.done(1);
  assert.ok(logOf(t.log).filter(l => l === 'stop').length >= 4);
  t.en.dispose();
});
test('fermato mentre si avvia: non parte nessuna ricerca', async () => {
  const t = setup(['--slow', '150']);
  t.en.analyse(t.job(1)); await sleep(30); t.en.stop(); await sleep(350);
  assert.ok(!logOf(t.log).some(l => l.startsWith('go')));
  t.en.dispose();
});
test('dopo un crash lo dice, e alla posizione seguente riparte da solo', async () => {
  const t = setup(['--crash-on', '4P3']);
  t.en.analyse(t.job(1, { moves: ['e2e4'], black: true }));
  await until(() => t.status.some(([, s]) => s === 'crashed'), 'crash segnalato');
  assert.deepEqual(t.status.at(-1), [1, 'crashed', 'uscito con codice 3']);
  t.en.analyse(t.job(2)); await t.done(2);
  assert.ok(logOf(t.log).filter(l => l === 'setoption name MultiPV value 2').length === 2, 'le opzioni si rimandano al processo nuovo');
  t.en.dispose();
});
test('chiuso in qualunque momento: nessun errore, nessun processo orfano', async () => {
  for (const ms of [0, 40, 90, 150, 300]) {
    const t = setup(['--slow', '60']);
    t.en.analyse(t.job(1, { movetime: null })); await sleep(ms); t.en.dispose();
    await until(() => logOf(t.log).some(l => l.startsWith('pid')), 'processo nato');
    await until(() => !alive(t.log).length, `processo chiuso (dopo ${ms} ms)`);
    assert.ok(!t.status.some(([, s]) => s === 'crashed'), `dopo ${ms} ms`);
  }
});
test('Maia: tornare su una posizione già vista dà la stessa mossa di prima', async () => {
  const t = setup(['--maia']), best = (id: number) => t.snaps.filter(([j]) => j === id).at(-1)![1].bestmove;
  t.en.analyse(t.job(1, { nodes: 1 })); await t.done(1);
  t.en.analyse(t.job(2, { nodes: 1, moves: ['e2e4'], black: true })); await t.done(2);
  t.en.analyse(t.job(3, { nodes: 1 })); await t.done(3);
  assert.equal(best(3), best(1));
  t.en.dispose();
});
