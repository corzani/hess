import { svelte } from '@sveltejs/vite-plugin-svelte';
import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import { removeEval } from './scripts/ffish-noeval.ts';

/**
 * Two builds from the same code.
 *   vite build                 → dist/app, the Tauri app: it asks Rust for files and processes (host/tauri)
 *   vite build --mode browser  → dist/web, the page for `npm start`: it talks to the Node server over WebSocket
 * `core/` imports files and processes from `#host/…`. In Node package.json resolves it (host/node); below, for the app, host/tauri.
 */
const tauri = resolve(import.meta.dirname, 'host/tauri');
const app: Plugin = {
  name: 'host-tauri', enforce: 'pre',
  resolveId(id, from) {
    if (id.startsWith('#host/')) return resolve(tauri, id.slice(6));
    if (id === 'node:path' || id === 'node:events') return resolve(tauri, id.slice(5) + '.ts');
    if (id.startsWith('node:')) throw new Error(`${id} does not exist in the app (used by ${from})`);
  },
  transformIndexHtml: { order: 'pre', handler: html => html.replace('/src/main.ts', '/host/tauri/main.ts') },
};
/** ffish.js without eval: the page does not allow it (see scripts/ffish-noeval.ts). */
const noEval: Plugin = {
  name: 'ffish-noeval',
  transform(code, id) { return id.replaceAll('\\', '/').endsWith('/ffish-es6/ffish.js') ? removeEval(code) : undefined; },
};
export default defineConfig(({ mode }) => mode === 'browser'
  ? { plugins: [noEval, svelte()], build: { outDir: 'dist/web', emptyOutDir: true } }
  : { plugins: [app, noEval, svelte()], build: { outDir: 'dist/app', emptyOutDir: true, target: 'safari16.4' } });
