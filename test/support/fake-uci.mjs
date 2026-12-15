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
 */
import { appendFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { Chess } from 'chessops/chess';
import { INITIAL_FEN, makeFen, parseFen } from 'chessops/fen';
import { makeUci, parseUci } from 'chessops/util';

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

function ranked() {
  const out = [], me = pos.turn === 'white' ? 1 : -1;
  for (const [from, dests] of pos.allDests()) for (const to of dests) {
    const last = pos.board.get(from).role === 'pawn' && (to >= 56 || to < 8);
    for (const promotion of last ? ['queen', 'knight'] : [undefined]) {
      const m = { from, to, promotion }, next = pos.clone();
      next.play(m);
      const uci = makeUci(m).replace(/^e(\d)h\1$/, (s, r) => pos.board.get(from).role === 'king' ? `e${r}g${r}` : s).replace(/^e(\d)a\1$/, (s, r) => pos.board.get(from).role === 'king' ? `e${r}c${r}` : s);
      const reply = next.isEnd() ? [] : [...next.allDests()].flatMap(([f, d]) => [...d].slice(0, 1).map(t => makeUci({ from: f, to: t }))).sort().slice(0, 1);
      out.push({ uci, reply, mate: next.isCheckmate(), cp: next.isStalemate() ? 0 : me * material(next) + (uci === val('prefer') ? 20 : 0) });
    }
  }
  return out.sort((a, b) => Number(b.mate) - Number(a.mate) || b.cp - a.cp || (a.uci < b.uci ? -1 : 1));
}

function go(words) {
  const crash = val('crash-on');
  if (crash && makeFen(pos.toSetup()).includes(crash)) process.exit(3);
  const num = k => (words.includes(k) ? Number(words[words.indexOf(k) + 1]) : 0);
  const moves = ranked(), t0 = Date.now(), nodes = num('nodes'), time = num('movetime');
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
  if (w[0] === 'uci') setTimeout(() => {
    say(`id name ${val('name', 'Stockfish 19')}`);
    say('option name Threads type spin default 1 min 1 max 1024');
    say('option name Hash type spin default 16 min 1 max 65536');
    if (!flag('single')) say('option name MultiPV type spin default 1 min 1 max 256');
    say('option name UCI_ShowWDL type check default false');
    say('option name UCI_LimitStrength type check default false');
    say('option name UCI_Elo type spin default 1320 min 1320 max 3190');
    say('option name Style type combo default Normal var Normal var Risky');
    say('option name SyzygyPath type string default <empty>');
    if (flag('weights')) say('option name WeightsFile type string default <autodiscover>');
    if (flag('maia')) { say('option name WeightsFile type string default <autodiscover>'); say('option name VerboseMoveStats type check default false'); say('option name PolicyTemperature type string default 1.359000'); }
    say('uciok');
  }, Number(val('slow', 0)));
  else if (w[0] === 'isready') say('readyok');
  else if (w[0] === 'setoption') { const m = /^setoption name MultiPV value (\d+)$/.exec(l); if (m) multipv = Number(m[1]); const o = /^setoption name (\S+) value (.*)$/.exec(l); if (o) opts[o[1]] = o[2]; }
  else if (w[0] === 'ucinewgame') memory.clear();
  else if (w[0] === 'position') {
    const i = w.indexOf('moves');
    const fen = w[1] === 'fen' ? w.slice(2, i < 0 ? undefined : i).join(' ') : INITIAL_FEN;
    pos = Chess.fromSetup(parseFen(fen).unwrap()).unwrap();
    for (const u of i < 0 ? [] : w.slice(i + 1)) pos.play(parseUci(u));
  } else if (w[0] === 'go') go(w);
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
