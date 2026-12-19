<script lang="ts">
  import { num, t, tx } from '../../shared/i18n';
  import type { EngineInfo, HistoryPoint } from '../../shared/types';
  import { shortName, showScore, winPct } from '../../shared/score';
  import { nameOf } from '../lib/tree';
  import { s } from '../lib/session.svelte';
  let { engines }: { engines: EngineInfo[] } = $props();

  const H = 160, L = 34, T = 10, B = 20, T0 = 20;
  let W = $state(440);
  let hover = $state<number | null>(null);

  const series = $derived(engines.flatMap(e => {
    const snap = s.views[e.id]?.snap, all = snap?.history ?? [];
    // Before T0 ms it is noise: only the last value is kept, moved to the edge.
    const early = all.filter(p => p.t < T0).at(-1);
    const pts = [...(early ? [{ ...early, t: T0 }] : []), ...all.filter(p => p.t >= T0)], last = pts.at(-1);
    return last ? [{ e, pts, last, time: snap?.time ?? 0 }] : [];
  }));
  // Room for the labels on the right: grows with long names.
  const R = $derived(Math.min(W * .4, Math.max(92, ...series.map(q => 14 + 6.3 * (shortName(q.e, engines).length + 1 + name(q.last.move).length)))));
  const tMax = $derived(Math.max(1000, ...series.map(x => x.time)));
  const range = $derived.by((): [number, number] => {
    const v = series.flatMap(x => x.pts.map(p => winPct(p.score)));
    if (!v.length) return [40, 60];
    const lo = Math.min(...v), hi = Math.max(...v);
    const pad = Math.max(0, 8 - (hi - lo)) / 2 + 1;
    return [Math.max(0, Math.floor(lo - pad)), Math.min(100, Math.ceil(hi + pad))];
  });
  const x = (t: number) => L + (Math.log(Math.max(T0, t) / T0) / Math.log(tMax / T0)) * (W - L - R);
  const y = (p: number) => T + (1 - (p - range[0]) / (range[1] - range[0])) * (H - T - B);
  const path = (pts: HistoryPoint[], end: number) => pts.map((p, i) => i ? `H${x(p.t)}V${y(winPct(p.score))}` : `M${x(p.t)},${y(winPct(p.score))}`).join('') + `H${x(end)}`;
  const flips = (pts: HistoryPoint[]) => pts.filter((p, i) => i > 0 && pts[i - 1]?.move !== p.move);
  const ticks = $derived([100, 1000, 10000, 60000, 600000].filter(t => t <= tMax));
  const at = (q: { pts: HistoryPoint[]; last: HistoryPoint }, t: number) => q.pts.filter(p => p.t <= t).at(-1) ?? q.pts[0] ?? q.last;
  const name = (u: string) => nameOf(s.rules, s.node.fen, u);

  // Labels on the right: spaced out so they do not overlap.
  const labels = $derived.by(() => {
    const sorted = series.map(q => ({ id: q.e.id, slot: q.e.slot, text: `${shortName(q.e, engines)} ${name(q.last.move)}`, y: y(winPct(q.last.score)) })).sort((a, b) => a.y - b.y);
    // Each label at least 13 px under the one above; then all moved up if the last one falls off the bottom.
    const l = sorted.reduce<typeof sorted>((acc, q) => [...acc, { ...q, y: Math.max(q.y, (acc.at(-1)?.y ?? -Infinity) + 13) }], []);
    const over = Math.max(0, (l.at(-1)?.y ?? 0) - (H - B + 4));
    return l.map(q => ({ ...q, y: q.y - over }));
  });
  function move(e: PointerEvent) {
    const px = e.clientX - (e.currentTarget as Element).getBoundingClientRect().left;
    const f = Math.min(1, Math.max(0, (px - L) / (W - L - R)));
    hover = T0 * Math.pow(tMax / T0, f);
  }
  const ms = (v: number) => v < 1000 ? `${Math.round(v)} ms` : `${num(v / 1000, 1)} s`;
</script>

<section class="evo">
  <p class="cap">{t('WIN_FOR_WHITE_IN_EACH', { white: tx(s.def.sides.white) })}{#if series.some(q => q.e.human)} {t('MAIA_GIVES_SINGLE_JUDGEMENT_SO')}{/if}</p>
  <div class="plot" bind:clientWidth={W}>
    <svg width={W} height={H} role="img" aria-label={t('EVALUATION_OVER_SEARCH_TIME')} onpointermove={move} onpointerleave={() => (hover = null)}>
      {#each [range[0], (range[0] + range[1]) / 2, range[1]] as v (v)}
        <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} class="grid" /><text x={L - 6} y={y(v) + 4} text-anchor="end">{Math.round(v)}</text>
      {/each}
      {#each ticks as tk (tk)}<text x={x(tk)} y={H - 5} text-anchor="middle">{tk < 1000 ? `${num(0.1, 1)} s` : tk / 1000 + ' s'}</text>{/each}
      {#each series as q (q.e.id)}
        <path d={path(q.pts, q.time)} fill="none" stroke="var(--e{q.e.slot})" stroke-width="2" stroke-linejoin="round" />
        <!-- Engines that have finished (Maia answers in a few ms) keep their opinion: the line runs to the end. -->
        {#if x(q.time) < W - R - 1}<line x1={x(q.time)} x2={W - R} y1={y(winPct(q.last.score))} y2={y(winPct(q.last.score))} stroke="var(--e{q.e.slot})" stroke-width="2" class="rest" data-engine={q.e.id} />{/if}
        {#each flips(q.pts) as p (p.t + p.move)}
          <circle cx={x(p.t)} cy={y(winPct(p.score))} r="4" fill="var(--e{q.e.slot})" stroke="var(--surface)" stroke-width="2" />
        {/each}
      {/each}
      {#each labels as l (l.id)}<text x={W - R + 7} y={l.y + 4} class="lab">{l.text}</text>{/each}
      {#if hover !== null && series.length}<line x1={x(hover)} x2={x(hover)} y1={T} y2={H - B} class="cross" />{/if}
    </svg>
    {#if hover !== null && series.length}
      <div class="tip" style:left="{Math.min(x(hover) + 10, W - 190)}px" style:top="6px">
        <div class="muted num">{t('AFTER_TIME', { time: ms(hover) })}</div>
        {#each series as q (q.e.id)}
          {@const p = at(q, hover)}
          <div class="num"><i class="key" style:background="var(--e{q.e.slot})"></i><b>{showScore(p.score, q.e.human)} {name(p.move)}</b> <span class="muted">{q.e.name}, {t('DEPTH')} {p.depth}</span></div>
        {/each}
      </div>
    {/if}
    {#if !series.length}<p class="muted empty">{t('CHART_STARTS_WITH_ANALYSIS')}</p>{/if}
  </div>
</section>

<style>
  .plot { position: relative; height: 160px; } svg { display: block; touch-action: none; }
  text { font-size: 11px; fill: var(--ink3); font-variant-numeric: tabular-nums; } .lab { fill: var(--ink); }
  .grid { stroke: var(--line); } .cross { stroke: var(--ink3); }
  .empty { position: absolute; inset: 0; display: grid; place-items: center; margin: 0; }
</style>
