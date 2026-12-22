import test from 'node:test';
import assert from 'node:assert/strict';
import { gif, lzw, palette } from '../src/lib/gif.ts';

/** A GIF decoder, enough for the files written here: global palette, full frames, LZW. */
function decode(file: Uint8Array) {
  const u16 = (i: number) => (file[i] ?? 0) | ((file[i + 1] ?? 0) << 8);
  assert.equal(new TextDecoder().decode(file.slice(0, 6)), 'GIF89a');
  const width = u16(6), height = u16(8), pal = file.slice(13, 13 + 768), frames: { delay: number; px: number[] }[] = [];
  let i = 13 + 768, delay = 0, loop = false;
  while (file[i] !== 0x3b) {
    if (file[i] === 0x21) {
      if (file[i + 1] === 0xf9) delay = u16(i + 4);
      if (file[i + 1] === 0xff) loop = true;
      i += 2; while (file[i]) i += (file[i] ?? 0) + 1; i++;
    } else if (file[i] === 0x2c) {
      i += 10; const min = file[i++] ?? 8, data: number[] = [];
      while (file[i]) { const n = file[i] ?? 0; data.push(...file.slice(i + 1, i + 1 + n)); i += n + 1; } i++;
      frames.push({ delay, px: unlzw(data, min) });
    } else throw new Error(`byte ${file[i]} at ${i}`);
  }
  return { width, height, pal, frames, loop };
}
function unlzw(data: number[], min: number): number[] {
  const clear = 1 << min, end = clear + 1, out: number[] = [];
  let size = min + 1, dict: number[][] = [], prev: number[] | null = null, acc = 0, bits = 0, at = 0;
  const reset = () => { dict = Array.from({ length: clear + 2 }, (_, k) => [k]); size = min + 1; prev = null; };
  reset();
  for (;;) {
    while (bits < size) { acc |= (data[at++] ?? 0) << bits; bits += 8; }
    const code = acc & ((1 << size) - 1); acc >>>= size; bits -= size;
    if (code === clear) { reset(); continue; }
    if (code === end) return out;
    const entry: number[] = dict[code] ?? (prev ? [...prev, prev[0] ?? 0] : []);
    out.push(...entry);
    if (prev) dict.push([...prev, entry[0] ?? 0]);
    if (dict.length === 1 << size && size < 12) size++;
    prev = entry;
  }
}

const solid = (w: number, h: number, f: (x: number, y: number) => [number, number, number]) => {
  const a = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const [r, g, b] = f(x, y), i = (y * w + x) * 4; a[i] = r; a[i + 1] = g; a[i + 2] = b; a[i + 3] = 255; }
  return a;
};

test('GIF: frames, delays and loop read back; colours kept as the palette has them', () => {
  const w = 40, h = 30;
  const board = solid(w, h, (x, y) => ((x >> 3) + (y >> 3)) % 2 ? [181, 136, 99] : [240, 217, 181]);
  const moved = solid(w, h, (x, y) => (x > 20 && y > 10 ? [10, 20, 30] : ((x >> 3) + (y >> 3)) % 2 ? [181, 136, 99] : [240, 217, 181]));
  const file = gif(w, h, [{ rgba: board, delay: 100 }, { rgba: moved, delay: 300 }]);
  const g = decode(file);
  assert.deepEqual([g.width, g.height, g.loop, g.frames.map(f => f.delay)], [w, h, true, [100, 300]]);
  for (const [k, src] of [board, moved].entries()) {
    const px = g.frames[k]?.px ?? [];
    assert.equal(px.length, w * h);
    px.forEach((c, p) => {
      for (let ch = 0; ch < 3; ch++) assert.ok(Math.abs((g.pal[c * 3 + ch] ?? 0) - (src[p * 4 + ch] ?? 0)) <= 4, `frame ${k}, pixel ${p}`);
    });
  }
});

test('GIF: LZW past 4096 codes (a noisy picture) still reads back', () => {
  let seed = 7;
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const px = Uint8Array.from({ length: 50_000 }, () => Math.floor(rnd() * 256));
  const data = lzw(px);
  const blocks: number[] = [];
  for (let i = 1; data[i];) { const n = data[i] ?? 0; blocks.push(...data.slice(i + 1, i + 1 + n)); i += n + 1; }
  assert.deepEqual(unlzw(blocks, 8), [...px]);
});

test('GIF palette: the most used colours first, at most 256', () => {
  const many = solid(64, 64, (x, y) => [x * 4, y * 4, (x * y) & 255]);
  assert.equal(palette([{ rgba: many, delay: 1 }]).length, 768);
  const two = palette([{ rgba: solid(4, 4, x => (x ? [255, 0, 0] : [0, 0, 255])), delay: 1 }]);
  assert.deepEqual([...two.slice(0, 6)], [255, 0, 0, 0, 0, 255]);
});
