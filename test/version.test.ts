import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FILES, current, nextMinor, setVersion } from '../scripts/version.ts';
import { tmp } from './support/util.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
/** A copy of the real files: the script is tried on them, not on made-up ones. */
const copy = () => {
  const d = tmp(); mkdirSync(join(d, 'src-tauri'));
  for (const f of Object.keys(FILES)) cpSync(join(root, f), join(d, f));
  return d;
};

test('next minor version: 0.1.0 → 0.2.0, the patch starts again from 0; anything else is refused', () => {
  assert.deepEqual(['0.1.0', '1.4.2', '0.9.0'].map(nextMinor), ['0.2.0', '1.5.0', '0.10.0']);
  for (const bad of ['1.2', 'v1.2.3', '1.2.3-beta', '']) assert.throws(() => nextMinor(bad), /not a version/);
});

test('the version is written in all five files, and nothing else in them changes', () => {
  const d = copy(), before = current(d), v = nextMinor(before);
  setVersion(d, v);
  assert.equal(current(d), v);
  assert.equal(JSON.parse(readFileSync(join(d, 'src-tauri/tauri.conf.json'), 'utf8')).version, v);
  const lock = JSON.parse(readFileSync(join(d, 'package-lock.json'), 'utf8'));
  assert.deepEqual([lock.version, lock.packages[''].version], [v, v]);
  assert.match(readFileSync(join(d, 'src-tauri/Cargo.toml'), 'utf8'), new RegExp(`\\[package\\]\\nname = "chess-gui"\\nversion = "${v}"`));
  assert.match(readFileSync(join(d, 'src-tauri/Cargo.lock'), 'utf8'), new RegExp(`name = "chess-gui"\\nversion = "${v}"`));
  // Only the version lines differ: written back, the old version gives the files exactly as they were.
  setVersion(d, before);
  for (const f of Object.keys(FILES)) assert.equal(readFileSync(join(d, f), 'utf8'), readFileSync(join(root, f), 'utf8'), f);
});

test('a file whose layout changed stops the release instead of being skipped, and then no file is touched', () => {
  const d = copy();
  const conf = join(d, 'src-tauri/tauri.conf.json');
  cpSync(join(root, 'tsconfig.json'), conf); // no version in it
  assert.throws(() => setVersion(d, '9.9.0'), /tauri.conf.json: expected one version, found 0/);
  assert.equal(current(d), current(root), 'package.json kept its version');
  assert.throws(() => setVersion(d, 'nine'), /not a version/);
});

test('files checked out with Windows line ends (CRLF): the version is found and the line ends stay', () => {
  const d = copy();
  for (const f of Object.keys(FILES)) writeFileSync(join(d, f), readFileSync(join(d, f), 'utf8').replace(/\n/g, '\r\n'));
  setVersion(d, '7.3.0');
  assert.equal(current(d), '7.3.0');
  for (const f of Object.keys(FILES)) {
    const t = readFileSync(join(d, f), 'utf8');
    assert.ok(t.includes('7.3.0') && !/[^\r]\n/.test(t), f);
  }
});

test('version script from the command line: shows the version, the next one, and refuses anything else', () => {
  const run = (...args: string[]) => spawnSync(process.execPath, [fileURLToPath(new URL('../scripts/version.ts', import.meta.url)), ...args], { encoding: 'utf8' });
  const now = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version as string;
  assert.equal(run().stdout.trim(), now);
  const [major, minor] = now.split('.').map(Number);
  assert.equal(run('next').stdout.trim(), `${major}.${(minor ?? 0) + 1}.0`);
  for (const bad of [['set'], ['jump']]) {
    const r = run(...bad);
    assert.equal(r.status, 1, bad.join(' ')); assert.match(r.stderr, /usage: version\.ts/);
  }
});
