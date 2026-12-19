<script lang="ts">
  import { t } from '../../shared/i18n';
  import type { Score } from '../../shared/types';
  import { fmtScore, winPct } from '../../shared/score';
  let { score, orientation }: { score?: Score | undefined; orientation: 'white' | 'black' } = $props();
  const w = $derived(score ? winPct(score) : 50);
  const whiteLow = $derived(orientation === 'white');
</script>

<div class="bar" class:flip={!whiteLow} role="img"
  aria-label={score ? t('WHITE_PCT_EVALUATION_SCORE', { pct: Math.round(w), score: fmtScore(score) }) : t('NO_EVALUATION')}
  title={t('WINNING_CHANCES_BETWEEN_HUMAN_PLAYERS')}>
  <div class="white" style:height="{w}%"></div>
  {#if score}<span class="num {w >= 50 ? 'onw' : 'onb'}">{Math.round(w >= 50 ? w : 100 - w)}</span>{/if}
</div>

<style>
  .bar { position: relative; width: 24px; height: 100%; background: var(--b-fill); border: 1px solid var(--line); border-radius: 4px; overflow: hidden; }
  .white { position: absolute; bottom: 0; left: 0; right: 0; background: var(--w-fill); transition: height .25s; }
  .flip .white { bottom: auto; top: 0; }
  span { position: absolute; left: 0; right: 0; text-align: center; font-size: 11px; font-weight: 650; }
  .onw { bottom: 3px; color: #1b211e; } .onb { top: 3px; color: #eef1ef; }
  .flip .onw { bottom: auto; top: 3px; } .flip .onb { top: auto; bottom: 3px; }
  @media (prefers-reduced-motion: reduce) { .white { transition: none; } }
</style>
