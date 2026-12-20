import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const SKIP = new Set(['node_modules', '.git', 'dist', 'release', 'pronto', 'engines', 'data', 'target', 'gen']);
const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(e =>
  SKIP.has(e.name) ? [] : e.isDirectory() ? [join(dir, e.name), ...walk(join(dir, e.name))] : [join(dir, e.name)]);

test('every file name works on Windows too: no reserved names, no forbidden characters, no names differing only in case', () => {
  const paths = walk(root).map(p => relative(root, p));
  // CON, PRN, AUX, NUL, COM1–9 and LPT1–9 are devices on Windows, whatever the extension: a checkout there fails.
  const reserved = paths.filter(p => p.split(/[\\/]/).some(n => /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i.test(n)));
  const badChars = paths.filter(p => p.split(/[\\/]/).some(n => /[<>:"|?*]/.test(n) || /[. ]$/.test(n)));
  const seen = new Map<string, string>(), clash: string[] = [];
  for (const p of paths) { const k = p.toLowerCase(), o = seen.get(k); if (o) clash.push(`${o} ~ ${p}`); else seen.set(k, p); }
  assert.deepEqual({ reserved, badChars, clash }, { reserved: [], badChars: [], clash: [] });
});
