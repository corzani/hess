import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { removeEval } from '../scripts/ffish-noeval.ts';
import { tmp } from './support/util.ts';

const lib = createRequire(import.meta.url).resolve('ffish-es6/ffish.js');
/** Usa ffish in un Node che, come la pagina dell'app, vieta eval e new Function. */
function tryWithoutEval(code: string): string {
  const dir = tmp();
  writeFileSync(join(dir, 'ffish.mjs'), code); copyFileSync(lib.replace(/\.js$/, '.wasm'), join(dir, 'ffish.wasm'));
  writeFileSync(join(dir, 'prova.mjs'), `
    import Module from './ffish.mjs';
    import { readFileSync } from 'node:fs';
    const f = await Module({ wasmBinary: readFileSync(new URL('./ffish.wasm', import.meta.url)), printErr: () => {} });
    const b = new f.Board('xiangqi');
    const out = [b.legalMoves().split(' ').length, b.sanMove('h3e3'), b.push('h3e3'), b.fen(), b.isCheck(), f.validateFen(b.fen(), 'xiangqi')];
    b.delete();
    try { new f.Board('xiangqi', 'xx').delete(); } catch (e) { out.push('errore'); }
    console.log(JSON.stringify(out));`);
  return execFileSync(process.execPath, ['--disallow-code-generation-from-strings', join(dir, 'prova.mjs')], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

test('ffish senza eval: funziona dove eval è vietato, e l\'originale no', () => {
  const orig = readFileSync(lib, 'utf8');
  assert.throws(() => tryWithoutEval(orig), /Code generation from strings disallowed|EvalError/, 'l\'originale usa eval');
  const out = JSON.parse(tryWithoutEval(removeEval(orig)));
  assert.deepEqual(out.slice(0, 6), [44, 'Che3', true, 'rnbakabnr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/1C2C4/9/RNBAKABNR b - - 1 1', false, 1]);
});

test('ffish senza eval: se ffish cambia e il pezzo non c\'è più, la build si ferma', () => {
  assert.throws(() => removeEval('var x = 1;'), /non trovo il pezzo/);
});
