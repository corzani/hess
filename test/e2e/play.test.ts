import test from 'node:test';
import assert from 'node:assert/strict';
import { fake, maias, tmp } from '../support/util.ts';
import { launch, loadText, move, moves, verdict, type Page } from './app.ts';

const opt = { timeout: 90_000 };
const status = (p: Page) => p.locator('.match .lead').innerText();
async function start(p: Page, who: string, side: 'Bianco' | 'Nero', here = false) {
  await p.getByRole('button', { name: 'Gioca', exact: true }).click();
  const d = p.locator('dialog[open]');
  await d.getByLabel('Avversario').selectOption(who);
  await d.getByRole('button', { name: side, exact: true }).click();
  if (here) await d.getByRole('button', { name: 'Questa posizione' }).click();
  await d.getByRole('button', { name: 'Inizia', exact: true }).click();
}

test('partita contro Stockfish limitato: niente aiuti, risposta, annulla, abbandona, rivincita, riapertura', opt, async t => {
  const one = await launch(t, { engines: [fake('sf', 'Stockfish 19')] });
  const p = one.p;
  await p.locator('.engine').first().waitFor();
  await start(p, 'eng:sf:1800', 'Bianco');
  await p.locator('.setup', { hasText: 'Partita contro Stockfish 19 (Elo 1800)' }).waitFor();
  await p.locator('.match', { hasText: 'Tocca a te' }).waitFor();
  for (const sel of ['.engine', '.extra', '.boardrow .bar', '.arrows polygon']) assert.equal(await p.locator(sel).count(), 0, `${sel} nascosto`);
  assert.equal(await p.getByRole('button', { name: 'Minaccia' }).count(), 0);
  await p.keyboard.press('m'); await p.keyboard.press('v'); assert.equal(await p.locator('.hint').count(), 0, 'scorciatoie spente');

  await move(p, 'e2', 'e4');
  await p.waitForFunction(() => document.querySelectorAll('.moves .mv').length === 2);
  await p.locator('.match', { hasText: 'Tocca a te' }).waitFor();
  assert.equal((await moves(p))[0], '1.e4');
  await move(p, 'e1', 'e3'); assert.equal((await moves(p)).length, 2, 'una mossa illegale non passa');

  await p.getByRole('button', { name: 'Annulla mossa' }).click();
  assert.deepEqual(await moves(p), []); assert.equal(await status(p), 'Tocca a te');
  assert.ok(await p.getByRole('button', { name: 'Annulla mossa' }).isDisabled());

  await move(p, 'd2', 'd4'); await p.waitForFunction(() => document.querySelectorAll('.moves .mv').length === 2);
  await p.getByRole('button', { name: 'Abbandona' }).click();
  await p.getByRole('button', { name: 'Sicuro? Abbandona' }).click();
  assert.equal(await status(p), 'Hai perso'); await p.locator('.match', { hasText: 'Hai abbandonato.' }).waitFor();
  await p.locator('.names', { hasText: 'Tu – Stockfish 19 (Elo 1800) 0-1' }).waitFor();

  await p.getByRole('button', { name: 'Rivincita' }).click();
  await p.locator('.orientation-black').waitFor();
  await p.waitForFunction(() => document.querySelectorAll('.moves .mv').length === 1); // ora apre il computer
  await p.locator('.match', { hasText: 'Tocca a te' }).waitFor();
  await p.locator('.match', { hasText: 'hai il Nero' }).waitFor();

  // Si guarda indietro: la scacchiera non si muove, poi si torna alla partita.
  await p.keyboard.press('ArrowLeft'); await p.locator('.match', { hasText: 'Stai guardando una mossa precedente' }).waitFor();
  await p.getByRole('button', { name: 'Torna alla partita' }).click(); await p.locator('.match', { hasText: 'Tocca a te' }).waitFor();

  // Chiusa e riaperta, la partita continua.
  await p.waitForTimeout(300); await one.close();
  const { p: q } = await launch(t, { dir: one.dir });
  await q.locator('.match', { hasText: 'Tocca a te' }).waitFor();
  assert.equal((await moves(q)).length, 1);
  await q.getByRole('button', { name: "Torna all'analisi" }).click();
  await q.locator('.engine').first().waitFor(); await q.locator('.extra').waitFor();
});

test('contro Maia da una posizione: matto, vittoria e analisi della partita', opt, async t => {
  const d = tmp();
  const { p } = await launch(t, { engines: [fake('sf', 'Stockfish 19'), ...maias(d, [1100, 1500])] });
  await loadText(p, '6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1');
  await start(p, 'maia:1500', 'Bianco', true);
  await p.locator('.match', { hasText: 'Contro Maia 1500' }).waitFor();
  await move(p, 'a1', 'a8');
  assert.equal(await status(p), 'Hai vinto!'); await p.locator('.match', { hasText: 'Scacco matto.' }).waitFor();
  await p.getByRole('button', { name: 'Analizza la partita' }).click();
  await p.locator('.tabs [aria-pressed=true]', { hasText: 'Partita' }).waitFor();
  await p.locator('.extra', { hasText: 'Rianalizza' }).waitFor({ timeout: 20_000 });
  await verdict(p).getByText('Scacco matto').waitFor();
});

test('senza motori il dialogo lo dice; incollare una FEN durante la partita non la butta via', opt, async t => {
  const none = await launch(t, { engines: [] });
  await none.p.locator('dialog[open]').first().waitFor().catch(() => {});
  await none.p.keyboard.press('Escape');
  await none.p.getByRole('button', { name: 'Gioca', exact: true }).click();
  await none.p.locator('dialog[open]', { hasText: 'Serve almeno un motore' }).waitFor();
  await none.close();

  const { p } = await launch(t, { engines: [fake('sf', 'Stockfish 19')] });
  await start(p, 'eng:sf:', 'Bianco');
  await move(p, 'e2', 'e4'); await p.waitForFunction(() => document.querySelectorAll('.moves .mv').length === 2);
  await p.evaluate(() => { const d = new DataTransfer(); d.setData('text', '1. g3 *'); document.querySelector('main')!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); });
  await p.waitForTimeout(200);
  assert.equal((await moves(p))[0], '1.e4');
});
