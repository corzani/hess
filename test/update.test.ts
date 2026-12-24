import test from 'node:test';
import assert from 'node:assert/strict';
import { appUpdate, isKind, parseLatest } from '../shared/update.ts';
import { latestJson, packagesIn } from '../scripts/latest-json.ts';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('latest.json: only a plain version counts', () => {
  assert.deepEqual(parseLatest({ version: '0.9.0', platforms: {} }), { version: '0.9.0' });
  assert.deepEqual(parseLatest({ version: 'v1.2.3' }), { version: '1.2.3' });
  for (const bad of [null, 'x', {}, { version: 9 }, { version: '0.9.0; rm -rf' }, { version: '' }]) assert.equal(parseLatest(bad), null);
});
test('a newer version: AppImage and Windows update themselves, .deb, .rpm and the bare program are told where it is, the Flatpak does nothing', () => {
  const v = { version: '0.10.0' };
  for (const k of ['appimage', 'nsis', 'msi'] as const) assert.deepEqual(appUpdate(k, '0.9.0', v), { t: 'auto', version: '0.10.0' }, k);
  assert.deepEqual(appUpdate('none', '0.9.0', v), { t: 'manual', version: '0.10.0', url: 'https://github.com/corzani/hess/releases/tag/v0.10.0' });
  assert.deepEqual(appUpdate('flatpak', '0.9.0', v), { t: 'none' });
  // Not newer (0.10 after 0.9, numerically), or nothing known: nothing to do.
  assert.deepEqual(appUpdate('appimage', '0.10.0', { version: '0.9.0' }), { t: 'none' });
  assert.deepEqual(appUpdate('appimage', '0.10.0', v), { t: 'none' });
  assert.deepEqual(appUpdate('appimage', '0.9.0', null), { t: 'none' });
  assert.ok(isKind('appimage') && !isKind('deb') && !isKind(null));
});
test('latest.json: every signed package that updates itself, under the key the updater looks for; the others left out', () => {
  const files = [
    { name: 'Hess_0.9.0_amd64.AppImage', sig: 'SIGAPP\n' }, { name: 'Hess_0.9.0_amd64.deb', sig: 'SIGDEB' }, { name: 'Hess-0.9.0-1.x86_64.rpm', sig: 'SIGRPM' },
    { name: 'Hess_0.9.0_x64-setup.exe', sig: 'SIGNSIS' }, { name: 'Hess_0.9.0_x64_en-US.msi', sig: null },
    { name: 'Hess_0.9.0_x86_64.flatpak', sig: 'X' }, { name: 'hess_0.9.0_linux_x86_64.tar.gz', sig: 'X' },
  ];
  const j = latestJson('0.9.0', files, 'corzani/hess', new Date('2026-12-24T00:00:00Z'));
  assert.deepEqual(j, {
    version: '0.9.0', pub_date: '2026-12-24T00:00:00.000Z', platforms: {
      'linux-x86_64-appimage': { signature: 'SIGAPP', url: 'https://github.com/corzani/hess/releases/download/v0.9.0/Hess_0.9.0_amd64.AppImage' },
      'windows-x86_64-nsis': { signature: 'SIGNSIS', url: 'https://github.com/corzani/hess/releases/download/v0.9.0/Hess_0.9.0_x64-setup.exe' },
    },
  });
  // What the app reads of it.
  assert.deepEqual(parseLatest(j), { version: '0.9.0' });
});

test('the packages are found in the subfolders the CI downloads them into, each with the signature beside it', () => {
  const dir = mkdtempSync(join(tmpdir(), 'latest-'));
  try {
    mkdirSync(join(dir, 'bundle', 'appimage'), { recursive: true });
    writeFileSync(join(dir, 'bundle', 'appimage', 'Hess_0.9.0_amd64.AppImage'), 'x'); writeFileSync(join(dir, 'bundle', 'appimage', 'Hess_0.9.0_amd64.AppImage.sig'), 'SIG');
    writeFileSync(join(dir, 'Hess_0.9.0_x64-setup.exe'), 'x');
    const found = packagesIn(dir).sort((a, b) => a.name.localeCompare(b.name));
    assert.deepEqual(found.map(f => [f.name, f.sig]), [['Hess_0.9.0_amd64.AppImage', 'SIG'], ['Hess_0.9.0_x64-setup.exe', null]]);
    assert.deepEqual(Object.keys(latestJson('0.9.0', found).platforms), ['linux-x86_64-appimage']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
