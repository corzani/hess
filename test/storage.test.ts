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
