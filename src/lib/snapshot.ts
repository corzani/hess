/**
 * Pictures of the board as it is on screen: the board's background, the highlighted squares and the pieces
 * (with those in hand and their counts), drawn on a canvas from their own drawings. No arrows and no coordinates:
 * the position only.
 */
import type {} from './bridge.ts';

/** The address in a computed `url("…")`: drawings made here are percent-encoded, but keep their parentheses. */
export const urlOf = (bg: string) => /url\("((?:[^"\\]|\\.)*)"\)/.exec(bg)?.[1] ?? /url\(([^"()]+)\)/.exec(bg)?.[1] ?? null;
const images = new Map<string, Promise<HTMLImageElement | null>>();
function image(src: string) {
  let p = images.get(src);
  if (!p) {
    p = new Promise(res => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = src; });
    images.set(src, p);
  }
  return p;
}
const solid = (c: string) => c && c !== 'transparent' && !/rgba\(.*,\s*0\)$/.test(c);

/**
 * Draws the board inside `wrap` (Board.svelte's .wrap) at `scale`; the canvas is returned. size: files and ranks, for
 * boards whose squares are a CSS gradient (chess), drawn here with the same colours.
 */
export async function snapshot(wrap: HTMLElement, size: { files: number; ranks: number }, scale = 2): Promise<HTMLCanvasElement> {
  const box = wrap.getBoundingClientRect(), canvas = document.createElement('canvas');
  canvas.width = Math.round(box.width * scale); canvas.height = Math.round(box.height * scale);
  const g = canvas.getContext('2d');
  if (!g) return canvas;
  g.scale(scale, scale);
  g.fillStyle = getComputedStyle(document.body).backgroundColor || '#fff';
  g.fillRect(0, 0, box.width, box.height);
  const at = (e: Element) => { const r = e.getBoundingClientRect(); return [r.left - box.left, r.top - box.top, r.width, r.height] as const; };
  const paint = async (e: Element) => {
    const css = getComputedStyle(e), [x, y, w, h] = at(e);
    if (css.display === 'none' || css.visibility === 'hidden' || !w || !h) return;
    g.globalAlpha = Number(css.opacity) || 0;
    if (solid(css.backgroundColor)) { g.fillStyle = css.backgroundColor; g.fillRect(x, y, w, h); }
    const src = urlOf(css.backgroundImage), img = src && await image(src);
    if (img) g.drawImage(img, x, y, w, h);
    g.globalAlpha = 1;
  };
  for (const b of wrap.querySelectorAll('cg-board')) {
    const css = getComputedStyle(b);
    if (!urlOf(css.backgroundImage) && css.backgroundImage.includes('gradient')) {
      // The chess board: a conic gradient, light square at the top left.
      const [x, y, w, h] = at(b), light = css.getPropertyValue('--sq-light').trim(), dark = css.getPropertyValue('--sq-dark').trim();
      for (let r = 0; r < size.ranks; r++) for (let f = 0; f < size.files; f++) {
        g.fillStyle = (f + r) % 2 ? dark : light;
        g.fillRect(x + f * w / size.files, y + r * h / size.ranks, w / size.files + .5, h / size.ranks + .5);
      }
    } else await paint(b);
  }
  for (const sq of wrap.querySelectorAll('cg-board square.last-move')) await paint(sq);
  // Check: the page draws it with a gradient, which a canvas cannot copy; the same ring, drawn here.
  for (const sq of wrap.querySelectorAll('cg-board square.check')) {
    const [x, y, w, h] = at(sq), r = Math.min(w, h) / 2, xq = !!sq.closest('.xq');
    g.beginPath(); g.arc(x + w / 2, y + h / 2, r * (xq ? .95 : .865), 0, 2 * Math.PI);
    if (!xq) { g.fillStyle = 'rgb(224 57 58 / .28)'; g.fill(); }
    g.strokeStyle = '#e0393a'; g.lineWidth = r * (xq ? .08 : .13); g.stroke();
  }
  for (const p of wrap.querySelectorAll('piece')) {
    if (p.closest('.promo')) continue;
    await paint(p);
    // chessgroundx writes the number of pieces in hand in data-nb (shown with ::after); Board.svelte in a span.
    const nb = Number(p.getAttribute('data-nb'));
    if (nb > 1) badge(g, at(p), String(nb));
  }
  for (const n of wrap.querySelectorAll('.pocket .n')) { const [x, y, w, h] = at(n); badge(g, [x, y, w, h], n.textContent ?? '', true); }
  return canvas;
}
function badge(g: CanvasRenderingContext2D, [x, y, w, h]: readonly [number, number, number, number], text: string, exact = false) {
  const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#3a7';
  const bw = exact ? w : Math.max(16, w * .3), bh = exact ? h : 15, bx = exact ? x : x + w - bw - 2, by = exact ? y : y + h - bh - 2;
  g.fillStyle = accent; g.beginPath(); g.roundRect(bx, by, bw, bh, bh / 2); g.fill();
  g.fillStyle = '#fff'; g.font = '700 11px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(text, bx + bw / 2, by + bh / 2 + .5);
}

export const pngOf = (c: HTMLCanvasElement) => new Promise<Uint8Array>((res, rej) => c.toBlob(b => (b ? b.arrayBuffer().then(a => res(new Uint8Array(a)), rej) : rej(new Error('no image'))), 'image/png'));
export const pixelsOf = (c: HTMLCanvasElement) => c.getContext('2d')?.getImageData(0, 0, c.width, c.height).data ?? new Uint8ClampedArray();

/** Saves bytes: in the app with the system dialog, in the browser as a download. The path, '' when downloaded, null if cancelled. */
export async function saveBytes(name: string, bytes: Uint8Array, type: string): Promise<string | null> {
  const bridge = window.engineBridge;
  if (bridge) return bridge.save(name, bytes);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([bytes as BlobPart], { type })); a.download = name;
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  return '';
}
