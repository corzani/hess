import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Tracker, cleanOption, parseInfo, parseOption } from '../shared/uci.ts';
import { fmtScore, winPct } from '../shared/score.ts';

/** I fixture sono output grezzi registrati dai motori veri. */
function replay(name: string, black = false) {
  const tr = new Tracker(black);
  let on = false;
  for (const l of readFileSync(new URL(`./fixtures/${name}.log`, import.meta.url), 'utf8').split('\n')) {
    if (l.startsWith('> go')) on = true;
    if (!on) continue;
    if (l.startsWith('bestmove')) tr.finish(l.split(' ')[1]);
    const i = parseInfo(l);
    if (i) tr.feed(i);
  }
  return tr.snapshot();
}

test('un fail low non cancella la variante principale (Stormphrax)', () => {
  const s = replay('stormphrax.start.mpv1');
  assert.equal(s.lines[0].depth, 25);
  assert.ok(s.lines[0].pv.length > 10);
  assert.deepEqual(s.lines[0].score, { cp: 31 });
});
test('una PV esatta ma tronca conserva la coda già nota (Viridithas)', () => {
  const s = replay('viridithas.saavedra.mpv1');
  assert.deepEqual(s.lines[0].score, { cp: 1430 });
  assert.ok(s.lines[0].pv.length > 1);
  assert.ok(s.lines[0].pvDepth < s.lines[0].depth);
});
test('il bestmove può contraddire la prima linea (PlentyChess)', () => {
  const s = replay('plentychess.kiwipete.mpv4');
  assert.equal(s.lines[0].pv[0], 'e2a6');
  assert.equal(s.bestmove, 'd5e6');
});
test('la raffica di un matto diventa pochi punti (Stockfish)', () => {
  const s = replay('stockfish.mate.mpv1');
  assert.ok(s.history.length <= 3, String(s.history.length));
  assert.deepEqual(s.lines[0].score, { mate: 1 });
});
test('le statistiche su righe separate vengono unite (GNU Chess)', () => {
  const s = replay('gnuchess.start.mpv1');
  assert.ok(s.nps > 0 && s.nodes > 1e6);
});
test('MultiPV: quattro mosse distinte', () => {
  const s = replay('stockfish.kiwipete.mpv4');
  assert.equal(new Set(s.lines.map(l => l.pv[0])).size, 4);
});
test('col nero al tratto si ribaltano punteggio, WDL e limiti', () => {
  const t = new Tracker(true);
  t.feed(parseInfo('info depth 9 score cp 50 wdl 100 880 20 pv e7e5 g1f3 b8c6')!);
  t.feed(parseInfo('info depth 10 score cp 80 lowerbound wdl 1 2 3 pv c7c5')!);
  const l = t.snapshot().lines[0];
  assert.deepEqual(l.score, { cp: -50 });
  assert.deepEqual(l.wdl, [20, 880, 100]);
  assert.deepEqual(l.probe, { move: 'c7c5', bound: 'upper', score: { cp: -80 }, depth: 10 });
});
test('formato e percentuali', () => {
  assert.equal(fmtScore({ cp: 30 }), '+0.30');
  assert.equal(fmtScore({ mate: -3 }), '−#3');
  assert.equal(winPct({ cp: 0 }), 50);
  assert.equal(winPct({ mate: -1 }), 0);
});
test('opzioni UCI: nomi con spazi, combo, vuoti, e quelle riservate all\'app', () => {
  assert.deepEqual(parseOption('option name Skill Level type spin default 20 min 0 max 20'), { name: 'Skill Level', type: 'spin', def: '20', min: 0, max: 20 });
  assert.deepEqual(parseOption('option name NullMove Pruning type combo default Fail High var Always var Fail High var Never'), { name: 'NullMove Pruning', type: 'combo', def: 'Fail High', vars: ['Always', 'Fail High', 'Never'] });
  assert.equal(parseOption('option name SyzygyPath type string default <empty>')!.def, '');
  assert.equal(parseOption('option name Threads type spin default 1 min 1 max 1024'), null);
  assert.equal(parseOption('option name Clear Hash type button'), null);
  const elo = parseOption('option name UCI_Elo type spin default 1320 min 1320 max 3190')!;
  assert.equal(cleanOption(elo, '99999'), '3190');
  assert.equal(cleanOption(elo, 'abc'), null);
  assert.equal(cleanOption(parseOption('option name SyzygyPath type string default ')!, 'x\nquit'), null);
});
