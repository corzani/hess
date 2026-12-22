import test from 'node:test';
import assert from 'node:assert/strict';
import { fake, logOf } from '../support/util.ts';
import { launch, loadText, moves } from './app.ts';

const opt = { timeout: 180_000 };

test('engine match: two engines play their games on the board, the standings fill in, the game you had comes back', opt, async t => {
  const { p, log } = await launch(t, { engines: [fake('a', 'Stockfish 19'), fake('b', 'Other 1')] });
  await loadText(p, '1. d4 d5 *');
  await p.getByRole('button', { name: 'Play', exact: true }).click();
  await p.locator('dialog[open]').getByRole('button', { name: 'Or let engines play each other…' }).click();
  const d = p.locator('dialog[open]');
  await d.locator('select[aria-label="Player 1"]').selectOption('eng:a:');
  await d.locator('select[aria-label="Player 2"]').selectOption('eng:b:');
  await d.getByRole('group', { name: 'Games' }).getByRole('button', { name: '2', exact: true }).click();
  await d.getByRole('group', { name: 'Time per move' }).getByRole('button', { name: '0.1 s', exact: true }).click();
  await d.getByLabel('Start from book openings').check();
  await d.getByText('2 games, played on the board').waitFor();
  await d.getByRole('button', { name: 'Begin', exact: true }).click();

  // The match is on: no analysis, the board fills with moves, from a book opening.
  await p.getByText('Game 1 of 2').waitFor();
  const panel = p.locator('section.duel');
  assert.match(await panel.innerText(), /Stockfish 19 – Other 1 · \S/, 'White, Black and the opening');
  assert.equal(await p.getByRole('button', { name: 'Analyse' }).count(), 0);
  await p.waitForFunction(() => document.querySelectorAll('.moves .mv').length >= 10);
  await p.getByText('Match over').waitFor({ timeout: 150_000 });

  // Both games in the list and in the standings, with both colours.
  const rows = await panel.locator('table').locator('tbody tr').allInnerTexts();
  assert.equal(rows.length, 2);
  assert.ok(rows.every(r => /\/2/.test(r)), rows.join(' | '));
  const games = await panel.locator('ol.games').locator('li').allInnerTexts();
  assert.equal(games.length, 2);
  assert.match(games[0] ?? '', /Stockfish 19 – Other 1/); assert.match(games[1] ?? '', /Other 1 – Stockfish 19/);
  // The engines were asked with the time chosen, each in its own process.
  assert.ok(logOf(log).filter(l => l === 'go movetime 100').length >= 10);

  // All the games as PGN.
  await p.evaluate(() => { Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (x: string) => { (window as unknown as { copied: string }).copied = x; } } }); });
  await panel.getByRole('button', { name: 'Copy all games' }).click();
  const pgn = await p.evaluate(() => (window as unknown as { copied: string }).copied);
  assert.equal(pgn.match(/\[Event "Engine match"\]/g)?.length, 2);
  assert.match(pgn, /\[Round "2"\]\n\[White "Other 1"\]\n\[Black "Stockfish 19"\]/);
  assert.match(pgn, /\[Opening "[^"]+"\]/);

  // Back to analysis: the game that was on the board.
  await panel.getByRole('button', { name: 'Back to analysis' }).click();
  assert.deepEqual(await moves(p), ['1.d4', 'd5']);
  await p.getByRole('button', { name: 'Pause' }).waitFor();
});

test('engine match: stopping it keeps the games finished; a round robin of three', opt, async t => {
  const { p } = await launch(t, { engines: [fake('a', 'Stockfish 19'), fake('b', 'Other 1'), fake('c', 'Third 2')] });
  await p.getByRole('button', { name: 'Play', exact: true }).click();
  await p.locator('dialog[open]').getByRole('button', { name: 'Or let engines play each other…' }).click();
  const d = p.locator('dialog[open]');
  await d.getByRole('button', { name: 'Add a player (round robin)' }).click();
  await d.locator('select[aria-label="Player 3"]').waitFor();
  await d.getByRole('group', { name: 'Games' }).getByRole('button', { name: '2', exact: true }).click();
  await d.getByText('6 games, played on the board').waitFor();
  await d.getByRole('button', { name: 'Begin', exact: true }).click();
  await p.getByText('Game 1 of 6').waitFor();
  const panel = p.locator('section.duel');
  assert.equal(await panel.locator('table').locator('tbody tr').count(), 3);
  assert.equal(await panel.locator('th', { hasText: 'Elo' }).count(), 0, 'Elo only between two');
  await p.getByText('Game 2 of 6').waitFor({ timeout: 120_000 });
  await panel.getByRole('button', { name: 'Stop the match' }).click();
  await p.getByText('Match stopped').waitFor();
  assert.equal(await panel.locator('ol.games').locator('li').count(), 1);
  const n = (await moves(p)).length;
  await p.waitForTimeout(1500);
  assert.equal((await moves(p)).length, n, 'no more moves after stopping');
});
