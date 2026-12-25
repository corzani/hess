import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Tracker, cleanOption, parseInfo, parseOption } from '../shared/uci.ts';
import { fmtScore, winPct } from '../shared/score.ts';

/** The fixtures are raw output recorded from the real engines. */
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

test('a fail low does not erase the main line (Stormphrax)', () => {
  const s = replay('stormphrax.start.mpv1');
  assert.equal(s.lines[0].depth, 25);
  assert.ok(s.lines[0].pv.length > 10);
  assert.deepEqual(s.lines[0].score, { cp: 31 });
});
test('an exact but truncated PV keeps the tail already known (Viridithas)', () => {
  const s = replay('viridithas.saavedra.mpv1');
  assert.deepEqual(s.lines[0].score, { cp: 1430 });
  assert.ok(s.lines[0].pv.length > 1);
  assert.ok(s.lines[0].pvDepth < s.lines[0].depth);
});
test('the bestmove can contradict the first line (PlentyChess)', () => {
  const s = replay('plentychess.kiwipete.mpv4');
  assert.equal(s.lines[0].pv[0], 'e2a6');
  assert.equal(s.bestmove, 'd5e6');
});
test('the burst of a mate becomes few points (Stockfish)', () => {
  const s = replay('stockfish.mate.mpv1');
  assert.ok(s.history.length <= 3, String(s.history.length));
  assert.deepEqual(s.lines[0].score, { mate: 1 });
});
test('statistics on separate lines are merged (GNU Chess)', () => {
  const s = replay('gnuchess.start.mpv1');
  assert.ok(s.nps > 0 && s.nodes > 1e6);
});
test('MultiPV: four distinct moves', () => {
  const s = replay('stockfish.kiwipete.mpv4');
  assert.equal(new Set(s.lines.map(l => l.pv[0])).size, 4);
});
test('with Black to move score, WDL and bounds are flipped', () => {
  const t = new Tracker(true);
  t.feed(parseInfo('info depth 9 score cp 50 wdl 100 880 20 pv e7e5 g1f3 b8c6')!);
  t.feed(parseInfo('info depth 10 score cp 80 lowerbound wdl 1 2 3 pv c7c5')!);
  const l = t.snapshot().lines[0];
  assert.deepEqual(l.score, { cp: -50 });
  assert.deepEqual(l.wdl, [20, 880, 100]);
  assert.deepEqual(l.probe, { move: 'c7c5', bound: 'upper', score: { cp: -80 }, depth: 10 });
});
test('format and percentages', () => {
  assert.equal(fmtScore({ cp: 30 }), '+0.30');
  assert.equal(fmtScore({ mate: -3 }), '−#3');
  assert.equal(winPct({ cp: 0 }), 50);
  assert.equal(winPct({ mate: -1 }), 0);
});
test('UCI options: names with spaces, combos, empty ones, and those reserved to the app', () => {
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
test('duck chess and the Amazons: a move with its wall ("e2e4,e4d6") is a move, in lines and as bestmove', () => {
  const i = parseInfo('info depth 10 seldepth 11 multipv 1 score cp 60 nodes 388332 nps 258199 time 1504 pv e2e4,e4d6 e7e5,e5c3');
  assert.deepEqual(i?.pv, ['e2e4,e4d6', 'e7e5,e5c3']);
  const tr = new Tracker(false);
  assert.ok(i && tr.feed(i));
  tr.finish('e2e4,e4d6');
  assert.equal(tr.snapshot().lines[0]?.pv[0], 'e2e4,e4d6');
  assert.equal(tr.snapshot().bestmove, 'e2e4,e4d6');
  // Not a move: a comma with nothing, or two walls.
  assert.deepEqual(parseInfo('info depth 1 score cp 0 pv e2e4, e2e4,e4d6,d6d5')?.pv, []);
});
test('Kyoto shogi: a drop of the promoted side ("+R@b3") is a move, in lines and as bestmove', () => {
  assert.deepEqual(parseInfo('info depth 8 score cp 40 pv +R@b3 c5c4 R@a2')?.pv, ['+R@b3', 'c5c4', 'R@a2']);
  const tr = new Tracker(false); tr.finish('+R@b3'); assert.equal(tr.snapshot().bestmove, '+R@b3');
  assert.deepEqual(parseInfo('info depth 1 score cp 0 pv ++R@b3')?.pv, []);
});
