import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { APP_NAME } from '../shared/i18n.ts';

const read = (f: string) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');

test('the app is called Hess everywhere: page, window, packages and program; the data folder keeps its old name', () => {
  assert.equal(APP_NAME, 'Hess');
  const conf = JSON.parse(read('src-tauri/tauri.conf.json'));
  assert.deepEqual([conf.productName, conf.mainBinaryName], [APP_NAME, 'hess']);
  assert.match(read('index.html'), new RegExp(`<title>${APP_NAME}</title>`));
  assert.match(read('src-tauri/src/main.rs'), new RegExp(`\\.title\\("${APP_NAME}"\\)`));
  assert.match(read('src-tauri/src/main.rs'), /config_dir\(\)\?\.join\("chess-gui"\)/, 'renaming it would lose the user\'s engines and games');
});

test('the icon: every file the packages use exists, PNGs at their stated size, drawn from icon.svg', () => {
  const conf = JSON.parse(read('src-tauri/tauri.conf.json'));
  for (const f of conf.bundle.icon as string[]) {
    const b = readFileSync(new URL('../src-tauri/' + f, import.meta.url));
    if (f.endsWith('.png')) {
      const [w, h] = [b.readUInt32BE(16), b.readUInt32BE(20)], m = /(\d+)x(\d+)/.exec(f);
      assert.deepEqual([w, h], m ? [Number(m[1]), Number(m[2])] : [512, 512], f);
    } else assert.ok(b.length > 1000, f);
  }
  const svg = read('src-tauri/icons/icon.svg');
  assert.match(svg, /<svg[^>]+viewBox="0 0 1024 1024"/);
  // The characters of the xiangqi and shogi pieces are paths: the icon looks the same without CJK fonts.
  assert.doesNotMatch(svg, /<text/);
  assert.doesNotMatch(read('index.html'), /<link rel="icon"[^>]*<text/);
});
