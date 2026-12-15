import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { UciProcess, killAll } from '../host/node/process.ts';
import { FAKE, alive, logOf, tmp, until } from './support/util.ts';

const start = (...flags: string[]) => { const log = join(tmp(), 'log'); return { log, p: new UciProcess(process.execPath, [FAKE, '--log', log, ...flags]) }; };

test('handshake: raccoglie le opzioni, e manda solo quelle che il motore conosce', async () => {
  const { p, log } = start();
  await p.init();
  assert.ok(p.options.has('MultiPV') && p.options.has('UCI_Elo'));
  p.setOption('Hash', 32); p.setOption('Inesistente', 1);
  await p.ready();
  assert.ok(logOf(log).includes('setoption name Hash value 32'));
  assert.ok(!logOf(log).some(l => l.includes('Inesistente')));
  p.kill();
});
test('un comando senza risposta scade, e il processo resta utilizzabile', async () => {
  const { p } = start();
  await p.init();
  await assert.rejects(p.request('boh', () => false, 50), /nessuna risposta a "boh"/);
  await p.ready();
  p.kill();
});
test('se il motore muore, chi aspetta lo viene a sapere col motivo', async () => {
  const { p } = start('--crash-on', 'RNBQKBNR');
  await p.init();
  await assert.rejects(p.request('go nodes 10', l => l.startsWith('bestmove')), /uscito con codice 3/);
  assert.equal(p.dead, true);
  await assert.rejects(p.ready(), /uscito con codice 3/);
  p.send('uci'); p.kill(); // su un processo morto non devono lanciare
});
test('un eseguibile che non esiste è un errore, non un crash dell\'app', async () => {
  const p = new UciProcess(join(tmp(), 'non-esiste'), []);
  await assert.rejects(p.init(), /ENOENT/);
});
test('killAll chiude anche chi ignora "quit"', async () => {
  const a = start(), b = start('--stubborn');
  await Promise.all([a.p.init(), b.p.init()]);
  assert.equal(alive(a.log).length + alive(b.log).length, 2);
  await killAll();
  await until(() => !alive(a.log).length && !alive(b.log).length, 'processi chiusi');
});
