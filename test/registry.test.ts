import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Registry } from '../core/registry.ts';
import { tmp } from './support/util.ts';

test('i dati sopravvivono al riavvio, senza file temporanei in giro', () => {
  const d = tmp(), r = new Registry(d); let n = 0; r.on('change', () => n++);
  r.put({ id: 'a', name: 'A', path: '/x/a' }); r.data.threads = 3; r.commit();
  assert.equal(n, 2);
  const s = new Registry(d);
  assert.deepEqual([s.data.threads, s.data.engines], [3, [{ id: 'a', name: 'A', path: '/x/a', slot: 1 }]]);
  assert.ok(!existsSync(join(d, 'motori.json.tmp')));
});
test('un motori.json rovinato non blocca l\'avvio e non va perso', () => {
  const d = tmp(); writeFileSync(join(d, 'motori.json'), '{"engines": [');
  assert.deepEqual(new Registry(d).data.engines, []);
  assert.equal(readFileSync(join(d, 'motori.json.rotto'), 'utf8'), '{"engines": [');
});
test('un motori.json valido ma di forma sbagliata non blocca l\'avvio', () => {
  for (const text of ['null', '[]', '"ciao"', '{"engines": null}', '{"engines": {}, "threads": "x"}']) {
    const d = tmp(); writeFileSync(join(d, 'motori.json'), text);
    const r = new Registry(d);
    assert.ok(Array.isArray(r.data.engines), text); assert.ok(r.data.threads >= 1 && r.data.hash >= 16, text);
  }
});
test('il colore di un motore resta suo: aggiornarlo o togliere gli altri non lo cambia', () => {
  const r = new Registry(tmp());
  for (const id of ['a', 'b', 'c']) r.put({ id, name: id, path: id });
  r.remove('a'); r.put({ id: 'c', name: 'c2', path: 'c' });
  assert.deepEqual(r.data.engines.map(e => [e.name, e.slot]), [['b', 2], ['c2', 3]]);
  r.put({ id: 'd', name: 'd', path: 'd' }); assert.equal(r.data.engines.at(-1)!.slot, 1, 'riusa il colore libero');
  for (let i = 0; i < 9; i++) r.put({ id: 'n' + i, name: '', path: '' });
  assert.ok(r.data.engines.every(e => e.slot >= 1 && e.slot <= 8));
});
test('percorsi: relativi dentro la cartella dati, e si cancella solo roba nostra', () => {
  const d = tmp(), r = new Registry(d), mine = join(d, 'engines', 'sf', 'stockfish');
  assert.equal(r.abs(r.rel(mine)), mine); assert.ok(!r.rel(mine).startsWith(d));
  assert.equal(r.rel('/usr/bin/stockfish'), '/usr/bin/stockfish');
  assert.ok(r.owns(r.rel(mine)));
  for (const p of ['/usr/bin/stockfish', join(d, 'motori.json'), join(d, 'engines-mio', 'x'), join(d, 'engines', '..', 'motori.json')]) assert.ok(!r.owns(p), p);
});
test('un motore con la rete mancante non è disponibile', () => {
  const d = tmp(), r = new Registry(d); mkdirSync(join(d, 'nets')); writeFileSync(join(d, 'lc0'), '');
  const e = { id: 'n', name: 'n', path: 'lc0', slot: 1, options: { WeightsFile: join('nets', 'a') } };
  assert.equal(r.available(e), false);
  writeFileSync(join(d, 'nets', 'a'), ''); assert.equal(r.available(e), true);
});
test('engines.json di sviluppo: importa una volta sola, e solo i file che esistono', () => {
  const p = tmp(), d = join(p, 'dati'); writeFileSync(join(p, 'sf'), '');
  const file = join(p, 'engines.json');
  writeFileSync(file, JSON.stringify({ threads: 5, hash: 128, engines: [{ id: 'stockfish', name: 'SF', path: 'sf' }, { id: 'x', name: 'X', path: 'manca' }] }));
  const r = new Registry(d, file);
  assert.deepEqual(r.data.engines.map(e => [e.id, e.path, e.stockfish]), [['stockfish', join(p, 'sf'), true]]);
  r.remove('stockfish');
  assert.equal(new Registry(d, file).data.engines.length, 0, 'ciò che l\'utente toglie non ritorna');
});
