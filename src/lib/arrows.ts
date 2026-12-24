import type { Snapshot } from '../../shared/types.ts';
import { winPctFor } from '../../shared/score.ts';

/** width in squares (1 = one square); color = engine number, or "threat"; tag = the line's number in its engine's box (1 = best) */
export interface Arrow { uci: string; color: number | 'threat'; width: number; tag?: number }

/** The lead engine has one arrow per line: the thinner, the more the move costs (over 10 points it is not drawn). The others always have theirs. */
export function engineArrows(lead: { slot: number; snap?: Snapshot | undefined } | undefined, others: { slot: number; move?: string | undefined }[], white: boolean): Arrow[] {
  const lines = lead?.snap?.lines ?? [], out: Arrow[] = [], [head] = lines;
  if (lead && head) for (const l of lines) {
    const d = winPctFor(head.score, white) - winPctFor(l.score, white);
    if (l !== head && d > 10) continue;
    out.push({ uci: l.pv[0], color: lead.slot, width: l === head ? .2 : Math.max(.08, .14 - d * .006), tag: l.mp });
  }
  for (const { slot, move } of others) if (move) out.push({ uci: move, color: slot, width: .14, tag: 1 });
  return out;
}

type P = [number, number];
/** head must be drawn after all arrows: so no tail crosses a tip */
export interface Drawn extends Arrow { points: P[]; head: P[] }
interface Seg { a: Arrow; from: P; dir: P; len: number; shift: number; width: number; lane: boolean }

/** Arrows are drawn thinner than the widths asked (a white halo around them makes up for it). */
const GAP = .05, MAX = .82, SLIM = .62;
/** Where a move puts its wall, if it has one ("e2e4,e4d6": the duck goes to d6; the Amazons' arrow, the burnt square). */
export const wallOf = (uci: string): string | null => /,[a-z]\d+([a-z]\d+)$/.exec(uci)?.[1] ?? null;
/** Where the walls go (duck chess…): one entry per square, with a ring for each arrow that puts its wall there (one inside the other)
 *  and the tags of those arrows, so a ring and its arrow read as a pair. */
export function wallRings(drawn: Drawn[]): { sq: string; rings: { a: Drawn; r: number }[]; tags: string }[] {
  const by = new Map<string, Drawn[]>();
  for (const a of drawn) { const w = wallOf(a.uci); if (w) by.set(w, [...by.get(w) ?? [], a]); }
  return [...by].map(([sq, as]) => {
    const sorted = [...as].sort((x, y) => (x.tag ?? 99) - (y.tag ?? 99));
    return { sq, rings: sorted.map((a, i) => ({ a, r: Math.min(.44, .3 + i * .08) })), tags: [...new Set(sorted.flatMap(a => a.tag === undefined ? [] : [String(a.tag)]))].join(' ') };
  });
}
/** Where each arrow's number goes: in the bottom-right corner of its arrival square (as the board is shown), never along the arrow,
 *  where several of them would get tangled; arrows reaching the same square line their numbers up leftwards, best first. */
export function arrowTags(drawn: Arrow[], flip = false, files = 8, ranks = 8): { a: Arrow; tag: number; x: number; y: number }[] {
  const by = new Map<string, { a: Arrow; tag: number }[]>();
  for (const a of drawn) if (a.tag !== undefined && wallOf(a.uci)) { const to = ends(a.uci)[1]; by.set(to, [...by.get(to) ?? [], { a, tag: a.tag }]); }
  return [...by].flatMap(([sq, as]) => {
    const [cx, cy] = centerOf(sq, flip, files, ranks);
    return [...as].sort((x, y) => x.tag - y.tag || String(x.a.color).localeCompare(String(y.a.color))).map((t, i) => ({ ...t, x: cx + .34 - i * .3, y: cy + .34 }));
  });
}
/** A move → from and to squares; works for the tenth rank too (a10). */
export const ends = (uci: string): [string, string] => { const [, from, to] = /^([a-z]\d+)([a-z]\d+)/.exec(uci) ?? []; return from && to ? [from, to] : [uci.slice(0, 2), uci.slice(2, 4)]; };
const cross = (a: P, b: P) => a[0] * b[1] - a[1] * b[0], dot = (a: P, b: P) => a[0] * b[0] + a[1] * b[1];
/** Same straight line, overlapping by more than half a square: one would cover the other. */
function clash(a: Seg, b: Seg) {
  const d: P = [b.from[0] - a.from[0], b.from[1] - a.from[1]];
  if (Math.abs(cross(a.dir, b.dir)) > 1e-6 || Math.abs(cross(a.dir, d)) > 1e-6) return false;
  const s = dot(d, a.dir), e = s + dot(a.dir, b.dir) * b.len;
  return Math.min(a.len, Math.max(s, e)) - Math.max(0, Math.min(s, e)) > .5;
}

/** Lays out the arrows so all of them show: those on the same line run side by side. Coordinates 0..files, 0..ranks. */
/** The centre of a square in board units (a square is 1), as the board is shown. */
export function centerOf(sq: string, flip = false, files = 8, ranks = 8): [number, number] {
  const x = sq.charCodeAt(0) - 96.5, y = ranks + .5 - Number(sq.slice(1));
  return flip ? [files - x, ranks - y] : [x, y];
}
export function layoutArrows(arrows: Arrow[], flip = false, files = 8, ranks = 8): Drawn[] {
  const center = (sq: string): P => centerOf(sq, flip, files, ranks);
  const segs = arrows.map((a): Seg => {
    const [f, t] = ends(a.uci);
    // Drop (shogi, "B@e5"): a short arrow that comes down into the arrival square.
    const drop = f.endsWith('@'), c = center(t), down = flip ? -1 : 1;
    const from: P = drop ? [c[0], c[1] - .45 * down] : center(f), to: P = drop ? [c[0], c[1] + .3 * down] : c;
    const v: P = [to[0] - from[0], to[1] - from[1]], len = Math.hypot(...v);
    return { a, from, dir: [v[0] / len, v[1] / len], len, shift: 0, width: a.width * SLIM, lane: false };
  });
  const todo = new Set(segs);
  for (const first of segs) {
    if (!todo.delete(first)) continue;
    const group = [first];
    for (const g of group) for (const o of todo) if (clash(g, o)) { todo.delete(o); group.push(o); }
    if (group.length < 2) continue;
    // Order by move and colour, not by rank: lanes do not swap while the engine reconsiders.
    group.sort((x, y) => x.len - y.len || (x.a.uci < y.a.uci ? -1 : x.a.uci > y.a.uci ? 1 : 0) || String(x.a.color).localeCompare(String(y.a.color)));
    const k = Math.min(1, MAX / (group.reduce((s, g) => s + g.width, 0) + GAP * (group.length - 1)));
    const total = k * (group.reduce((s, g) => s + g.width, 0) + GAP * (group.length - 1)), up = first.dir;
    let at = -total / 2;
    for (const g of group) {
      g.width *= k; g.lane = true;
      g.shift = (at + g.width / 2) * Math.sign(dot(up, g.dir)); // opposite direction: same lane, right side
      at += g.width + GAP * k;
    }
  }
  return segs.map(g => {
    // Several arrows reaching the same square from different directions: each stops a bit before the previous one, so the tips do not overlap.
    const dest = ends(g.a.uci)[1], dirs = [...new Map(segs.filter(o => ends(o.a.uci)[1] === dest).map(o => [o.dir.map(n => n.toFixed(3)).join(), o.len])).entries()].sort((x, y) => x[1] - y[1] || (x[0] < y[0] ? -1 : 1));
    const place = dirs.findIndex(([k]) => k === g.dir.map(n => n.toFixed(3)).join()), back = dirs.length > 1 ? Math.min(g.len * .45, .1 + place * .3) : 0;
    const w = g.width / 2, head = g.lane ? w + .06 : Math.max(w * 3, .11), tip = g.len - back + (g.lane || back ? 0 : .08), neck = tip - head * (g.lane ? 2 : 1.6);
    const at = (along: number, side: number): P => [g.from[0] + g.dir[0] * along - g.dir[1] * (side + g.shift), g.from[1] + g.dir[1] * along + g.dir[0] * (side + g.shift)];
    const point = [at(neck, -head), at(tip, 0), at(neck, head)];
    return { ...g.a, width: g.width, len: g.len, head: point, points: [at(.1, -w), at(neck, -w), ...point, at(neck, w), at(.1, w)] };
  }).sort((x, y) => y.len - x.len); // long ones underneath
}
