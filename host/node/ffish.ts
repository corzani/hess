import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import Module from 'ffish-es6';
import { ffishReady, setFfish } from '../../shared/games/ffish.ts';

let loading: Promise<void> | null = null;
/** In Node il file .wasm si legge dal disco. */
export const loadFfish = () => (loading ??= ffishReady() ? Promise.resolve() : Module({
  wasmBinary: readFileSync(createRequire(import.meta.url).resolve('ffish-es6/ffish.wasm')), printErr: () => {},
} as never).then(setFfish));
