import test from 'node:test';
import assert from 'node:assert/strict';
import { urlOf } from '../src/lib/snapshot.ts';

test('picture export: the drawing address is read whole, parentheses inside it included (rotated shogi pieces)', () => {
  const src = 'data:image/svg+xml,%3Csvg%3E%3Cg transform%3D%22rotate(180 50 50)%22%3E%3C%2Fg%3E%3C%2Fsvg%3E';
  assert.equal(urlOf(`url("${src}")`), src);
  assert.equal(urlOf('url(a.png)'), 'a.png');
  assert.equal(urlOf('conic-gradient(red 25%, blue 0)'), null);
  assert.equal(urlOf('none'), null);
});
