import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { AuxEngine, Cancelled } from '../core/aux.ts';
import { Manager } from '../core/manager.ts';
import { Registry } from '../core/registry.ts';
import { openSession } from '../core/session.ts';
import type { ServerMsg } from '../shared/types.ts';
import { FAKE, START, logOf, tmp, until } from './support/util.ts';
const bin = new URL('../engines/stockfish-19', import.meta.url).pathname;
const opt = { skip: !existsSync(bin), timeout: 20000 };

test('chiudere il motore ausiliario in qualunque momento non dà errori strani', opt, async () => {
  for (const ms of [0, 5, 60, 250, 500, 700]) {
    const a = new AuxEngine(bin, [], 1), r = a.search(START, [], false, 50_000_000);
    setTimeout(() => a.dispose(), ms);
    await assert.rejects(r, Cancelled);
  }
});
test('chiuso a metà ricerca: la risposta tronca che arriva in extremis viene scartata', async () => {
  const log = join(tmp(), 'log'), a = new AuxEngine(process.execPath, [FAKE, '--last-word', '--log', log], 1);
  const r = a.enqueue(p => p.request('go infinite', l => l.startsWith('bestmove'))); r.catch(() => {});
  await until(() => logOf(log).includes('go infinite'), 'ricerca avviata'); a.dispose();
  await assert.rejects(r, Cancelled);
});
test('Stockfish sostituito mentre risponde: la risposta arriva comunque, senza errori', opt, async () => {
  const reg = new Registry(tmp()), mgr = new Manager(reg);
  reg.put({ id: 'stockfish', name: 'SF', path: bin, stockfish: true });
  const got: ServerMsg[] = [];
  const s = openSession(reg, mgr, m => got.push(m));
  s.receive({ t: 'verify', job: 1, fen: START, move: 'e2e4' });
  setTimeout(() => { reg.remove('stockfish'); reg.put({ id: 'stockfish', name: 'SF', path: bin, stockfish: true }); }, 120);
  while (!got.some(m => m.t === 'verify' || m.t === 'error')) await new Promise(r => setTimeout(r, 30));
  s.close();
  assert.deepEqual(got.filter(m => m.t === 'error'), []);
});
