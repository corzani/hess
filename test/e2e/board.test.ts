import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { fake, logOf, maias, tmp, until } from '../support/util.ts';
import { launch, loadText, move, moves, pickGame, tab, verdict } from './app.ts';

const opt = { timeout: 60_000 };

test('si apre, analizza, e una mossa sulla scacchiera fa ripartire l\'analisi', opt, async t => {
  const { p } = await launch(t, { engines: [fake('sf', 'Stockfish 19', '--prefer', 'e2e4')] });
  await verdict(p).getByText('e4').first().waitFor();
  await p.locator('.engine .state', { hasText: 'Pensa' }).waitFor();
  assert.equal(await p.locator('.engine ol > li').count(), 3, 'tre linee');
  assert.ok(await p.locator('.arrows polygon').count() >= 1, 'frecce disegnate');
  await move(p, 'd2', 'd4');
  await p.waitForFunction(() => document.querySelector('.moves .cur')?.textContent?.includes('d4'));
  assert.deepEqual(await moves(p), ['1.d4']);
  await p.locator('.engine ol .first', { hasText: '1…' }).first().waitFor(); // ora pensa per il nero
});
test('tastiera: avanti, indietro, inizio, fine, gira, pausa, gioca la prima linea', opt, async t => {
  const { p } = await launch(t, { engines: [fake('sf', 'Stockfish 19', '--prefer', 'e2e4')] });
  await loadText(p, '1. d4 d5 2. c4 e6 *');
  const cur = () => p.locator('.moves .cur').allInnerTexts().then(x => x.join('').replace(/\s+/g, ''));
  await p.keyboard.press('ArrowDown'); assert.equal(await cur(), 'e6');
  await p.keyboard.press('ArrowLeft'); assert.equal(await cur(), '2.c4');
  await p.keyboard.press('ArrowUp'); assert.equal(await cur(), '');
  await p.keyboard.press('ArrowRight'); assert.equal(await cur(), '1.d4');
  await p.keyboard.press('Home'); await p.keyboard.press('f'); await p.locator('.orientation-black').waitFor();
  await verdict(p).getByText('e4').first().waitFor();
  await p.keyboard.press('1'); await p.locator('.moves .var', { hasText: 'e4' }).waitFor(); // diventa una variante
  await p.keyboard.press('a'); await verdict(p).getByText('Analisi in pausa.').waitFor(); assert.equal(await p.locator('.engine').count(), 0);
  await p.keyboard.press('a'); await p.locator('.engine').waitFor();
  await p.getByRole('button', { name: 'Elimina variante' }).click(); assert.equal(await p.locator('.moves .var').count(), 0);
});
test('dopo un PGN, o riaprendo l\'app, una mossa diversa diventa una variante visibile e salvata', opt, async t => {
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
test('importazione: FEN, PGN, più partite, e testo sbagliato', opt, async t => {
  const { p } = await launch(t, { engines: [fake('sf')] });
  const alert = p.locator('main [role=alert]');
  await loadText(p, 'ciao'); await alert.getByText('Non riconosco né una FEN né un PGN').waitFor();
  await p.locator('.import textarea').fill('8/8/8/8/8/8/8/8 w - - 0 1'); await p.getByRole('button', { name: 'Carica', exact: true }).click(); await alert.getByText('FEN non valida').waitFor();
  await loadText(p, '[White "Anna"]\n[Black "Bo"]\n[Result "1-0"]\n\n1. e4 e5 1-0\n\n[White "Ciro"]\n[Black "Dan"]\n\n1. c4 *');
  assert.equal(await alert.count(), 0, 'l\'errore sparisce');
  assert.deepEqual(await moves(p), ['1.e4', 'e5']);
  await p.getByLabel('Partita', { exact: true }).selectOption('1'); assert.deepEqual(await moves(p), ['1.c4']);
  await loadText(p, '4k3/8/8/8/8/8/4P3/4K3 b - - 0 12'); await p.locator('.engine ol .first', { hasText: '12…' }).first().waitFor();
  await p.getByRole('button', { name: 'Nuova' }).click(); assert.equal(await moves(p).then(m => m.length), 0);
});
test('incollare ovunque carica la posizione; nei campi di testo no', opt, async t => {
  const { p } = await launch(t, { engines: [fake('sf')] });
  const paste = (sel: string, text: string) => p.evaluate(([s, x]) => { const d = new DataTransfer(); d.setData('text', x); document.querySelector(s)!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); }, [sel, text]);
  await paste('main', '1. g3 *'); await p.locator('.moves .mv').first().waitFor(); assert.deepEqual(await moves(p), ['1.g3']);
  await p.getByRole('button', { name: 'Importa' }).click(); await paste('.import textarea', '1. b3 *'); assert.deepEqual(await moves(p), ['1.g3']);
});
test('fine partita: matto, stallo e materiale insufficiente, senza motori al lavoro', opt, async t => {
  const { p } = await launch(t, { engines: [fake('sf')] });
  await loadText(p, '1. f3 e5 2. g4 Qh4# 0-1'); await p.keyboard.press('End'); await verdict(p).getByText('Scacco matto: vince il nero.').waitFor();
  assert.equal(await p.locator('.engine').count(), 0);
  await loadText(p, '7k/5Q2/6K1/8/8/8/8/8 b - - 0 1'); await verdict(p).getByText('Stallo: patta.').waitFor();
  await loadText(p, '4k3/8/8/8/8/8/8/4K3 w - - 0 1'); await verdict(p).getByText('Materiale insufficiente per dare matto: patta.').waitFor();
});
test('promozione: si sceglie il pezzo, o si annulla', opt, async t => {
  const { p } = await launch(t, { engines: [fake('sf')] });
  await loadText(p, '7k/P7/8/8/8/8/8/K7 w - - 0 1');
  await move(p, 'a7', 'a8'); await p.getByRole('button', { name: 'Annulla' }).click(); assert.equal((await moves(p)).length, 0);
  await move(p, 'a7', 'a8'); await p.getByRole('button', { name: 'Cavallo' }).click(); await p.locator('.moves .mv').first().waitFor(); assert.deepEqual(await moves(p), ['1.a8=♘']);
});
test('controprova: la mossa che perde un pezzo viene smascherata', opt, async t => {
  const { p } = await launch(t, { engines: [fake('sf')] });
  await loadText(p, 'rnbqkbnr/ppp1pppp/8/3p4/8/3Q4/PPPP1PPP/RNB1KBNR w KQkq - 0 1');
  await verdict(p).getByText(/Controprova fallita: ♕xd5 perde per ♕xd5/).waitFor();
  await verdict(p).locator('.lead.struck').waitFor();
});
test('minaccia e valore pezzi', opt, async t => {
  const { p } = await launch(t, { engines: [fake('sf')] });
  await p.keyboard.press('v'); await p.locator('.badge').first().waitFor(); assert.equal(await p.locator('.badge').count(), 30);
  const box = (await p.locator('.wrap').boundingBox())!, on = (x: number, y: number) => p.mouse.move(box.x + box.width * (x + .5) / 8, box.y + box.height * (y + .5) / 8);
  await on(3, 0); await p.locator('.why', { hasText: 'Donna d8' }).locator('tr', { hasText: 'Una donna a inizio partita' }).waitFor();
  for (const [x, y] of [[0, 0], [7, 0], [0, 7], [7, 7], [3, 6], [4, 1]]) {
    await on(x, y); const b = (await p.locator('.why').boundingBox())!;
    assert.ok(b.x >= box.x - 1 && b.y >= box.y - 1 && b.x + b.width <= box.x + box.width + 1 && b.y + b.height <= box.y + box.height + 1, `riquadro dentro la scacchiera: ${x},${y}`);
  }
  await on(4, 0); assert.equal(await p.locator('.why').count(), 0, 'il re non ha valore'); await on(3, 4); assert.equal(await p.locator('.why').count(), 0);
  await on(4, 6); await p.locator('.why').waitFor(); await move(p, 'e2', 'e4'); await p.waitForFunction(() => document.querySelector('.moves .cur')?.textContent?.includes('e4'));
  await p.keyboard.press('ArrowLeft'); await p.locator('.badge').first().waitFor();
  await p.keyboard.press('v'); assert.equal(await p.locator('.badge').count(), 0);
  await loadText(p, 'rnbqkbnr/ppp1pppp/8/4p3/3Q4/8/PPP1PPPP/RNB1KBNR w KQkq - 0 1');
  await p.keyboard.press('m'); await p.locator('.hint', { hasText: 'Minaccia ♕xd4' }).waitFor();
});
test('due motori in disaccordo: commento e tabella', opt, async t => {
  const { p } = await launch(t, { engines: [fake('sf', 'Stockfish 19', '--prefer', 'e2e4'), fake('r', 'Reckless 1', '--prefer', 'd2d4')] });
  await p.locator('.chips button', { hasText: 'Stockfish' }).and(p.locator('[aria-pressed=true]')).waitFor(); // al primo avvio si accende da solo
  await p.locator('.chips button', { hasText: 'Reckless' }).click();
  await verdict(p).getByText('Reckless 1 preferisce d4.').waitFor();
  assert.equal(await p.locator('.engine').count(), 2);
  await tab(p, 'Confronto'); const row = p.locator('tbody tr', { hasText: 'd4' }); assert.match(await row.innerText(), /1°/);
});
test('un motore che va in crash lo dice e non ferma gli altri', opt, async t => {
  const { p } = await launch(t, { engines: [fake('sf'), fake('r', 'Reckless 1', '--crash-on', '4P3')] });
  await p.locator('.chips button', { hasText: 'Reckless' }).click(); await p.locator('.engine .state', { hasText: 'Pensa' }).nth(1).waitFor();
  await move(p, 'e2', 'e4');
  await p.getByText('Il motore si è fermato (uscito con codice 3)').waitFor();
  await p.locator('.engine', { hasText: 'Stockfish' }).locator('ol > li').first().waitFor();
  await p.keyboard.press('ArrowLeft'); await p.locator('.engine', { hasText: 'Reckless' }).locator('ol > li').first().waitFor();
});
test('revisione della partita: trova la svista e la segna fra le mosse', opt, async t => {
  const { p } = await launch(t, { engines: [fake('sf')] });
  await loadText(p, '1. f3 e5 2. g4 Qh4# 0-1');
  await tab(p, 'Partita'); await p.getByRole('button', { name: 'Analizza partita' }).click(); await p.getByRole('button', { name: 'Rianalizza' }).waitFor({ timeout: 20_000 });
  assert.deepEqual(await moves(p), ['1.f3', 'e5', '2.g4??', '♕h4#']);
  await p.getByText(/Bianco:.*sviste 1, errori 0/).waitFor();
});
test('disposizione: niente di tagliato, e con una partita lunga scorre solo l\'elenco delle mosse', opt, async t => {
  const { resize, p } = await launch(t, { engines: [fake('sf'), ...maias(tmp(), [1100, 1300, 1500, 1700, 1900])] });
  const size = async (w: number, h: number) => { await resize(w, h); await p.waitForTimeout(200); };
  const box = (q: string) => p.evaluate(x => { const e = document.querySelector(x)!, r = e.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, h: r.height, over: e.scrollHeight - e.clientHeight, wide: e.scrollWidth - e.clientWidth }; }, q);
  await loadText(p, Array.from({ length: 40 }, (_, i) => `${2 * i + 1}. Nf3 Nf6 ${2 * i + 2}. Ng1 Ng8`).join(' ') + ' *'); await p.keyboard.press('End'); await p.locator('.humans tbody tr').first().waitFor();
  for (const [w, h] of [[1400, 900], [1366, 768], [1920, 1080], [1000, 800]]) {
    await size(w, h);
    for (const q of ['main', '.setup', '.controls', '.mid', '.analysis', '.extra', '.right', '.humans .scroll']) { const { wide } = await box(q); assert.ok(wide <= 1, `${q} troppo largo a ${w}: +${wide}`); }
    const bar = await box('.setup'); for (const q of ['.left', '.mid', '.right']) assert.ok((await box(q)).top >= bar.bottom, `la barra sta sopra a ${q} a ${w}`);
    if (w >= 1366) { assert.ok(bar.h < 60, `barra su una riga a ${w}`); assert.ok((await box('.controls')).h < 50, `pulsanti su una riga a ${w}`); }
    const m = await box('.moves'), c = await box('.moves .cur'); assert.ok(c.top >= m.top - 1 && c.bottom <= m.bottom + 1, `mossa corrente in vista a ${w}`);
    if (w === 1400) assert.ok(m.over > 0, 'scorre l\'elenco');
    if (w > 1080) {
      const all = await Promise.all(['.analysis', '.game', '.extra', '.left'].map(box));
      assert.ok(all.every(x => x.bottom <= h), `tutto dentro la finestra a ${w}`); assert.ok(all[3].over <= 1, `scacchiera e pulsanti interi a ${w}`);
      assert.ok(Math.abs(all[0].top - all[1].top) <= 1 && Math.abs(all[0].bottom - all[2].bottom) <= 1, `blocchi allineati a ${w}`);
      for (const n of ['Confronto', 'Nel tempo', 'Partita', 'Chi la trova?']) { await tab(p, n); assert.deepEqual([(await box('.game')).h, (await box('.extra')).h], [all[1].h, all[2].h], `la scheda ${n} non sposta nulla`); }
      await p.locator('.humans tbody tr').first().waitFor();
    }
  }
});
test('la barra in alto sta su una riga a 1366 pixel anche con sei motori dai nomi lunghi', opt, async t => {
  const names = ['Stockfish 19', 'Reckless 1', 'Berserk 13', 'Viridithas 19', 'PlentyChess 6', 'Stormphrax 7'];
  const { resize, p } = await launch(t, { engines: names.map((n, i) => fake(`m${i}`, n)) });
  await resize(1366, 768); await p.waitForTimeout(200);
  for (const n of ['Cambia gioco', 'Gestisci motori']) await p.getByRole('button', { name: n }).waitFor();
  const h = await p.evaluate(() => document.querySelector('.setup')!.getBoundingClientRect().height);
  assert.ok(h < 60, `barra alta ${h}: è andata a capo`);
});
test('alla riapertura ritrova partita e scelte', opt, async t => {
  const one = await launch(t, { engines: [fake('sf')] });
  await loadText(one.p, '1. e4 c5 *'); await one.p.getByLabel('Linee').selectOption('5'); await one.p.waitForTimeout(300); await one.close();
  const { p } = await launch(t, { dir: one.dir });
  assert.deepEqual(await moves(p), ['1.e4', 'c5']); assert.equal(await p.getByLabel('Linee').inputValue(), '5');
});
test('Fischer Random si sceglie all\'avvio: partita sua, «Nuova» a caso, numero a scelta, il motore la analizza, arrocco col re sulla torre', opt, async t => {
  const log = join(tmp(), 'l'), { p } = await launch(t, { engines: [fake('sf', 'Stockfish 19', '--log', log)], variant: '960' });
  const number = async () => Number(/n\. (\d+)/.exec(await p.locator('.names', { hasText: 'Fischer Random n.' }).innerText())![1]);
  const first = await number();
  assert.ok(first >= 0 && first <= 959 && first !== 518);
  // Il finto motore, come Stockfish, esce se riceve il 960 senza UCI_Chess960: qui deve pensare.
  await p.locator('.engine ol > li').first().waitFor();
  assert.ok(logOf(log).includes('setoption name UCI_Chess960 value true'));
  // «Nuova» ne dà un'altra a caso (se per caso esce la stessa, si riprova).
  await until(async () => { await p.getByRole('button', { name: 'Nuova', exact: true }).click(); return await number() !== first; }, 'nuova posizione');
  await p.getByRole('button', { name: 'Scegli numero' }).click();
  await p.getByLabel('Numero della posizione (0–959)').fill('1000'); assert.ok(await p.getByRole('button', { name: 'Inizia', exact: true }).isDisabled());
  await p.getByLabel('Numero della posizione (0–959)').fill('959'); await p.getByRole('button', { name: 'Inizia', exact: true }).click();
  assert.equal(await number(), 959);
  await until(() => logOf(log).some(l => l.startsWith('position fen rkrnnqbb/pppppppp/8/8/8/8/PPPPPPPP/RKRNNQBB w KQkq - 0 1')), 'posizione 959 al motore');
  // Gli scacchi classici hanno la loro partita, senza nulla del 960; tornando, la 959 è ancora lì.
  await p.getByRole('button', { name: 'Cambia gioco' }).click(); await pickGame(p, 'chess', 'standard');
  assert.equal(await p.locator('.names', { hasText: 'Fischer Random' }).count(), 0);
  assert.equal(await p.getByRole('button', { name: 'Scegli numero' }).count(), 0);
  await p.getByRole('button', { name: 'Cambia gioco' }).click(); await pickGame(p, 'chess', '960');
  assert.equal(await number(), 959);
  // Re in b1, torri in a1 e h1: re sulla torre h1 = arrocco corto; b1c1 resterebbe una mossa del re.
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
test('aperture: il nome sopra le mosse, la teoria nella sua scheda, una mossa dalla lista, e dove si esce dal libro', opt, async t => {
  const { p } = await launch(t, { engines: [fake('sf')] });
  await move(p, 'e2', 'e4'); await move(p, 'c7', 'c5');
  await p.locator('.names.opening', { hasText: 'B20 Sicilian Defense' }).waitFor();
  await tab(p, 'Aperture');
  await p.locator('.book .now', { hasText: 'Sicilian Defense' }).waitFor();
  const first = p.locator('.book li button').first();
  await p.locator('.book li button', { hasText: 'Sicilian Defense: Smith-Morra Gambit' }).waitFor();
  assert.match((await p.locator('.book li button').allInnerTexts())[0], /^2\.♘f3/);
  await first.click();
  assert.deepEqual(await moves(p), ['1.e4', 'c5', '2.♘f3']);
  await move(p, 'h7', 'h5');
  await p.locator('.book', { hasText: 'Fuori dal libro da 2…h5' }).waitFor();
  await p.getByRole('button', { name: 'Torna all\'ultima posizione con nome' }).click();
  await p.waitForFunction(() => document.querySelector('.moves .cur')?.textContent?.includes('♘f3'));
  await p.locator('.book li button').first().waitFor();
  // Nel Fischer Random la scheda non c'è.
  await p.getByRole('button', { name: 'Cambia gioco' }).click(); await pickGame(p, 'chess', '960');
  assert.equal(await p.locator('.tabs button', { hasText: 'Aperture' }).count(), 0);
  assert.equal(await p.locator('.names.opening').count(), 0);
});
