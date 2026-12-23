import test from 'node:test';
import assert from 'node:assert/strict';
import { FAIRY } from '../shared/games/fairy.ts';
import { oldPiece } from '../src/lib/oldArt.ts';

test('old and Asian chess: every game has a traditional set, with a drawing for each of its pieces in both colours', () => {
  // Maldivian chess is played with the usual pieces and their usual moves: no traditional set.
  const old = FAIRY.filter(v => v.family === 'makruk' && v.id !== 'raazuvaa');
  assert.equal(old.length, 11);
  for (const v of old) {
    const look = 'look' in v ? v.look : undefined;
    assert.ok(look, `${v.id} has a traditional set`);
    for (const [letter, [name]] of Object.entries(v.pieces)) {
      const white = oldPiece(look, name, true), black = oldPiece(look, name, false);
      assert.ok(white && black, `${v.id}: ${name} (${letter}) drawn`);
      assert.notEqual(white, black, `${v.id}: ${name} in two colours`);
    }
  }
  assert.deepEqual(old.filter(v => 'look' in v && v.look === 'thai').map(v => v.id), ['makruk', 'makpong', 'cambodian', 'karouk', 'asean', 'aiwok', 'sittuyin']);
  // The other games keep the chess pieces.
  assert.ok(FAIRY.filter(v => v.family !== 'makruk' || v.id === 'raazuvaa').every(v => !('look' in v)));
  assert.equal(oldPiece('thai', 'QUEEN', true), null);
});

test('old and Asian chess with Western pieces: the short-stepping pieces are small, never a real queen or bishop', () => {
  const SHORT = ['MET', 'KHON', 'FERZ', 'ALFIL', 'GENERAL', 'ELEPHANT', 'MAN', 'WAZIR'];
  for (const v of FAIRY.filter(f => f.family === 'makruk')) {
    for (const [name, art] of Object.values(v.pieces)) {
      if (SHORT.includes(name)) assert.match(art, /^-[qbkr]$/, `${v.id}: ${name}`);
    }
  }
});
