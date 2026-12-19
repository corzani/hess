import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { EN, type Key } from '../shared/i18n/en.ts';
import { IT } from '../shared/i18n/it.ts';
import { getLang, isKey, num, setLang, t, tx } from '../shared/i18n.ts';
import { GAMES } from '../shared/games/index.ts';
import { FAIRY } from '../shared/games/fairy.ts';
import { ENGINES, NETS } from '../core/catalog.ts';
import { TB_SETS } from '../core/tablebase.ts';

const ROOT = new URL('..', import.meta.url).pathname;
const sources = (dir: string): string[] => readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap(e =>
  e.isDirectory() ? (e.name === 'i18n' ? [] : sources(join(dir, e.name))) : /\.(ts|svelte)$/.test(e.name) ? [readFileSync(join(ROOT, dir, e.name), 'utf8')] : []);
const vars = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort();

test('every code is used somewhere in the sources, and Italian has the same placeholders as English', () => {
  const all = ['core', 'shared', 'src', 'host'].flatMap(sources).join('\n');
  const unused = (Object.keys(EN) as Key[]).filter(k => !all.includes(`'${k}'`));
  assert.deepEqual(unused, []);
  for (const k of Object.keys(EN) as Key[]) assert.deepEqual(vars(IT[k]), vars(EN[k]), k);
  assert.deepEqual(Object.keys(IT).sort(), Object.keys(EN).sort());
});

test('English is the default; Italian is chosen; an unknown language falls back to English', () => {
  try {
    assert.equal(getLang(), 'en');
    assert.equal(t('MATE_IN_N', { n: 3 }), EN.MATE_IN_N.replace('{n}', '3'));
    setLang('it'); assert.equal(t('CHECKMATE'), 'Scacco matto'); assert.equal(num(0.5, 1), '0,5');
    setLang('fr'); assert.equal(getLang(), 'en'); assert.equal(num(0.5, 1), '0.5');
  } finally { setLang('en'); }
});

test('texts from data: codes are translated, proper names stay as they are', () => {
  assert.equal(tx('CHECKMATE'), 'Checkmate'); assert.equal(tx('Seirawan'), 'Seirawan'); assert.ok(!isKey('Seirawan'));
  try { setLang('it'); assert.equal(tx('BLACK'), 'Nero'); assert.equal(tx('Xiangqi'), 'Xiangqi'); } finally { setLang('en'); }
});

test('games, variants, catalogue and tablebases: every descriptive text is a code (Sente and Gote are names)', () => {
  for (const g of GAMES) {
    assert.ok(isKey(g.blurb), `${g.id}: ${g.blurb}`);
    for (const s of Object.values(g.sides)) assert.ok(isKey(s) || ['Sente', 'Gote'].includes(s), `${g.id}: ${s}`);
    for (const v of g.variants ?? []) assert.ok(isKey(v.blurb), `${g.id}/${v.id}: ${v.blurb}`);
  }
  for (const v of FAIRY) for (const [name] of Object.values(v.pieces)) assert.ok(isKey(name), `${v.id}: ${name}`);
  for (const c of ENGINES) { assert.ok(isKey(c.about), c.id); for (const m of Object.values(c.unsupported ?? {})) assert.ok(isKey(m), c.id); }
  for (const n of NETS) assert.ok(isKey(n.about), n.id);
  for (const s of TB_SETS) assert.ok(isKey(s.name) && isKey(s.about), s.id);
});
