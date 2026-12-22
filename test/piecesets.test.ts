import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CHESS_SETS, chessSetCss, DEFAULT_PIECES, fitSvg, parsePieces, XIANGQI_SETS, xiangqiSetCss } from '../src/lib/pieceSets.ts';

const dir = join(import.meta.dirname, '../src/assets/pieces');
const files = (game: string, set: string) => Object.fromEntries(readdirSync(join(dir, game, set)).map(f => [f, readFileSync(join(dir, game, set, f), 'utf8')]));

test('piece sets: every chosen set has all its pieces, in both colours, scoped to its class', () => {
  for (const { id } of CHESS_SETS.slice(1)) {
    const css = chessSetCss(id, files('chess', id));
    assert.equal(css.split('\n').length, 12, id);
    assert.ok(css.split('\n').every(r => r.startsWith(`.cs-${id} .cg-wrap piece.`)), id);
  }
  for (const { id } of XIANGQI_SETS.slice(1)) {
    const css = xiangqiSetCss(id, files('xiangqi', id));
    assert.equal(css.split('\n').length, 14, id);
    assert.ok(css.split('\n').every(r => r.startsWith(`.xs-${id} .xq .cg-wrap piece.`)), id);
  }
  // Credits for every file shipped.
  const credits = readFileSync(join(dir, 'CREDITS.md'), 'utf8');
  for (const game of ['chess', 'xiangqi']) for (const set of readdirSync(join(dir, game))) assert.ok(credits.includes(`\`${game}/${set}\``), `${game}/${set} credited`);
});

test('piece sets: a file with only width and height gets a viewBox, so it shrinks to the square', () => {
  const src = '<?xml version="1.0"?>\n<!-- x -->\n<svg xmlns="http://www.w3.org/2000/svg" width="79.1875" height="79.1875" id="s"><metadata>m</metadata><circle r="3"/></svg>';
  assert.equal(fitSvg(src), '<svg viewBox="0 0 79.1875 79.1875" xmlns="http://www.w3.org/2000/svg" id="s"><circle r="3"/></svg>');
  assert.equal(fitSvg('<svg width="10mm" height="10mm" viewBox="0 0 10 10"><g/></svg>'), '<svg viewBox="0 0 10 10"><g/></svg>');
  // The real xiangqi files are of the first kind.
  for (const { id } of XIANGQI_SETS.slice(1)) assert.match(fitSvg(files('xiangqi', id)['red_king.svg'] ?? ''), /^<svg viewBox="0 0 [\d.]+ [\d.]+"/);
});

test('piece sets: the saved choice, with the default for anything unknown', () => {
  assert.deepEqual(parsePieces(null), DEFAULT_PIECES);
  assert.deepEqual(parsePieces('{"chess":"totoy","xiangqi":"playok"}'), { chess: 'totoy', xiangqi: 'playok' });
  assert.deepEqual(parsePieces('{"chess":"staunty","xiangqi":7}'), DEFAULT_PIECES);
  assert.deepEqual(parsePieces('not json'), DEFAULT_PIECES);
});
