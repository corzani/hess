import type { Snapshot } from '../../shared/types.ts';
import { winPctFor } from '../../shared/score.ts';

/** width in case (1 = una casa); color = numero del motore, o "threat" */
export interface Arrow { uci: string; color: number | 'threat'; width: number }

/** Chi guida ha una freccia per linea: più è sottile, più la mossa costa (oltre 10 punti non si disegna). Gli altri hanno sempre la loro. */
export function engineArrows(lead: { slot: number; snap?: Snapshot } | undefined, others: { slot: number; move?: string }[], white: boolean): Arrow[] {
  const lines = lead?.snap?.lines ?? [], out: Arrow[] = [];
  for (const l of lines) {
    const d = winPctFor(lines[0].score, white) - winPctFor(l.score, white);
    if (l !== lines[0] && d > 10) continue;
    out.push({ uci: l.pv[0], color: lead!.slot, width: l === lines[0] ? .2 : Math.max(.08, .14 - d * .006) });
  }
  for (const { slot, move } of others) if (move) out.push({ uci: move, color: slot, width: .14 });
  return out;
}

type P = [number, number];
/** head va disegnata dopo tutte le frecce: così nessuna coda passa sopra una punta */
export interface Drawn extends Arrow { points: P[]; head: P[] }
interface Seg { a: Arrow; from: P; dir: P; len: number; shift: number; width: number; lane: boolean }

const GAP = .05, MAX = .82;
/** Una mossa → casa di partenza e di arrivo; vale anche per la decima traversa (a10). */
export const ends = (uci: string): [string, string] => { const m = /^([a-z]\d+)([a-z]\d+)/.exec(uci); return m ? [m[1], m[2]] : [uci.slice(0, 2), uci.slice(2, 4)]; };
const cross = (a: P, b: P) => a[0] * b[1] - a[1] * b[0], dot = (a: P, b: P) => a[0] * b[0] + a[1] * b[1];
/** Stessa retta, e si sovrappongono per più di mezza casa: una coprirebbe l'altra. */
function clash(a: Seg, b: Seg) {
  const d: P = [b.from[0] - a.from[0], b.from[1] - a.from[1]];
  if (Math.abs(cross(a.dir, b.dir)) > 1e-6 || Math.abs(cross(a.dir, d)) > 1e-6) return false;
  const s = dot(d, a.dir), e = s + dot(a.dir, b.dir) * b.len;
  return Math.min(a.len, Math.max(s, e)) - Math.max(0, Math.min(s, e)) > .5;
}

/** Posiziona le frecce in modo che si vedano tutte: quelle sulla stessa linea corrono affiancate. Coordinate 0..colonne, 0..traverse. */
export function layoutArrows(arrows: Arrow[], flip = false, files = 8, ranks = 8): Drawn[] {
  const center = (sq: string): P => {
    const x = sq.charCodeAt(0) - 96.5, y = ranks + .5 - Number(sq.slice(1));
    return flip ? [files - x, ranks - y] : [x, y];
  };
  const segs = arrows.map((a): Seg => {
    const [f, t] = ends(a.uci);
    // Paracadutaggio (shogi, "B@e5"): una freccia corta che scende dentro la casa d'arrivo.
    const drop = f.endsWith('@'), c = center(t), down = flip ? -1 : 1;
    const from: P = drop ? [c[0], c[1] - .45 * down] : center(f), to: P = drop ? [c[0], c[1] + .3 * down] : c;
    const v: P = [to[0] - from[0], to[1] - from[1]], len = Math.hypot(...v);
    return { a, from, dir: [v[0] / len, v[1] / len], len, shift: 0, width: a.width, lane: false };
  });
  const todo = new Set(segs);
  for (const first of segs) {
    if (!todo.delete(first)) continue;
    const group = [first];
    for (const g of group) for (const o of todo) if (clash(g, o)) { todo.delete(o); group.push(o); }
    if (group.length < 2) continue;
    // Ordine per mossa e colore, non per classifica: le corsie non si scambiano mentre il motore ci ripensa.
    group.sort((x, y) => x.len - y.len || (x.a.uci < y.a.uci ? -1 : x.a.uci > y.a.uci ? 1 : 0) || String(x.a.color).localeCompare(String(y.a.color)));
    const k = Math.min(1, MAX / (group.reduce((s, g) => s + g.width, 0) + GAP * (group.length - 1)));
    const total = k * (group.reduce((s, g) => s + g.width, 0) + GAP * (group.length - 1)), up = group[0].dir;
    let at = -total / 2;
    for (const g of group) {
      g.width *= k; g.lane = true;
      g.shift = (at + g.width / 2) * Math.sign(dot(up, g.dir)); // verso opposto: stessa corsia, lato giusto
      at += g.width + GAP * k;
    }
  }
  return segs.map(g => {
    // Più frecce che arrivano nella stessa casa da direzioni diverse: ognuna si ferma un po' prima della precedente, così le punte non si coprono.
    const dest = ends(g.a.uci)[1], dirs = [...new Map(segs.filter(o => ends(o.a.uci)[1] === dest).map(o => [o.dir.map(n => n.toFixed(3)).join(), o.len])).entries()].sort((x, y) => x[1] - y[1] || (x[0] < y[0] ? -1 : 1));
    const place = dirs.findIndex(([k]) => k === g.dir.map(n => n.toFixed(3)).join()), back = dirs.length > 1 ? Math.min(g.len * .45, .1 + place * .3) : 0;
    const w = g.width / 2, head = g.lane ? w + .07 : Math.max(w * 2.3, .16), tip = g.len - back + (g.lane || back ? 0 : .1), neck = tip - head * (g.lane ? 2 : 1.7);
    const at = (along: number, side: number): P => [g.from[0] + g.dir[0] * along - g.dir[1] * (side + g.shift), g.from[1] + g.dir[1] * along + g.dir[0] * (side + g.shift)];
    const point = [at(neck, -head), at(tip, 0), at(neck, head)];
    return { ...g.a, width: g.width, len: g.len, head: point, points: [at(.1, -w), at(neck, -w), ...point, at(neck, w), at(.1, w)] };
  }).sort((x, y) => y.len - x.len); // le lunghe sotto
}
