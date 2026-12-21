import test from 'node:test';
import assert from 'node:assert/strict';
import { migrateStorage } from '../src/lib/storage.ts';

const store = (o: Record<string, string>) => {
  const m = new Map(Object.entries(o));
  return { m, get length() { return m.size; }, key: (i: number) => [...m.keys()][i] ?? null, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
};

test('old Italian storage keys move to their English names, keeping the values', () => {
  const s = store({ 'chess-gui-gioco': 'shogi', 'chess-gui-variante-chess': '960', 'chess-gui-gioca': '{"who":"sf"}', 'chess-gui-chess': '{"pgn":"1. e4"}', 'chess-gui-lang': 'it' });
  migrateStorage(s);
  assert.deepEqual(Object.fromEntries(s.m), { 'chess-gui-game': 'shogi', 'chess-gui-variant-chess': '960', 'chess-gui-play': '{"who":"sf"}', 'chess-gui-chess': '{"pgn":"1. e4"}', 'chess-gui-lang': 'it' });
});
test('a value already under the new name wins, and running it twice changes nothing', () => {
  const s = store({ 'chess-gui-gioco': 'shogi', 'chess-gui-game': 'xiangqi' });
  migrateStorage(s); migrateStorage(s);
  assert.deepEqual(Object.fromEntries(s.m), { 'chess-gui-game': 'xiangqi' });
});

test('the app keeps the page data in a file: only our keys, the file wins at startup, once per run', async () => {
  const { snapshot, restore, restoreOnce, validSaved } = await import('../src/lib/store.ts');
  const s = store({ 'chess-gui-lang': 'en', 'chess-gui': '{"pgn":"1. e4"}', 'other-site': 'x' });
  assert.deepEqual(snapshot(s), { 'chess-gui-lang': 'en', 'chess-gui': '{"pgn":"1. e4"}' });
  restore(s, { 'chess-gui-lang': 'it', 'chess-gui-game': 'shogi' });
  assert.deepEqual(Object.fromEntries(s.m), { 'chess-gui-lang': 'it', 'chess-gui-game': 'shogi', 'other-site': 'x' }, 'keys missing from the file go, others stay');
  assert.ok(validSaved({ a: 'b' }));
  for (const bad of [null, [], 'x', { a: 1 }]) assert.ok(!validSaved(bad));
  // A reload in the same run (changing language) must not bring back the file read at startup.
  const once = store({}), page = store({ 'chess-gui-lang': 'en' });
  restoreOnce(page, { 'chess-gui-lang': 'de' }, once); assert.equal(page.getItem('chess-gui-lang'), 'de');
  page.setItem('chess-gui-lang', 'it');
  restoreOnce(page, { 'chess-gui-lang': 'de' }, once); assert.equal(page.getItem('chess-gui-lang'), 'it');
  const fresh = store({ 'chess-gui-lang': 'it' });
  restoreOnce(fresh, null, store({})); assert.equal(fresh.getItem('chess-gui-lang'), 'it', 'no file yet: localStorage stays');
});

test('in the app every change goes to the file: the first time all our keys, then at each change; written() waits for the disk', async () => {
  const page = store({ 'chess-gui-lang': 'it', 'other-site': 'x' });
  Object.defineProperty(globalThis, 'localStorage', { value: page, configurable: true });
  try {
    const { store: s, keepIn } = await import('../src/lib/store.ts');
    const saves: Record<string, string>[] = [];
    let done = 0;
    keepIn(async all => { saves.push(all); await new Promise(r => setTimeout(r, 30)); done++; });
    assert.deepEqual(saves, [{ 'chess-gui-lang': 'it' }], 'no file yet: what localStorage had goes, only our keys');
    s.set('chess-gui-game', 'shogi');
    assert.deepEqual(saves.at(-1), { 'chess-gui-lang': 'it', 'chess-gui-game': 'shogi' });
    s.remove('chess-gui-lang');
    assert.deepEqual(saves.at(-1), { 'chess-gui-game': 'shogi' });
    await s.written();
    assert.equal(done, 3, 'written() resolves when the last save is on disk');
    assert.equal(s.get('chess-gui-game'), 'shogi');
  } finally { Reflect.deleteProperty(globalThis, 'localStorage'); }
});
