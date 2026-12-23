import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { ENGINES, JANGGI_NET, XIANGQI_NET, pickAssets, type Release } from '../core/catalog.ts';
import TESTED from '../core/tested.json' with { type: 'json' };
import { FFISH_FILES } from '../scripts/ffish-files.ts';

const tested = TESTED as Record<string, Release[]>;
const sha = (b: Buffer) => 'sha256:' + createHash('sha256').update(b).digest('hex');

test('the rules in the page (ffish) and the Fairy-Stockfish the app installs come from one release', () => {
  const [r, ...more] = tested.fairy ?? [];
  assert.ok(r && !more.length, 'a single pinned release');
  const c = ENGINES.find(e => e.id === 'fairy')!;
  assert.match(c.repo, /^corzani\//, "the app's own build, from the same code as ffish");
  for (const a of r.assets) assert.ok(a.browser_download_url.startsWith(`https://github.com/${c.repo}/releases/download/${r.tag_name}/`), a.name);
  // The page uses exactly those files: vendor/ffish-es6, which node_modules/ffish-es6 points to.
  const lib = createRequire(import.meta.url).resolve('ffish-es6/ffish.js');
  assert.match(lib.replaceAll('\\', '/'), /\/vendor\/ffish-es6\/ffish\.js$/);
  for (const name of FFISH_FILES) {
    const a = r.assets.find(x => x.name === name);
    assert.ok(a, `${name} pinned with the engine`);
    assert.equal(sha(readFileSync(new URL(`../vendor/ffish-es6/${name}`, import.meta.url))), a.digest, `${name} is the release's`);
  }
  // Every system gets its engine and the xiangqi and janggi nets from that release.
  for (const b of c.builds) for (const key of Object.keys(b.assets)) {
    const [platform = '', arch = ''] = key.split('-');
    const p = pickAssets(b, [r], { platform, arch, flags: null });
    assert.ok(p && p.assets.length, key);
    assert.deepEqual(p.beside.map(x => x.name), [XIANGQI_NET, JANGGI_NET], key);
  }
});
