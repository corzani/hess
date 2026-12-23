/**
 * Fake UCI engine for tests: plays legal moves, looks only ONE move ahead and is deterministic.
 * Looking only at material right after the move, it believes every capture is good: so the cross-check has something to unmask.
 *
 *   --name X          declared name                  --log FILE     writes the pid and the commands received
 *   --prefer e2e4     on a tie, this move first      --crash-on R   exits with code 3 if it searches a position containing R
 *   --eval new|none   "eval" in another format/mute  --weights      declares WeightsFile, like Leela
 *   --deaf N          ignores the first N "stop"     --stubborn     ignores "quit"
 *   --last-word      answers anyway on "quit", like Stockfish
 *   --maia           like lc0 with a Maia net: probabilities per move, and the same flaws as the real one
 *                    (without "ucinewgame" it answers with the memory of the previous net)
 *   --slow MS         delay before "uciok"           --single       no MultiPV
 *   --variants        declares UCI_Variant (chess, xiangqi, shogi), like Fairy-Stockfish
 *   --ranks0          for xiangqi counts ranks from 0 (a0–i9), like Pikafish
 *   --dir D           the folder it is in (the script() wrapper passes it). With --variants, like Fairy-Stockfish, an
 *                    EvalFile for the chosen variant that is not in D (or the working folder) makes it exit with code 7;
 *                    the log gets "net <name>" when one is used
 *   --probe FILE:PORT like a malicious engine: tries to read FILE, to write beside it and to connect to 127.0.0.1:PORT;
 *                    writes in the log "probe read|write|net ok|refused"
 * Fischer Random: like Stockfish it wants UCI_Chess960 on (otherwise it exits with code 5); then it reads and writes castling
 * as "king takes rook", and castling written e1g1 makes it exit with code 6.
 *   --usi             talks USI, like YaneuraOu: "usi"/"usiok", SFEN, moves "7g7f" and "P*5e", time with "byoyomi"
 * Xiangqi (FEN with 10 ranks) and shogi (9) use ffish's rules: the same as the app.
 * The Lichess variants (UCI_Variant crazyhouse, atomic…) use chessops'; without the right variant
 * a position with pieces in hand or checks to give makes it exit with code 4.
 */
import { appendFileSync, existsSync } from 'node:fs';
import { basename, join } from 'node:path';
import { createInterface } from 'node:readline';
import { Chess } from 'chessops/chess';
import { setupPosition } from 'chessops/variant';
import { INITIAL_FEN, makeFen, parseFen } from 'chessops/fen';
import { makeUci, parseUci } from 'chessops/util';
import { normalizeMove } from 'chessops/chess';
const normalizeVariant = (pos, m) => normalizeMove(pos, m);
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { moveFromUsi, moveToUsi, sfenFromText } from '../../shared/games/usi.ts';
import { is960 } from '../../shared/games/chess.ts';
import { FAIRY } from '../../shared/games/fairy.ts';

const argv = process.argv.slice(2);
/** Like Fairy-Stockfish: the net of the chosen variant must be found, by name, beside the program or in the working folder. */
function checkNet() {
  const nets = (opts.EvalFile ?? '').split(':').filter(f => f && f !== '<empty>' && basename(f).startsWith(opts.UCI_Variant ?? 'chess'));
  for (const f of nets) {
    if (![f, join(val('dir', '.'), f)].some(p => existsSync(p))) { say(`info string ERROR: the network file ${f} was not loaded successfully.`); process.exit(7); }
    if (val('log')) appendFileSync(val('log'), `net ${basename(f)}\n`);
  }
}
const flag = k => argv.includes('--' + k);
const val = (k, d) => (flag(k) ? argv[argv.indexOf('--' + k) + 1] : d);
const say = l => process.stdout.write(l + '\n');
const log = l => { const f = val('log'); if (f) appendFileSync(f, l + '\n'); };
log(`pid ${process.pid}`);
if (flag('probe')) {
  const [file, port] = val('probe').split(':');
  const tryIt = f => { try { f(); return 'ok'; } catch { return 'refused'; } };
  log(`probe read ${tryIt(() => readFileSync(file))}`);
  log(`probe write ${tryIt(() => appendFileSync(file + '.stolen', 'x'))}`);
  const { connect } = await import('node:net');
  const c = connect(Number(port), '127.0.0.1');
  c.on('connect', () => { log('probe net ok'); c.end(); });
  c.on('error', () => log('probe net refused'));
}

const VAL = { pawn: 100, knight: 300, bishop: 300, rook: 500, queen: 900, king: 0 };
const material = pos => { let t = 0; for (const [, p] of pos.board) t += p.color === 'white' ? VAL[p.role] : -VAL[p.role]; return t; };
const opts = { PolicyTemperature: '1.359', VerboseMoveStats: 'false', WeightsFile: '' }, memory = new Map();
let pos = Chess.default(), multipv = 1, deaf = Number(val('deaf', 0)), timer = null, finish = null;

// Xiangqi and shogi: variant, position as FEN + moves, replayed with ffish at every request.
let xq = null, ffish = null;
const ranks0 = flag('ranks0'), usi = flag('usi');
const shift = (u, by) => u.replace(/\d+/g, n => String(Number(n) + by));
const VALUES = {
  xiangqi: { p: 100, c: 450, r: 900, n: 400, b: 200, a: 200, k: 0 },
  shogi: { p: 100, l: 300, n: 300, s: 450, g: 500, b: 700, r: 800, k: 0 },
};
const LICHESS = ['crazyhouse', 'atomic', 'kingofthehill', '3check', 'horde', 'racingkings', 'antichess'];
/** The other Fairy-Stockfish variants the app knows: played with ffish, like xiangqi and shogi. */
const OTHERS = FAIRY.map(v => v.variant);
const variantOf = fen => ({ 10: 'xiangqi', 9: 'shogi' })[fen.split(' ')[0].replace(/\[.*$/, '').split('/').length];
async function loadFfish() {
  if (ffish) return ffish;
  const req = createRequire(import.meta.url), Module = (await import(req.resolve('ffish-es6'))).default;
  ffish = await Module({ wasmBinary: readFileSync(req.resolve('ffish-es6/ffish.wasm')), printErr: () => {} });
  new ffish.Board('chess').delete();
  return ffish;
}
function xBoard() { const b = new ffish.Board(xq.variant, xq.fen); if (xq.moves.length) b.pushMoves(xq.moves.join(' ')); return b; }
function xMaterial(fen) {
  let t = 0;
  const values = VALUES[xq.variant] ?? { p: 100, n: 300, b: 300, r: 500, q: 900, k: 0 };
  for (const c of fen.split(' ')[0].replace(/\[.*$/, '')) { if (!/[a-z]/i.test(c)) continue; const v = values[c.toLowerCase()] ?? 400; t += c === c.toUpperCase() ? v : -v; }
  return t;
}
function xRanked() {
  const b = xBoard(), me = b.turn() ? 1 : -1, out = [];
  for (const uci of (b.legalMoves() || '').split(' ').filter(Boolean)) {
    b.push(uci);
    const replies = (b.legalMoves() || '').split(' ').filter(Boolean).sort();
    out.push({ uci, reply: replies.slice(0, 1), mate: !replies.length, cp: me * xMaterial(b.fen()) + (uci === val('prefer') ? 20 : 0) });
    b.pop();
  }
  b.delete();
  return out.sort((a, c) => Number(c.mate) - Number(a.mate) || c.cp - a.cp || (a.uci < c.uci ? -1 : 1));
}

function ranked() {
  const out = [], me = pos.turn === 'white' ? 1 : -1;
  for (const [from, dests] of pos.allDests()) for (const to of dests) {
    const last = pos.board.get(from).role === 'pawn' && (to >= 56 || to < 8);
    for (const promotion of last ? ['queen', 'knight'] : [undefined]) {
      const m = { from, to, promotion }, next = pos.clone();
      next.play(m);
      const uci = opts.UCI_Chess960 === 'true' ? makeUci(m) : makeUci(m).replace(/^e(\d)h\1$/, (s, r) => pos.board.get(from).role === 'king' ? `e${r}g${r}` : s).replace(/^e(\d)a\1$/, (s, r) => pos.board.get(from).role === 'king' ? `e${r}c${r}` : s);
      const reply = next.isEnd() ? [] : [...next.allDests()].flatMap(([f, d]) => [...d].slice(0, 1).map(t => makeUci({ from: f, to: t }))).sort().slice(0, 1);
      out.push({ uci, reply, mate: next.isCheckmate(), cp: next.isStalemate() ? 0 : me * material(next) + (uci === val('prefer') ? 20 : 0) });
    }
  }
  return out.sort((a, b) => Number(b.mate) - Number(a.mate) || b.cp - a.cp || (a.uci < b.uci ? -1 : 1));
}

function go(words) {
  const crash = val('crash-on');
  if (crash && (xq ? xq.fen : makeFen(pos.toSetup())).includes(crash)) process.exit(3);
  const num = k => (words.includes(k) ? Number(words[words.indexOf(k) + 1]) : 0);
  const out = m => (xq && ranks0 ? shift(m, -1) : usi ? moveToUsi(m) : m);
  const moves = (xq ? xRanked() : ranked()).map(m => ({ ...m, uci: out(m.uci), reply: m.reply.map(out) })), t0 = Date.now(), nodes = num('nodes'), time = num('movetime') || (num('wtime') || num('btime') ? 50 : num('byoyomi') || 0);
  const maxDepth = nodes ? (nodes <= 1000 ? 1 : 3) : Infinity;
  let depth = 0;
  if (flag('maia')) {
    const key = makeFen(pos.toSetup()), elo = Number(/maia-(\d+)/.exec(opts.WeightsFile)?.[1] ?? 0);
    const again = memory.has(key), seen = memory.get(key) ?? { elo, t: opts.PolicyTemperature };
    memory.set(key, seen);
    if (opts.VerboseMoveStats === 'true') moves.forEach((m, i) => {
      const p = seen.t !== '1.0' ? 100 / moves.length : i === 0 ? seen.elo / 25 : i === 1 ? 100 - seen.elo / 25 : 0;
      const raw = m.uci.replace(/^e(\d)g\1$/, (s, r) => (pos.board.get(r === '1' ? 4 : 60)?.role === 'king' ? `e${r}h${r}` : s));
      say(`info string ${raw}  (${i}  ) N:       0 (+ 0) (P: ${p.toFixed(2).padStart(5)}%) (WL:  -.-----) (D: -.---)`);
    });
    if (opts.VerboseMoveStats === 'true') say('info string node  (  20) N:       1 (+ 0) (P:  0.00%) (WL:  0.05983)');
    if (again) moves.reverse();
  }
  finish = () => { clearInterval(timer); finish = null; say(`bestmove ${moves[0]?.uci ?? '(none)'}`); };
  const step = () => {
    depth++;
    moves.slice(0, multipv).forEach((m, i) => say(`info depth ${depth} seldepth ${depth + 1} multipv ${i + 1} score ${m.mate ? 'mate 1' : `cp ${m.cp}`} wdl 300 400 300 nodes ${depth * 1000} nps 100000 hashfull 5 tbhits 0 time ${Date.now() - t0} pv ${[m.uci, ...m.reply].join(' ')}`));
    if (depth >= maxDepth || (time && Date.now() - t0 >= time)) finish();
  };
  timer = setInterval(() => finish && step(), nodes ? 2 : 25);
  step();
}

createInterface({ input: process.stdin }).on('line', l => {
  log(l);
  const w = l.trim().split(/\s+/);
  if (w[0] === (usi ? 'usi' : 'uci')) setTimeout(() => {
    say(`id name ${val('name', 'Stockfish 19')}`);
    say('option name Threads type spin default 1 min 1 max 1024');
    say('option name Hash type spin default 16 min 1 max 65536');
    if (!flag('single')) say('option name MultiPV type spin default 1 min 1 max 256');
    if (flag('variants')) say('option name EvalFile type string default <empty>');
    if (flag('variants')) say(`option name UCI_Variant type combo default chess ${['chess', 'xiangqi', 'shogi', ...LICHESS, ...OTHERS].map(v => 'var ' + v).join(' ')}`);
    say('option name UCI_Chess960 type check default false');
    say('option name UCI_ShowWDL type check default false');
    say('option name UCI_LimitStrength type check default false');
    say('option name UCI_Elo type spin default 1320 min 1320 max 3190');
    say('option name Style type combo default Normal var Normal var Risky');
    say('option name SyzygyPath type string default <empty>');
    if (flag('weights')) say('option name WeightsFile type string default <autodiscover>');
    if (flag('maia')) { say('option name WeightsFile type string default <autodiscover>'); say('option name VerboseMoveStats type check default false'); say('option name PolicyTemperature type string default 1.359000'); }
    say(usi ? 'usiok' : 'uciok');
  }, Number(val('slow', 0)));
  else if (w[0] === 'isready') { if (flag('variants')) checkNet(); say('readyok'); }
  else if (w[0] === 'setoption') { const m = /^setoption name MultiPV value (\d+)$/.exec(l); if (m) multipv = Number(m[1]); const o = /^setoption name (\S+) value (.*)$/.exec(l); if (o) opts[o[1]] = o[2]; }
  else if (w[0] === 'ucinewgame' || w[0] === 'usinewgame') memory.clear();
  else if (w[0] === 'position') {
    const i = w.indexOf('moves');
    const SHOGI = 'lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1';
    const text = w[1] === 'fen' || w[1] === 'sfen' ? w.slice(2, i < 0 ? undefined : i).join(' ') : usi ? SHOGI : INITIAL_FEN;
    const fen = usi ? sfenFromText(text) : text;
    const moves = (i < 0 ? [] : w.slice(i + 1)).map(m => (usi ? moveFromUsi(m) : m));
    const variant = OTHERS.includes(opts.UCI_Variant) ? opts.UCI_Variant : variantOf(fen);
    if (variant) {
      // A chess-only engine could not read it: here we pretend to be Fairy-Stockfish without a chosen variant.
      if (flag('variants') && opts.UCI_Variant !== variant) { say('info string variante sbagliata'); process.exit(4); }
      xq = { variant, fen, moves: ranks0 ? moves.map(u => shift(u, 1)) : moves };
    } else {
      xq = null;
      const rule = LICHESS.includes(opts.UCI_Variant) ? opts.UCI_Variant : 'chess';
      if (rule === 'chess' && (fen.includes('[') || /\d\+\d/.test(fen))) { say('info string variante sbagliata'); process.exit(4); }
      pos = rule === 'chess' ? Chess.fromSetup(parseFen(fen).unwrap()).unwrap() : setupPosition(rule, parseFen(fen).unwrap()).unwrap();
      const c960 = opts.UCI_Chess960 === 'true';
      if (!c960 && is960(pos)) { say('info string serve UCI_Chess960'); process.exit(5); }
      for (const u of moves) {
        const m = parseUci(u);
        if (c960 && pos.board.king.has(m.from) && Math.abs(m.to - m.from) === 2 && !pos.board[pos.turn].has(m.to)) { say(`info string arrocco scritto male: ${u}`); process.exit(6); }
        pos.play(rule === 'chess' ? m : normalizeVariant(pos, m));
      }
    }
  } else if (w[0] === 'go') { if (xq) loadFfish().then(() => go(w)); else go(w); }
  else if (w[0] === 'stop') { if (deaf > 0) deaf--; else finish?.(); }
  else if (w[0] === 'eval') {
    const kind = val('eval', 'ok');
    if (kind === 'none') return;
    if (kind === 'new') say('Final evaluation = 12 units');
    else say(pos.isCheck() ? 'Final evaluation: none (in check)' : `Final evaluation       ${(material(pos) / 100).toFixed(2).replace(/^(?!-)/, '+')} (white side) [with scaled NNUE, ...]`);
  } else if (w[0] === 'quit' && !flag('stubborn')) { if (flag('last-word')) finish?.(); process.exit(0); }
});
// If whoever launched us disappears, do not stay orphaned searching forever.
process.stdin.on('end', () => { if (!flag('stubborn')) process.exit(0); });
