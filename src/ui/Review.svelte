<script lang="ts">
  import { t, tx } from '../../shared/i18n';
  import { fmtScore, winPct } from '../../shared/score';
  import { mainline, moveNo } from '../lib/tree';
  import type { Score } from '../../shared/types';
  import type { Glyph, Judged } from '../lib/insight';
  import { s } from '../lib/session.svelte';
  let { judged, values }: { judged: Judged[]; values: Map<number, Score> } = $props();

  const H = 76;
  let W = $state(300), hover = $state<number | null>(null), depth = $state(400_000);
  const line = $derived(mainline(s.tree.root));
  const n = $derived(Math.max(2, s.reviewTotal));
  const x = (i: number) => (i / (n - 1)) * W;
  const y = (v: Score) => H - (winPct(v) / 100) * H;
  const pts = $derived([...values].sort(([a], [b]) => a - b));
  const area = $derived.by(() => {
    const first = pts[0], last = pts.at(-1);
    return first && last && pts.length > 1 ? `M${x(first[0])},${H}` + pts.map(([i, v]) => `L${x(i)},${y(v)}`).join('') + `L${x(last[0])},${H}Z` : '';
  });
  const stale = $derived(s.reviewLine.some((q, i) => line[i]?.id !== q.id));
  const bad = $derived(judged.filter(j => j.glyph).sort((a, b) => b.loss - a.loss));
  const here = $derived(s.reviewLine.findIndex(q => q.id === s.node.id));
  const count = (white: boolean, g: Glyph) => judged.filter(j => j.glyph === g && ((line[j.ply]?.ply ?? 0) % 2 === 1) === white).length;
  const idx = (e: MouseEvent) => {
    const r = (e.currentTarget as Element).getBoundingClientRect();
    return Math.min(n - 1, Math.max(0, Math.round(((e.clientX - r.left) / r.width) * (n - 1))));
  };
  const label = (i: number) => line[i]?.san ? `${moveNo(line[i].ply, true)} ${s.rules.show(line[i].san)}` : t('GO_TO_START');
</script>

<section>
  <header>
    {#if values.size > 1}<p class="small num counts">{#each [true, false] as w (w)}<span><span class="muted">{tx(s.def.sides[w ? 'white' : 'black'])}:</span> {t('BLUNDERS_MISTAKES_B_INACCURACIES_C', { a: count(w, '??'), b: count(w, '?'), c: count(w, '?!') })}</span>{/each}</p>{/if}
    <div class="do">
    {#if s.reviewing}
      <span class="muted num">{s.review.size}/{s.reviewTotal}</span><button onclick={() => s.stopReview()}>{t('STOP')}</button>
    {:else}
      <select bind:value={depth} aria-label={t('ACCURACY')}><option value={100_000}>{t('QUICK')}</option><option value={400_000}>{t('NORMAL')}</option><option value={2_000_000}>{t('DEEP')}</option></select>
      <button class:primary={!s.review.size} disabled={line.length < 2 || !s.hasAux} onclick={() => s.startReview(depth)}>{t(s.review.size ? 'ANALYSE_AGAIN' : 'ANALYSE_GAME')}</button>
    {/if}
    </div>
  </header>
  {#if values.size > 1}
    {#if stale}<p class="muted small">{t('MAIN_LINE_HAS_CHANGED_CHART')}</p>{/if}
    <div class="plot" bind:clientWidth={W}>
      <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
      <svg width={W} height={H} role="img" aria-label={t('WINNING_CHANCES_FOR_WHITE_MOVE', { white: tx(s.def.sides.white) })}
        onpointermove={e => (hover = idx(e))} onpointerleave={() => (hover = null)} onclick={e => s.go(line[idx(e)])}>
        <rect width={W} height={H} class="black" /><path d={area} class="white" />
        <line x1="0" x2={W} y1={H / 2} y2={H / 2} class="mid" />
        {#if here >= 0}<line x1={x(here)} x2={x(here)} y1="0" y2={H} class="now" />{/if}
        {#each bad as j (j.ply)}{@const v = values.get(j.ply)}{#if v}<circle cx={x(j.ply)} cy={y(v)} r={j.glyph === '??' ? 5 : 4} class={j.glyph === '??' ? 'b' : 'w'} />{/if}{/each}
        {#if hover !== null}<line x1={x(hover)} x2={x(hover)} y1="0" y2={H} class="cross" />{/if}
      </svg>
      {#if hover !== null && values.has(hover)}
        <div class="tip num" style:left="{Math.min(x(hover) + 8, W - 130)}px" style:top="4px"><b>{fmtScore(values.get(hover)!)}</b> <span class="muted">{label(hover)}</span></div>
      {/if}
    </div>
  {/if}
</section>

<style>
  header { display: flex; flex-wrap: wrap; gap: 4px 8px; align-items: center; }
  .counts { display: flex; flex-wrap: wrap; gap: 0 14px; margin: 0; } .do { display: flex; gap: 8px; align-items: center; }
  .plot { position: relative; margin: 8px 0 0; } svg { display: block; border-radius: 4px; cursor: pointer; border: 1px solid var(--line); }
  .black { fill: var(--b-fill); } .white { fill: var(--w-fill); } .mid { stroke: #7d8882; stroke-dasharray: 3 3; }
  .now { stroke: var(--e2); stroke-width: 2; } .cross { stroke: #7d8882; }
  circle { stroke: var(--surface); stroke-width: 2; } .b { fill: #dc3c3d; } .w { fill: #e0a010; }
  .small { font-size: 12px; margin: 2px 0; }
</style>
