import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { makePath } from '../host/tauri/makePath.ts';

test('i percorsi in Tauri si comportano come in Node, anche su Windows', () => {
  for (const [node, sep] of [[path.posix, '/'], [path.win32, '\\']] as const) {
    const p = makePath(sep), roots = sep === '/' ? ['/home/a/dati'] : ['C:\\Users\\Anna Rossi\\dati', 'C:/dati', '\\\\server\\condivisa\\dati'];
    for (const r of roots) {
      for (const x of [['engines'], ['nets', 'a.pb.gz'], ['engines', 'x', '..', 'y'], ['a/b', 'c'], ['']]) assert.equal(p.join(r, ...x), node.join(r, ...x), `${r} + ${x}`);
      const f = node.join(r, 'engines', 'sf', 'stockfish.exe');
      assert.equal(p.basename(f), node.basename(f)); assert.equal(p.dirname(f), node.dirname(f)); assert.ok(p.isAbsolute(f) && node.isAbsolute(f));
      assert.equal(p.resolve(r, '..', 'x'), node.join(r, '..', 'x')); assert.equal(p.resolve('/tmp/a', f), node.normalize(f));
    }
    for (const x of ['engines/sf', 'nets', 'C:', '']) assert.equal(p.isAbsolute(x), node.isAbsolute(x), x);
    assert.equal(p.basename('/a/b/maia-1500.pb.gz'), 'maia-1500.pb.gz');
  }
});
