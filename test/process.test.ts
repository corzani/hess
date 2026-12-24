import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { UciProcess, killAll } from '../host/node/process.ts';
import { FAKE, alive, logOf, tmp, until } from './support/util.ts';

const start = (...flags: string[]) => { const log = join(tmp(), 'log'); return { log, p: new UciProcess(process.execPath, [FAKE, '--log', log, ...flags]) }; };

test('handshake: collects the options, and sends only those the engine knows', async () => {
  const { p, log } = start();
  await p.init();
  assert.ok(p.options.has('MultiPV') && p.options.has('UCI_Elo'));
  p.setOption('Hash', 32); p.setOption('Inesistente', 1);
  await p.ready();
  assert.ok(logOf(log).includes('setoption name Hash value 32'));
  assert.ok(!logOf(log).some(l => l.includes('Inesistente')));
  p.kill();
});
test('a command without an answer times out, and the process stays usable', async () => {
  const { p } = start();
  await p.init();
  await assert.rejects(p.request('nope', () => false, 50), /no answer to "nope"/);
  await p.ready();
  p.kill();
});
test('if the engine dies, whoever is waiting learns it with the reason', async () => {
  const { p } = start('--crash-on', 'RNBQKBNR');
  await p.init();
  await assert.rejects(p.request('go nodes 10', l => l.startsWith('bestmove')), /exited with code 3/);
  assert.equal(p.dead, true);
  await assert.rejects(p.ready(), /exited with code 3/);
  p.send('uci'); p.kill(); // on a dead process they must not throw
});
test('an executable that does not exist is an error, not an app crash', async () => {
  const p = new UciProcess(join(tmp(), 'does-not-exist'), []);
  await assert.rejects(p.init(), /ENOENT/);
});
test('killAll also closes those that ignore "quit"', async () => {
  const a = start(), b = start('--stubborn');
  await Promise.all([a.p.init(), b.p.init()]);
  assert.equal(alive(a.log).length + alive(b.log).length, 2);
  await killAll();
  await until(() => !alive(a.log).length && !alive(b.log).length, 'processi chiusi');
});
test('an engine that does not list the variant it is asked for is refused, not left to play chess', async () => {
  // The fake engine, like Fairy-Stockfish, lists its variants: an older version lacks the newer ones.
  const known = new UciProcess(process.execPath, [FAKE, '--variants'], { variant: 'duck' });
  await known.init();
  known.kill();
  const old = new UciProcess(process.execPath, [FAKE, '--variants'], { variant: 'nosuchvariant' });
  try { await assert.rejects(old.init(), /does not know nosuchvariant: update it/); } finally { old.kill(); }
});
