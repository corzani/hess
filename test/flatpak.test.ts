import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = fileURLToPath(new URL('../packaging/flatpak/', import.meta.url));
const ID = 'io.github.corzani.Hess';
const read = (f: string) => readFileSync(join(dir, f), 'utf8');
const field = (text: string, key: string) => new RegExp(`^${key}[:=] *'?([^'\\n]+)'?$`, 'm').exec(text)?.[1];

test('flatpak: manifest, desktop file and metainfo agree with each other and with the Tauri app', () => {
  const manifest = read(`${ID}.yml`), desktop = read(`${ID}.desktop`), meta = read(`${ID}.metainfo.xml`);
  const conf = JSON.parse(readFileSync(new URL('../src-tauri/tauri.conf.json', import.meta.url), 'utf8'));
  assert.equal(field(manifest, 'app-id'), ID);
  assert.equal(field(manifest, 'command'), conf.mainBinaryName, 'the program the CI builds');
  assert.deepEqual([field(desktop, 'Exec'), field(desktop, 'Icon'), field(desktop, 'Name')], [conf.mainBinaryName, ID, conf.productName]);
  assert.match(meta, new RegExp(`<id>${ID}</id>`));
  assert.match(meta, new RegExp(`<launchable type="desktop-id">${ID}.desktop</launchable>`));
  assert.match(meta, new RegExp(`<name>${conf.productName}</name>`));
  // the single-instance plugin owns "<identifier>.SingleInstance" on the session bus: the sandbox must allow it
  assert.ok(manifest.includes(`--own-name=${conf.identifier}.*`), 'bus name of the single-instance plugin');
  // every file the manifest takes exists, except the program, which the CI copies in
  const paths = [...manifest.matchAll(/^\s+path: (.+)$/gm)].map(m => m[1]?.trim() ?? '');
  assert.ok(paths.includes('hess'));
  for (const p of paths.filter(p => p !== 'hess')) assert.ok(existsSync(join(dir, p)), p);
  // and installs each of them under the names the desktop file and metainfo use
  for (const f of [`/app/share/applications/${ID}.desktop`, `/app/share/metainfo/${ID}.metainfo.xml`, `/app/share/icons/hicolor/512x512/apps/${ID}.png`]) assert.ok(manifest.includes(f), f);
});
