import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { join } from 'node:path';
import { JANGGI_NET, XIANGQI_NET, type Release } from '../../core/catalog.ts';
import { alive, fake, hubScript, logOf, maias, posix, script, serve, tmp, until, writeExe } from '../support/util.ts';
import { must } from '../../shared/fp.ts';
import { launch, tab, verdict, type Page } from './app.ts';

const opt = { timeout: 60_000 };
const openManager = async (p: Page, name: string) => {
  if (!await p.locator('dialog[open]').isVisible()) await p.getByRole('button', { name: 'Manage engines' }).click();
  await p.locator('nav .item', { hasText: name }).first().click(); await p.locator('.detail h2', { hasText: name }).waitFor();
};

test('first start without engines: the manager opens by itself, and every engine has its page', opt, async t => {
  const { p } = await launch(t);
  await p.locator('dialog[open]').waitFor();
  const names = (await p.locator('nav .item > span').allInnerTexts());
  assert.deepEqual(names.slice(0, 7), ['Stockfish', 'Leela Chess Zero', 'Stormphrax', 'PlentyChess', 'Viridithas', 'Reckless', 'Berserk']);
  for (const n of names.slice(0, 7)) { await openManager(p, n); assert.ok((await p.locator('.detail > p').first().innerText()).length > 10); }
  await openManager(p, 'Stockfish'); assert.match(await p.locator('.detail .act button').first().innerText(), /^Install 19 \(\d+ MB\)$/);
  await p.getByRole('button', { name: 'Close', exact: true }).click(); await verdict(p).getByText('No engine installed').waitFor();
});
test('if the download fails it says so, and the notice can be closed and the download tried again', opt, async t => {
  const { p, data } = await launch(t);
  await openManager(p, 'Stockfish'); await p.getByRole('button', { name: /^Install 19/ }).click();
  await p.locator('.detail [role=alert]', { hasText: 'Failed' }).waitFor(); assert.equal(data().engines.length, 0);
  await p.locator('.detail [role=alert] button').click(); assert.equal(await p.locator('.detail [role=alert]').count(), 0);
  await p.getByRole('button', { name: /^Install 19/ }).waitFor();
});
test('engine settings: saved, sent to the engine, restored', opt, async t => {
  const { p, log, data } = await launch(t, { engines: [fake('stockfish')] });
  await openManager(p, 'Stockfish'); await p.getByLabel(/^Elo level/).waitFor();
  await p.getByLabel(/^Limit strength/).check(); await p.getByLabel(/^Elo level/).fill('1500'); await p.getByLabel(/^Elo level/).blur();
  await p.locator('#thr').selectOption('1'); await p.getByText('Advanced options (1)').click(); await p.getByLabel('Style').selectOption('Risky');
  await until(() => data().engines[0].options?.Style, 'settings saved');
  assert.deepEqual([data().engines[0].options, data().engines[0].threads], [{ UCI_LimitStrength: 'true', UCI_Elo: '1500', Style: 'Risky' }, 1]);
  await until(() => logOf(log).includes('setoption name Style value Risky'), 'options to the engine');
  await p.getByRole('button', { name: 'Restore defaults' }).click();
  await until(() => !data().engines[0].options && !data().engines[0].threads, 'restored'); assert.equal(await p.getByLabel(/^Elo level/).inputValue(), '1320');
});
test('changing settings in a burst during analysis gives no errors (the "setOption" bug)', opt, async t => {
  const { p, log } = await launch(t, { engines: [fake('stockfish', 'Stockfish 19', '--slow', '60')] });
  await p.keyboard.press('m'); await openManager(p, 'Stockfish'); await p.locator('#thr').waitFor(); await p.getByLabel('Style').waitFor({ state: 'attached' });
  for (let i = 0; i < 12; i++) { await p.locator('#o-UCI_LimitStrength').setChecked(i % 2 === 0); await p.waitForTimeout(i * 12); }
  await p.keyboard.press('Escape'); await p.locator('.engine ol > li').first().waitFor();
  await p.waitForTimeout(1200); assert.equal(await p.locator('main [role=alert]').count(), 0);
  assert.ok(alive(log).length <= 2, 'only analysis and short questions');
});
test('new version: tried, «Piece values» only loses the comparison between squares, and if going back fails it stays', { ...opt, skip: process.platform !== 'linux' || process.arch !== 'x64' }, async t => {
  const d = tmp(), src = join(d, 'stockfish'), name = 'stockfish-linux-x86-64-universal.tar.gz'; mkdirSync(src);
  writeExe(join(src, 'stockfish-linux'), script('Stockfish 20', '--eval', 'new')); execFileSync('tar', ['czf', join(d, name), '-C', d, 'stockfish']);
  const body = readFileSync(join(d, name)), s = await serve({ '/sf': body }); t.after(() => s.close());
  const r: Release = { tag_name: 'sf_20', draft: false, prerelease: false, assets: [{ name, size: body.length, digest: 'sha256:' + createHash('sha256').update(body).digest('hex'), browser_download_url: s.url + '/sf' }] };
  const { p, data } = await launch(t, { engines: [{ ...fake('stockfish'), version: '19', options: { UCI_Elo: '1700' } }], releases: { stockfish: [r] } });
  await openManager(p, 'Stockfish'); await p.getByRole('button', { name: /^Try 20/ }).click();
  await p.getByText('You are using 20, not yet tested').waitFor(); await p.getByText('«Piece values» no longer compares squares').waitFor();
  assert.deepEqual([data().engines[0].version, data().engines[0].noEval, data().engines[0].options], ['20', true, { UCI_Elo: '1700' }]);
  await p.getByRole('button', { name: /^Back to 19/ }).click(); await p.locator('.detail [role=alert]', { hasText: 'Failed' }).waitFor(); assert.equal(data().engines[0].version, '20');
  await p.keyboard.press('Escape'); await p.getByRole('button', { name: 'Piece values' }).click(); await p.locator('.badge').first().waitFor();
  await p.locator('.hint', { hasText: 'cannot compare squares' }).waitFor(); assert.equal(await p.locator('.badge', { hasText: /[▲▼]/ }).count(), 0);
  await p.locator('.chips button', { hasText: 'Stockfish 20' }).waitFor(); await p.locator('.engine ol > li').first().waitFor();
});
test('engine from disk: added, used, and removed only after confirmation without touching the file', { ...opt, skip: !posix }, async t => {
  const { pick, p, data } = await launch(t), file = writeExe(join(tmp(), 'mine'), script('MyEngine 1'));
  await pick(file);
  await openManager(p, 'Stockfish'); await p.getByRole('button', { name: 'Add from file…' }).click();
  await openManager(p, 'MyEngine 1'); await p.keyboard.press('Escape'); await p.locator('.engine', { hasText: 'MyEngine 1' }).locator('ol > li').first().waitFor();
  await openManager(p, 'MyEngine 1'); await p.getByRole('button', { name: 'Remove' }).click(); assert.equal(data().engines.length, 1);
  await p.getByRole('button', { name: 'Remove it?' }).click(); await until(() => !data().engines.length, 'removed'); assert.ok(readFileSync(file).length);
  await pick('/bin/true');
  await p.getByRole('button', { name: 'Add from file…' }).click(); await p.locator('nav [role=alert]', { hasText: 'does not look like a UCI' }).waitFor();
});
test('Scan from disk in draughts: the app starts it with "hub", tests it and uses it for analysis', { ...opt, skip: !posix }, async t => {
  const { pick, p, data } = await launch(t, { game: 'draughts' }), file = writeExe(join(tmp(), 'scan'), hubScript('--name', 'Scan'));
  await pick(file);
  if (!await p.locator('dialog[open]').isVisible()) await p.getByRole('button', { name: 'Manage engines' }).click();
  await p.getByRole('button', { name: 'Add from file…' }).click();
  await until(() => data().engines?.[0]?.name === 'Scan 3.0' && data().engines[0], 'Scan listed', 20_000);
  assert.deepEqual([data().engines[0].args, data().engines[0].game], [['hub'], 'draughts']);
  await p.keyboard.press('Escape'); await p.locator('.engine', { hasText: 'Scan 3.0' }).locator('ol > li').first().waitFor();
});
test('Leela on Linux: explains what is missing, and the nets unlock once lc0 is chosen', { ...opt, skip: process.platform !== 'linux' }, async t => {
  const { pick, p } = await launch(t), file = writeExe(join(tmp(), 'lc0'), script('Lc0 v0.32.1', '--weights'));
  await openManager(p, 'Leela Chess Zero'); await p.getByText('does not publish an executable for Linux').waitFor();
  assert.ok(await p.locator('.net button').first().isDisabled());
  await pick(file);
  await p.getByRole('button', { name: 'Choose the lc0 file…' }).click(); await p.getByText('Version 0.32.1').waitFor(); assert.ok(await p.locator('.net button').first().isEnabled());
});
test('«Who finds it?»: percentages by level, playable move, it switches off and stays off', opt, async t => {
  const one = await launch(t, { engines: [fake('sf', 'Stockfish 19', '--prefer', 'e2e4'), ...maias(tmp(), [1100, 1900])] }), p = one.p, box = p.locator('.humans');
  await box.locator('tbody tr').first().waitFor(); assert.deepEqual(await box.locator('thead th').allInnerTexts(), ['Move', '1100', '1900', 'Cost']);
  await box.locator('tbody tr', { hasText: 'best' }).getByRole('button', { name: 'e4' }).waitFor();
  assert.match(await box.locator('tbody tr', { hasText: 'a3' }).innerText(), /44%\s+76%/);
  await p.waitForFunction(() => [...document.querySelectorAll('.humans .cost')].every(c => /\d/.test(c.textContent!))); // moves outside the lines have a cost too
  await box.getByRole('button', { name: 'a3' }).click(); await p.locator('.moves .mv', { hasText: 'a3' }).waitFor(); await box.locator('tbody tr', { hasText: 'a6' }).waitFor();
  await p.keyboard.press('u'); assert.equal(await box.count(), 0); await p.locator('.evo').waitFor(); await p.waitForTimeout(300); await one.close();
  const two = await launch(t, { dir: one.dir }); await two.p.locator('.engine ol > li').first().waitFor(); assert.equal(await two.p.locator('.humans').count(), 0);
});
test('the Maia arrow stays even when its move is among Stockfish\'s', opt, async t => {
  // Same fake engine: Maia picks e4, which for Stockfish is the first or the second line.
  for (const prefer of ['e2e4', 'a2a3']) {
    const x = await launch(t, { engines: [fake('sf', 'Stockfish 19', '--prefer', prefer), ...maias(tmp(), [1500], '--prefer', 'a2a4')] }), p = x.p;
    await p.locator('.chips button', { hasText: 'Maia 1500' }).click();
    const count = (n: number) => p.locator(`.arrows [data-color="${n}"]`).count();
    for (let i = 0; i < 4; i++) { await p.waitForFunction(() => [1, 2].every(n => document.querySelector(`.arrows [data-color="${n}"]`))); await p.waitForTimeout(400); assert.ok(await count(2) === 1 && await count(1) >= 1, `round ${i}`); await p.keyboard.press('1'); await p.waitForTimeout(150); }
    await x.close();
  }
});
test('«Over time»: even an engine that answers at once, like Maia, has its line from one edge to the other', opt, async t => {
  const { p } = await launch(t, { engines: [fake('sf'), ...maias(tmp(), [1500])] });
  await p.locator('.chips button', { hasText: 'Maia 1500' }).click();
  await tab(p, 'Over time'); const line = p.locator('.evo .rest[data-engine="net-maia-1500"]'); await line.waitFor({ state: 'attached' }); await p.waitForTimeout(600);
  const [a, b] = await line.evaluate(e => [Number(e.getAttribute('x1')), Number(e.getAttribute('x2'))]); assert.ok(b - a > 150, `${a}–${b}`);
  await p.locator('.evo svg').hover({ position: { x: 120, y: 60 } }); await p.locator('.evo .tip', { hasText: /50% .*Maia 1500/ }).waitFor(); // from its 30/40/30, not from pawns
  await p.locator('.evo', { hasText: 'Maia gives a single judgement' }).waitFor(); assert.equal(await line.getAttribute('stroke-dasharray'), null);
});
test('two Maias are told apart by name, and show percentages instead of pawns', opt, async t => {
  const { p } = await launch(t, { engines: [fake('sf'), ...maias(tmp(), [1500, 1900])] });
  for (const n of ['Maia 1500', 'Maia 1900']) await p.locator('.chips button', { hasText: n }).click();
  await tab(p, 'Compare'); const box = p.locator('.compare'); await box.locator('thead', { hasText: 'Maia 1900' }).waitFor();
  assert.deepEqual((await box.locator('thead th').allInnerTexts()).map(x => x.trim()), ['Move', 'Stockfish', 'Maia 1500', 'Maia 1900']);
  await tab(p, 'Over time');
  for (const n of ['Maia 1500', 'Maia 1900']) {
    await p.locator('.evo .lab', { hasText: n }).waitFor();
    const scores = (await p.locator('.engine', { hasText: n }).locator('.score').allInnerTexts()).map(x => x.trim()); assert.deepEqual(scores, ['50%', '#2', '#3']);
  }
  // Alone it leads: the verdict speaks in percentages too.
  await p.locator('.chips button', { hasText: 'Stockfish' }).click(); await p.locator('.chips button', { hasText: 'Maia 1900' }).click();
  await verdict(p).locator('.lead', { hasText: /^50%/ }).waitFor();
});
test('without Maia nets, «Who finds it?» leads to the Leela page', opt, async t => {
  const { p } = await launch(t, { engines: [fake('sf')] });
  await tab(p, 'Who finds it?'); await p.getByRole('button', { name: 'Install the Maia nets' }).click(); await p.locator('.detail h2', { hasText: 'Leela Chess Zero' }).waitFor(); await p.getByRole('button', { name: /^Install them all/ }).waitFor();
});
test('common settings: they apply and they stay', opt, async t => {
  const { p, data } = await launch(t, { engines: [fake('stockfish')] });
  await openManager(p, 'Common settings'); await p.getByLabel('Hash per engine').selectOption('512'); await p.getByLabel('Threads in total').fill('1'); await p.getByLabel('Threads in total').blur();
  await until(() => data().hash === 512 && data().threads === 1, 'saved');
});
test('closing the window quits the app and leaves no engine running', opt, async t => {
  const x = await launch(t, { engines: [fake('stockfish', 'Stockfish 19', '--stubborn')] });
  await x.p.locator('.engine ol > li').first().waitFor(); assert.ok(alive(x.log).length >= 1);
  await x.quit();
  assert.deepEqual(alive(x.log), []);
});
test('security: the page does not leave its folder, does not start arbitrary programs and does not navigate elsewhere', opt, async t => {
  const { p, dir, data } = await launch(t, { engines: [fake('stockfish')] });
  const refused = (cmd: string, args: Record<string, unknown>) => p.evaluate(([c, a]) => (window as never as { __TAURI_INTERNALS__: { invoke(c: string, a: unknown): Promise<unknown> } }).__TAURI_INTERNALS__.invoke(c, a).then(() => '', e => String(e)), [cmd, args] as const);
  const list = (path: string) => JSON.stringify({ threads: 1, hash: 16, engines: [{ id: 'x', name: 'x', path, slot: 1 }] });
  for (const [cmd, args] of [
    ['write_text', { name: 'engines.json', body: list('/bin/sh') }], ['write_text', { name: 'motori.json', body: '{}' }], ['write_text', { name: '../x', body: '' }], ['write_text', { name: 'window.json', body: '' }],
    ['remove', { path: dir }], ['remove', { path: join(dir, 'engines.json') }], ['remove', { path: join(dir, 'engines', '..', 'engines.json') }], ['make_dir', { path: '/tmp/outside' }],
    ['move_file', { from: join(dir, 'engines.json'), to: join(dir, 'engines', 'x') }], ['open_url', { url: 'https://example.com/' }], ['get_json', { url: 'https://example.com/' }],
  ] as const) assert.match(await refused(cmd, args), /not allowed/, cmd + JSON.stringify(args));
  assert.equal(data().engines[0].id, 'stockfish');
  await p.evaluate(() => { location.href = 'https://example.com/'; }); await p.waitForTimeout(300); assert.ok(p.url().startsWith('tauri://localhost'), p.url());
  assert.equal(await p.evaluate(() => typeof (globalThis as never as { process: unknown }).process), 'undefined');
});
test('copy, outside links and reopening at the same size', opt, async t => {
  const x = await launch(t, { engines: [fake('stockfish')] }), { p } = x;
  await p.getByRole('button', { name: 'Copy FEN' }).click(); await p.getByText('FEN copied').first().waitFor();
  await openManager(p, 'Stockfish'); await p.locator('.detail a').first().click(); await until(() => existsSync(join(x.dir, 'opened')), 'link opened');
  assert.match(readFileSync(join(x.dir, 'opened'), 'utf8'), /^https:\/\/github\.com\/official-stockfish/); assert.equal(await p.evaluate(() => location.protocol), 'tauri:');
  await x.resize(1234, 777); await x.close(); const two = await launch(t, { dir: x.dir }); assert.deepEqual(await two.p.evaluate(() => [innerWidth, innerHeight]), [1234, 777]);
});
test('our title bar: maximizes, restores, stays with the manager open too, and closes without leaving engines', opt, async t => {
  const x = await launch(t, { engines: [fake('stockfish')] }), { p } = x, size = () => p.evaluate(() => [innerWidth, innerHeight]), before = await size();
  const same = () => p.waitForFunction(([w, h]) => innerWidth === w && innerHeight === h, before), button = (name: string) => p.locator('.setup').locator(`[aria-label="${name}"]`);
  await button('Maximize').click(); await button('Restore').waitFor(); await p.waitForFunction(w => innerWidth > w, before[0]);
  assert.deepEqual(await p.evaluate(() => [innerWidth, innerHeight]), [2400, 1400], 'maximized it fills the screen: no system bar'); // the fake screen in tauri.ts
  await button('Restore').click(); await button('Maximize').waitFor(); await same();
  const full = () => p.evaluate(() => (window as never as { __TAURI_INTERNALS__: { invoke(c: string): Promise<void> } }).__TAURI_INTERNALS__.invoke('fullscreen'));
  await full(); await p.waitForFunction(() => innerHeight === 1400); await full(); await same();
  await openManager(p, 'Stockfish');
  // The window may be gone before WebDriver answers the click: only that missing answer is accepted.
  await p.locator('dialog .strip [aria-label="Close the window"]').click().catch((e: Error) => { if (!/Session terminated without a reply/.test(e.message)) throw e; });
  await x.quit(); assert.deepEqual(alive(x.log), []);
});
test('tablebases: downloaded from the manager, chess engines get them, and removed with their folder', { ...opt, skip: !posix }, async t => {
  const fix = new URL('../fixtures/syzygy/', import.meta.url).pathname, names = ['KRvK.rtbw', 'KRvK.rtbz', 'KQvK.rtbw', 'KQvK.rtbz'];
  const s = await serve(Object.fromEntries(names.map(n => [`/3-4-5-${n.endsWith('w') ? 'wdl' : 'dtz'}/${n}`, readFileSync(join(fix, n))])));
  t.after(() => s.close());
  const rows = names.map(n => { const b = readFileSync(join(fix, n)); return [n, b.length, createHash('sha256').update(b).digest('hex')]; });
  const { p, data, dir, log } = await launch(t, { engines: [fake('stockfish')], files: { 'tablebase-test.json': JSON.stringify({ tables: { '345': rows, '6': [] }, base: s.url + '/' }) } });
  await openManager(p, 'Tablebase');
  await p.getByRole('button', { name: 'Install', exact: true }).click();
  await p.locator('.detail .net', { hasText: 'Endgames up to 5 pieces' }).getByText('Installed').waitFor();
  await p.locator('nav .item', { hasText: 'Up to 5 pieces' }).waitFor();
  assert.deepEqual(data().tablebase, { sets: ['345'] }); assert.ok(names.every(n => existsSync(join(dir, 'tablebase', n))));
  await p.keyboard.press('Escape'); await p.locator('.engine ol > li').first().waitFor();
  await until(() => logOf(log).includes(`setoption name SyzygyPath value ${join(dir, 'tablebase')}`), 'option to the engine');
  await openManager(p, 'Tablebase');
  await p.getByRole('button', { name: 'Remove' }).first().click(); await p.getByRole('button', { name: 'Remove all tablebases?' }).click();
  await until(() => !existsSync(join(dir, 'tablebase')), 'folder removed'); assert.equal(data().tablebase, undefined);
});

test('engines run in a cage: an engine that tries to read your files, write or go online is refused, and the analysis still works', async t => {
  const secret = join(tmp(), 'secret.txt'); writeFileSync(secret, 'my bank password');
  const server = createServer(s => s.end()); await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const port = (server.address() as AddressInfo).port;
  const { p, log } = await launch(t, { engines: [fake('sf', 'Stockfish 19', '--probe', `${secret}:${port}`)] });
  await until(() => logOf(log).filter(l => l.startsWith('probe ')).length === 3, 'the engine tried', 15000);
  assert.deepEqual(logOf(log).filter(l => l.startsWith('probe ')).sort(), ['probe net refused', 'probe read refused', 'probe write refused']);
  assert.ok(!existsSync(secret + '.stolen'));
  await verdict(p).waitFor();
  await openManager(p, 'Common settings');
  await p.getByText('Engines run in a cage: no network').waitFor();
});
test('Fairy-Stockfish with its nets beside it installs in the app too (the nets wait beside the program under test)', { ...opt, skip: process.platform !== 'linux' || process.arch !== 'x64' }, async t => {
  const exe = 'fairy-stockfish-largeboard_x86-64', f: Record<string, Buffer> = {
    [exe]: Buffer.from(script('Fairy-Stockfish 231226 LB', '--variants')), [XIANGQI_NET]: Buffer.from('a net'), [JANGGI_NET]: Buffer.from('a janggi net'),
  };
  const s = await serve(Object.fromEntries(Object.entries(f).map(([k, v]) => ['/' + k, v]))); t.after(() => s.close());
  const r: Release = { tag_name: 'Fairy-Stockfish-2026-12-20', draft: false, prerelease: false, assets: Object.entries(f).map(([name, b]) => ({ name, size: b.length, digest: 'sha256:' + createHash('sha256').update(b).digest('hex'), browser_download_url: `${s.url}/${name}` })) };
  const { p, data, dir } = await launch(t, { game: 'xiangqi', releases: { fairy: [r] } });
  await openManager(p, 'Fairy-Stockfish'); await p.getByRole('button', { name: /^Try 2026-12-20/ }).click();
  const failed = p.locator('.detail [role=alert]', { hasText: 'Failed' });
  await until(async () => data().engines.some(x => x.id === 'fairy') || await failed.count(), 'installed or failed', 30_000);
  assert.equal(await failed.count() && await failed.innerText(), 0, 'no failure');
  const e = must(data().engines.find(x => x.id === 'fairy'), 'the fairy entry');
  assert.deepEqual(readFileSync(join(dir, e.path, '..', XIANGQI_NET)), f[XIANGQI_NET], 'the net is beside the engine');
});
test('start screen: our old Fairy-Stockfish updates before the game picker; if it cannot, you go on without it', { ...opt, skip: !posix }, async t => {
  const dir = tmp(), home = join(dir, 'engines', 'fairy-14.0.1-aaa'); mkdirSync(home, { recursive: true });
  const exe = writeExe(join(home, 'fairy-stockfish'), script('Fairy-Stockfish 14.0.1 XQ', '--variants'));
  const old = { id: 'fairy', name: 'Fairy-Stockfish 14.0.1 XQ', path: exe.slice(dir.length + 1), slot: 1, source: 'fairy', version: '14.0.1', build: 'auto', game: 'xiangqi', dialect: { variant: 'xiangqi' } };
  writeFileSync(join(dir, 'engines.json'), JSON.stringify({ threads: 2, hash: 64, engines: [old] }));
  // The tested version comes from GitHub, which tests cannot reach: the update fails, and says so.
  const { p, data } = await launch(t, { dir, game: false });
  await p.getByRole('heading', { name: 'Getting Hess ready' }).waitFor();
  await p.getByText('Updating Fairy-Stockfish').waitFor();
  await p.locator('[role=alert]', { hasText: 'Failed' }).waitFor();
  assert.equal(await p.locator('.picker').count(), 0, 'the game picker waits');
  await p.getByRole('button', { name: 'Continue without updating' }).click();
  await p.locator('.picker [data-game="xiangqi"]').waitFor();
  assert.equal(data().engines.find(x => x.id === 'fairy')?.version, '14.0.1', 'the old one is still there');
});
test('a new version of Hess: this copy (not a package) says where it is, once; an older or equal one says nothing', opt, async t => {
  const version = JSON.parse(readFileSync(join(import.meta.dirname, '../../package.json'), 'utf8')).version as string;
  const files = { '/latest.json': Buffer.from(JSON.stringify({ version: '99.0.0' })) }, s = await serve(files); t.after(() => s.close());
  const first = await launch(t, { game: false, files: { 'update-test.txt': `${s.url}/latest.json` } });
  await first.p.getByText('Hess 99.0.0 is out').waitFor();
  assert.equal(await first.p.getByRole('link', { name: 'release page' }).getAttribute('href'), 'https://github.com/corzani/hess/releases/tag/v99.0.0');
  assert.equal(await first.p.locator('.picker').count(), 0, 'the game picker waits');
  await first.p.getByRole('button', { name: 'Continue', exact: true }).click();
  await first.p.locator('.picker [data-game="chess"]').waitFor();
  await first.quit();
  // The same version again: not told twice.
  const again = await launch(t, { dir: first.dir, game: false });
  await again.p.locator('.picker [data-game="chess"]').waitFor(); await again.p.waitForTimeout(800);
  assert.equal(await again.p.getByText('is out').count(), 0);
  await again.quit();
  files['/latest.json'] = Buffer.from(JSON.stringify({ version }));
  const same = await launch(t, { game: false, files: { 'update-test.txt': `${s.url}/latest.json` } });
  await same.p.locator('.picker [data-game="chess"]').waitFor(); await same.p.waitForTimeout(800);
  assert.equal(await same.p.getByText('is out').count(), 0);
  assert.ok(s.hits.length >= 3, 'it did ask');
});
