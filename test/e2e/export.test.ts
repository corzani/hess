import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { fake, sfake } from '../support/util.ts';
import { launch, loadText, moves } from './app.ts';

const opt = { timeout: 120_000 };
const exported = (dir: string, ext: string) => { try { return readdirSync(join(dir, 'exports')).filter(f => f.endsWith(ext)).map(f => readFileSync(join(dir, 'exports', f))); } catch { return []; } };
async function waitFile(dir: string, ext: string) {
  for (let i = 0; i < 100; i++) { const f = exported(dir, ext)[0]; if (f) return f; await new Promise(r => setTimeout(r, 100)); }
  throw new Error(`no ${ext} saved`);
}
/** Width and height of a PNG, and the GIF's. */
const pngSize = (b: Buffer) => [b.readUInt32BE(16), b.readUInt32BE(20)];

test('the position as a picture and the game as an animated GIF, saved where the user chooses', opt, async t => {
  const { p, dir } = await launch(t, { engines: [fake('sf')] });
  await loadText(p, '[White "Anna"]\n[Black "Bruno"]\n\n1. e4 e5 2. Nf3 *');
  await p.getByRole('button', { name: 'Image', exact: true }).click();
  const png = await waitFile(dir, '.png');
  assert.equal(png.subarray(1, 4).toString(), 'PNG');
  const [w, h] = pngSize(png), box = await p.locator('.boardrow .wrap').boundingBox();
  assert.ok(box && Math.abs(w - box.width * 2) <= 2 && Math.abs(h - box.height * 2) <= 2, `twice the board: ${w}×${h}`);
  assert.match(readdirSync(join(dir, 'exports'))[0] ?? '', /^Anna - Bruno \d{4}-\d\d-\d\d\.png$/);
  await p.locator('[role=status]', { hasText: 'Saved:' }).waitFor();

  // The GIF: one frame per position (start + 3 moves), and the board back where it was.
  await p.getByRole('button', { name: 'GIF', exact: true }).click();
  const g = await waitFile(dir, '.gif');

  assert.equal(g.subarray(0, 6).toString(), 'GIF89a');
  let frames = 0;
  for (let i = 0; i < g.length - 2; i++) if (g[i] === 0x21 && g[i + 1] === 0xf9 && g[i + 2] === 4) frames++;
  assert.equal(frames, 4);
  assert.ok(g.readUInt16LE(6) > 200 && g.readUInt16LE(8) > 200);
  // The squares (light and dark, in either theme) and the pieces (black and white) are all in the palette.
  const pal: number[][] = [];
  for (let i = 13; i < 13 + 768; i += 3) pal.push([...g.subarray(i, i + 3)]);
  const has = (...hex: string[]) => hex.some(c => pal.some(q => q.every((v, k) => Math.abs(v - parseInt(c.slice(k * 2, k * 2 + 2), 16)) <= 8)));
  assert.ok(has('e4e9e0', 'b9c4bb') && has('7f9c8d', '587465'), 'light and dark squares');
  assert.ok(has('000000') && has('ffffff'), 'black and white pieces');
  await p.getByRole('button', { name: 'GIF', exact: true }).waitFor();
});

/** The RGBA pixel at (x, y) of a PNG as the page writes it (8 bits, RGBA, not interlaced). */
function pixel(png: Buffer, x: number, y: number): number[] {
  const [w, h] = pngSize(png), idat: Buffer[] = [];
  for (let i = 8; i < png.length;) { const n = png.readUInt32BE(i), type = png.subarray(i + 4, i + 8).toString(); if (type === 'IDAT') idat.push(png.subarray(i + 8, i + 8 + n)); i += 12 + n; }
  const raw = inflateSync(Buffer.concat(idat)), stride = w * 4, out = Buffer.alloc(stride * h);
  for (let r = 0; r < h; r++) {
    const f = raw[r * (stride + 1)], line = raw.subarray(r * (stride + 1) + 1, (r + 1) * (stride + 1));
    for (let i = 0; i < stride; i++) {
      const a = i >= 4 ? out[r * stride + i - 4] : 0, b = r ? out[(r - 1) * stride + i] : 0, c = i >= 4 && r ? out[(r - 1) * stride + i - 4] : 0;
      const pr = (() => { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); return pa <= pb && pa <= pc ? a : pb <= pc ? b : c; })();
      out[r * stride + i] = (line[i] + [0, a, b, (a + b) >> 1, pr][f]) & 255;
    }
  }
  return [...out.subarray(y * stride + x * 4, y * stride + x * 4 + 4)];
}

test('check: a red ring round the king, on the board and in the picture', opt, async t => {
  const { p, dir } = await launch(t, { engines: [fake('sf')] });
  await loadText(p, '1. e4 f5 2. Qh5+ *'); await p.keyboard.press('End');
  const check = p.locator('cg-board square.check');
  await check.waitFor();
  assert.match(await check.evaluate(e => getComputedStyle(e).backgroundImage), /radial-gradient\(circle closest-side.*rgb\(224, 57, 58\) 80%, rgb\(224, 57, 58\) 93%/);
  await p.getByRole('button', { name: 'Image', exact: true }).click();
  const png = await waitFile(dir, '.png'), [w] = pngSize(png), sq = w / 8;
  // On the ring, right of the king on e8; and nothing red far from it.
  const [r, g, b] = pixel(png, Math.round(4.5 * sq + .865 * sq / 2), Math.round(.5 * sq));
  assert.ok(r > 180 && g < 120 && b < 120, `red ring: ${r},${g},${b}`);
  const [r2, g2] = pixel(png, Math.round(4.5 * sq), Math.round(4.5 * sq));
  assert.ok(!(r2 > 180 && g2 < 120), 'no ring elsewhere');
});

test('a shogi position with pieces in hand as a picture', opt, async t => {
  const { p, dir } = await launch(t, { engines: [sfake('yane', 'usi')], game: 'shogi' });
  await loadText(p, 'lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b Pp 1');
  await p.getByRole('button', { name: 'Image', exact: true }).click();
  const png = await waitFile(dir, '.png');
  assert.equal(png.subarray(1, 4).toString(), 'PNG');
});

test('shogi: moves in Japanese notation on request (kept), and the game copied as KIF', opt, async t => {
  const one = await launch(t, { engines: [sfake('yane', 'usi')], game: 'shogi' });
  const p = one.p;
  await loadText(p, 'position sfen lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1 moves 7g7f 3c3d 8h2b+ 3a2b');
  assert.deepEqual(await moves(p), ['1.P-7f', 'P-3d', '2.Bx2b+', 'Sx2b']);
  await p.getByRole('button', { name: '日本式' }).click();
  assert.deepEqual(await moves(p), ['1.７六歩', '３四歩', '2.２二角成', '同銀']);
  // The engine's lines too.
  await p.locator('.engine ol > li').first().waitFor();
  assert.match(await p.locator('.engine .pv .mv').first().innerText(), /[１-９][一二三四五六七八九]|同/);
  assert.match(await p.locator('.verdict .lead').innerText(), /[１-９][一二三四五六七八九]/, 'the verdict too');
  await p.evaluate(() => { Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (x: string) => { (window as unknown as { copied: string }).copied = x; } } }); });
  await p.getByRole('button', { name: 'Copy KIF' }).click();
  const kif = await p.evaluate(() => (window as unknown as { copied: string }).copied);
  assert.match(kif, /手合割：平手\n[\s\S]*\n {3}1 ７六歩\(77\)\n {3}2 ３四歩\(33\)\n {3}3 ２二角成\(88\)\n {3}4 同　銀\(31\)\n$/);
  await one.close();
  const two = await launch(t, { dir: one.dir, engines: [sfake('yane', 'usi')], game: 'shogi' });
  assert.deepEqual(await moves(two.p), ['1.７六歩', '３四歩', '2.２二角成', '同銀'], 'the choice is kept');
  assert.equal(await two.p.getByRole('button', { name: '日本式' }).getAttribute('aria-pressed'), 'true');
});
