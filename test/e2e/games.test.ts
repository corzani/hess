import test from 'node:test';
import assert from 'node:assert/strict';
import { fake, logOf, sfake, until, xfake } from '../support/util.ts';
import { launch, loadText, move, moves, pickGame, verdict } from './app.ts';

const opt = { timeout: 60_000 };
const card = (p: Awaited<ReturnType<typeof launch>>['p'], id: string) => p.locator(`.picker [data-game="${id}"]`);

test('all\'avvio si sceglie il gioco: scacchi, xiangqi e shogi, e nessun motore al lavoro prima', opt, async t => {
  const { p, log } = await launch(t, { engines: [fake('sf', 'Stockfish 19', '--prefer', 'e2e4')], game: false });
  await p.getByText('A che cosa giochi?').waitFor();
  for (const g of ['chess', 'xiangqi', 'shogi']) assert.ok(await card(p, g).isEnabled(), g);
  assert.match(await card(p, 'shogi').innerText(), /scacchi giapponesi/);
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

/** Centro di un punto della scacchiera dello xiangqi (9×10), col Rosso in basso. */
async function point(p: Awaited<ReturnType<typeof launch>>['p'], sq: string) {
  const b = (await p.locator('cg-board').boundingBox())!, w = b.width / 9, h = b.height / 10;
  return [b.x + (sq.charCodeAt(0) - 97 + .5) * w, b.y + (10 - Number(sq.slice(1)) + .5) * h] as const;
}
async function xmove(p: Awaited<ReturnType<typeof launch>>['p'], from: string, to: string) {
  await p.mouse.click(...await point(p, from)); await p.mouse.click(...await point(p, to));
}

test('xiangqi: scacchiera 9×10, mosse col mouse, i motori degli scacchi restano fuori, partite separate', opt, async t => {
  const { p, log, dir, resize } = await launch(t, { engines: [fake('sf', 'Stockfish 19', '--prefer', 'e2e4')], game: 'xiangqi' });
  assert.equal(await p.locator('cg-board piece').count(), 32);
  const b = (await p.locator('cg-board').boundingBox())!;
  assert.ok(Math.abs(b.width / b.height - .9) < .02, `proporzioni 9×10: ${b.width}×${b.height}`);
  // Niente che esca dalla colonna della scacchiera, e coordinate al loro posto (a–i in basso, 1–10 di lato).
  for (const [w, h] of [[1366, 768], [1400, 900], [1920, 1080]]) {
    await resize(w, h); await p.waitForTimeout(200);
    const over = await p.evaluate(() => { const l = document.querySelector('.left')!; return [l.scrollHeight - l.clientHeight, l.scrollWidth - l.clientWidth]; });
    assert.deepEqual(over.map(x => x <= 1), [true, true], `colonna della scacchiera a ${w}×${h}: ${over}`);
  }
  const box = await p.locator('cg-board').boundingBox();
  const coords = await p.evaluate(() => [...document.querySelectorAll('coords')].map(c => { const r = c.getBoundingClientRect(); return { cls: c.className, text: (c as HTMLElement).innerText.replace(/\s+/g, ''), top: r.top, bottom: r.bottom, left: r.left, right: r.right }; }));
  for (const c of coords) assert.ok(c.top >= box!.y - 1 && c.bottom <= box!.y + box!.height + 1 && c.left >= box!.x - 1 && c.right <= box!.x + box!.width + 1, `coordinate dentro la scacchiera: ${JSON.stringify(c)}`);
  assert.deepEqual(coords.map(c => c.text).sort(), ['12345678910', 'abcdefghi']);
  assert.equal(await p.locator('.chips button[aria-pressed]').count(), 0, 'nessun motore degli scacchi in alto');
  await verdict(p).getByText('Nessun motore installato per Xiangqi').waitFor();
  for (const n of ['Minaccia', 'Valore pezzi']) assert.equal(await p.getByRole('button', { name: n }).count(), n === 'Valore pezzi' ? 0 : 1, n);
  assert.equal(await p.locator('.tabs button', { hasText: 'Chi la trova?' }).count(), 0, 'Maia è solo per gli scacchi');
  // Cannone al centro, poi il cavallo nero dalla decima traversa.
  await xmove(p, 'h3', 'e3'); await p.locator('.moves .cur', { hasText: 'Che3' }).waitFor();
  await xmove(p, 'h10', 'g8'); await p.locator('.moves .cur', { hasText: 'Hg8' }).waitFor();
  await xmove(p, 'a1', 'a5'); // illegale: il carro non salta il pedone
  assert.deepEqual(await moves(p), ['1.Che3', 'Hg8']);
  assert.ok(!logOf(log).some(l => l.startsWith('position')), 'Stockfish non ha ricevuto posizioni di xiangqi');
  const saved = () => p.evaluate(() => JSON.parse(localStorage.getItem('chess-gui-xiangqi') ?? '{}').pgn as string | undefined);
  await until(async () => /Variant "xiangqi"[\s\S]*1\. Che3 Hg8/.test(await saved() ?? ''), 'partita salvata');
  // Gli scacchi hanno la loro partita, e tornando allo xiangqi la sua è ancora lì.
  await p.getByRole('button', { name: 'Cambia gioco' }).click(); await pickGame(p, 'chess');
  assert.deepEqual(await moves(p), []); assert.equal(await p.locator('cg-board piece').count(), 32);
  await p.getByRole('button', { name: 'Cambia gioco' }).click(); await pickGame(p, 'xiangqi');
  assert.deepEqual(await moves(p), ['1.Che3', 'Hg8']);
  assert.ok(dir);
});

test('xiangqi: FEN e PGN incollati, fine partita col matto', opt, async t => {
  const { p } = await launch(t, { engines: [fake('sf')], game: 'xiangqi' });
  await loadText(p, '[Variant "xiangqi"]\n\n1. C2=5 Hg8 2. Hc3 *');
  assert.deepEqual(await moves(p), ['1.Che3', 'Hg8', '2.Hc3']);
  await loadText(p, '3k5/4R4/3R5/9/9/9/9/9/9/4K4 b - - 0 1');
  await verdict(p).getByText('Scacco matto: vince il rosso.').waitFor();
  await loadText(p, 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
  await p.getByText('Questa non è una posizione di Xiangqi.').waitFor();
});

test('xiangqi con i suoi motori: analisi di Pikafish e Fairy-Stockfish, minaccia, e una partita contro il computer', opt, async t => {
  const { p, log } = await launch(t, { engines: [xfake('pika', 'pikafish'), xfake('fairy', 'fairy'), fake('sf', 'Stockfish 19')], game: 'xiangqi' });
  // In alto solo i motori dello xiangqi; entrambi analizzano la posizione iniziale.
  assert.deepEqual((await p.locator('.chips > button').allInnerTexts()).map(x => x.trim()).filter(Boolean).sort(), ['Fairy-Stockfish 14', 'Pikafish 2026']);
  await p.locator('.engine', { hasText: 'Pikafish 2026' }).locator('ol > li').first().waitFor();
  await p.locator('.chips > button', { hasText: 'Fairy-Stockfish 14' }).click();
  await p.locator('.engine', { hasText: 'Fairy-Stockfish 14' }).locator('ol > li').first().waitFor();
  await until(() => logOf(log).some(l => l === 'setoption name UCI_Variant value xiangqi'), 'Fairy-Stockfish sa che variante giocare');
  // La linea 1 si gioca col tasto: la mossa arriva tradotta e legale.
  await p.keyboard.press('1');
  await p.waitForFunction(() => document.querySelectorAll('.moves .mv').length === 1);
  await until(() => logOf(log).some(l => /^position fen \S+ w - - 0 1 moves [a-i]\d[a-i]\d$/.test(l)), 'Pikafish riceve le traverse da 0');
  assert.ok(!logOf(log).some(l => l.startsWith('position') && l.includes('rnbqkbnr')), 'nessuna posizione degli scacchi');
  // Minaccia: chiesta al motore dello xiangqi, non a Stockfish.
  await p.getByRole('button', { name: 'Minaccia' }).click();
  await p.locator('.hint', { hasText: /Minaccia|Nessuna minaccia seria/ }).waitFor();
  await p.getByRole('button', { name: 'Minaccia' }).click();

  // Il gestore mostra i motori di questo gioco, non quelli degli scacchi.
  await p.getByRole('button', { name: 'Gestisci motori' }).click();
  const nav = (await p.locator('dialog[open] nav .item > span').allInnerTexts()).map(x => x.trim());
  // Il catalogo dello xiangqi, più il finto Pikafish che qui conta come aggiunto dal disco; Stockfish 19 (scacchi) no.
  assert.deepEqual(nav, ['Pikafish', 'Fairy-Stockfish', 'Pikafish 2026'], nav.join(' | '));
  await p.keyboard.press('Escape');
  await p.waitForFunction(() => !document.querySelector('dialog[open]'));

  // Partita: Fairy-Stockfish ha i livelli, Pikafish gioca a piena forza.
  await p.getByRole('button', { name: 'Gioca', exact: true }).click();
  const d = p.locator('dialog[open]');
  const options = await d.getByLabel('Avversario').locator('option').allInnerTexts();
  assert.ok(options.includes('Fairy-Stockfish 14 · Elo 1400') && options.includes('Pikafish 2026'), options.join(' | '));
  assert.ok(!options.some(o => /Stockfish 19|Maia/.test(o)), 'niente motori né Maia degli scacchi');
  await d.getByLabel('Avversario').selectOption('eng:fairy:1400');
  await d.getByRole('button', { name: 'Rosso', exact: true }).click();
  await d.getByRole('button', { name: 'Inizia', exact: true }).click();
  await p.locator('.match', { hasText: 'Tocca a te' }).waitFor();
  await xmove(p, 'h3', 'e3');
  await p.waitForFunction(() => document.querySelectorAll('.moves .mv').length === 2);
  await p.locator('.match', { hasText: 'Tocca a te' }).waitFor();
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

test('shogi: scacchiera 9×9 con i pezzi in mano, promozione a scelta, paracadutaggio, KIF incollato', opt, async t => {
  const { p, resize } = await launch(t, { engines: [fake('sf')], game: 'shogi' });
  assert.equal(await p.locator('dialog[open]').count(), 0, 'il gestore non si apre: ci sono motori (degli scacchi)');
  assert.equal(await p.locator('cg-board piece').count(), 40);
  assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('.pocket')].map(x => x.querySelectorAll('piece').length)), [7, 7]);
  const w = (await p.locator('.boardrow .wrap').boundingBox())!;
  assert.ok(Math.abs(w.width / w.height - 9 / 11) < .02, `9 colonne e 9+2 righe: ${w.width}×${w.height}`);
  for (const [x, y] of [[1366, 768], [1400, 900], [1920, 1080]]) {
    await resize(x, y); await p.waitForTimeout(200);
    const over = await p.evaluate(() => { const l = document.querySelector('.left')!; return [l.scrollHeight - l.clientHeight, l.scrollWidth - l.clientWidth]; });
    assert.deepEqual(over.map(v => v <= 1), [true, true], `colonna della scacchiera a ${x}×${y}: ${over}`);
  }
  // Come si legge: 9…1 da sinistra a destra in alto, a…i dall'alto in basso a destra.
  const at = await p.evaluate(() => Object.fromEntries([...document.querySelectorAll('coords coord')].map(c => { const r = c.getBoundingClientRect(); return [(c as HTMLElement).innerText.trim(), [r.x, r.y]]; })));
  assert.ok(at['9'][0] < at['1'][0] && at['a'][1] < at['i'][1], JSON.stringify(at));
  await verdict(p).getByText('Nessun motore installato per Shogi').waitFor();

  await smove(p, 'c3', 'c4'); await p.locator('.moves .cur', { hasText: 'P-7f' }).waitFor();
  await smove(p, 'g7', 'g6'); await p.locator('.moves .cur', { hasText: 'P-3d' }).waitFor();
  // L'alfiere entra nella zona: si sceglie se promuovere.
  await smove(p, 'b2', 'h8');
  await p.getByRole('dialog', { name: 'Promuovere il pezzo?' }).getByRole('button', { name: 'Promuovi', exact: true }).click();
  await p.locator('.moves .cur', { hasText: 'Bx2b+' }).waitFor();
  await smove(p, 'g9', 'h8'); await p.locator('.moves .cur', { hasText: 'Sx2b' }).waitFor();
  // Il Sente ha un alfiere in mano e lo paracaduta in 5e.
  const hand = p.locator('.pocket.bottom piece.b-piece');
  assert.equal(await hand.getAttribute('data-nb'), '1');
  await hand.click(); await p.mouse.click(...await spoint(p, 'e5'));
  await p.locator('.moves .cur', { hasText: 'B*5e' }).waitFor();
  assert.equal(await hand.getAttribute('data-nb'), '0');
  assert.deepEqual(await moves(p), ['1.P-7f', 'P-3d', '2.Bx2b+', 'Sx2b', '3.B*5e']);
  const saved = () => p.evaluate(() => JSON.parse(localStorage.getItem('chess-gui-shogi') ?? '{}').pgn as string | undefined);
  await until(async () => /Variant "shogi"[\s\S]*B\*5e/.test(await saved() ?? ''), 'partita salvata');

  await loadText(p, '手合割：平手\n先手：山田\n後手：田中\n   1 ７六歩(77)\n   2 ３四歩(33)\n   3 ２二角成(88)\n   4 同　銀(31)\n   5 投了\n');
  assert.deepEqual(await moves(p), ['1.P-7f', 'P-3d', '2.Bx2b+', 'Sx2b']);
  await loadText(p, 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
  await p.getByText('Questa non è una posizione di Shogi.').waitFor();
});

test('shogi con i suoi motori: un motore USI e Fairy-Stockfish analizzano, e si gioca contro il computer', opt, async t => {
  const { p, log } = await launch(t, { engines: [sfake('yane', 'usi'), sfake('fairy', 'fairy'), fake('sf', 'Stockfish 19')], game: 'shogi' });
  assert.deepEqual((await p.locator('.chips > button').allInnerTexts()).map(x => x.trim()).filter(Boolean).sort(), ['Fairy-Stockfish 14', 'YaneuraOu 9']);
  await p.locator('.engine', { hasText: 'YaneuraOu 9' }).locator('ol > li').first().waitFor();
  await p.locator('.chips > button', { hasText: 'Fairy-Stockfish 14' }).click();
  await p.locator('.engine', { hasText: 'Fairy-Stockfish 14' }).locator('ol > li').first().waitFor();
  await until(() => logOf(log).some(l => l.startsWith('position sfen lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1')), 'il motore USI riceve lo SFEN');
  assert.ok(logOf(log).includes('setoption name UCI_Variant value shogi'));
  await p.keyboard.press('1');
  await p.waitForFunction(() => document.querySelectorAll('.moves .mv').length === 1);

  await p.getByRole('button', { name: 'Gioca', exact: true }).click();
  const d = p.locator('dialog[open]');
  const options = await d.getByLabel('Avversario').locator('option').allInnerTexts();
  assert.ok(options.includes('Fairy-Stockfish 14 · Elo 1400') && options.includes('YaneuraOu 9'), options.join(' | '));
  await d.getByLabel('Avversario').selectOption('eng:yane:');
  await d.getByRole('button', { name: 'Sente', exact: true }).click();
  await d.getByRole('button', { name: 'Inizia', exact: true }).click();
  await p.locator('.match', { hasText: 'Tocca a te' }).waitFor();
  await smove(p, 'c3', 'c4');
  await p.waitForFunction(() => document.querySelectorAll('.moves .mv').length === 2);
  await p.locator('.match', { hasText: 'Tocca a te' }).waitFor();
  assert.equal((await moves(p))[0], '1.P-7f');
});

test('solo motori di shogi: alla scelta del gioco il gestore non si apre da sé', opt, async t => {
  const { p } = await launch(t, { engines: [sfake('yane', 'usi')], game: 'shogi' });
  await p.locator('.engine', { hasText: 'YaneuraOu 9' }).locator('ol > li').first().waitFor();
  assert.equal(await p.locator('dialog[open]').count(), 0);
});
