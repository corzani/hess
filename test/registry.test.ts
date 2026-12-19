import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Registry } from '../core/registry.ts';
import { tmp } from './support/util.ts';

test('data survive a restart, without temporary files left around', () => {
  const d = tmp(), r = new Registry(d); let n = 0; r.on('change', () => n++);
  r.put({ id: 'a', name: 'A', path: '/x/a' }); r.update(d => ({ ...d, threads: 3 }));
  assert.equal(n, 2);
  const s = new Registry(d);
  assert.deepEqual([s.data.threads, s.data.engines], [3, [{ id: 'a', name: 'A', path: '/x/a', slot: 1 }]]);
  assert.ok(!existsSync(join(d, 'engines.json.tmp')));
});
test('a damaged engine list does not block startup and is not lost', () => {
  const d = tmp(); writeFileSync(join(d, 'engines.json'), '{"engines": [');
  assert.deepEqual(new Registry(d).data.engines, []);
  assert.equal(readFileSync(join(d, 'engines.json.broken'), 'utf8'), '{"engines": [');
});
test('a valid engine list of the wrong shape does not block startup', () => {
  for (const text of ['null', '[]', '"ciao"', '{"engines": null}', '{"engines": {}, "threads": "x"}']) {
    const d = tmp(); writeFileSync(join(d, 'engines.json'), text);
    const r = new Registry(d);
    assert.ok(Array.isArray(r.data.engines), text); assert.ok(r.data.threads >= 1 && r.data.hash >= 16, text);
  }
});
test('an engine keeps its colour: updating it or removing the others does not change it', () => {
  const r = new Registry(tmp());
  for (const id of ['a', 'b', 'c']) r.put({ id, name: id, path: id });
  r.remove('a'); r.put({ id: 'c', name: 'c2', path: 'c' });
  assert.deepEqual(r.data.engines.map(e => [e.name, e.slot]), [['b', 2], ['c2', 3]]);
  r.put({ id: 'd', name: 'd', path: 'd' }); assert.equal(r.data.engines.at(-1)!.slot, 1, 'reuses the free colour');
  for (let i = 0; i < 9; i++) r.put({ id: 'n' + i, name: '', path: '' });
  assert.ok(r.data.engines.every(e => e.slot >= 1 && e.slot <= 8));
});
test('paths: relative inside the data folder, and only our own things are deleted', () => {
  const d = tmp(), r = new Registry(d), mine = join(d, 'engines', 'sf', 'stockfish');
  assert.equal(r.abs(r.rel(mine)), mine); assert.ok(!r.rel(mine).startsWith(d));
  assert.equal(r.rel('/usr/bin/stockfish'), '/usr/bin/stockfish');
  assert.ok(r.owns(r.rel(mine)));
  for (const p of ['/usr/bin/stockfish', join(d, 'engines.json'), join(d, 'engines-mine', 'x'), join(d, 'engines', '..', 'engines.json')]) assert.ok(!r.owns(p), p);
});
test('an engine whose net is missing is not available', () => {
  const d = tmp(), r = new Registry(d); mkdirSync(join(d, 'nets')); writeFileSync(join(d, 'lc0'), '');
  const e = { id: 'n', name: 'n', path: 'lc0', slot: 1, options: { WeightsFile: join('nets', 'a') } };
  assert.equal(r.available(e), false);
  writeFileSync(join(d, 'nets', 'a'), ''); assert.equal(r.available(e), true);
});
test('development engines.json: imported only once, and only the files that exist', () => {
  const p = tmp(), d = join(p, 'data'); writeFileSync(join(p, 'sf'), '');
  const file = join(p, 'engines.json');
  writeFileSync(file, JSON.stringify({ threads: 5, hash: 128, engines: [{ id: 'stockfish', name: 'SF', path: 'sf' }, { id: 'x', name: 'X', path: 'missing' }] }));
  const r = new Registry(d, file);
  assert.deepEqual(r.data.engines.map(e => [e.id, e.path, e.stockfish]), [['stockfish', join(p, 'sf'), true]]);
  r.remove('stockfish');
  assert.equal(new Registry(d, file).data.engines.length, 0, 'what the user removes does not come back');
});
test('the old motori.json is read when engines.json is missing, and the next save writes engines.json', () => {
  const d = tmp(), old = { threads: 3, hash: 128, engines: [{ id: 'sf', name: 'SF', path: 'sf', slot: 1 }] };
  writeFileSync(join(d, 'motori.json'), JSON.stringify(old));
  const r = new Registry(d);
  assert.deepEqual([r.data.threads, r.data.engines.map(e => e.id)], [3, ['sf']]);
  r.update(d => ({ ...d, hash: 64 }));
  assert.equal(JSON.parse(readFileSync(join(d, 'engines.json'), 'utf8')).hash, 64);
  assert.equal(new Registry(d).data.hash, 64, 'from then on engines.json counts');
  writeFileSync(join(d, 'motori.json'), '{"engines": [');
  assert.equal(new Registry(d).data.hash, 64, 'a damaged old file no longer matters');
});
test('a damaged old motori.json is set aside under its own name', () => {
  const d = tmp(); writeFileSync(join(d, 'motori.json'), '{"engines": [');
  new Registry(d);
  assert.equal(readFileSync(join(d, 'motori.json.broken'), 'utf8'), '{"engines": [');
});
