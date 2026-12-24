import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { ENGINES, type Release } from '../../core/catalog.ts';
import type { Entry, NewEntry } from '../../core/registry.ts';
import { gameDef, type GameId } from '../../shared/games/index.ts';
import { tmp } from '../support/util.ts';
import { launchTauri, type App, type Page } from './tauri.ts';

export type { Page } from './tauri.ts';

/** The program under test: the one built by scripts/build.sh, or another one given with CHESS_APP. */
const bin = process.env.CHESS_APP ?? fileURLToPath(new URL('../../release/hess', import.meta.url));

/** Throwaway profile, invisible window, no access to the outside network. */
/** `game: false` leaves the game picker open; otherwise that game is chosen (usually chess). */
export async function launch(t: TestContext, o: { engines?: NewEntry[]; dir?: string; releases?: Record<string, Release[]>; game?: string | false; variant?: string; /** other files in the data folder */ files?: Record<string, string> } = {}): Promise<App> {
  const dir = o.dir ?? tmp(), log = join(dir, 'engine.log');
  if (!o.dir) {
    writeFileSync(join(dir, 'engines.json'), JSON.stringify({ threads: 2, hash: 64, engines: (o.engines ?? []).map((e, i) => ({ ...e, args: e.args && [...e.args, '--log', log], slot: i + 1 })) }));
    // A version list that is already "fresh": the app has no reason to call GitHub.
    writeFileSync(join(dir, 'releases.json'), JSON.stringify(ENGINES.map(c => [c.repo, { at: Date.now(), list: o.releases?.[c.id] ?? (c.same ? o.releases?.[c.same] : undefined) ?? [] }])));
    // (the entries sharing a file share the repository too: they take the list given for the main one)
  }
  for (const [name, text] of Object.entries(o.files ?? {})) writeFileSync(join(dir, name), text);
  if (!existsSync(bin)) throw new Error(`${bin} missing: run npm run dist first`);
  const app = await launchTauri(t, bin, dir, log);
  if (o.game !== false) await pickGame(app.p, o.game ?? 'chess', o.variant);
  return app;
}

/** Chooses the game and, if it has any, the variant (usually the first, the normal one). */
export async function pickGame(p: Page, id: string, variant?: string) {
  await p.locator(`.picker [data-game="${id}"]`).click();
  const list = gameDef(id as GameId).variants;
  if (list) await p.locator(`.picker [data-variant="${variant ?? list[0].id}"]`).click();
  await p.locator('.boardrow').waitFor();
}
export const tab = (p: Page, name: string) => p.locator('.tabs button', { hasText: name }).click();
export const verdict = (p: Page) => p.locator('.verdict');
export const loadText = async (p: Page, text: string) => {
  if (!await p.locator('.import textarea').isVisible()) await p.getByRole('button', { name: 'Import' }).click();
  await p.locator('.import textarea').fill(text); await p.getByRole('button', { name: 'Load', exact: true }).click();
};
/** Centre of a square, with White at the bottom. */
export async function square(p: Page, sq: string, files = 8, ranks = 8) {
  const b = (await p.locator('cg-board').boundingBox())!, w = b.width / files, h = b.height / ranks;
  return [b.x + (sq.charCodeAt(0) - 97 + .5) * w, b.y + (ranks - Number(sq.slice(1)) + .5) * h] as const;
}
export async function move(p: Page, from: string, to: string) { await p.mouse.click(...await square(p, from)); await p.mouse.click(...await square(p, to)); }
export const moves = async (p: Page) => (await p.locator('.moves .mv').allInnerTexts()).map(x => x.replace(/\s+/g, ''));
