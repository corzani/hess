import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { dfake, fake, logOf, sfake, until, xfake } from '../support/util.ts';
import { launch, loadText, move, moves, pickGame, square, verdict } from './app.ts';

const opt = { timeout: 60_000 };
const card = (p: Awaited<ReturnType<typeof launch>>['p'], id: string) => p.locator(`.picker [data-game="${id}"]`);

test('at startup the game is chosen: chess, xiangqi, shogi and draughts, and no engine works before', opt, async t => {
  const { p, log } = await launch(t, { engines: [fake('sf', 'Stockfish 19', '--prefer', 'e2e4')], game: false });
  await p.getByText('What are you playing?').waitFor();
  for (const g of ['chess', 'xiangqi', 'shogi', 'draughts']) assert.ok(await card(p, g).isEnabled(), g);
  assert.match(await card(p, 'shogi').innerText(), /Japanese chess/);
  assert.match(await card(p, 'draughts').innerText(), /Draughts[\s\S]*International draughts, 10×10/);
  assert.equal(await p.locator('.boardrow').count(), 0, 'no board before the choice');
  // Keys and pasted FENs do nothing until a choice is made.
  await p.keyboard.press('a'); await p.waitForTimeout(500);
  assert.ok(!logOf(log).some(l => l.startsWith('go')), 'no analysis before the choice');
  // Last time's game already has the focus: Enter is enough. Chess then asks for the variant (Esc goes back).
  assert.ok(await card(p, 'chess').evaluate(e => e === document.activeElement));
  await p.keyboard.press('Enter');
  await p.getByText('Chess: which variant?').waitFor();
  assert.deepEqual((await p.locator('.picker [data-variant] .name').allInnerTexts()).slice(0, 2), ['Standard', 'Fischer Random']);
  // The variants are in groups with a heading, and every row has the same size.
  assert.deepEqual(await p.locator('.picker .variants h2').allInnerTexts(), ['CLASSIC', 'POPULAR VARIANTS', 'MORE VARIANTS']);
  const sizes = await p.evaluate(() => [...document.querySelectorAll('.picker [data-variant]')].map(e => { const r = e.getBoundingClientRect(); return `${Math.round(r.width)}x${Math.round(r.height)}`; }));
  assert.deepEqual([...new Set(sizes)].length, 1, `rows of different sizes: ${[...new Set(sizes)].join(', ')}`);
  await p.keyboard.press('Escape'); await p.getByText('What are you playing?').waitFor();
  assert.ok(await card(p, 'chess').evaluate(e => e === document.activeElement), 'going back, the focus is on chess');
  await p.keyboard.press('Enter'); await p.getByText('Chess: which variant?').waitFor();
  assert.ok(await p.locator('.picker [data-variant="standard"]').evaluate(e => e === document.activeElement));
  await p.keyboard.press('Enter');
  await verdict(p).getByText('e4').first().waitFor();
  assert.ok(logOf(log).some(l => l.startsWith('go')));
});

test('changing game stops the engines and, going back, finds the game again', opt, async t => {
  const { p, log } = await launch(t, { engines: [fake('sf', 'Stockfish 19', '--prefer', 'e2e4')] });
  await move(p, 'd2', 'd4'); await p.locator('.moves .cur', { hasText: 'd4' }).waitFor();
  await p.locator('.engine ol > li').first().waitFor();
  const stops = () => logOf(log).filter(l => l === 'stop').length, before = stops();
  await p.getByRole('button', { name: 'Change game' }).click();
  await p.getByText('What are you playing?').waitFor();
  assert.equal(await p.locator('.boardrow').count(), 0);
  await until(() => stops() > before, 'analysis stopped');
  await pickGame(p, 'chess');
  assert.deepEqual(await moves(p), ['1.d4']);
  await p.locator('.engine ol > li').first().waitFor(); // the analysis restarts
});

test('reopening the app goes back to the choice, and the chess game is still there', opt, async t => {
  const one = await launch(t, { engines: [fake('sf')] });
  await move(one.p, 'e2', 'e4'); await one.p.locator('.moves .cur', { hasText: 'e4' }).waitFor();
  await one.close(); // straight away: WebKit writes localStorage late, page.json does not lose it
  const { p } = await launch(t, { dir: one.dir, game: false });
  await p.getByText('What are you playing?').waitFor();
  assert.equal(await p.evaluate(() => localStorage.getItem('chess-gui-game')), 'chess');
  await p.keyboard.press('Enter'); await p.keyboard.press('Enter'); await p.locator('.boardrow').waitFor();
  assert.deepEqual(await moves(p), ['1.e4']);
});

/** Centre of a point of the xiangqi board (9×10), with Red at the bottom. */
async function point(p: Awaited<ReturnType<typeof launch>>['p'], sq: string) {
  const b = (await p.locator('cg-board').boundingBox())!, w = b.width / 9, h = b.height / 10;
  return [b.x + (sq.charCodeAt(0) - 97 + .5) * w, b.y + (10 - Number(sq.slice(1)) + .5) * h] as const;
}
async function xmove(p: Awaited<ReturnType<typeof launch>>['p'], from: string, to: string) {
  await p.mouse.click(...await point(p, from)); await p.mouse.click(...await point(p, to));
}

test('xiangqi: 9×10 board, moves with the mouse, chess engines stay out, separate games', opt, async t => {
  const { p, log, dir, resize } = await launch(t, { engines: [fake('sf', 'Stockfish 19', '--prefer', 'e2e4')], game: 'xiangqi' });
  assert.equal(await p.locator('cg-board piece').count(), 32);
  const b = (await p.locator('cg-board').boundingBox())!;
  assert.ok(Math.abs(b.width / b.height - .9) < .02, `9×10 proportions: ${b.width}×${b.height}`);
  // Nothing sticks out of the board column, and coordinates in place (a–i at the bottom, 1–10 on the side).
  for (const [w, h] of [[1366, 768], [1400, 900], [1920, 1080]]) {
    await resize(w, h); await p.waitForTimeout(200);
    const over = await p.evaluate(() => { const l = document.querySelector('.left')!; return [l.scrollHeight - l.clientHeight, l.scrollWidth - l.clientWidth]; });
    assert.deepEqual(over.map(x => x <= 1), [true, true], `board column at ${w}×${h}: ${over}`);
  }
  const box = await p.locator('cg-board').boundingBox();
  const coords = await p.evaluate(() => [...document.querySelectorAll('coords')].map(c => { const r = c.getBoundingClientRect(); return { cls: c.className, text: (c as HTMLElement).innerText.replace(/\s+/g, ''), top: r.top, bottom: r.bottom, left: r.left, right: r.right }; }));
  for (const c of coords) assert.ok(c.top >= box!.y - 1 && c.bottom <= box!.y + box!.height + 1 && c.left >= box!.x - 1 && c.right <= box!.x + box!.width + 1, `coordinates inside the board: ${JSON.stringify(c)}`);
  assert.deepEqual(coords.map(c => c.text).sort(), ['12345678910', 'abcdefghi']);
  assert.equal(await p.locator('.chips button[aria-pressed]').count(), 0, 'no chess engine at the top');
  await verdict(p).getByText('No engine installed for Xiangqi').waitFor();
  for (const n of ['Threat', 'Piece values']) assert.equal(await p.getByRole('button', { name: n }).count(), n === 'Piece values' ? 0 : 1, n);
  assert.equal(await p.locator('.tabs button', { hasText: 'Who finds it?' }).count(), 0, 'Maia is for chess only');
  // Cannon to the centre, then the black horse from the tenth rank.
  await xmove(p, 'h3', 'e3'); await p.locator('.moves .cur', { hasText: 'Che3' }).waitFor();
  await xmove(p, 'h10', 'g8'); await p.locator('.moves .cur', { hasText: 'Hg8' }).waitFor();
  await xmove(p, 'a1', 'a5'); // illegal: the chariot does not jump the soldier
  assert.deepEqual(await moves(p), ['1.Che3', 'Hg8']);
  assert.ok(!logOf(log).some(l => l.startsWith('position')), 'Stockfish got no xiangqi positions');
  const saved = () => p.evaluate(() => JSON.parse(localStorage.getItem('chess-gui-xiangqi') ?? '{}').pgn as string | undefined);
  await until(async () => /Variant "xiangqi"[\s\S]*1\. Che3 Hg8/.test(await saved() ?? ''), 'game saved');
  // Chess has its own game, and going back to xiangqi its game is still there.
  await p.getByRole('button', { name: 'Change game' }).click(); await pickGame(p, 'chess');
  assert.deepEqual(await moves(p), []); assert.equal(await p.locator('cg-board piece').count(), 32);
  await p.getByRole('button', { name: 'Change game' }).click(); await pickGame(p, 'xiangqi');
  assert.deepEqual(await moves(p), ['1.Che3', 'Hg8']);
  assert.ok(dir);
});

test('xiangqi: pasted FEN and PGN, game end by mate', opt, async t => {
  const { p } = await launch(t, { engines: [fake('sf')], game: 'xiangqi' });
  await loadText(p, '[Variant "xiangqi"]\n\n1. C2=5 Hg8 2. Hc3 *');
  assert.deepEqual(await moves(p), ['1.Che3', 'Hg8', '2.Hc3']);
  await loadText(p, '3k5/4R4/3R5/9/9/9/9/9/9/4K4 b - - 0 1');
  await verdict(p).getByText('Checkmate: Red wins.').waitFor();
  await loadText(p, 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
  await p.getByText('This is not a Xiangqi position.').waitFor();
});

test('xiangqi with its engines: Pikafish and Fairy-Stockfish analysis, threat, and a game against the computer', opt, async t => {
  const { p, log } = await launch(t, { engines: [xfake('pika', 'pikafish'), xfake('fairy', 'fairy'), fake('sf', 'Stockfish 19')], game: 'xiangqi' });
  // At the top only the xiangqi engines; both analyse the starting position.
  assert.deepEqual((await p.locator('.chips > button').allInnerTexts()).map(x => x.trim()).filter(Boolean).sort(), ['Fairy-Stockfish 14', 'Pikafish 2026']);
  await p.locator('.engine', { hasText: 'Pikafish 2026' }).locator('ol > li').first().waitFor();
  await p.locator('.chips > button', { hasText: 'Fairy-Stockfish 14' }).click();
  await p.locator('.engine', { hasText: 'Fairy-Stockfish 14' }).locator('ol > li').first().waitFor();
  await until(() => logOf(log).some(l => l === 'setoption name UCI_Variant value xiangqi'), 'Fairy-Stockfish knows which variant to play');
  // Line 1 is played with the key: the move arrives translated and legal.
  await p.keyboard.press('1');
  await p.waitForFunction(() => document.querySelectorAll('.moves .mv').length === 1);
  await until(() => logOf(log).some(l => /^position fen \S+ w - - 0 1 moves [a-i]\d[a-i]\d$/.test(l)), 'Pikafish gets ranks counted from 0');
  assert.ok(!logOf(log).some(l => l.startsWith('position') && l.includes('rnbqkbnr')), 'no chess position');
  // Threat: asked of the xiangqi engine, not of Stockfish.
  await p.getByRole('button', { name: 'Threat' }).click();
  await p.locator('.hint', { hasText: /Threat|No serious threat/ }).waitFor();
  await p.getByRole('button', { name: 'Threat' }).click();

  // The manager shows this game's engines, not the chess ones.
  await p.getByRole('button', { name: 'Manage engines' }).click();
  const nav = (await p.locator('dialog[open] nav .item > span').allInnerTexts()).map(x => x.trim());
  // The xiangqi catalogue, plus the fake Pikafish, which counts here as added from disk; not Stockfish 19 (chess).
  assert.deepEqual(nav, ['Pikafish', 'Fairy-Stockfish', 'Pikafish 2026'], nav.join(' | '));
  await p.keyboard.press('Escape');
  await p.waitForFunction(() => !document.querySelector('dialog[open]'));

  // Game: Fairy-Stockfish has levels, Pikafish plays at full strength.
  await p.getByRole('button', { name: 'Play', exact: true }).click();
  const d = p.locator('dialog[open]');
  const options = await d.getByLabel('Opponent').locator('option').allInnerTexts();
  assert.ok(options.includes('Fairy-Stockfish 14 · Elo 1400') && options.includes('Pikafish 2026'), options.join(' | '));
  assert.ok(!options.some(o => /Stockfish 19|Maia/.test(o)), 'no chess engines and no Maia');
  await d.getByLabel('Opponent').selectOption('eng:fairy:1400');
  await d.getByRole('button', { name: 'Red', exact: true }).click();
  await d.getByRole('button', { name: 'Begin', exact: true }).click();
  await p.locator('.match', { hasText: 'Your move' }).waitFor();
  await xmove(p, 'h3', 'e3');
  await p.waitForFunction(() => document.querySelectorAll('.moves .mv').length === 2);
  await p.locator('.match', { hasText: 'Your move' }).waitFor();
  assert.equal((await moves(p))[0], '1.Che3');
  assert.ok(logOf(log).includes('setoption name UCI_Elo value 1400'));
});

async function spoint(p: Awaited<ReturnType<typeof launch>>['p'], sq: string) {
  const b = (await p.locator('cg-board').boundingBox())!, w = b.width / 9, h = b.height / 9;
  return [b.x + (sq.charCodeAt(0) - 97 + .5) * w, b.y + (9 - Number(sq.slice(1)) + .5) * h] as const;
}
async function smove(p: Awaited<ReturnType<typeof launch>>['p'], from: string, to: string) {
  await p.mouse.click(...await spoint(p, from)); await p.mouse.click(...await spoint(p, to));
}

test('shogi: 9×9 board with pieces in hand, optional promotion, drop, pasted KIF', opt, async t => {
  const { p, resize } = await launch(t, { engines: [fake('sf')], game: 'shogi' });
  assert.equal(await p.locator('dialog[open]').count(), 0, 'the manager does not open: there are (chess) engines');
  assert.equal(await p.locator('cg-board piece').count(), 40);
  assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('.pocket')].map(x => x.querySelectorAll('piece').length)), [7, 7]);
  const w = (await p.locator('.boardrow .wrap').boundingBox())!;
  assert.ok(Math.abs(w.width / w.height - 9 / 11) < .02, `9 columns and 9+2 rows: ${w.width}×${w.height}`);
  for (const [x, y] of [[1366, 768], [1400, 900], [1920, 1080]]) {
    await resize(x, y); await p.waitForTimeout(200);
    const over = await p.evaluate(() => { const l = document.querySelector('.left')!; return [l.scrollHeight - l.clientHeight, l.scrollWidth - l.clientWidth]; });
    assert.deepEqual(over.map(v => v <= 1), [true, true], `board column at ${x}×${y}: ${over}`);
  }
  // How it reads: 9…1 left to right at the top, a…i top to bottom on the right.
  const at = await p.evaluate(() => Object.fromEntries([...document.querySelectorAll('coords coord')].map(c => { const r = c.getBoundingClientRect(); return [(c as HTMLElement).innerText.trim(), [r.x, r.y]]; })));
  assert.ok(at['9'][0] < at['1'][0] && at['a'][1] < at['i'][1], JSON.stringify(at));
  await verdict(p).getByText('No engine installed for Shogi').waitFor();

  await smove(p, 'c3', 'c4'); await p.locator('.moves .cur', { hasText: 'P-7f' }).waitFor();
  await smove(p, 'g7', 'g6'); await p.locator('.moves .cur', { hasText: 'P-3d' }).waitFor();
  // The bishop enters the zone: you choose whether to promote.
  await smove(p, 'b2', 'h8');
  await p.getByRole('dialog', { name: 'Promote the piece?' }).getByRole('button', { name: 'Promote', exact: true }).click();
  await p.locator('.moves .cur', { hasText: 'Bx2b+' }).waitFor();
  await smove(p, 'g9', 'h8'); await p.locator('.moves .cur', { hasText: 'Sx2b' }).waitFor();
  // Sente has a bishop in hand and drops it on 5e.
  const hand = p.locator('.pocket.bottom piece.b-piece');
  assert.equal(await hand.getAttribute('data-nb'), '1');
  await hand.click(); await p.mouse.click(...await spoint(p, 'e5'));
  await p.locator('.moves .cur', { hasText: 'B*5e' }).waitFor();
  await until(async () => await hand.getAttribute('data-nb') === '0', 'the bishop has left the hand'); // the board may redraw a little after the move list
  assert.deepEqual(await moves(p), ['1.P-7f', 'P-3d', '2.Bx2b+', 'Sx2b', '3.B*5e']);
  const saved = () => p.evaluate(() => JSON.parse(localStorage.getItem('chess-gui-shogi') ?? '{}').pgn as string | undefined);
  await until(async () => /Variant "shogi"[\s\S]*B\*5e/.test(await saved() ?? ''), 'game saved');

  await loadText(p, '手合割：平手\n先手：山田\n後手：田中\n   1 ７六歩(77)\n   2 ３四歩(33)\n   3 ２二角成(88)\n   4 同　銀(31)\n   5 投了\n');
  assert.deepEqual(await moves(p), ['1.P-7f', 'P-3d', '2.Bx2b+', 'Sx2b']);
  await loadText(p, 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
  await p.getByText('This is not a Shogi position.').waitFor();
});

test('Kyoto shogi: a piece from the hand can go down promoted, the board asks', opt, async t => {
  const { p } = await launch(t, { engines: [fake('sf')], game: 'shogi', variant: 'kyotoshogi' });
  await loadText(p, '1+n1sP/+pk3/5/5/+LSK+N1[L] w - - 1 3');
  const b = (await p.locator('cg-board').boundingBox())!, at = (sq: string) => [b.x + (sq.charCodeAt(0) - 97 + .5) * b.width / 5, b.y + (5 - Number(sq.slice(1)) + .5) * b.height / 5] as const;
  await p.locator('.pocket.bottom piece.l-piece, .hand.bottom piece.l-piece').first().click(); await p.mouse.click(...at('e1'));
  await p.getByRole('dialog', { name: 'Promote the piece?' }).getByRole('button', { name: 'Promote', exact: true }).click();
  await p.waitForFunction(() => document.querySelectorAll('.moves .mv').length === 1);
  assert.match((await moves(p))[0] ?? '', /\+L/, 'dropped promoted');
});

test('shogi with its engines: a USI engine and Fairy-Stockfish analyse, and a game against the computer', opt, async t => {
  const { p, log } = await launch(t, { engines: [sfake('yane', 'usi'), sfake('fairy', 'fairy'), fake('sf', 'Stockfish 19')], game: 'shogi' });
  assert.deepEqual((await p.locator('.chips > button').allInnerTexts()).map(x => x.trim()).filter(Boolean).sort(), ['Fairy-Stockfish 14', 'YaneuraOu 9']);
  await p.locator('.engine', { hasText: 'YaneuraOu 9' }).locator('ol > li').first().waitFor();
  await p.locator('.chips > button', { hasText: 'Fairy-Stockfish 14' }).click();
  await p.locator('.engine', { hasText: 'Fairy-Stockfish 14' }).locator('ol > li').first().waitFor();
  await until(() => logOf(log).some(l => l.startsWith('position sfen lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1')), 'the USI engine gets the SFEN');
  assert.ok(logOf(log).includes('setoption name UCI_Variant value shogi'));
  await p.keyboard.press('1');
  await p.waitForFunction(() => document.querySelectorAll('.moves .mv').length === 1);

  await p.getByRole('button', { name: 'Play', exact: true }).click();
  const d = p.locator('dialog[open]');
  const options = await d.getByLabel('Opponent').locator('option').allInnerTexts();
  assert.ok(options.includes('Fairy-Stockfish 14 · Elo 1400') && options.includes('YaneuraOu 9'), options.join(' | '));
  await d.getByLabel('Opponent').selectOption('eng:yane:');
  await d.getByRole('button', { name: 'Sente', exact: true }).click();
  await d.getByRole('button', { name: 'Begin', exact: true }).click();
  await p.locator('.match', { hasText: 'Your move' }).waitFor();
  await smove(p, 'c3', 'c4');
  await p.waitForFunction(() => document.querySelectorAll('.moves .mv').length === 2);
  await p.locator('.match', { hasText: 'Your move' }).waitFor();
  assert.equal((await moves(p))[0], '1.P-7f');
});

test('only shogi engines: on choosing the game the manager does not open by itself', opt, async t => {
  const { p } = await launch(t, { engines: [sfake('yane', 'usi')], game: 'shogi' });
  await p.locator('.engine', { hasText: 'YaneuraOu 9' }).locator('ol > li').first().waitFor();
  assert.equal(await p.locator('dialog[open]').count(), 0);
});

/** Centre of a draughts square (10×10), with White at the bottom. */
async function dpoint(p: Awaited<ReturnType<typeof launch>>['p'], sq: string) {
  const b = (await p.locator('cg-board').boundingBox())!, w = b.width / 10, h = b.height / 10;
  return [b.x + (sq.charCodeAt(0) - 97 + .5) * w, b.y + (10 - Number(sq.slice(1)) + .5) * h] as const;
}
async function dmove(p: Awaited<ReturnType<typeof launch>>['p'], from: string, to: string) {
  await p.mouse.click(...await dpoint(p, from)); await p.mouse.click(...await dpoint(p, to));
}

test('draughts: numbered 10×10 board, compulsory capture, choice between two captures, pasted PDN', opt, async t => {
  const { p, resize } = await launch(t, { engines: [fake('sf')], game: 'draughts' });
  assert.equal(await p.locator('cg-board piece').count(), 40);
  assert.equal(await p.locator('coords').count(), 0, 'square numbers are in the drawing, no letters');
  const w = (await p.locator('.boardrow .wrap').boundingBox())!;
  assert.ok(Math.abs(w.width / w.height - 1) < .02, `square: ${w.width}×${w.height}`);
  for (const [x, y] of [[1366, 768], [1920, 1080]]) {
    await resize(x, y); await p.waitForTimeout(200);
    const over = await p.evaluate(() => { const l = document.querySelector('.left')!; return [l.scrollHeight - l.clientHeight, l.scrollWidth - l.clientWidth]; });
    assert.deepEqual(over.map(v => v <= 1), [true, true], `board column at ${x}×${y}: ${over}`);
  }
  await verdict(p).getByText('No engine installed for Draughts').waitFor();
  assert.ok(await p.getByRole('button', { name: 'Copy PDN', exact: true }).isVisible(), 'draughts games are PDN');
  // The manager explains how to get Scan.
  await p.getByRole('button', { name: 'Manage engines' }).click();
  await p.locator('dialog[open]').getByText('scripts/scan-linux.sh').waitFor();
  await p.locator('dialog[open]').getByRole('button', { name: 'Close', exact: true }).click();

  await dmove(p, 'd4', 'e5'); await p.locator('.moves .cur', { hasText: '32-28' }).waitFor();
  await dmove(p, 'g7', 'f6'); await p.locator('.moves .cur', { hasText: '19-23' }).waitFor();
  // Capturing is compulsory: only the capturing man can move.
  await dmove(p, 'a3', 'b4'); await p.waitForTimeout(300);
  assert.equal((await moves(p)).length, 2, 'a move without capture does not count');
  await dmove(p, 'e5', 'g7'); await p.locator('.moves .cur', { hasText: '28x19' }).waitFor();
  await dmove(p, 'h8', 'f6'); await p.locator('.moves .cur', { hasText: '14x23' }).waitFor();
  assert.deepEqual(await moves(p), ['1.32-28', '19-23', '2.28x19', '14x23']);
  await p.waitForFunction(() => document.querySelectorAll('cg-board piece').length === 38); // captured pieces disappear
  const saved = () => p.evaluate(() => JSON.parse(localStorage.getItem('chess-gui-draughts') ?? '{}').pgn as string | undefined);
  await until(async () => /GameType "20"[\s\S]*14x23/.test(await saved() ?? ''), 'game saved');

  // Flipping the board turns the numbers too.
  const bg = () => p.evaluate(() => getComputedStyle(document.querySelector('cg-board')!).backgroundImage);
  const before = await bg(); await p.keyboard.press('f');
  await until(async () => (await bg()) !== before, 'numbers flipped');
  await p.keyboard.press('f');

  // Two king captures from the same square to the same square: you choose which pieces to take.
  await loadText(p, 'W:WK39:B20,23,24,34,45:H0:F62');
  await dmove(p, 'g3', 'e5');
  const d = p.getByRole('dialog', { name: 'Which capture?' });
  const choices = (await d.getByRole('button', { name: /^Takes/ }).allInnerTexts()).map(x => x.trim());
  assert.deepEqual(choices.sort(), ['Takes 20, 23, 34', 'Takes 23, 24, 34']);
  await d.getByRole('button', { name: 'Takes 20, 23, 34' }).click();
  await p.locator('.moves .cur', { hasText: '39x25x14x28' }).waitFor();

  await loadText(p, '[GameType "20"]\n1. 32-28 19-23 2. 28x19 14x23 2-0');
  assert.deepEqual(await moves(p), ['1.32-28', '19-23', '2.28x19', '14x23']);
  await loadText(p, 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
  await p.getByText('This is not a Draughts position.').waitFor();
});

test('draughts with its Hub engine: analysis, line played with the key, and a game against the computer', opt, async t => {
  const { p, log } = await launch(t, { engines: [dfake('scan'), fake('sf', 'Stockfish 19')], game: 'draughts' });
  assert.deepEqual((await p.locator('.chips > button').allInnerTexts()).map(x => x.trim()).filter(Boolean), ['Scan 3.0']);
  await p.locator('.engine', { hasText: 'Scan 3.0' }).locator('ol > li').first().waitFor();
  await until(() => logOf(log).some(l => l.startsWith('pos pos=Wbbbbbbbbbbbbbbbbbbbbeeeeeeeeeewwwwwwwwwwwwwwwwwwww')), 'Scan gets the Hub position');
  assert.ok(logOf(log).includes('go analyze'));
  await p.keyboard.press('1');
  await p.waitForFunction(() => document.querySelectorAll('.moves .mv').length === 1);
  assert.match((await moves(p))[0], /^1\.\d+-\d+$/);

  await p.getByRole('button', { name: 'Play', exact: true }).click();
  const d = p.locator('dialog[open]');
  await d.getByLabel('Opponent').selectOption('eng:scan:');
  await d.getByRole('button', { name: 'White', exact: true }).click();
  await d.getByRole('button', { name: 'Begin', exact: true }).click();
  await p.locator('.match', { hasText: 'Your move' }).waitFor();
  await dmove(p, 'd4', 'e5');
  await p.waitForFunction(() => document.querySelectorAll('.moves .mv').length === 2);
  await p.locator('.match', { hasText: 'Your move' }).waitFor();
  assert.equal((await moves(p))[0], '1.32-28');
});

test('chess variants: chosen at startup, crazyhouse with pieces in hand dropped by clicking, Fairy-Stockfish analyses them', opt, async t => {
  const fz = { ...fake('fz', 'Fairy-Stockfish 14', '--variants'), game: 'crazyhouse' as const, dialect: { variant: 'crazyhouse' } };
  const { p, log } = await launch(t, { engines: [fz, fake('sf', 'Stockfish 19')], game: false });
  await card(p, 'chess').click(); await p.getByText('Chess: which variant?').waitFor();
  assert.deepEqual((await p.locator('.picker [data-variant] .name').allInnerTexts()).slice(0, 9),
    ['Standard', 'Fischer Random', 'Crazyhouse', 'Atomic', 'King of the hill', 'Three-check', 'Horde', 'Racing kings', 'Antichess']);
  await p.locator('.picker [data-variant="crazyhouse"]').click(); await p.locator('.boardrow').waitFor();
  assert.deepEqual((await p.locator('.chips > button').allInnerTexts()).map(x => x.trim()).filter(Boolean), ['Fairy-Stockfish 14'], 'only the variants engine');
  await p.locator('.engine ol > li').first().waitFor();
  assert.ok(logOf(log).includes('setoption name UCI_Variant value crazyhouse'));
  for (const [a, b] of [['e2', 'e4'], ['d7', 'd5'], ['e4', 'd5'], ['g8', 'f6']]) await move(p, a, b);
  await p.waitForFunction(() => document.querySelectorAll('.moves .mv').length === 4);
  const white = p.getByRole('group', { name: 'Pieces in hand for White' }), black = p.getByRole('group', { name: 'Pieces in hand for Black' });
  await white.getByRole('button', { name: 'Pawn in hand: 1' }).waitFor();
  assert.ok(await black.getByRole('button', { name: 'Pawn in hand: 0' }).isDisabled());
  // The pawn cannot be dropped on the eighth rank (g8 is empty after Nf6): the board stays as it was.
  await white.getByRole('button', { name: 'Pawn in hand: 1' }).click(); await p.mouse.click(...await square(p, 'g8'));
  await p.waitForTimeout(300); assert.equal((await moves(p)).length, 4); assert.equal(await p.locator('cg-board piece').count(), 31);
  // The same by dragging: chessground would put it there, but the board goes back to how it was.
  const b = (await white.getByRole('button', { name: 'Pawn in hand: 1' }).boundingBox())!;
  await p.mouse.drag(b.x + b.width / 2, b.y + b.height / 2, ...await square(p, 'g8'));
  await p.waitForTimeout(300); assert.equal((await moves(p)).length, 4);
  await p.waitForFunction(() => document.querySelectorAll('cg-board piece:not(.ghost)').length === 31 && ![...document.querySelectorAll('cg-board piece')].some(e => (e as HTMLElement & { cgKey?: string }).cgKey === 'g8'));
  await white.getByRole('button', { name: 'Pawn in hand: 1' }).click(); await p.mouse.click(...await square(p, 'e6'));
  await p.waitForFunction(() => document.querySelectorAll('.moves .mv').length === 5);
  assert.equal((await moves(p))[4], '3.P@e6');
  await white.getByRole('button', { name: 'Pawn in hand: 0' }).waitFor();
  await until(() => logOf(log).some(l => / moves e2e4 d7d5 e4d5 g8f6 P@e6$/.test(l)), 'the engine gets the dropped piece');
  // Back at the choice, chess has the focus, and among the variants crazyhouse does.
  await p.getByRole('button', { name: 'Change game' }).click(); await p.getByText('What are you playing?').waitFor();
  assert.ok(await card(p, 'chess').evaluate(e => e === document.activeElement));
  await p.keyboard.press('Enter'); await p.getByText('Chess: which variant?').waitFor();
  assert.ok(await p.locator('.picker [data-variant="crazyhouse"]').evaluate(e => e === document.activeElement));
  await p.locator('.picker [data-variant="3check"]').click(); await p.locator('.boardrow').waitFor();
  await p.locator('.names', { hasText: 'Checks needed to win: White 3 · Black 3' }).waitFor();
  await verdict(p).getByText('No engine installed for Three-check').waitFor();
});

test('a Fairy-Stockfish variant chosen from the chess card loads its rules first', opt, async t => {
  // A fresh start: nothing has loaded ffish yet, and chess itself does not need it.
  const { p } = await launch(t, { game: false });
  await card(p, 'chess').click(); await p.getByText('Chess: which variant?').waitFor();
  await p.locator('.picker [data-variant="5check"]').click();
  await p.locator('.boardrow').waitFor();
  assert.equal(await p.locator('.picker .bad').count(), 0);
  assert.equal(await p.locator('cg-board piece').count(), 32);
});

test('big chess and Seirawan: board of the right size, compound pieces, incoming piece chosen in the dialog', opt, async t => {
  const fz = (id: string, variant = id) => ({ ...fake(`fz-${id}`, 'Fairy-Stockfish 14', '--variants'), game: id as 'capablanca', dialect: { variant } });
  const { p, log } = await launch(t, { engines: [fz('capablanca'), fz('seirawan'), fake('sf', 'Stockfish 19')], game: false });
  await card(p, 'capablanca').click(); await p.getByText('Big chess: which variant?').waitFor();
  assert.deepEqual((await p.locator('.picker [data-variant] .name').allInnerTexts()).slice(0, 3), ['Capablanca', 'Capahouse', 'Gothic']);
  await p.locator('.picker [data-variant="capablanca"]').click(); await p.locator('.boardrow').waitFor();
  assert.equal(await p.locator('cg-board piece').count(), 40);
  // Every piece has its drawing, the archbishop and the chancellor too.
  assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('cg-board piece')].filter(e => getComputedStyle(e).backgroundImage === 'none').length), 0);
  const ratio = await p.evaluate(() => { const r = document.querySelector('cg-board')!.getBoundingClientRect(); return Math.round(r.width / r.height * 100) / 100; });
  assert.equal(ratio, 1.25, '10×8');
  await p.locator('.engine ol > li').first().waitFor();
  assert.ok(logOf(log).includes('setoption name UCI_Variant value capablanca'));
  await p.mouse.click(...await square(p, 'i1', 10, 8)); await p.mouse.click(...await square(p, 'h3', 10, 8));
  await p.waitForFunction(() => document.querySelectorAll('.moves .mv').length === 1);
  assert.deepEqual(await moves(p), ['1.Nh3']);
  // Seirawan: moving a piece off the first rank, you choose what comes in.
  await p.getByRole('button', { name: 'Change game' }).click(); await card(p, 'chess').click();
  await p.locator('.picker [data-variant="seirawan"]').click(); await p.locator('.boardrow').waitFor();
  const white = p.getByRole('group', { name: 'Pieces in hand for White' });
  await p.locator('.boardrow .pocket piece.h-piece.white').waitFor();
  await move(p, 'g1', 'f3');
  const pick = p.getByRole('dialog', { name: 'Choose the piece' });
  assert.deepEqual(await pick.locator('button').allInnerTexts().then(x => x.length), 4);
  await pick.getByRole('button', { name: 'Hawk' }).click();
  await p.waitForFunction(() => document.querySelectorAll('.moves .mv').length === 1);
  assert.deepEqual(await moves(p), ['1.Nf3/H']);
  await until(() => logOf(log).some(l => / moves g1f3h$/.test(l)), 'the engine gets the move with the incoming piece');
  await white.locator('piece.h-piece.white[data-nb="0"]').waitFor();
});

test('old and Asian chess: its card with makruk first, makruk\'s board and pieces, courier on 12×8, the engine gets the variant', opt, async t => {
  const fz = (id: string, variant = id) => ({ ...fake(`fz-${id}`, 'Fairy-Stockfish 14', '--variants'), game: id as 'makruk', dialect: { variant } });
  const { p, log } = await launch(t, { engines: [fz('makruk'), fz('courier'), fz('aiwok', 'ai-wok')], game: false });
  await card(p, 'makruk').click(); await p.getByText('Old and Asian chess: which variant?').waitFor();
  assert.deepEqual((await p.locator('.picker [data-variant] .name').allInnerTexts()).slice(0, 3), ['Makruk', 'Makpong', 'Cambodian chess']);
  await p.locator('.picker [data-variant="makruk"]').click(); await p.locator('.boardrow').waitFor();
  assert.equal(await p.locator('cg-board piece').count(), 32);
  assert.equal(await p.evaluate(() => [...document.querySelectorAll('cg-board piece')].filter(e => getComputedStyle(e).backgroundImage === 'none').length), 0, 'every piece drawn');
  await p.locator('.engine ol > li').first().waitFor();
  assert.ok(logOf(log).includes('setoption name UCI_Variant value makruk'));
  // The traditional Thai set by default, Western pieces with a button; the choice is kept.
  const met = () => p.evaluate(() => getComputedStyle(document.querySelector('cg-board piece.m-piece.white') as Element).backgroundImage);
  const thai = await met(), western = p.getByRole('button', { name: 'Western pieces' });
  assert.equal(await western.getAttribute('aria-pressed'), 'false');
  await western.click();
  await p.waitForFunction(t => getComputedStyle(document.querySelector('cg-board piece.m-piece.white') as Element).backgroundImage !== t, thai);
  assert.equal(await western.getAttribute('aria-pressed'), 'true');
  await p.getByRole('button', { name: 'Change game' }).click(); await pickGame(p, 'chess');
  assert.equal(await p.getByRole('button', { name: 'Western pieces' }).count(), 0, 'not in chess');
  await p.getByRole('button', { name: 'Change game' }).click(); await pickGame(p, 'makruk', 'makruk');
  assert.notEqual(await met(), thai, 'still Western');
  await western.click();
  await p.waitForFunction(t => getComputedStyle(document.querySelector('cg-board piece.m-piece.white') as Element).backgroundImage === t, thai);
  // Pawns start on the third rank.
  await move(p, 'e3', 'e4');
  await p.waitForFunction(() => document.querySelectorAll('.moves .mv').length === 1);
  assert.deepEqual(await moves(p), ['1.e4']);
  // Courier: a board 12 files wide.
  await p.getByRole('button', { name: 'Change game' }).click(); await card(p, 'makruk').click();
  await p.locator('.picker [data-variant="courier"]').click(); await p.locator('.boardrow').waitFor();
  const ratio = await p.evaluate(() => { const r = document.querySelector('cg-board')!.getBoundingClientRect(); return Math.round(r.width / r.height * 100) / 100; });
  assert.equal(ratio, 1.5, '12×8');
  assert.equal(await p.locator('cg-board piece').count(), 48);
  await until(() => logOf(log).includes('setoption name UCI_Variant value courier'), 'the engine gets courier');
});

test('duck chess: the move, then the duck on a highlighted square; janggi passes with a button; walls are drawn', opt, async t => {
  const { p } = await launch(t, { engines: [fake('sf')], game: 'chess', variant: 'duck' });
  await move(p, 'e2', 'e4');
  await p.locator('.walls [data-wall]').first().waitFor();
  assert.equal(await p.locator('.walls [data-wall]').count(), 32, 'any empty square');
  assert.deepEqual(await moves(p), [], 'not played yet');
  await p.mouse.click(...await square(p, 'e5'));
  await p.waitForFunction(() => document.querySelectorAll('.moves .mv').length === 1);
  assert.deepEqual(await moves(p), ['1.e4,e5']);
  // The duck: a picture on its square, not an empty one.
  assert.match(await p.locator('cg-board piece._-piece').evaluate(e => getComputedStyle(e).backgroundImage), /^url\("data:image\/svg/);
  assert.equal(await p.locator('.walls').count(), 0);
  // Janggi: passing is a button, and the turn goes to Han.
  await p.getByRole('button', { name: 'Change game' }).click(); await pickGame(p, 'xiangqi', 'janggi');
  await p.getByRole('button', { name: 'Pass', exact: true }).click();
  await p.waitForFunction(() => document.querySelectorAll('.moves .mv').length === 1);
  // Omicron: the squares beyond the board are walls, drawn as stone.
  await p.getByRole('button', { name: 'Change game' }).click(); await pickGame(p, 'capablanca', 'omicron');
  assert.equal(await p.locator('cg-board piece._-piece').count(), 36);
});

test('duck chess with Fairy-Stockfish: its lines (a move, then where the duck goes) are shown, with arrows', opt, async t => {
  const duck = { ...fake('fairy-duck', 'Fairy-Stockfish 231226 LB', '--variants'), source: 'fairy-duck', game: 'duck' as const, dialect: { variant: 'duck' } };
  const { p } = await launch(t, { engines: [duck], game: 'chess', variant: 'duck' });
  await p.locator('.engine ol > li').first().waitFor();
  assert.match(await p.locator('.engine ol > li').first().innerText(), /,/, 'the duck is part of the move');
  assert.ok(await p.locator('.arrows polygon').count() >= 1, 'arrows drawn');
  // And where the duck goes: a ring on its square, for the move of the arrow.
  const best = await p.locator('.arrows polygon[data-move]').first().getAttribute('data-move');
  assert.match(best ?? '', /,/);
  assert.equal(await p.locator(`.arrows circle.wallmark[data-wall-of="${best}"]`).count(), 1, 'a ring where the duck goes');
  // Arrow and ring go in pairs: the same line number on both.
  const to = /^[a-z]\d+([a-z]\d+)/.exec(best ?? '')?.[1];
  assert.match(await p.locator(`.arrows text[data-tag-of="${to}"]`).evaluate(e => e.textContent) ?? '', /^1(,|$)/, 'the best line\'s number at its arrival square');
  assert.match(await p.locator('.arrows text[data-tags-of]').first().evaluate(e => e.textContent) ?? '', /\b1\b/);
  assert.equal(await p.locator('main [role=alert]').count(), 0);
});

test('language: English by default, Italian chosen on the start page stays, and old Italian storage keys are carried over', opt, async t => {
  const one = await launch(t, { engines: [fake('sf')], game: false });
  await one.p.getByText('What are you playing?').waitFor();
  assert.equal(await one.p.evaluate(() => document.documentElement.lang), 'en');
  // As an older version would have left it: last game under its Italian key.
  await one.p.evaluate(() => localStorage.setItem('chess-gui-gioco', 'shogi'));
  await one.p.getByLabel('Language').selectOption('it');
  await one.p.getByText('A che cosa giochi?').waitFor(); await one.reloaded();
  assert.deepEqual(await one.p.evaluate(() => [document.documentElement.lang, document.title, localStorage.getItem('chess-gui-game'), localStorage.getItem('chess-gui-gioco')]), ['it', 'Hess', 'shogi', null]);
  assert.ok(await card(one.p, 'shogi').evaluate(e => e === document.activeElement), 'the old key chose the game in focus');
  await one.close(); // straight away: WebKit writes localStorage late, page.json does not lose it
  const { p } = await launch(t, { dir: one.dir });
  await p.getByRole('button', { name: 'Gestisci motori' }).waitFor();
  await p.keyboard.press('m'); await p.locator('.hint', { hasText: /Minaccia|Nessuna minaccia seria/ }).waitFor();
});

test('closing the window right after a move loses nothing: the page data is in page.json before the window goes', opt, async t => {
  const one = await launch(t, { engines: [fake('sf')] });
  await move(one.p, 'e2', 'e4'); await one.p.locator('.moves .mv', { hasText: 'e4' }).waitFor();
  await one.quit(); // at once, no waiting
  assert.match(readFileSync(join(one.dir, 'page.json'), 'utf8'), /e4/);
  const { p } = await launch(t, { dir: one.dir });
  await p.locator('.moves .mv', { hasText: 'e4' }).waitFor();
});
