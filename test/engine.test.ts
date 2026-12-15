import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { AnalysisEngine } from '../core/engine.ts';
const bin = new URL('../engines/reckless-0.9', import.meta.url).pathname;
test('cambi di posizione a raffica: conta solo l\'ultima (Reckless)', { skip: !existsSync(bin), timeout: 8000 }, async () => {
  const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  await new Promise<void>((resolve, reject) => {
    const en = new AnalysisEngine(bin, [], {}, {
      snap: (job, s) => { if (job === 12 && s.lines.length) { en.dispose(); resolve(); } },
      status: (_, st, d) => { if (st === 'crashed') reject(new Error(d)); },
    });
    let id = 0;
    const t = setInterval(() => {
      en.analyse({ id: ++id, fen: START, moves: id % 2 ? ['e2e4'] : [], black: id % 2 === 1, multipv: 2, movetime: 20000, threads: 2, hash: 16 });
      if (id === 12) clearInterval(t);
    }, 40);
  });
  assert.ok(true);
});
