import Module from 'ffish-es6';
import wasm from 'ffish-es6/ffish.wasm?url';
import { ffishReady, setFfish } from '../../shared/games/ffish.ts';

let loading: Promise<void> | null = null;
/** In the page the .wasm file comes with the rest of the app. */
export const loadFfish = () => (loading ??= ffishReady() ? Promise.resolve() : Module({ locateFile: () => wasm, printErr: () => {} }).then(setFfish));
