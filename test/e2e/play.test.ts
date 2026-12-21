import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fake, logOf, maias, tmp } from '../support/util.ts';
import { launch, loadText, move, moves, verdict, type Page } from './app.ts';

const opt = { timeout: 90_000 };
const status = (p: Page) => p.locator('.match .lead').innerText();
/** The seconds a clock shows. */
async function clockOf(p: Page, who: string) {
  const [m, s] = (await p.getByRole('timer', { name: `Clock of ${who}` }).locator('.time').innerText()).split(':').map(Number);
  return (m ?? 0) * 60 + (s ?? 0);
}
async function start(p: Page, who: string, side: 'White' | 'Black', here = false) {
  await p.getByRole('button', { name: 'Play', exact: true }).click();
  const d = p.locator('dialog[open]');
  await d.getByLabel('Opponent').selectOption(who);
  await d.getByRole('button', { name: side, exact: true }).click();
  if (here) await d.getByRole('button', { name: 'This position' }).click();
  await d.getByRole('button', { name: 'Begin', exact: true }).click();
}

test('game against limited Stockfish: no help, reply, take back, resign, rematch, reopening', opt, async t => {
  const one = await launch(t, { engines: [fake('sf', 'Stockfish 19')] });
  const p = one.p;
  await p.locator('.engine').first().waitFor();
  await start(p, 'eng:sf:1800', 'White');
  await p.locator('.setup', { hasText: 'Game against Stockfish 19 (Elo 1800)' }).waitFor();
  await p.locator('.match', { hasText: 'Your move' }).waitFor();
  for (const sel of ['.engine', '.extra', '.boardrow .bar', '.arrows polygon']) assert.equal(await p.locator(sel).count(), 0, `${sel} hidden`);
  assert.equal(await p.getByRole('button', { name: 'Threat' }).count(), 0);
  for (const name of ['Import', 'New', 'Play']) assert.equal(await p.getByRole('button', { name, exact: true }).count(), 0, `${name} hidden`);
  await p.keyboard.press('m'); await p.keyboard.press('v'); assert.equal(await p.locator('.hint').count(), 0, 'shortcuts off');

  await move(p, 'e2', 'e4');
  // While the computer thinks, its pieces cannot be touched.
  await p.locator('.match', { hasText: 'is thinking' }).waitFor(); await move(p, 'd7', 'd5');
  await p.waitForFunction(() => document.querySelectorAll('.moves .mv').length === 2);
  await p.locator('.match', { hasText: 'Your move' }).waitFor();
  assert.equal((await moves(p))[0], '1.e4'); assert.notEqual((await moves(p))[1], 'd5', 'the black move is the computer\'s');
  await move(p, 'e1', 'e3'); assert.equal((await moves(p)).length, 2, 'an illegal move does not go through');

  await p.getByRole('button', { name: 'Take back' }).click();
  assert.deepEqual(await moves(p), []); assert.equal(await status(p), 'Your move');
  assert.ok(await p.getByRole('button', { name: 'Take back' }).isDisabled());

  await move(p, 'd2', 'd4'); await p.waitForFunction(() => document.querySelectorAll('.moves .mv').length === 2);
  await p.getByRole('button', { name: 'Resign' }).click();
  await p.getByRole('button', { name: 'Sure? Resign' }).click();
  assert.equal(await status(p), 'You lost'); await p.locator('.match', { hasText: 'You resigned.' }).waitFor();
  await p.locator('.names', { hasText: 'You – Stockfish 19 (Elo 1800) 0-1' }).waitFor();

  await p.getByRole('button', { name: 'Rematch' }).click();
  await p.locator('.orientation-black').waitFor();
  await p.waitForFunction(() => document.querySelectorAll('.moves .mv').length === 1); // now the computer opens
  await p.locator('.match', { hasText: 'Your move' }).waitFor();
  await p.locator('.match', { hasText: 'you play Black' }).waitFor();

  // Looking back: the board does not move, then back to the game.
  await p.keyboard.press('ArrowLeft'); await p.locator('.match', { hasText: 'You are looking at an earlier move' }).waitFor();
  await move(p, 'e2', 'e4'); await p.waitForTimeout(300);
  assert.equal((await moves(p)).length, 1, 'looking back the board does not move');
  await p.getByRole('button', { name: 'Back to the game' }).click(); await p.locator('.match', { hasText: 'Your move' }).waitFor();

  // Closed and reopened, the game goes on.
  await p.waitForTimeout(300); await one.close();
  const { p: q } = await launch(t, { dir: one.dir });
  await q.locator('.match', { hasText: 'Your move' }).waitFor();
  assert.equal((await moves(q)).length, 1);
  await q.getByRole('button', { name: "Back to analysis" }).click();
  await q.locator('.engine').first().waitFor(); await q.locator('.extra').waitFor();
});

test('against Maia from a position: mate, win and game analysis', opt, async t => {
  const d = tmp();
  const { p } = await launch(t, { engines: [fake('sf', 'Stockfish 19'), ...maias(d, [1100, 1500])] });
  await loadText(p, '6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1');
  await start(p, 'maia:1500', 'White', true);
  await p.locator('.match', { hasText: 'Against Maia 1500' }).waitFor();
  await move(p, 'a1', 'a8');
  assert.equal(await status(p), 'You won!'); await p.locator('.match', { hasText: 'Checkmate.' }).waitFor();
  await p.getByRole('button', { name: 'Analyse the game' }).click();
  await p.locator('.tabs [aria-pressed=true]', { hasText: 'Game' }).waitFor();
  await p.locator('.extra', { hasText: 'Analyse again' }).waitFor({ timeout: 20_000 });
  await verdict(p).getByText('Checkmate').waitFor();
});

test('rematch from the same position, «New game», random colour', opt, async t => {
  // A position with no mate in reach: Maia cannot end the game on its own.
  const d = tmp(), fen = '4k3/pppp4/8/8/8/8/PPPP4/4K3 w - - 0 1';
  const { p } = await launch(t, { engines: [fake('sf', 'Stockfish 19'), ...maias(d, [1500])] });
  await loadText(p, fen);
  await start(p, 'maia:1500', 'White', true);
  await p.getByRole('button', { name: 'Resign' }).click(); await p.getByRole('button', { name: 'Sure? Resign' }).click();
  assert.equal(await status(p), 'You lost');
  await p.getByRole('button', { name: 'Rematch' }).click();
  // Now White is Maia: it moves first, from the same position.
  await p.waitForFunction(() => document.querySelectorAll('.moves .mv').length === 1);
  const saved = await p.evaluate(() => JSON.parse(localStorage.getItem('chess-gui')!) as { pgn: string; match: { start: string; side: string } });
  assert.equal(saved.match.start, fen); assert.equal(saved.match.side, 'black'); assert.match(saved.pgn, /\[FEN "4k3\/pppp4/);
  await p.getByRole('button', { name: 'Resign' }).click(); await p.getByRole('button', { name: 'Sure? Resign' }).click();
  await p.getByRole('button', { name: 'New game' }).click();
  const dlg = p.locator('dialog[open]', { hasText: 'Play against the computer' });
  await dlg.waitFor();
  await dlg.getByRole('button', { name: 'Random' }).click(); await dlg.getByRole('button', { name: 'Begin', exact: true }).click();
  await p.locator('.match', { hasText: /you play (White|Black)/ }).waitFor();
  assert.deepEqual(await moves(p).then(m => m.length <= 1), true, 'new game from the starting position');
});

test('if the computer does not answer: message and «Try again»', opt, async t => {
  const { p, log } = await launch(t, { engines: [fake('sf', 'Stockfish 19', '--crash-on', '4P3')] });
  await start(p, 'eng:sf:1600', 'White');
  await move(p, 'e2', 'e4');
  await p.locator('main [role=alert]', { hasText: 'The computer does not answer' }).waitFor({ timeout: 15000 });
  const pids = logOf(log).filter(l => l.startsWith('pid')).length;
  await p.getByRole('button', { name: 'Try again' }).click();
  await p.waitForFunction(() => !document.querySelector('main [role=alert]'));
  await p.locator('main [role=alert]', { hasText: 'The computer does not answer' }).waitFor({ timeout: 15000 });
  assert.ok(logOf(log).filter(l => l.startsWith('pid')).length > pids, 'it asked a restarted engine for the move');
  assert.equal((await moves(p)).length, 1);
});

test('without Maia the dialog offers to install it; dropping a file during a game does nothing', opt, async t => {
  const { p } = await launch(t, { engines: [fake('sf', 'Stockfish 19')] });
  await p.getByRole('button', { name: 'Play', exact: true }).click();
  const dlg = p.locator('dialog[open]', { hasText: 'Play against the computer' });
  assert.equal(await dlg.locator('optgroup[label^="Like a person"]').count(), 0);
  await dlg.getByRole('button', { name: 'Install the Maia nets' }).click();
  await p.locator('dialog[open]', { hasText: 'Maia' }).waitFor();
  await p.keyboard.press('Escape'); await p.waitForFunction(() => !document.querySelector('dialog[open]'));
  await start(p, 'eng:sf:', 'White');
  await move(p, 'd2', 'd4'); await p.waitForFunction(() => document.querySelectorAll('.moves .mv').length === 2);
  await p.evaluate(() => { const d = new DataTransfer(); d.items.add(new File(['1. g3 *'], 'p.pgn')); document.querySelector('main')!.dispatchEvent(new DragEvent('drop', { dataTransfer: d, bubbles: true, cancelable: true })); });
  await p.waitForTimeout(300);
  assert.equal((await moves(p))[0], '1.d4');
});

test('without engines the dialog says so; pasting a FEN during a game does not throw it away', opt, async t => {
  const none = await launch(t, { engines: [] });
  await none.p.locator('dialog[open]').first().waitFor().catch(() => {});
  await none.p.keyboard.press('Escape');
  await none.p.getByRole('button', { name: 'Play', exact: true }).click();
  await none.p.locator('dialog[open]', { hasText: 'You need at least one engine' }).waitFor();
  await none.close();

  const { p } = await launch(t, { engines: [fake('sf', 'Stockfish 19')] });
  await start(p, 'eng:sf:', 'White');
  await move(p, 'e2', 'e4'); await p.waitForFunction(() => document.querySelectorAll('.moves .mv').length === 2);
  await p.evaluate(() => { const d = new DataTransfer(); d.setData('text', '1. g3 *'); document.querySelector('main')!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); });
  await p.waitForTimeout(200);
  assert.equal((await moves(p))[0], '1.e4');
});

test('Fischer Random against the computer: it starts from a new random position, and the rematch starts from the same one', opt, async t => {
  const { p } = await launch(t, { engines: [fake('sf', 'Stockfish 19')], variant: '960' });
  await p.locator('.engine').first().waitFor();
  await p.getByRole('button', { name: 'Play', exact: true }).click();
  const d = p.locator('dialog[open]');
  await d.getByLabel('Opponent').selectOption('eng:sf:');
  await d.getByRole('button', { name: 'Black', exact: true }).click();
  assert.equal(await d.getByRole('button', { name: 'A new random one' }).getAttribute('aria-pressed'), 'true');
  await d.getByRole('button', { name: 'Begin', exact: true }).click();
  await p.locator('.match', { hasText: 'Your move' }).waitFor();
  assert.equal((await moves(p)).length, 1, 'the computer played White');
  const name = await p.locator('.names', { hasText: 'Fischer Random no.' }).innerText();
  await p.getByRole('button', { name: 'Resign' }).click(); await p.getByRole('button', { name: 'Sure? Resign' }).click();
  await p.getByRole('button', { name: 'Rematch' }).click();
  await p.locator('.match', { hasText: 'Your move' }).waitFor();
  assert.equal(await p.locator('.names', { hasText: 'Fischer Random no.' }).innerText(), name);
});

test('game with the clock: both clocks run, a move gains the increment, the engine gets the times, the PGN carries them, reopening keeps them, out of time loses', opt, async t => {
  const one = await launch(t, { engines: [fake('sf', 'Stockfish 19')] });
  const p = one.p, secs = (who: string, page = p) => clockOf(page, who);
  await p.locator('.engine').first().waitFor();
  await p.getByRole('button', { name: 'Play', exact: true }).click();
  const d = p.locator('dialog[open]');
  await d.getByLabel('Opponent').selectOption('eng:sf:1800');
  assert.equal(await d.getByRole('button', { name: 'No clock' }).getAttribute('aria-pressed'), 'true', 'no clock unless chosen');
  await d.getByRole('button', { name: '3+2', exact: true }).click();
  await d.getByText('Out of time loses').waitFor();
  await d.getByRole('button', { name: 'White', exact: true }).click();
  await d.getByRole('button', { name: 'Begin', exact: true }).click();
  await p.locator('.match', { hasText: 'Your move' }).waitFor();
  assert.equal(await secs('Stockfish 19 (Elo 1800)'), 180);
  await p.waitForFunction(() => document.querySelector('[role=timer][aria-label="Clock of You"] .time')?.textContent === '2:58');
  assert.equal(await secs('Stockfish 19 (Elo 1800)'), 180, 'only the side to move loses time');
  assert.ok(await p.locator('[role=timer].on', { hasText: 'You' }).count(), 'yours is lit');

  await move(p, 'e2', 'e4');
  await p.waitForFunction(() => document.querySelectorAll('.moves .mv').length === 2);
  await p.locator('.match', { hasText: 'Your move' }).waitFor();
  const mine = await secs('You');
  assert.ok(mine >= 179 && mine <= 181, `about 3 minutes less what was spent, plus 2 seconds: ${mine}`);
  // Black's clock starts with the question: by then a few ms may have gone (179 995 instead of 180 000).
  const go = logOf(one.log).find(l => l.startsWith('go wtime')) ?? '', [, w, b] = /^go wtime (\d+) btime (\d+) winc 2000 binc 2000$/.exec(go) ?? [];
  assert.ok(Number(w) > 170_000 && Number(w) <= 182_000 && Number(b) > 179_000 && Number(b) <= 180_000, `the engine got the clocks: ${go}`);

  // Copy PGN: the time control and the clock after each move.
  await p.evaluate(() => { Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (x: string) => { (window as unknown as { copied: string }).copied = x; } } }); });
  await p.getByRole('button', { name: 'Copy PGN' }).click();
  const pgn = await p.evaluate(() => (window as unknown as { copied: string }).copied);
  assert.match(pgn, /\[TimeControl "180\+2"\]/);
  assert.match(pgn, /1\. e4 \{ \[%clk 0:0[23]:\d\d\] \} \S+ \{ \[%clk 0:0[23]:\d\d\] \}/);

  // Closed and reopened: the clocks are as they were. Then, saved with only a second and a half left: the flag falls.
  await p.waitForTimeout(2500); await one.quit();
  const file = join(one.dir, 'page.json'), page = JSON.parse(readFileSync(file, 'utf8'));
  const saved = JSON.parse(page['chess-gui']);
  assert.ok(saved.clock.spent >= 2000, `the time spent on the move is saved: ${saved.clock.spent}`);
  const two = await launch(t, { dir: one.dir });
  const left = await secs('You', two.p);
  assert.ok(left >= mine - 6 && left <= mine - 2, `reopened with the time it had (${mine} less what was spent): ${left}`);
  await two.quit();
  const mineLeft = saved.clock.moves[0].left;
  page['chess-gui'] = JSON.stringify({ ...saved, clock: { ...saved.clock, spent: mineLeft - 1500 } });
  writeFileSync(file, JSON.stringify(page));
  const { p: q } = await launch(t, { dir: one.dir });
  await q.locator('.match', { hasText: 'You lost' }).waitFor({ timeout: 10_000 });
  await q.locator('.match', { hasText: 'White ran out of time.' }).waitFor();
  assert.equal(await q.getByRole('timer', { name: 'Clock of You' }).locator('.time').innerText(), '0:00.0');
  await q.locator('.names', { hasText: '0-1' }).waitFor();
});
