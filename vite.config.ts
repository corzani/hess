import { svelte } from '@sveltejs/vite-plugin-svelte';
import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import { removeEval } from './scripts/ffish-noeval.ts';

/**
 * Due versioni dallo stesso codice.
 *   vite build                 → dist/app, l'app Tauri: file e processi li chiede a Rust (host/tauri)
 *   vite build --mode browser  → dist/web, la pagina per `npm start`: parla col server Node via WebSocket
 * `core/` importa file e processi da `#host/…`. In Node lo risolve package.json (host/node); qui sotto, per l'app, host/tauri.
 */
const tauri = resolve(import.meta.dirname, 'host/tauri');
const app: Plugin = {
  name: 'host-tauri', enforce: 'pre',
  resolveId(id, from) {
    if (id.startsWith('#host/')) return resolve(tauri, id.slice(6));
    if (id === 'node:path' || id === 'node:events') return resolve(tauri, id.slice(5) + '.ts');
    if (id.startsWith('node:')) throw new Error(`${id} non esiste nell'app (usato da ${from})`);
  },
  transformIndexHtml: { order: 'pre', handler: html => html.replace('/src/main.ts', '/host/tauri/main.ts') },
};
/** ffish.js senza eval: la pagina non lo permette (vedi scripts/ffish-noeval.ts). */
const noEval: Plugin = {
  name: 'ffish-noeval',
  transform(code, id) { return id.replaceAll('\\', '/').endsWith('/ffish-es6/ffish.js') ? removeEval(code) : undefined; },
};
export default defineConfig(({ mode }) => mode === 'browser'
  ? { plugins: [noEval, svelte()], build: { outDir: 'dist/web', emptyOutDir: true } }
  : { plugins: [app, noEval, svelte()], build: { outDir: 'dist/app', emptyOutDir: true, target: 'safari16.4' } });
