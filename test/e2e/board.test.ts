import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { fake, logOf, maias, tmp, until } from '../support/util.ts';
import { launch, loadText, move, moves, pickGame, tab, verdict } from './app.ts';

const opt = { timeout: 60_000 };

test('it opens, analyses, and a move on the board restarts the analysis', opt, async t => {
  const { p } = await launch(t, { engines: [fake('sf', 'Stockfish 19', '--prefer', 'e2e4')] });
  await verdict(p).getByText('e4').first().waitFor();
  await p.locator('.engine .state', { hasText: 'Thinking' }).waitFor();
  assert.equal(await p.locator('.engine ol > li').count(), 3, 'three lines');
  assert.ok(await p.locator('.arrows polygon').count() >= 1, 'arrows drawn');
  // Each arrow, body and head, lies on a white halo of its own.
  assert.deepEqual(await p.evaluate(() => {
    const all = [...document.querySelectorAll('.arrows polygon')];
    return all.every((e, i) => e.classList.contains('halo') ? all[i + 1]?.getAttribute('points') === e.getAttribute('points') && !all[i + 1]?.classList.contains('halo') : all[i - 1]?.classList.contains('halo'))
      && getComputedStyle(all[0] as Element).fill;
  }), 'rgb(255, 255, 255)');
  await move(p, 'd2', 'd4');
  await p.waitForFunction(() => document.querySelector('.moves .cur')?.textContent?.includes('d4'));
  assert.deepEqual(await moves(p), ['1.d4']);
  await p.locator('.engine ol .first', { hasText: '1…' }).first().waitFor(); // now it thinks for Black
});
test('keyboard: forward, back, start, end, flip, pause, play the first line', opt, async t => {
  const { p } = await launch(t, { engines: [fake('sf', 'Stockfish 19', '--prefer', 'e2e4')] });
  await loadText(p, '1. d4 d5 2. c4 e6 *');
  const cur = () => p.locator('.moves .cur').allInnerTexts().then(x => x.join('').replace(/\s+/g, ''));
  await p.keyboard.press('ArrowDown'); assert.equal(await cur(), 'e6');
  await p.keyboard.press('ArrowLeft'); assert.equal(await cur(), '2.c4');
  await p.keyboard.press('ArrowUp'); assert.equal(await cur(), '');
  await p.keyboard.press('ArrowRight'); assert.equal(await cur(), '1.d4');
  await p.keyboard.press('Home'); await p.keyboard.press('f'); await p.locator('.orientation-black').waitFor();
  await verdict(p).getByText('e4').first().waitFor();
  await p.keyboard.press('1'); await p.locator('.moves .var', { hasText: 'e4' }).waitFor(); // it becomes a variation
  await p.keyboard.press('a'); await verdict(p).getByText('Analysis paused.').waitFor(); assert.equal(await p.locator('.engine').count(), 0);
  await p.keyboard.press('a'); await p.locator('.engine').waitFor();
  await p.getByRole('button', { name: 'Delete variation' }).click(); assert.equal(await p.locator('.moves .var').count(), 0);
});
test('after a PGN, or on reopening the app, a different move becomes a visible, saved variation', opt, async t => {
  const one = await launch(t, { engines: [fake('sf')] });
  const pgn = (p: typeof one.p) => p.evaluate(() => JSON.parse(localStorage.getItem('chess-gui')!).pgn as string);
  await loadText(one.p, '1. d4 d5 2. c4 e6 *'); await one.p.keyboard.press('End');
  await one.p.keyboard.press('ArrowLeft'); await one.p.keyboard.press('ArrowLeft'); await move(one.p, 'g1', 'f3');
  await one.p.locator('.moves .var', { hasText: '♘f3' }).waitFor(); assert.match(await pgn(one.p), /2\. c4 \( 2\. Nf3 \) 2\.\.\. e6/);
  await one.p.waitForTimeout(300); await one.close();
  const { p } = await launch(t, { dir: one.dir });
  await p.keyboard.press('ArrowLeft'); await move(p, 'g8', 'f6');
  await p.locator('.moves .var', { hasText: '♘f6' }).waitFor(); assert.match(await pgn(p), /2\.\.\. Nf6/);
});
test('import: FEN, PGN, several games, and wrong text', opt, async t => {
  const { p } = await launch(t, { engines: [fake('sf')] });
  const alert = p.locator('main [role=alert]');
  await loadText(p, 'hello'); await alert.getByText('I recognise neither a FEN nor a PGN').waitFor();
  await p.locator('.import textarea').fill('8/8/8/8/8/8/8/8 w - - 0 1'); await p.getByRole('button', { name: 'Load', exact: true }).click(); await alert.getByText('Invalid FEN').waitFor();
  await loadText(p, '[White "Anna"]\n[Black "Bo"]\n[Result "1-0"]\n\n1. e4 e5 1-0\n\n[White "Ciro"]\n[Black "Dan"]\n\n1. c4 *');
  assert.equal(await alert.count(), 0, 'the error goes away');
  assert.deepEqual(await moves(p), ['1.e4', 'e5']);
  await p.getByLabel('Game', { exact: true }).selectOption('1'); assert.deepEqual(await moves(p), ['1.c4']);
  await loadText(p, '4k3/8/8/8/8/8/4P3/4K3 b - - 0 12'); await p.locator('.engine ol .first', { hasText: '12…' }).first().waitFor();
  await p.getByRole('button', { name: 'New' }).click(); assert.equal(await moves(p).then(m => m.length), 0);
});
test('pasting anywhere loads the position; not in text fields', opt, async t => {
  const { p } = await launch(t, { engines: [fake('sf')] });
  const paste = (sel: string, text: string) => p.evaluate(([s, x]) => { const d = new DataTransfer(); d.setData('text', x); document.querySelector(s)!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); }, [sel, text]);
  await paste('main', '1. g3 *'); await p.locator('.moves .mv').first().waitFor(); assert.deepEqual(await moves(p), ['1.g3']);
  await p.getByRole('button', { name: 'Import' }).click(); await paste('.import textarea', '1. b3 *'); assert.deepEqual(await moves(p), ['1.g3']);
});
test('game end: mate, stalemate and insufficient material, with no engine at work', opt, async t => {
  const { p } = await launch(t, { engines: [fake('sf')] });
  await loadText(p, '1. f3 e5 2. g4 Qh4# 0-1'); await p.keyboard.press('End'); await verdict(p).getByText('Checkmate: Black wins.').waitFor();
  assert.equal(await p.locator('.engine').count(), 0);
  await loadText(p, '7k/5Q2/6K1/8/8/8/8/8 b - - 0 1'); await verdict(p).getByText('Stalemate: draw.').waitFor();
  await loadText(p, '4k3/8/8/8/8/8/8/4K3 w - - 0 1'); await verdict(p).getByText('Insufficient material to mate: draw.').waitFor();
});
test('promotion: pick the piece, or cancel', opt, async t => {
  const { p } = await launch(t, { engines: [fake('sf')] });
  await loadText(p, '7k/P7/8/8/8/8/8/K7 w - - 0 1');
  await move(p, 'a7', 'a8'); await p.getByRole('button', { name: 'Cancel' }).click(); assert.equal((await moves(p)).length, 0);
  await move(p, 'a7', 'a8'); await p.getByRole('button', { name: 'Knight' }).click(); await p.locator('.moves .mv').first().waitFor(); assert.deepEqual(await moves(p), ['1.a8=♘']);
});
test('cross-check: the move that loses a piece is unmasked', opt, async t => {
  const { p } = await launch(t, { engines: [fake('sf')] });
  await loadText(p, 'rnbqkbnr/ppp1pppp/8/3p4/8/3Q4/PPPP1PPP/RNB1KBNR w KQkq - 0 1');
  await verdict(p).getByText(/Cross-check failed: ♕xd5 loses to ♕xd5/).waitFor();
  await verdict(p).locator('.lead.struck').waitFor();
});
test('threat and piece values', opt, async t => {
  const { p } = await launch(t, { engines: [fake('sf')] });
  await p.keyboard.press('v'); await p.locator('.badge').first().waitFor(); assert.equal(await p.locator('.badge').count(), 30);
  const box = (await p.locator('.wrap').boundingBox())!, on = (x: number, y: number) => p.mouse.move(box.x + box.width * (x + .5) / 8, box.y + box.height * (y + .5) / 8);
  await on(3, 0); await p.locator('.why', { hasText: 'Queen d8' }).locator('tr', { hasText: 'A queen at the start of the game' }).waitFor();
  for (const [x, y] of [[0, 0], [7, 0], [0, 7], [7, 7], [3, 6], [4, 1]]) {
    await on(x, y); const b = (await p.locator('.why').boundingBox())!;
    assert.ok(b.x >= box.x - 1 && b.y >= box.y - 1 && b.x + b.width <= box.x + box.width + 1 && b.y + b.height <= box.y + box.height + 1, `box inside the board: ${x},${y}`);
  }
  await on(4, 0); assert.equal(await p.locator('.why').count(), 0, 'the king has no value'); await on(3, 4); assert.equal(await p.locator('.why').count(), 0);
  await on(4, 6); await p.locator('.why').waitFor(); await move(p, 'e2', 'e4'); await p.waitForFunction(() => document.querySelector('.moves .cur')?.textContent?.includes('e4'));
  await p.keyboard.press('ArrowLeft'); await p.locator('.badge').first().waitFor();
  await p.keyboard.press('v'); assert.equal(await p.locator('.badge').count(), 0);
  await loadText(p, 'rnbqkbnr/ppp1pppp/8/4p3/3Q4/8/PPP1PPPP/RNB1KBNR w KQkq - 0 1');
  await p.keyboard.press('m'); await p.locator('.hint', { hasText: 'Threat ♕xd4' }).waitFor();
});
test('two engines disagreeing: comment and table', opt, async t => {
  const { p } = await launch(t, { engines: [fake('sf', 'Stockfish 19', '--prefer', 'e2e4'), fake('r', 'Reckless 1', '--prefer', 'd2d4')] });
  await p.locator('.chips button', { hasText: 'Stockfish' }).and(p.locator('[aria-pressed=true]')).waitFor(); // on first start it switches on by itself
  await p.locator('.chips button', { hasText: 'Reckless' }).click();
  await verdict(p).getByText('Reckless 1 prefers d4.').waitFor();
  assert.equal(await p.locator('.engine').count(), 2);
  await tab(p, 'Compare'); const row = p.locator('tbody tr', { hasText: 'd4' }); assert.match(await row.innerText(), /#1/);
});
test('an engine that crashes says so and does not stop the others', opt, async t => {
  const { p } = await launch(t, { engines: [fake('sf'), fake('r', 'Reckless 1', '--crash-on', '4P3')] });
  await p.locator('.chips button', { hasText: 'Reckless' }).click(); await p.locator('.engine .state', { hasText: 'Thinking' }).nth(1).waitFor();
  await move(p, 'e2', 'e4');
  await p.getByText('The engine stopped (exited with code 3)').waitFor();
  await p.locator('.engine', { hasText: 'Stockfish' }).locator('ol > li').first().waitFor();
  await p.keyboard.press('ArrowLeft'); await p.locator('.engine', { hasText: 'Reckless' }).locator('ol > li').first().waitFor();
});
test('game review: finds the blunder and marks it in the moves', opt, async t => {
  const { p } = await launch(t, { engines: [fake('sf')] });
  await loadText(p, '1. f3 e5 2. g4 Qh4# 0-1');
  await tab(p, 'Game'); await p.getByRole('button', { name: 'Analyse game' }).click(); await p.getByRole('button', { name: 'Analyse again' }).waitFor({ timeout: 20_000 });
  assert.deepEqual(await moves(p), ['1.f3', 'e5', '2.g4??', '♕h4#']);
  await p.getByText(/White:.*blunders 1, mistakes 0/).waitFor();
});
test('layout: nothing cut off, and with a long game only the move list scrolls', opt, async t => {
  const { resize, p } = await launch(t, { engines: [fake('sf'), ...maias(tmp(), [1100, 1300, 1500, 1700, 1900])] });
  // Stray text in index.html (a broken tag) ends up at the top of the page and pushes everything down.
  assert.deepEqual(await p.evaluate(() => [...document.body.childNodes].filter(n => n.nodeType === Node.TEXT_NODE && n.textContent?.trim()).map(n => n.textContent)), []);
  const size = async (w: number, h: number) => { await resize(w, h); await p.waitForTimeout(200); };
  const box = (q: string) => p.evaluate(x => { const e = document.querySelector(x)!, r = e.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, h: r.height, over: e.scrollHeight - e.clientHeight, wide: e.scrollWidth - e.clientWidth }; }, q);
  await loadText(p, Array.from({ length: 40 }, (_, i) => `${2 * i + 1}. Nf3 Nf6 ${2 * i + 2}. Ng1 Ng8`).join(' ') + ' *'); await p.keyboard.press('End'); await p.locator('.humans tbody tr').first().waitFor();
  for (const [w, h] of [[1400, 900], [1366, 768], [1920, 1080], [1000, 800]]) {
    await size(w, h);
    for (const q of ['main', '.setup', '.controls', '.mid', '.analysis', '.extra', '.right', '.humans .scroll']) { const { wide } = await box(q); assert.ok(wide <= 1, `${q} too wide at ${w}: +${wide}`); }
    const bar = await box('.setup'); for (const q of ['.left', '.mid', '.right']) assert.ok((await box(q)).top >= bar.bottom, `the bar is above ${q} at ${w}`);
    if (w >= 1366) { assert.ok(bar.h < 60, `bar on one row at ${w}`); assert.ok((await box('.controls')).h < 50, `buttons on one row at ${w}`); }
    const m = await box('.moves'), c = await box('.moves .cur'); assert.ok(c.top >= m.top - 1 && c.bottom <= m.bottom + 1, `current move in view at ${w}`);
    if (w === 1400) assert.ok(m.over > 0, 'the list scrolls');
    // The rows of a long, scrolling list keep their height: no move drawn over another.
    const overlap = await p.evaluate(() => { const r = [...document.querySelectorAll('.moves > .mv:not(.black)')].map(e => e.getBoundingClientRect()); return r.slice(1).filter((x, i) => x.top < (r[i]?.bottom ?? 0) - 1).length; });
    assert.equal(overlap, 0, `moves drawn over each other at ${w}`);
    if (w > 1080) {
      const all = await Promise.all(['.analysis', '.game', '.extra', '.left'].map(box));
      assert.ok(all.every(x => x.bottom <= h), `everything inside the window at ${w}`); assert.ok(all[3].over <= 1, `board and buttons whole at ${w}`);
      assert.ok(Math.abs(all[0].top - all[1].top) <= 1 && Math.abs(all[0].bottom - all[2].bottom) <= 1, `blocks aligned at ${w}`);
      for (const n of ['Compare', 'Over time', 'Game', 'Who finds it?']) { await tab(p, n); assert.deepEqual([(await box('.game')).h, (await box('.extra')).h], [all[1].h, all[2].h], `tab ${n} moves nothing`); }
      await p.locator('.humans tbody tr').first().waitFor();
    }
  }
});
test('the top bar stays on one row at 1366 pixels even with six engines with long names', opt, async t => {
  const names = ['Stockfish 19', 'Reckless 1', 'Berserk 13', 'Viridithas 19', 'PlentyChess 6', 'Stormphrax 7'];
  const { resize, p } = await launch(t, { engines: names.map((n, i) => fake(`m${i}`, n)) });
  await resize(1366, 768); await p.waitForTimeout(200);
  for (const n of ['Change game', 'Manage engines']) await p.getByRole('button', { name: n }).waitFor();
  const h = await p.evaluate(() => document.querySelector('.setup')!.getBoundingClientRect().height);
  assert.ok(h < 60, `bar ${h} high: it wrapped`);
});
test('on reopening it finds game and choices again', opt, async t => {
  const one = await launch(t, { engines: [fake('sf')] });
  await loadText(one.p, '1. e4 c5 *'); await one.p.getByLabel('Lines').selectOption('5'); await one.p.waitForTimeout(300); await one.close();
  const { p } = await launch(t, { dir: one.dir });
  assert.deepEqual(await moves(p), ['1.e4', 'c5']); assert.equal(await p.getByLabel('Lines').inputValue(), '5');
});
test('Fischer Random is chosen at startup: its own game, «New» at random, number of your choice, the engine analyses it, castling with the king onto the rook', opt, async t => {
  // The engine's log is the one launch gives it, in the data folder: caged engines may write nowhere else.
  const { p, log } = await launch(t, { engines: [fake('sf', 'Stockfish 19')], variant: '960' });
  const number = async () => Number(/no\. (\d+)/.exec(await p.locator('.names', { hasText: 'Fischer Random no.' }).innerText())![1]);
  const first = await number();
  assert.ok(first >= 0 && first <= 959 && first !== 518);
  // The fake engine, like Stockfish, exits if it gets 960 without UCI_Chess960: here it must think.
  await p.locator('.engine ol > li').first().waitFor();
  await until(async () => logOf(log).includes('setoption name UCI_Chess960 value true'), 'UCI_Chess960 in the log');
  // «New» gives another one at random (if the same comes out by chance, try again).
  await until(async () => { await p.getByRole('button', { name: 'New', exact: true }).click(); return await number() !== first; }, 'new position');
  await p.getByRole('button', { name: 'Choose number' }).click();
  await p.getByLabel('Position number (0–959)').fill('1000'); assert.ok(await p.getByRole('button', { name: 'Begin', exact: true }).isDisabled());
  await p.getByLabel('Position number (0–959)').fill('959'); await p.getByRole('button', { name: 'Begin', exact: true }).click();
  assert.equal(await number(), 959);
  await until(() => logOf(log).some(l => l.startsWith('position fen rkrnnqbb/pppppppp/8/8/8/8/PPPPPPPP/RKRNNQBB w KQkq - 0 1')), 'position 959 to the engine');
  // Standard chess has its own game, with nothing of 960; going back, 959 is still there.
  await p.getByRole('button', { name: 'Change game' }).click(); await pickGame(p, 'chess', 'standard');
  assert.equal(await p.locator('.names', { hasText: 'Fischer Random' }).count(), 0);
  assert.equal(await p.getByRole('button', { name: 'Choose number' }).count(), 0);
  await p.getByRole('button', { name: 'Change game' }).click(); await pickGame(p, 'chess', '960');
  assert.equal(await number(), 959);
  // King on b1, rooks on a1 and h1: king onto the h1 rook = short castling; b1c1 would stay a king move.
  await loadText(p, 'rk5r/pppppppp/8/8/8/8/PPPPPPPP/RK5R w KQkq - 0 1');
  await move(p, 'b1', 'h1');
  await p.waitForFunction(() => document.querySelectorAll('.moves .mv').length === 1);
  assert.deepEqual(await moves(p), ['1.O-O']);
  for (const [sq, role] of [['g1', 'king'], ['f1', 'rook']]) {
    await p.waitForFunction(([s, r]) => [...document.querySelectorAll('cg-board piece')].some(e => e.classList.contains('white') && e.classList.contains(r) && (e as HTMLElement & { cgKey?: string }).cgKey === s), [sq, role]);
  }
  await p.locator('.engine ol .first', { hasText: '1…' }).first().waitFor();
  assert.ok(logOf(log).includes('position fen rk5r/pppppppp/8/8/8/8/PPPPPPPP/RK5R w KQkq - 0 1 moves b1h1'));
});
test('openings: the name above the moves, theory in its tab, a move from the list, and where the book is left', opt, async t => {
  const { p } = await launch(t, { engines: [fake('sf', 'Stockfish 19', '--prefer', 'e2e4')] });
  await p.locator('.verdict .lead svg.theory').waitFor(); await p.locator('.engine .mv.first svg.theory').first().waitFor();
  await move(p, 'e2', 'e4'); await move(p, 'c7', 'c5');
  await p.locator('.names.opening', { hasText: 'B20 Sicilian Defense' }).waitFor();
  await tab(p, 'Openings');
  await p.locator('.book .now', { hasText: 'Sicilian Defense' }).waitFor();
  const first = p.locator('.book li button').first();
  await p.locator('.book li button', { hasText: 'Sicilian Defense: Smith-Morra Gambit' }).waitFor();
  assert.match((await p.locator('.book li button').allInnerTexts())[0], /^2\.♘f3/);
  await first.click();
  assert.deepEqual(await moves(p), ['1.e4', 'c5', '2.♘f3']);
  assert.equal(await p.locator('.moves .mv svg.theory').count(), 3, 'book icon on the three theory moves');
  await move(p, 'h7', 'h5');
  await p.locator('.book', { hasText: 'Out of book since 2…h5' }).waitFor();
  assert.equal(await p.locator('.moves .mv svg.theory').count(), 3, 'not on the move out of theory');
  await p.locator('.names.opening', { hasText: 'out of theory from 2…h5' }).waitFor();
  assert.match(await p.locator('.names.opening').innerText(), /Sicilian Defense\S* · out of theory/, 'a space before the dot');
  assert.deepEqual(await p.locator('.moves .mv .out').allInnerTexts(), ['out of theory']);
  await p.locator('.moves .mv', { hasText: 'h5' }).locator('.out').waitFor();
  await p.getByRole('button', { name: 'Back to the last named position' }).click();
  await p.waitForFunction(() => document.querySelector('.moves .cur')?.textContent?.includes('♘f3'));
  await p.locator('.book li button').first().waitFor();
  // In Fischer Random the tab is not there.
  await p.getByRole('button', { name: 'Change game' }).click(); await pickGame(p, 'chess', '960');
  assert.equal(await p.locator('.tabs button', { hasText: 'Openings' }).count(), 0);
  assert.equal(await p.locator('.names.opening').count(), 0);
});

test('piece sets: chosen under the board for chess pieces (variants too) and for xiangqi, kept for every game', opt, async t => {
  const { p, dir, close } = await launch(t, { engines: [fake('sf')] });
  const bg = (sel: string) => p.evaluate(q => getComputedStyle(document.querySelector(q) as Element).backgroundImage, sel);
  const sets = p.locator('select.sets');
  const classic = await bg('cg-board piece.pawn.white');
  assert.deepEqual(await sets.locator('option').allInnerTexts(), ['Classic', 'RhosGFX', 'MPChess', 'Totoy']);
  await sets.selectOption('totoy');
  await p.waitForFunction(c => getComputedStyle(document.querySelector('cg-board piece.pawn.white') as Element).backgroundImage !== c, classic);
  // A Fairy-Stockfish variant draws its pieces, compound ones included, from the same set.
  await p.getByRole('button', { name: 'Change game' }).click(); await pickGame(p, 'capablanca');
  assert.equal(await sets.inputValue(), 'totoy');
  assert.match(await bg('cg-board piece.a-piece.white'), /5871/, 'the archbishop drawn with Totoy pieces');
  // Xiangqi has its own sets.
  await p.getByRole('button', { name: 'Change game' }).click(); await pickGame(p, 'xiangqi');
  assert.deepEqual(await sets.locator('option').allInnerTexts(), ['Hess', 'PlayOK', 'CCBridge']);
  const hess = await bg('cg-board piece.r-piece.white');
  await sets.selectOption('playok');
  await p.waitForFunction(c => getComputedStyle(document.querySelector('cg-board piece.r-piece.white') as Element).backgroundImage !== c, hess);
  // Back to chess: still Totoy.
  await p.getByRole('button', { name: 'Change game' }).click(); await pickGame(p, 'chess');
  assert.equal(await sets.inputValue(), 'totoy');
  assert.notEqual(await bg('cg-board piece.pawn.white'), classic);
  // Reopened: the same sets.
  await close();
  const again = await launch(t, { dir });
  assert.equal(await again.p.locator('select.sets').inputValue(), 'totoy');
});
