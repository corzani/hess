import test from 'node:test';
import assert from 'node:assert/strict';
import { fake, logOf, xfake } from '../support/util.ts';
import { XIANGQI_START } from '../../shared/games/xiangqi.ts';
import { chess } from '../../shared/games/chess.ts';
import { launch, loadText, move, tab, verdict, type Page } from './app.ts';

const opt = { timeout: 120_000 };
const panel = (p: Page) => p.locator('.practice');
const saved = (p: Page) => p.evaluate(() => JSON.parse(localStorage.getItem('chess-gui-exercises') ?? '[]') as { best: string; box: number; due: number; played: string }[]);

test('exercises from your own mistakes: made after the review, practised, checked by the engine, scheduled again', opt, async t => {
  const { p } = await launch(t, { engines: [fake('sf')] });
  await loadText(p, '[White "You"]\n[Black "Maia 1500"]\n[Date "2026.12.20"]\n\n1. f3 e5 2. g4 Qh4# 0-1');
  await tab(p, 'Game'); await p.getByRole('button', { name: 'Analyse game' }).click(); await p.getByRole('button', { name: 'Analyse again' }).waitFor({ timeout: 20_000 });
  assert.equal(await p.getByRole('button', { name: /Exercises/ }).count(), 0, 'no exercises yet');
  // Under the mistake, why it is one, in words.
  await p.locator('.why', { hasText: 'It allows mate in 1: ♕h4#.' }).waitFor();
  // Your game: only your mistakes count (g4??, not Black's moves).
  await p.getByRole('button', { name: 'Make exercises from your mistakes (1)' }).click();
  await p.getByText('Exercises added: 1.').waitFor();
  await p.getByRole('button', { name: 'Make exercises from your mistakes (1)' }).click();
  await p.getByText('These mistakes are already among your exercises.').waitFor();

  await p.getByRole('button', { name: 'Exercises · 1' }).click();
  await panel(p).getByText('Exercise 1 of 1 · You – Maia 1500, 2026.12.20').waitFor();
  await panel(p).getByText('Find a better move for White.').waitFor();
  await panel(p).getByText('In the game g4?? was played (blunder).').waitFor();
  for (const sel of ['.engine', '.extra', '.moves', '.boardrow .bar']) assert.equal(await p.locator(sel).count(), 0, `${sel} hidden: no help`);
  assert.equal(await p.locator('.orientation-white').count(), 1, 'the board from White\'s side');

  // The move of the game: wrong, and the reply that punishes it is drawn.
  await move(p, 'g2', 'g4');
  await panel(p).getByText('Not this one.').waitFor();
  await panel(p).getByText('That is the move played in the game.').waitFor();
  await panel(p).getByText('After it: 2… ♕h4#.').waitFor();
  await panel(p).locator('.why', { hasText: 'It allows mate in 1: ♕h4#.' }).waitFor();
  await p.locator('.arrows polygon[data-move="d8h4"]').first().waitFor();
  // Another move: the engine plays it and searches after it; as good as the review's choice, so right.
  await p.getByRole('button', { name: 'Try again' }).click();
  await move(p, 'b1', 'c3');
  await panel(p).getByText('Right!').waitFor({ timeout: 15_000 });
  await panel(p).getByText(/♘c3 is as good as the engine's choice/).waitFor();
  await p.getByRole('button', { name: 'Next' }).click();
  // Only the first answer counts: wrong, so it comes back tomorrow.
  await panel(p).getByText('Done: 0 right at the first try, out of 1.').waitFor();
  const [e] = await saved(p);
  assert.ok(e);
  assert.equal(e.played, 'g2g4'); assert.equal(e.box, 0);
  const today = await p.evaluate(() => Math.floor((Date.now() - new Date().getTimezoneOffset() * 60_000) / 86_400_000));
  assert.equal(e.due, today + 1);

  // Back to analysis: the engines start again; nothing due today, but the exercises can be done again.
  await p.getByRole('button', { name: 'Back to analysis' }).first().click();
  await p.locator('.engine').first().waitFor();
  await p.getByRole('button', { name: 'Exercises', exact: true }).click();
  await panel(p).getByText('Nothing due today: extra practice.').waitFor();
  await p.getByRole('button', { name: 'Show the solution' }).click();
  await panel(p).getByText(/^The better move: 2\. /).waitFor();
  await p.locator(`.arrows polygon[data-move="${e.best}"]`).first().waitFor();
  await p.getByRole('button', { name: 'Delete this exercise' }).click();
  assert.deepEqual(await saved(p), []);
  await p.getByRole('button', { name: 'Back to analysis' }).first().click();
  await verdict(p).waitFor();
  assert.equal(await p.getByRole('button', { name: /^Exercises/ }).count(), 0, 'no exercises left');
});

test('exercises from someone else\'s game: one button per side', opt, async t => {
  const { p } = await launch(t, { engines: [fake('sf')] });
  await loadText(p, '[White "Anderssen"]\n[Black "Kieseritzky"]\n\n1. f3 e5 2. g4 Qh4# 0-1');
  await tab(p, 'Game'); await p.getByRole('button', { name: 'Analyse game' }).click(); await p.getByRole('button', { name: 'Analyse again' }).waitFor({ timeout: 20_000 });
  await p.getByRole('button', { name: "Exercises from White's mistakes (1)" }).click();
  await p.getByText('Exercises added: 1.').waitFor();
  assert.equal(await p.getByRole('button', { name: /Black's mistakes/ }).count(), 0, 'Black made none');
});

test('exercises with Black: the board from Black\'s side; no help keys, pasting does nothing, F flips', opt, async t => {
  const { p } = await launch(t, { engines: [fake('sf')] });
  await loadText(p, '[White "Maia 1500"]\n[Black "You"]\n\n1. e4 f6 2. d4 g5 3. Qh5# 1-0');
  await tab(p, 'Game'); await p.getByRole('button', { name: 'Analyse game' }).click(); await p.getByRole('button', { name: 'Analyse again' }).waitFor({ timeout: 20_000 });
  await p.getByRole('button', { name: 'Make exercises from your mistakes (1)' }).click();
  await p.getByRole('button', { name: 'Exercises · 1' }).click();
  await panel(p).getByText('Find a better move for Black.').waitFor();
  await panel(p).getByText('In the game g5?? was played (blunder).').waitFor();
  await p.locator('.orientation-black').waitFor();
  for (const k of ['m', 'v', '1', 'ArrowLeft', 'a']) await p.keyboard.press(k);
  await p.evaluate(() => { const d = new DataTransfer(); d.setData('text', '1. g3 *'); document.querySelector('main')!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); });
  await p.waitForTimeout(300);
  assert.equal(await p.locator('.hint').count(), 0, 'no threat or piece values');
  await panel(p).getByText('Find a better move for Black.').waitFor();
  await p.keyboard.press('f'); await p.locator('.orientation-white').waitFor();
  await p.getByRole('button', { name: 'Back to analysis' }).first().click();
  await p.locator('.orientation-white').waitFor();
  assert.equal((await p.locator('.moves .mv').count()), 5, 'the game is still the same: pasting did nothing');
  assert.ok(await p.getByRole('button', { name: 'Pause' }).count(), '«A» did not pause the analysis');
});

/** An exercise as the app saves it, due already. */
const seeded = (e: object) => ({ 'page.json': JSON.stringify({ 'chess-gui-exercises': JSON.stringify([{ id: 'x', variant: null, line: [], punish: [], glyph: '?', loss: 12, from: '', box: 0, due: 0, ...e }]) }) });

test('exercises without an engine: only the review\'s move counts, without asking anything', opt, async t => {
  const { p } = await launch(t, { engines: [], files: seeded({ game: 'chess', variant: 'standard', fen: chess.start, side: 'white', played: 'f2f3', best: 'e2e4', line: ['e2e4', 'e7e5'], score: { cp: 30 } }) });
  await p.locator('dialog[open]').first().waitFor().catch(() => {});
  await p.keyboard.press('Escape');
  await p.getByRole('button', { name: 'Exercises · 1' }).click();
  await panel(p).getByText('Without an engine only the engine\'s move from the review counts.').waitFor();
  await move(p, 'd2', 'd4');
  await panel(p).getByText('Not this one.').waitFor();
  assert.equal(await panel(p).getByText(/Checking/).count(), 0);
  await p.getByRole('button', { name: 'Try again' }).click();
  await move(p, 'e2', 'e4');
  await panel(p).getByText('Right!').waitFor();
  await panel(p).getByText('The line: 1. e4 e5.').waitFor();
});

test('exercises in another game (xiangqi): its board, its moves, checked by its engine', opt, async t => {
  const { p, log } = await launch(t, { engines: [xfake('pika', 'pikafish')], game: 'xiangqi', files: seeded({ game: 'xiangqi', fen: XIANGQI_START, side: 'white', played: 'a1a2', best: 'h3e3', line: ['h3e3'], score: { cp: 20 } }) });
  const point = async (sq: string) => {
    const b = (await p.locator('cg-board').boundingBox())!, w = b.width / 9, h = b.height / 10;
    return [b.x + (sq.charCodeAt(0) - 97 + .5) * w, b.y + (10 - Number(sq.slice(1)) + .5) * h] as const;
  };
  const xmove = async (a: string, b: string) => { await p.mouse.click(...await point(a)); await p.mouse.click(...await point(b)); };
  await p.getByRole('button', { name: 'Exercises · 1' }).click();
  await panel(p).getByText('Find a better move for Red.').waitFor();
  await xmove('h1', 'g3');
  await panel(p).getByText(/^(Right!|Not this one\.)$/).waitFor({ timeout: 15_000 });
  // The engine was asked: the position with the move tried, in Pikafish's notation (ranks from 0).
  assert.ok(logOf(log).some(l => /^position fen \S+ w - - 0 1 moves h0g2$/.test(l)), 'Pikafish checked h1-g3');
  if (await p.getByRole('button', { name: 'Try again' }).count()) {
    await p.getByRole('button', { name: 'Try again' }).click();
    await xmove('h3', 'e3');
    await panel(p).getByText('Right!').waitFor();
  }
  assert.ok(await panel(p).getByText(/The line: 1\. /).count(), 'the line in xiangqi notation');
});

test('opening repertoire: a line from the Openings tab becomes cards; only your move counts, and the moves before it are shown', opt, async t => {
  const { p } = await launch(t, { engines: [fake('sf')] });
  await loadText(p, '1. e4 c5 2. Nf3 d6');
  await tab(p, 'Openings');
  assert.equal(await p.getByRole('button', { name: 'Add this line to your repertoire as White' }).count(), 0, 'at the start there is no line');
  await p.keyboard.press('ArrowDown');
  await p.getByRole('button', { name: 'Add this line to your repertoire as White' }).click();
  await p.getByText('Positions added or changed: 2.').waitFor();
  await p.getByText('In your repertoire: 2 positions as White, 0 as Black.').waitFor();
  await p.getByRole('button', { name: 'Add this line to your repertoire as White' }).click();
  await p.getByText('This line is already in your repertoire.').waitFor();
  await p.keyboard.press('ArrowLeft'); await p.keyboard.press('ArrowLeft');
  await p.getByText('This position is in your repertoire.').waitFor();

  await p.getByRole('button', { name: 'Exercises · 2' }).click();
  await panel(p).getByText('Your repertoire: play your move for White.').waitFor();
  await panel(p).getByText('From the starting position.').waitFor();
  await move(p, 'e2', 'e4');
  await panel(p).getByText('Right!').waitFor();
  await panel(p).getByText('Your line: 1. e4 c5 2. ♘f3 d6.').waitFor();
  await p.getByRole('button', { name: 'Next' }).click();
  await panel(p).getByText('After 1. e4 c5.').waitFor();
  await move(p, 'b1', 'c3');
  await panel(p).getByText('Not this one.').waitFor();
  await panel(p).getByText('♘c3 is not the move of your repertoire.').waitFor();
  await p.getByRole('button', { name: 'Show the solution' }).click();
  await panel(p).getByText('Your line: 2. ♘f3 d6.').waitFor();
  await p.getByRole('button', { name: 'Next' }).click();
  await panel(p).getByText('Done: 1 right at the first try, out of 2.').waitFor();
  await p.getByRole('button', { name: 'Back to analysis' }).first().click();

  // Removed: the line leaves the repertoire.
  await tab(p, 'Openings');
  await p.getByRole('button', { name: 'Remove this line from your repertoire' }).click();
  await p.waitForFunction(() => !document.body.innerText.includes('In your repertoire:'));
  assert.equal(await p.getByRole('button', { name: /Exercises/ }).count(), 0, 'no cards left');
});
