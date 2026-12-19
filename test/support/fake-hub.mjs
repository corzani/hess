/**
 * Fake international draughts engine that talks Hub, like Scan: for tests, deterministic, looks one move ahead.
 * Like Scan it talks Hub only when started with the "hub" argument; otherwise it stays silent (Scan would be in text mode).
 * And like Scan, in "go analyze" the final move ("done") is not the best but the first legal one: the best is in the line.
 *
 *   --name X     nome dichiarato (id name=X version=3.0)
 *   --log FILE   writes the pid and the commands received
 */
import { appendFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { draughts } from '../../shared/games/draughts.ts';
import { moveFromHub, moveToHub } from '../../shared/games/hub.ts';

const argv = process.argv.slice(2);
const flag = k => argv.includes('--' + k);
const val = (k, d) => (flag(k) ? argv[argv.indexOf('--' + k) + 1] : d);
const say = l => process.stdout.write(l + '\n');
const log = l => { const f = val('log'); if (f) appendFileSync(f, l + '\n'); };
log(`pid ${process.pid}`);
const hubMode = argv.includes('hub');

let fen = draughts.start, time = null, timer = null, finish = null, variant = 'normal';
const params = new Map([['variant', 'normal'], ['book', 'true'], ['threads', '1'], ['tt-size', '24'], ['bb-size', '0']]);

/** All legal moves, written as in the app. */
function legal(f) {
  const out = [];
  for (const [from, tos] of draughts.dests(f)) for (const to of tos) {
    const ch = draughts.promotions(f, from, to);
    for (const c of ch.length ? ch : ['']) { const s = draughts.play(f, from + to + c); if (s) out.push(s.uci); }
  }
  return out;
}
/** Men 1, kings 3, from the side of whoever moves in `f`. */
function material(f) {
  const [turn, w, b] = draughts.fen(f).split(':');
  const count = list => list.slice(1).split(',').filter(Boolean).reduce((t, x) => t + (x.startsWith('K') ? 3 : 1), 0);
  return (count(w) - count(b)) * (turn === 'W' ? 1 : -1);
}

function go(analyze) {
  const moves = legal(fen);
  if (!moves.length) { say('done'); return; }
  // The best by material right after; on a tie, the first.
  let best = moves[0], score = -Infinity;
  for (const m of moves) { const s = -material(draughts.play(fen, m).fen); if (s > score) { score = s; best = m; } }
  const after = draughts.play(fen, best).fen, reply = legal(after)[0];
  const pv = [best, ...(reply ? [reply] : [])].map(moveToHub).join(' ');
  finish = () => {
    finish = null;
    if (timer) clearTimeout(timer);
    timer = null;
    say(`info depth=2 mean-depth=2.0 score=${score.toFixed(2)} nodes=${moves.length * 10} time=0.010 nps=1.0 pv="${pv}"`);
    say(`done move=${moveToHub(analyze ? moves[0] : best)}${reply && !analyze ? ` ponder=${moveToHub(reply)}` : ''}`);
  };
  say(`info depth=1 mean-depth=1.0 score=${score.toFixed(2)} nodes=${moves.length} time=0.001 nps=1.0 pv="${moveToHub(best)}"`);
  // Without a time limit it searches until "stop" arrives.
  if (time !== null) timer = setTimeout(() => finish?.(), Math.min(time * 1000, 200));
}

createInterface({ input: process.stdin }).on('line', line => {
  log(line);
  if (!hubMode) return;
  const [cmd, ...rest] = line.trim().split(/\s+/);
  const arg = k => { const m = new RegExp(`${k}=("([^"]*)"|\\S+)`).exec(rest.join(' ')); return m ? (m[2] ?? m[1]) : null; };
  if (cmd === 'hub') {
    say(`id name=${val('name', 'Scan')} version=3.0 author="Tests" country=Nowhere`);
    say('param name=variant value=normal type=enum values="normal killer bt"');
    say('param name=book value=true type=bool');
    say('param name=threads value=1 type=int min=1 max=16');
    say('param name=tt-size value=24 type=int min=16 max=30');
    say('param name=bb-size value=0 type=int min=0 max=8');
    say('wait');
  } else if (cmd === 'set-param') { params.set(arg('name'), arg('value')); if (arg('name') === 'variant') variant = arg('value'); }
  else if (cmd === 'init') say('ready');
  else if (cmd === 'ping') say('pong');
  else if (cmd === 'new-game') { /* no memory */ }
  else if (cmd === 'pos') {
    time = null;
    try {
      fen = draughts.fen(arg('pos'));
      for (const m of (arg('moves') ?? '').split(' ').filter(Boolean)) {
        const s = draughts.play(fen, moveFromHub(m));
        if (!s) { say('error message="illegal move"'); break; }
        fen = s.fen;
      }
    } catch { say('error message="bad position"'); }
  } else if (cmd === 'level') { const t = arg('move-time'); if (t !== null) time = Number(t); }
  else if (cmd === 'go') {
    if (variant !== 'normal') say(`error message="variante ${variant}"`);
    go(rest.includes('analyze'));
  } else if (cmd === 'stop') finish?.();
  else if (cmd === 'quit') process.exit(0);
  else say('error message="bad command"');
});
