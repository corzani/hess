import test from 'node:test';
import assert from 'node:assert/strict';
import { fake, logOf, until } from '../support/util.ts';
import { launch, move, moves, pickGame, verdict } from './app.ts';

const opt = { timeout: 60_000 };
const card = (p: Awaited<ReturnType<typeof launch>>['p'], id: string) => p.locator(`.picker [data-game="${id}"]`);

test('all\'avvio si sceglie il gioco: scacchi pronti, xiangqi e shogi in arrivo, e nessun motore al lavoro prima', opt, async t => {
  const { p, log } = await launch(t, { engines: [fake('sf', 'Stockfish 19', '--prefer', 'e2e4')], game: false });
  await p.getByText('A che cosa giochi?').waitFor();
  assert.ok(await card(p, 'chess').isEnabled());
  for (const g of ['xiangqi', 'shogi']) {
    assert.ok(await card(p, g).isDisabled(), g);
    assert.match(await card(p, g).innerText(), /In arrivo/);
  }
  assert.equal(await p.locator('.boardrow').count(), 0, 'niente scacchiera prima della scelta');
  // Tasti e FEN incollate non fanno nulla finché non si è scelto.
  await p.keyboard.press('a'); await p.waitForTimeout(500);
  assert.ok(!logOf(log).some(l => l.startsWith('go')), 'nessuna analisi prima della scelta');
  // Il gioco dell'ultima volta ha già il fuoco: basta Invio.
  assert.ok(await card(p, 'chess').evaluate(e => e === document.activeElement));
  await p.keyboard.press('Enter');
  await verdict(p).getByText('e4').first().waitFor();
  assert.ok(logOf(log).some(l => l.startsWith('go')));
});

test('cambiare gioco ferma i motori e, tornando, ritrova la partita', opt, async t => {
  const { p, log } = await launch(t, { engines: [fake('sf', 'Stockfish 19', '--prefer', 'e2e4')] });
  await move(p, 'd2', 'd4'); await p.locator('.moves .cur', { hasText: 'd4' }).waitFor();
  await p.locator('.engine ol > li').first().waitFor();
  const stops = () => logOf(log).filter(l => l === 'stop').length, before = stops();
  await p.getByRole('button', { name: 'Cambia gioco' }).click();
  await p.getByText('A che cosa giochi?').waitFor();
  assert.equal(await p.locator('.boardrow').count(), 0);
  await until(() => stops() > before, 'analisi fermata');
  await pickGame(p, 'chess');
  assert.deepEqual(await moves(p), ['1.d4']);
  await p.locator('.engine ol > li').first().waitFor(); // l'analisi riparte
});

test('riaprendo l\'app si torna alla scelta, e la partita degli scacchi è ancora lì', opt, async t => {
  const one = await launch(t, { engines: [fake('sf')] });
  await move(one.p, 'e2', 'e4'); await one.p.locator('.moves .cur', { hasText: 'e4' }).waitFor();
  await one.p.waitForTimeout(300); await one.close();
  const { p } = await launch(t, { dir: one.dir, game: false });
  await p.getByText('A che cosa giochi?').waitFor();
  assert.equal(await p.evaluate(() => localStorage.getItem('chess-gui-gioco')), 'chess');
  await p.keyboard.press('Enter'); await p.locator('.boardrow').waitFor();
  assert.deepEqual(await moves(p), ['1.e4']);
});
