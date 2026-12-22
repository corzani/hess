/**
 * Animated GIF, written here (no library): one palette for all the frames, made from the colours they use most,
 * and LZW compression as the format wants. Boards have few colours, so 256 are plenty.
 */

export interface Frame { rgba: Uint8ClampedArray; /** hundredths of a second */ delay: number }

/** 15-bit colour key: 5 bits per channel. */
const key = (r: number, g: number, b: number) => ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);

/** The palette: the 256 most used colours (by 15-bit key, each the average of its pixels). */
export function palette(frames: readonly Frame[]): Uint8Array {
  const count = new Uint32Array(32768), sum = new Float64Array(32768 * 3);
  for (const f of frames) for (let i = 0; i < f.rgba.length; i += 4) {
    const r = f.rgba[i] ?? 0, g = f.rgba[i + 1] ?? 0, b = f.rgba[i + 2] ?? 0, k = key(r, g, b);
    count[k] = (count[k] ?? 0) + 1; sum[k * 3] = (sum[k * 3] ?? 0) + r; sum[k * 3 + 1] = (sum[k * 3 + 1] ?? 0) + g; sum[k * 3 + 2] = (sum[k * 3 + 2] ?? 0) + b;
  }
  const used = [...count.keys()].filter(k => (count[k] ?? 0) > 0).sort((a, b) => (count[b] ?? 0) - (count[a] ?? 0)).slice(0, 256);
  const out = new Uint8Array(256 * 3);
  used.forEach((k, i) => { const n = count[k] ?? 1; for (let c = 0; c < 3; c++) out[i * 3 + c] = Math.round((sum[k * 3 + c] ?? 0) / n); });
  return out;
}

/** Each pixel → the index of the nearest palette colour (remembered by 15-bit key). */
function indexed(rgba: Uint8ClampedArray, pal: Uint8Array, cache: Int16Array): Uint8Array {
  const out = new Uint8Array(rgba.length / 4);
  for (let p = 0, i = 0; i < rgba.length; i += 4, p++) {
    const r = rgba[i] ?? 0, g = rgba[i + 1] ?? 0, b = rgba[i + 2] ?? 0, k = key(r, g, b);
    let best = cache[k] ?? -1;
    if (best < 0) {
      let d = Infinity;
      for (let c = 0; c < 256; c++) {
        const dr = (pal[c * 3] ?? 0) - r, dg = (pal[c * 3 + 1] ?? 0) - g, db = (pal[c * 3 + 2] ?? 0) - b, e = dr * dr * 2 + dg * dg * 4 + db * db * 3;
        if (e < d) { d = e; best = c; }
      }
      cache[k] = best;
    }
    out[p] = best;
  }
  return out;
}

/** LZW with codes growing from 9 to 12 bits, in sub-blocks of at most 255 bytes. */
export function lzw(pixels: Uint8Array): Uint8Array {
  const clear = 256, end = 257, bytes: number[] = [];
  let size = 9, next = 258, acc = 0, bits = 0;
  const put = (code: number) => { acc |= code << bits; bits += size; while (bits >= 8) { bytes.push(acc & 255); acc >>>= 8; bits -= 8; } };
  let dict = new Map<number, number>();
  put(clear);
  let prefix = pixels[0] ?? 0;
  for (let i = 1; i < pixels.length; i++) {
    const c = pixels[i] ?? 0, k = (prefix << 8) | c, have = dict.get(k);
    if (have !== undefined) { prefix = have; continue; }
    put(prefix);
    if (next < 4096) { dict.set(k, next++); if (next > 1 << size && size < 12) size++; }
    else { put(clear); dict = new Map(); next = 258; size = 9; }
    prefix = c;
  }
  put(prefix); put(end);
  if (bits > 0) bytes.push(acc & 255);
  const out: number[] = [8];
  for (let i = 0; i < bytes.length; i += 255) { const part = bytes.slice(i, i + 255); out.push(part.length, ...part); }
  out.push(0);
  return Uint8Array.from(out);
}

/** The GIF file: frames of width×height RGBA pixels, played once round and again (loop). */
export function gif(width: number, height: number, frames: readonly Frame[]): Uint8Array {
  const pal = palette(frames), cache = new Int16Array(32768).fill(-1), parts: Uint8Array[] = [];
  const u16 = (n: number) => [n & 255, (n >> 8) & 255];
  parts.push(new TextEncoder().encode('GIF89a'), Uint8Array.from([...u16(width), ...u16(height), 0xf7, 0, 0]), pal);
  // Netscape loop extension: for ever.
  parts.push(Uint8Array.from([0x21, 0xff, 11, ...new TextEncoder().encode('NETSCAPE2.0'), 3, 1, 0, 0, 0]));
  for (const f of frames) {
    parts.push(Uint8Array.from([0x21, 0xf9, 4, 0, ...u16(f.delay), 0, 0]));
    parts.push(Uint8Array.from([0x2c, 0, 0, 0, 0, ...u16(width), ...u16(height), 0]));
    parts.push(lzw(indexed(f.rgba, pal, cache)));
  }
  parts.push(Uint8Array.from([0x3b]));
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}
