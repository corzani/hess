import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { Tracker, cleanOption, parseInfo, parseOption } from '../shared/uci.ts';

const dir = new URL('./fixtures/', import.meta.url);
for (const f of readdirSync(dir).filter(n => n.endsWith('.log'))) test(`log vero, riga per riga: ${f}`, () => {
  const tr = new Tracker(false); let n = 0;
  for (const l of readFileSync(new URL(f, dir), 'utf8').split('\n')) {
    const i = parseInfo(l); if (!i) continue;
    n++; tr.feed(i);
    const s = tr.snapshot();
    assert.equal(new Set(s.lines.map(x => x.pv[0])).size, s.lines.length, 'nessuna mossa doppia');
    for (const x of s.lines) { assert.ok(x.pv.length); assert.ok(Number.isFinite('cp' in x.score ? x.score.cp : x.score.mate)); }
    assert.ok([s.nodes, s.nps, s.time, s.hashfull].every(Number.isFinite));
  }
  assert.ok(n > 5);
});
test('righe tronche in qualunque punto o rovinate non rompono mai il parser', () => {
  const good = 'info depth 12 seldepth 20 multipv 2 score cp -35 lowerbound wdl 100 800 100 nodes 12345 nps 99 hashfull 3 tbhits 0 time 50 pv e2e4 e7e5 a7a8q';
  for (let i = 0; i <= good.length; i++) { const tr = new Tracker(true), p = parseInfo(good.slice(0, i)); if (p) { tr.feed(p); tr.snapshot(); } }
  for (const l of ['', 'info', 'info score', 'info score cp', 'info score cp abc pv e2e4', 'info wdl 1 2', 'info pv zz', 'info depth x pv e2e4', 'information depth 3', 'info string pv e2e4 score cp 5']) {
    const tr = new Tracker(false), p = parseInfo(l); if (p) tr.feed(p);
    assert.equal(tr.snapshot().lines.length, 0, l);
  }
  assert.deepEqual(parseInfo(good)!.pv, ['e2e4', 'e7e5', 'a7a8q']);
});
test('l\'ordine dei campi non conta', () => {
  assert.deepEqual(parseInfo('info score cp 5 depth 3 nodes 7 pv e2e4'), parseInfo('info nodes 7 depth 3 score cp 5 pv e2e4'));
});
test('un limite senza un punteggio esatto precedente è provvisorio, poi viene sostituito', () => {
  const t = new Tracker(false);
  t.feed(parseInfo('info depth 5 score cp 10 lowerbound pv e2e4')!); assert.equal(t.snapshot().lines[0].provisional, 'lower'); assert.equal(t.snapshot().history.length, 0);
  t.feed(parseInfo('info depth 5 score cp 20 pv d2d4')!); assert.equal(t.snapshot().lines[0].provisional, undefined); assert.equal(t.snapshot().lines[0].pv[0], 'd2d4');
});
test('bestmove assente o "(none)" non diventa una mossa', () => {
  for (const b of [undefined, '(none)', '0000', 'NULL']) { const t = new Tracker(false); t.finish(b); assert.equal(t.snapshot().bestmove, undefined); }
});
test('opzioni: valori ammessi e non, per ogni tipo', () => {
  const c = parseOption('option name A type check default true')!, k = parseOption('option name B type combo default x y var x y var z')!, s = parseOption('option name C type spin default 5 min -10 max 10')!;
  assert.deepEqual([cleanOption(c, 'false'), cleanOption(c, 'TRUE'), cleanOption(k, 'z'), cleanOption(k, 'w')], ['false', null, 'z', null]);
  assert.deepEqual([cleanOption(s, '-99'), cleanOption(s, '3.9'), cleanOption(s, ''), cleanOption(s, 'NaN')], ['-10', '3', null, null]);
  assert.equal(parseOption('uciok'), null); assert.equal(parseOption('option name senza tipo'), null);
});
