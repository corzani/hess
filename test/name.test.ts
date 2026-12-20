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
