/**
 * Finto motore UCI per i test: gioca mosse legali, guarda UNA sola mossa avanti ed è deterministico.
 * Guardando solo il materiale subito dopo la mossa, crede buona ogni presa: così la controprova ha qualcosa da smascherare.
 *
 *   --name X          nome dichiarato                --log FILE     scrive pid e comandi ricevuti
 *   --prefer e2e4     a parità, questa mossa prima   --crash-on R   esce con codice 3 se cerca in una posizione che contiene R
 *   --eval new|none   "eval" in altro formato/muto   --weights      dichiara WeightsFile, come Leela
 *   --deaf N          ignora i primi N "stop"        --stubborn     ignora "quit"
 *   --last-word      al "quit" risponde comunque, come Stockfish
 *   --maia           come lc0 con una rete Maia: probabilità per mossa, e gli stessi difetti di quello vero
 *                    (senza "ucinewgame" risponde con la memoria della rete precedente)
 *   --slow MS         ritardo prima di "uciok"       --single       niente MultiPV
 *   --variants        dichiara UCI_Variant (chess, xiangqi, shogi), come Fairy-Stockfish
 *   --ranks0          per lo xiangqi conta le traverse da 0 (a0–i9), come Pikafish
 * Fischer Random: come Stockfish vuole UCI_Chess960 acceso (se no esce con codice 5); allora legge e scrive l'arrocco
 * "re prende torre", e un arrocco scritto e1g1 lo fa uscire con codice 6.
 *   --usi             parla USI, come YaneuraOu: "usi"/"usiok", SFEN, mosse "7g7f" e "P*5e", tempo con "byoyomi"
 * Xiangqi (FEN con 10 traverse) e shogi (9) usano le regole di ffish: le stesse dell'app.
 * Le varianti di Lichess (UCI_Variant crazyhouse, atomic…) quelle di chessops; senza la variante giusta
 * una posizione con pezzi in mano o scacchi da dare lo fa uscire con codice 4.
 */
import { appendFileSync } from 'node:fs';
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
const flag = k => argv.includes('--' + k);
const val = (k, d) => (flag(k) ? argv[argv.indexOf('--' + k) + 1] : d);
const say = l => process.stdout.write(l + '\n');
const log = l => { const f = val('log'); if (f) appendFileSync(f, l + '\n'); };
log(`pid ${process.pid}`);

const VAL = { pawn: 100, knight: 300, bishop: 300, rook: 500, queen: 900, king: 0 };
const material = pos => { let t = 0; for (const [, p] of pos.board) t += p.color === 'white' ? VAL[p.role] : -VAL[p.role]; return t; };
const opts = { PolicyTemperature: '1.359', VerboseMoveStats: 'false', WeightsFile: '' }, memory = new Map();
let pos = Chess.default(), multipv = 1, deaf = Number(val('deaf', 0)), timer = null, finish = null;

// Xiangqi e shogi: variante, posizione come FEN + mosse, rigiocata con ffish a ogni domanda.
let xq = null, ffish = null;
const ranks0 = flag('ranks0'), usi = flag('usi');
const shift = (u, by) => u.replace(/\d+/g, n => String(Number(n) + by));
const VALUES = {
  xiangqi: { p: 100, c: 450, r: 900, n: 400, b: 200, a: 200, k: 0 },
  shogi: { p: 100, l: 300, n: 300, s: 450, g: 500, b: 700, r: 800, k: 0 },
};
const LICHESS = ['crazyhouse', 'atomic', 'kingofthehill', '3check', 'horde', 'racingkings', 'antichess'];
/** Le altre varianti di Fairy-Stockfish che l'app conosce: si giocano con ffish, come xiangqi e shogi. */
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
  const moves = (xq ? xRanked() : ranked()).map(m => ({ ...m, uci: out(m.uci), reply: m.reply.map(out) })), t0 = Date.now(), nodes = num('nodes'), time = num('movetime') || num('byoyomi');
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
  else if (w[0] === 'isready') say('readyok');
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
      // Un motore di soli scacchi non saprebbe leggerla: qui si fa finta di essere Fairy-Stockfish senza variante scelta.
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
// Se chi ci ha lanciati sparisce, non restare orfani a cercare per sempre.
process.stdin.on('end', () => { if (!flag('stubborn')) process.exit(0); });
