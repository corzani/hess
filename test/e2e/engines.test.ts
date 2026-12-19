import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Release } from '../../core/catalog.ts';
import { alive, fake, hubScript, logOf, maias, posix, script, serve, tmp, until, writeExe } from '../support/util.ts';
import { launch, tab, verdict, type Page } from './app.ts';

const opt = { timeout: 60_000 };
const openManager = async (p: Page, name: string) => {
  if (!await p.locator('dialog[open]').isVisible()) await p.getByRole('button', { name: 'Gestisci motori' }).click();
  await p.locator('nav .item', { hasText: name }).first().click(); await p.locator('.detail h2', { hasText: name }).waitFor();
};

test('primo avvio senza motori: si apre da solo il gestore, e ogni motore ha la sua scheda', opt, async t => {
  const { p } = await launch(t);
  await p.locator('dialog[open]').waitFor();
  const names = (await p.locator('nav .item > span').allInnerTexts());
  assert.deepEqual(names.slice(0, 7), ['Stockfish', 'Leela Chess Zero', 'Stormphrax', 'PlentyChess', 'Viridithas', 'Reckless', 'Berserk']);
  for (const n of names.slice(0, 7)) { await openManager(p, n); assert.ok((await p.locator('.detail > p').first().innerText()).length > 10); }
  await openManager(p, 'Stockfish'); assert.match(await p.locator('.detail .act button').first().innerText(), /^Installa la 19 \(\d+ MB\)$/);
  await p.getByRole('button', { name: 'Chiudi', exact: true }).click(); await verdict(p).getByText('Nessun motore installato').waitFor();
});
test('se il download non riesce lo dice, e si può chiudere l\'avviso e riprovare', opt, async t => {
  const { p, data } = await launch(t);
  await openManager(p, 'Stockfish'); await p.getByRole('button', { name: /^Installa la 19/ }).click();
  await p.locator('.detail [role=alert]', { hasText: 'Non riuscito' }).waitFor(); assert.equal(data().engines.length, 0);
  await p.locator('.detail [role=alert] button').click(); assert.equal(await p.locator('.detail [role=alert]').count(), 0);
  await p.getByRole('button', { name: /^Installa la 19/ }).waitFor();
});
test('impostazioni di un motore: si salvano, arrivano al motore, si ripristinano', opt, async t => {
  const { p, log, data } = await launch(t, { engines: [fake('stockfish')] });
  await openManager(p, 'Stockfish'); await p.getByLabel(/^Livello Elo/).waitFor();
  await p.getByLabel(/^Limita la forza/).check(); await p.getByLabel(/^Livello Elo/).fill('1500'); await p.getByLabel(/^Livello Elo/).blur();
  await p.locator('#thr').selectOption('1'); await p.getByText('Opzioni avanzate (1)').click(); await p.getByLabel('Style').selectOption('Risky');
  await until(() => data().engines[0].options?.Style, 'impostazioni salvate');
  assert.deepEqual([data().engines[0].options, data().engines[0].threads], [{ UCI_LimitStrength: 'true', UCI_Elo: '1500', Style: 'Risky' }, 1]);
  await until(() => logOf(log).includes('setoption name Style value Risky'), 'opzioni al motore');
  await p.getByRole('button', { name: 'Ripristina predefinite' }).click();
  await until(() => !data().engines[0].options && !data().engines[0].threads, 'ripristino'); assert.equal(await p.getByLabel(/^Livello Elo/).inputValue(), '1320');
});
test('cambiare impostazioni a raffica durante l\'analisi non produce errori (bug "setOption")', opt, async t => {
  const { p, log } = await launch(t, { engines: [fake('stockfish', 'Stockfish 19', '--slow', '60')] });
  await p.keyboard.press('m'); await openManager(p, 'Stockfish'); await p.locator('#thr').waitFor(); await p.getByLabel('Style').waitFor({ state: 'attached' });
  for (let i = 0; i < 12; i++) { await p.locator('#o-UCI_LimitStrength').setChecked(i % 2 === 0); await p.waitForTimeout(i * 12); }
  await p.keyboard.press('Escape'); await p.locator('.engine ol > li').first().waitFor();
  await p.waitForTimeout(1200); assert.equal(await p.locator('main [role=alert]').count(), 0);
  assert.ok(alive(log).length <= 2, 'solo analisi e domande brevi');
});
test('versione nuova: si prova, "Valore pezzi" perde solo il confronto fra case, e se il ritorno fallisce resta quella', { ...opt, skip: process.platform !== 'linux' || process.arch !== 'x64' }, async t => {
  const d = tmp(), src = join(d, 'stockfish'), name = 'stockfish-linux-x86-64-universal.tar.gz'; mkdirSync(src);
  writeExe(join(src, 'stockfish-linux'), script('Stockfish 20', '--eval', 'new')); execFileSync('tar', ['czf', join(d, name), '-C', d, 'stockfish']);
  const body = readFileSync(join(d, name)), s = await serve({ '/sf': body }); t.after(() => s.close());
  const r: Release = { tag_name: 'sf_20', draft: false, prerelease: false, assets: [{ name, size: body.length, digest: 'sha256:' + createHash('sha256').update(body).digest('hex'), browser_download_url: s.url + '/sf' }] };
  const { p, data } = await launch(t, { engines: [{ ...fake('stockfish'), version: '19', options: { UCI_Elo: '1700' } }], releases: { stockfish: [r] } });
  await openManager(p, 'Stockfish'); await p.getByRole('button', { name: /^Prova la 20/ }).click();
  await p.getByText('Stai usando la 20, non ancora provata').waitFor(); await p.getByText('"Valore pezzi" non confronta più le case').waitFor();
  assert.deepEqual([data().engines[0].version, data().engines[0].noEval, data().engines[0].options], ['20', true, { UCI_Elo: '1700' }]);
  await p.getByRole('button', { name: /^Torna alla 19/ }).click(); await p.locator('.detail [role=alert]', { hasText: 'Non riuscito' }).waitFor(); assert.equal(data().engines[0].version, '20');
  await p.keyboard.press('Escape'); await p.getByRole('button', { name: 'Valore pezzi' }).click(); await p.locator('.badge').first().waitFor();
  await p.locator('.hint', { hasText: 'non permette il confronto fra case' }).waitFor(); assert.equal(await p.locator('.badge', { hasText: /[▲▼]/ }).count(), 0);
  await p.locator('.chips button', { hasText: 'Stockfish 20' }).waitFor(); await p.locator('.engine ol > li').first().waitFor();
});
test('motore dal disco: aggiunto, usato, e rimosso solo dopo conferma senza toccare il file', { ...opt, skip: !posix }, async t => {
  const { pick, p, data } = await launch(t), file = writeExe(join(tmp(), 'mio'), script('MioMotore 1'));
  await pick(file);
  await openManager(p, 'Stockfish'); await p.getByRole('button', { name: 'Aggiungi da file…' }).click();
  await openManager(p, 'MioMotore 1'); await p.keyboard.press('Escape'); await p.locator('.engine', { hasText: 'MioMotore 1' }).locator('ol > li').first().waitFor();
  await openManager(p, 'MioMotore 1'); await p.getByRole('button', { name: 'Rimuovi' }).click(); assert.equal(data().engines.length, 1);
  await p.getByRole('button', { name: 'Confermi la rimozione?' }).click(); await until(() => !data().engines.length, 'rimosso'); assert.ok(readFileSync(file).length);
  await pick('/bin/true');
  await p.getByRole('button', { name: 'Aggiungi da file…' }).click(); await p.locator('nav [role=alert]', { hasText: 'non sembra un motore UCI' }).waitFor();
});
test('Scan dal disco nella dama: l\'app lo avvia con "hub", lo collauda e lo usa per l\'analisi', { ...opt, skip: !posix }, async t => {
  const { pick, p, data } = await launch(t, { game: 'draughts' }), file = writeExe(join(tmp(), 'scan'), hubScript('--name', 'Scan'));
  await pick(file);
  if (!await p.locator('dialog[open]').isVisible()) await p.getByRole('button', { name: 'Gestisci motori' }).click();
  await p.getByRole('button', { name: 'Aggiungi da file…' }).click();
  await until(() => data().engines?.[0]?.name === 'Scan 3.0' && data().engines[0], 'Scan in elenco', 20_000);
  assert.deepEqual([data().engines[0].args, data().engines[0].game], [['hub'], 'draughts']);
  await p.keyboard.press('Escape'); await p.locator('.engine', { hasText: 'Scan 3.0' }).locator('ol > li').first().waitFor();
});
test('Leela su Linux: spiega cosa manca, e le reti si sbloccano indicando lc0', { ...opt, skip: process.platform !== 'linux' }, async t => {
  const { pick, p } = await launch(t), file = writeExe(join(tmp(), 'lc0'), script('Lc0 v0.32.1', '--weights'));
  await openManager(p, 'Leela Chess Zero'); await p.getByText('non pubblica un eseguibile per Linux').waitFor();
  assert.ok(await p.locator('.net button').first().isDisabled());
  await pick(file);
  await p.getByRole('button', { name: 'Indica il file lc0…' }).click(); await p.getByText('Versione 0.32.1').waitFor(); assert.ok(await p.locator('.net button').first().isEnabled());
});
test('"Chi la trova?": percentuali per livello, mossa giocabile, si spegne e resta spento', opt, async t => {
  const one = await launch(t, { engines: [fake('sf', 'Stockfish 19', '--prefer', 'e2e4'), ...maias(tmp(), [1100, 1900])] }), p = one.p, box = p.locator('.humans');
  await box.locator('tbody tr').first().waitFor(); assert.deepEqual(await box.locator('thead th').allInnerTexts(), ['Mossa', '1100', '1900', 'Costa']);
  await box.locator('tbody tr', { hasText: 'migliore' }).getByRole('button', { name: 'e4' }).waitFor();
  assert.match(await box.locator('tbody tr', { hasText: 'a3' }).innerText(), /44%\s+76%/);
  await p.waitForFunction(() => [...document.querySelectorAll('.humans .cost')].every(c => /\d/.test(c.textContent!))); // anche le mosse fuori dalle linee hanno un costo
  await box.getByRole('button', { name: 'a3' }).click(); await p.locator('.moves .mv', { hasText: 'a3' }).waitFor(); await box.locator('tbody tr', { hasText: 'a6' }).waitFor();
  await p.keyboard.press('u'); assert.equal(await box.count(), 0); await p.locator('.evo').waitFor(); await p.waitForTimeout(300); await one.close();
  const two = await launch(t, { dir: one.dir }); await two.p.locator('.engine ol > li').first().waitFor(); assert.equal(await two.p.locator('.humans').count(), 0);
});
test('la freccia di Maia resta anche quando la sua mossa è fra quelle di Stockfish', opt, async t => {
  // Stesso finto motore: Maia sceglie e4, che per Stockfish è la prima o la seconda linea.
  for (const prefer of ['e2e4', 'a2a3']) {
    const x = await launch(t, { engines: [fake('sf', 'Stockfish 19', '--prefer', prefer), ...maias(tmp(), [1500], '--prefer', 'a2a4')] }), p = x.p;
    await p.locator('.chips button', { hasText: 'Maia 1500' }).click();
    const count = (n: number) => p.locator(`.arrows [data-color="${n}"]`).count();
    for (let i = 0; i < 4; i++) { await p.waitForFunction(() => [1, 2].every(n => document.querySelector(`.arrows [data-color="${n}"]`))); await p.waitForTimeout(400); assert.ok(await count(2) === 1 && await count(1) >= 1, `giro ${i}`); await p.keyboard.press('1'); await p.waitForTimeout(150); }
    await x.close();
  }
});
test('"Come cambia idea": anche chi risponde subito, come Maia, ha la sua linea da un bordo all\'altro', opt, async t => {
  const { p } = await launch(t, { engines: [fake('sf'), ...maias(tmp(), [1500])] });
  await p.locator('.chips button', { hasText: 'Maia 1500' }).click();
  await tab(p, 'Nel tempo'); const line = p.locator('.evo .rest[data-engine="net-maia-1500"]'); await line.waitFor({ state: 'attached' }); await p.waitForTimeout(600);
  const [a, b] = await line.evaluate(e => [Number(e.getAttribute('x1')), Number(e.getAttribute('x2'))]); assert.ok(b - a > 150, `${a}–${b}`);
  await p.locator('.evo svg').hover({ position: { x: 120, y: 60 } }); await p.locator('.evo .tip', { hasText: /50% .*Maia 1500/ }).waitFor(); // dal suo 30/40/30, non dai pedoni
  await p.locator('.evo', { hasText: 'Maia dà un giudizio solo' }).waitFor(); assert.equal(await line.getAttribute('stroke-dasharray'), null);
});
test('due Maia si distinguono dal nome, e mostrano percentuali invece di pedoni', opt, async t => {
  const { p } = await launch(t, { engines: [fake('sf'), ...maias(tmp(), [1500, 1900])] });
  for (const n of ['Maia 1500', 'Maia 1900']) await p.locator('.chips button', { hasText: n }).click();
  await tab(p, 'Confronto'); const box = p.locator('.compare'); await box.locator('thead', { hasText: 'Maia 1900' }).waitFor();
  assert.deepEqual((await box.locator('thead th').allInnerTexts()).map(x => x.trim()), ['Mossa', 'Stockfish', 'Maia 1500', 'Maia 1900']);
  await tab(p, 'Nel tempo');
  for (const n of ['Maia 1500', 'Maia 1900']) {
    await p.locator('.evo .lab', { hasText: n }).waitFor();
    const scores = (await p.locator('.engine', { hasText: n }).locator('.score').allInnerTexts()).map(x => x.trim()); assert.deepEqual(scores, ['50%', '2°', '3°']);
  }
  // Da sola guida lei: anche il verdetto parla in percentuale.
  await p.locator('.chips button', { hasText: 'Stockfish' }).click(); await p.locator('.chips button', { hasText: 'Maia 1900' }).click();
  await verdict(p).locator('.lead', { hasText: /^50%/ }).waitFor();
});
test('senza reti Maia, "Chi la trova?" porta alla scheda di Leela', opt, async t => {
  const { p } = await launch(t, { engines: [fake('sf')] });
  await tab(p, 'Chi la trova?'); await p.getByRole('button', { name: 'Installa le reti Maia' }).click(); await p.locator('.detail h2', { hasText: 'Leela Chess Zero' }).waitFor(); await p.getByRole('button', { name: /^Installale tutte/ }).waitFor();
});
test('impostazioni comuni: valgono e restano', opt, async t => {
  const { p, data } = await launch(t, { engines: [fake('stockfish')] });
  await openManager(p, 'Impostazioni comuni'); await p.getByLabel('Memoria per motore').selectOption('512'); await p.getByLabel('Thread in totale').fill('1'); await p.getByLabel('Thread in totale').blur();
  await until(() => data().hash === 512 && data().threads === 1, 'salvate');
});
test('chiudendo la finestra l\'app esce e non lascia motori accesi', opt, async t => {
  const x = await launch(t, { engines: [fake('stockfish', 'Stockfish 19', '--stubborn')] });
  await x.p.locator('.engine ol > li').first().waitFor(); assert.ok(alive(x.log).length >= 1);
  await x.quit();
  assert.deepEqual(alive(x.log), []);
});
test('sicurezza: la pagina non esce dalla sua cartella, non avvia programmi qualsiasi e non naviga altrove', opt, async t => {
  const { p, dir, data } = await launch(t, { engines: [fake('stockfish')] });
  const refused = (cmd: string, args: Record<string, unknown>) => p.evaluate(([c, a]) => (window as never as { __TAURI_INTERNALS__: { invoke(c: string, a: unknown): Promise<unknown> } }).__TAURI_INTERNALS__.invoke(c, a).then(() => '', e => String(e)), [cmd, args] as const);
  const list = (path: string) => JSON.stringify({ threads: 1, hash: 16, engines: [{ id: 'x', name: 'x', path, slot: 1 }] });
  for (const [cmd, args] of [
    ['write_text', { name: 'motori.json', body: list('/bin/sh') }], ['write_text', { name: '../x', body: '' }], ['write_text', { name: 'window.json', body: '' }],
    ['remove', { path: dir }], ['remove', { path: join(dir, 'motori.json') }], ['remove', { path: join(dir, 'engines', '..', 'motori.json') }], ['make_dir', { path: '/tmp/fuori' }],
    ['move_file', { from: join(dir, 'motori.json'), to: join(dir, 'engines', 'x') }], ['open_url', { url: 'https://example.com/' }], ['get_json', { url: 'https://example.com/' }],
  ] as const) assert.match(await refused(cmd, args), /non permesso/, cmd + JSON.stringify(args));
  assert.equal(data().engines[0].id, 'stockfish');
  await p.evaluate(() => { location.href = 'https://example.com/'; }); await p.waitForTimeout(300); assert.ok(p.url().startsWith('tauri://localhost'), p.url());
  assert.equal(await p.evaluate(() => typeof (globalThis as never as { process: unknown }).process), 'undefined');
});
test('copia, link esterni e riapertura con la stessa dimensione', opt, async t => {
  const x = await launch(t, { engines: [fake('stockfish')] }), { p } = x;
  await p.getByRole('button', { name: 'Copia FEN' }).click(); await p.getByText('FEN copiato').or(p.getByText('FEN copiata')).first().waitFor();
  await openManager(p, 'Stockfish'); await p.locator('.detail a').first().click(); await until(() => existsSync(join(x.dir, 'aperto')), 'link aperto');
  assert.match(readFileSync(join(x.dir, 'aperto'), 'utf8'), /^https:\/\/github\.com\/official-stockfish/); assert.equal(await p.evaluate(() => location.protocol), 'tauri:');
  await x.resize(1234, 777); await x.close(); const two = await launch(t, { dir: x.dir }); assert.deepEqual(await two.p.evaluate(() => [innerWidth, innerHeight]), [1234, 777]);
});
test('barra del titolo nostra: ingrandisce, ripristina, resta anche col gestore aperto, e chiude senza lasciare motori', opt, async t => {
  const x = await launch(t, { engines: [fake('stockfish')] }), { p } = x, size = () => p.evaluate(() => [innerWidth, innerHeight]), before = await size();
  const same = () => p.waitForFunction(([w, h]) => innerWidth === w && innerHeight === h, before), button = (name: string) => p.locator('.setup').locator(`[aria-label="${name}"]`);
  await button('Ingrandisci').click(); await button('Ripristina').waitFor(); await p.waitForFunction(w => innerWidth > w, before[0]);
  assert.deepEqual(await p.evaluate(() => [innerWidth, innerHeight]), [2400, 1400], 'ingrandita riempie lo schermo: nessuna barra del sistema'); // lo schermo finto in tauri.ts
  await button('Ripristina').click(); await button('Ingrandisci').waitFor(); await same();
  const full = () => p.evaluate(() => (window as never as { __TAURI_INTERNALS__: { invoke(c: string): Promise<void> } }).__TAURI_INTERNALS__.invoke('fullscreen'));
  await full(); await p.waitForFunction(() => innerHeight === 1400); await full(); await same();
  await openManager(p, 'Stockfish'); await p.locator('dialog .strip [aria-label="Chiudi la finestra"]').click(); await x.quit(); assert.deepEqual(alive(x.log), []);
});
test('tablebase: si scaricano dal gestore, i motori di scacchi le ricevono, e si tolgono con la cartella', { ...opt, skip: !posix }, async t => {
  const fix = new URL('../fixtures/syzygy/', import.meta.url).pathname, names = ['KRvK.rtbw', 'KRvK.rtbz', 'KQvK.rtbw', 'KQvK.rtbz'];
  const s = await serve(Object.fromEntries(names.map(n => [`/3-4-5-${n.endsWith('w') ? 'wdl' : 'dtz'}/${n}`, readFileSync(join(fix, n))])));
  t.after(() => s.close());
  const rows = names.map(n => { const b = readFileSync(join(fix, n)); return [n, b.length, createHash('sha256').update(b).digest('hex')]; });
  const { p, data, dir, log } = await launch(t, { engines: [fake('stockfish')], files: { 'tablebase-prova.json': JSON.stringify({ tables: { '345': rows, '6': [] }, base: s.url + '/' }) } });
  await openManager(p, 'Tablebase');
  await p.getByRole('button', { name: 'Installa', exact: true }).click();
  await p.locator('.detail .net', { hasText: 'Finali fino a 5 pezzi' }).getByText('Installate').waitFor();
  await p.locator('nav .item', { hasText: 'Fino a 5 pezzi' }).waitFor();
  assert.deepEqual(data().tablebase, { sets: ['345'] }); assert.ok(names.every(n => existsSync(join(dir, 'tablebase', n))));
  await p.keyboard.press('Escape'); await p.locator('.engine ol > li').first().waitFor();
  await until(() => logOf(log).includes(`setoption name SyzygyPath value ${join(dir, 'tablebase')}`), 'opzione al motore');
  await openManager(p, 'Tablebase');
  await p.getByRole('button', { name: 'Rimuovi' }).first().click(); await p.getByRole('button', { name: 'Rimuovere tutte le tablebase?' }).click();
  await until(() => !existsSync(join(dir, 'tablebase')), 'cartella tolta'); assert.equal(data().tablebase, undefined);
});
