import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { loadFfish } from '../host/node/ffish.ts';
import { Manager } from '../core/manager.ts';
import { Registry, type Entry } from '../core/registry.ts';
import { openSession } from '../core/session.ts';
import { fromEngine, toEngine } from '../shared/games/dialect.ts';
import { XIANGQI_START as XS, xiangqi } from '../shared/games/xiangqi.ts';
import type { ClientMsg, ServerMsg } from '../shared/types.ts';
import { START, fake, logOf, tmp, until, xfake } from './support/util.ts';

type Msg<T extends ServerMsg['t']> = Extract<ServerMsg, { t: T }>;
function setup(...entries: Omit<Entry, 'slot'>[]) {
  const reg = new Registry(tmp()), got: ServerMsg[] = [];
  for (const e of entries) reg.put(e);
  reg.data.threads = Math.min(reg.data.threads, 4);
  const s = openSession(reg, new Manager(reg), m => got.push(m));
  const all = <T extends ServerMsg['t']>(t: T) => got.filter((m): m is Msg<T> => m.t === t);
  const wait = <T extends ServerMsg['t']>(t: T, ok: (m: Msg<T>) => boolean = () => true) => until(() => all(t).find(ok), `messaggio ${t}`, 15000);
  const analyse = (job: number, o: Partial<Extract<ClientMsg, { t: 'analyse' }>> = {}) =>
    s.receive({ t: 'analyse', job, fen: XS, moves: [], engines: entries.map(e => e.id), multipv: 2, movetime: 300, game: 'xiangqi', ...o });
  return { reg, s, got, all, wait, analyse };
}
test.before(() => loadFfish());
const legalIn = (fen: string, pv: string[]) => { for (const u of pv) { const st = xiangqi.play(fen, u); if (!st) return false; fen = st.fen; } return true; };

test('dialetti: le traverse da 0 vanno e tornano, il resto non si tocca', () => {
  const d = { ranksFromZero: true };
  assert.equal(toEngine(d, 'position fen x w - - 0 1 moves h3e3 h10g8'), 'position fen x w - - 0 1 moves h2e2 h9g7');
  assert.equal(toEngine(d, 'setoption name Hash value 10'), 'setoption name Hash value 10');
  assert.equal(fromEngine(d, 'info depth 3 score cp 12 pv h2e2 h9g7 currmove b0c2'), 'info depth 3 score cp 12 pv h3e3 h10g8 currmove b1c3');
  assert.equal(fromEngine(d, 'info depth 3 currmove b0c2 currmovenumber 1'), 'info depth 3 currmove b1c3 currmovenumber 1');
  assert.equal(fromEngine(d, 'bestmove h2e2 ponder h9g7'), 'bestmove h3e3 ponder h10g8');
  assert.equal(fromEngine(d, 'id name Pikafish 2026'), 'id name Pikafish 2026');
  assert.equal(toEngine(undefined, 'position startpos moves e2e4'), 'position startpos moves e2e4');
  assert.equal(fromEngine({ variant: 'xiangqi' }, 'bestmove h3e3'), 'bestmove h3e3');
});

test('analisi di xiangqi: Pikafish e Fairy-Stockfish insieme, mosse tradotte, e Stockfish resta fuori', async () => {
  const dir = tmp(), lp = join(dir, 'p'), lf = join(dir, 'f'), ls = join(dir, 's');
  const t = setup(xfake('pika', 'pikafish', '--log', lp), xfake('fairy', 'fairy', '--log', lf), fake('sf', 'Stockfish 19', '--log', ls));
  const h = t.all('hello')[0];
  assert.deepEqual(h.engines.map(e => [e.id, e.game]), [['pika', 'xiangqi'], ['fairy', 'xiangqi'], ['sf', 'chess']]);
  assert.deepEqual(h.aux, { chess: 'sf', xiangqi: 'pika' });
  t.analyse(1, { moves: ['h3e3'] });
  const after = xiangqi.play(XS, 'h3e3')!.fen;
  for (const id of ['pika', 'fairy']) {
    const snap = (await t.wait('snap', m => m.engine === id && m.job === 1)).snap;
    assert.ok(snap.lines.length >= 1, id);
    for (const l of snap.lines) assert.ok(legalIn(after, l.pv), `${id}: ${l.pv.join(' ')} è legale nella notazione dell'app`);
  }
  await until(() => logOf(lp).some(l => l.endsWith('moves h2e2')), 'Pikafish riceve le traverse da 0');
  assert.ok(logOf(lf).includes('setoption name UCI_Variant value xiangqi'), 'Fairy-Stockfish sa che variante giocare');
  assert.ok(logOf(lf).some(l => l.endsWith('moves h3e3')));
  assert.ok(!logOf(ls).some(l => l.startsWith('position')), 'Stockfish non riceve posizioni di xiangqi');
  // E il contrario: una posizione degli scacchi non arriva ai motori di xiangqi.
  t.analyse(2, { fen: START, moves: [], game: 'chess' });
  await t.wait('snap', m => m.engine === 'sf' && m.job === 2);
  assert.ok(!t.all('snap').some(m => m.job === 2 && m.engine !== 'sf'));
  t.s.close();
});

test('xiangqi: minaccia, controprova e revisione con le regole giuste', async () => {
  const t = setup(xfake('pika', 'pikafish'));
  t.s.receive({ t: 'threat', job: 1, fen: XS, game: 'xiangqi' });
  const th = await t.wait('threat');
  assert.ok(th.threat, th.reason);
  assert.ok(legalIn(xiangqi.passTurn(XS), th.threat!.pv.slice(0, 1)), 'la minaccia è una mossa del Nero');
  t.s.receive({ t: 'verify', job: 2, fen: XS, move: 'h3e3', game: 'xiangqi' });
  const v = await t.wait('verify');
  assert.equal(v.move, 'h3e3'); assert.ok(legalIn(xiangqi.play(XS, 'h3e3')!.fen, v.reply.slice(0, 1)));
  t.s.receive({ t: 'review', job: 3, fen: XS, moves: ['h3e3', 'h10g8'], nodes: 10_000, game: 'xiangqi' });
  await t.wait('review-end');
  assert.deepEqual(t.all('review').map(m => m.point.ply).sort(), [0, 1, 2]);
  // Matto: la controprova lo dice senza chiedere al motore.
  const mate = '3k5/9/3R5/9/9/9/9/9/4R4/4K4 w - - 0 1';
  t.s.receive({ t: 'verify', job: 4, fen: mate, move: 'e2e9', game: 'xiangqi' });
  assert.deepEqual((await t.wait('verify', m => m.job === 4)).score, { mate: 1 });
  t.s.close();
});

test('xiangqi: senza motori di xiangqi le domande brevi dicono cosa manca, anche se c\'è Stockfish', async () => {
  const t = setup(fake('sf'));
  t.s.receive({ t: 'threat', job: 1, fen: XS, game: 'xiangqi' });
  assert.match((await t.wait('error')).message, /serve un motore di questo gioco/);
  t.s.close();
});

test('xiangqi: il computer risponde con una mossa legale, scritta come la scrive l\'app', async () => {
  const t = setup(xfake('pika', 'pikafish'));
  t.s.receive({ t: 'play', job: 1, fen: XS, moves: ['h3e3'], opponent: { kind: 'engine', id: 'pika' }, game: 'xiangqi' });
  const m = await t.wait('played');
  assert.ok(m.move && legalIn(xiangqi.play(XS, 'h3e3')!.fen, [m.move]), String(m.move));
  // Un motore degli scacchi non può essere l'avversario a xiangqi.
  const u = setup(fake('sf'));
  u.s.receive({ t: 'play', job: 1, fen: XS, moves: [], opponent: { kind: 'engine', id: 'sf' }, game: 'xiangqi' });
  assert.equal((await u.wait('played')).move, null);
  t.s.close(); u.s.close();
});

test('xiangqi: mosse illegali rifiutate prima di arrivare al motore', async () => {
  const t = setup(xfake('pika', 'pikafish'));
  t.analyse(1, { moves: ['a1a5'] });
  assert.match((await t.wait('error')).message, /mossa illegale: a1a5/);
  t.s.close();
});

test('xiangqi a forza ridotta: Fairy-Stockfish dichiara i suoi Elo e li riceve, Pikafish no', async () => {
  const log = join(tmp(), 'f'), t = setup(xfake('pika', 'pikafish'), xfake('fairy', 'fairy', '--log', log));
  assert.deepEqual(t.all('hello')[0].engines.map(e => [e.id, e.strength]), [['pika', undefined], ['fairy', { min: 500, max: 2850 }]]);
  t.s.receive({ t: 'play', job: 1, fen: XS, moves: [], opponent: { kind: 'engine', id: 'fairy', elo: 1400 }, game: 'xiangqi' });
  assert.ok((await t.wait('played')).move);
  assert.ok(logOf(log).includes('setoption name UCI_LimitStrength value true'));
  assert.ok(logOf(log).includes('setoption name UCI_Elo value 1400'));
  t.s.close();
});
