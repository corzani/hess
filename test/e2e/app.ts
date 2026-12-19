import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { ENGINES, type Release } from '../../core/catalog.ts';
import type { Entry } from '../../core/registry.ts';
import { gameDef, type GameId } from '../../shared/games/index.ts';
import { tmp } from '../support/util.ts';
import { launchTauri, type App, type Page } from './tauri.ts';

export type { Page } from './tauri.ts';

/** Il programma da provare: quello costruito da scripts/costruisci.sh, o un altro indicato con CHESS_APP. */
const bin = process.env.CHESS_APP ?? fileURLToPath(new URL('../../pronto/chess-gui', import.meta.url));

/** Profilo usa e getta, finestra invisibile, nessun accesso alla rete esterna. */
/** `game: false` lascia aperta la finestra di scelta del gioco; altrimenti si sceglie quel gioco (di solito gli scacchi). */
export async function launch(t: TestContext, o: { engines?: Omit<Entry, 'slot'>[]; dir?: string; releases?: Record<string, Release[]>; game?: string | false; variant?: string; /** altri file nella cartella dati */ files?: Record<string, string> } = {}): Promise<App> {
  const dir = o.dir ?? tmp(), log = join(dir, 'motore.log');
  if (!o.dir) {
    writeFileSync(join(dir, 'motori.json'), JSON.stringify({ threads: 2, hash: 64, engines: (o.engines ?? []).map((e, i) => ({ ...e, args: e.args && [...e.args, '--log', log], slot: i + 1 })) }));
    // Elenco versioni già "fresco": l'app non ha motivo di chiamare GitHub.
    writeFileSync(join(dir, 'versioni.json'), JSON.stringify(ENGINES.map(c => [c.repo, { at: Date.now(), list: o.releases?.[c.id] ?? [] }])));
  }
  for (const [name, text] of Object.entries(o.files ?? {})) writeFileSync(join(dir, name), text);
  if (!existsSync(bin)) throw new Error(`manca ${bin}: prima npm run dist`);
  const app = await launchTauri(t, bin, dir, log);
  if (o.game !== false) await pickGame(app.p, o.game ?? 'chess', o.variant);
  return app;
}

/** Sceglie il gioco e, se ne ha, la variante (di solito la prima, quella normale). */
export async function pickGame(p: Page, id: string, variant?: string) {
  await p.locator(`.picker [data-game="${id}"]`).click();
  const list = gameDef(id as GameId).variants;
  if (list) await p.locator(`.picker [data-variant="${variant ?? list[0].id}"]`).click();
  await p.locator('.boardrow').waitFor();
}
export const tab = (p: Page, name: string) => p.locator('.tabs button', { hasText: name }).click();
export const verdict = (p: Page) => p.locator('.verdict');
export const loadText = async (p: Page, text: string) => {
  if (!await p.locator('.import textarea').isVisible()) await p.getByRole('button', { name: 'Importa' }).click();
  await p.locator('.import textarea').fill(text); await p.getByRole('button', { name: 'Carica', exact: true }).click();
};
/** Centro di una casella, col bianco in basso. */
export async function square(p: Page, sq: string, files = 8, ranks = 8) {
  const b = (await p.locator('cg-board').boundingBox())!, w = b.width / files, h = b.height / ranks;
  return [b.x + (sq.charCodeAt(0) - 97 + .5) * w, b.y + (ranks - Number(sq.slice(1)) + .5) * h] as const;
}
export async function move(p: Page, from: string, to: string) { await p.mouse.click(...await square(p, from)); await p.mouse.click(...await square(p, to)); }
export const moves = async (p: Page) => (await p.locator('.moves .mv').allInnerTexts()).map(x => x.replace(/\s+/g, ''));
