<script lang="ts">
  import { t, tx } from '../../shared/i18n';
  import { mainline, moveNo, nameOf } from '../lib/tree';
  import { GLYPH_NAME, type Judged } from '../lib/insight';
  import { s } from '../lib/session.svelte';
  import { explain } from '../lib/explain';
  import type { Side } from '../../shared/games';
  let { judged }: { judged: Judged[] } = $props();
  const line = $derived(mainline(s.tree.root));
  /** the mistakes with their move and the position before it, worst first */
  const bad = $derived(judged.flatMap(j => { const at = line[j.ply], before = line[j.ply - 1]; return j.glyph && at && before ? [{ ...j, glyph: j.glyph, at, before }] : []; }).sort((a, b) => b.loss - a.loss));
  /** Exercises: mistakes and blunders with a better move, of your side if the game was yours, else of either side. */
  const worth = (side: Side) => bad.filter(j => j.glyph !== '?!' && j.best && s.rules.turn(j.before.fen) === side).length;
  const mine = $derived(s.mySide);
  const sides = $derived<Side[]>(mine ? [mine] : ['white', 'black']);
  let made = $state('');
  /** Why, in words (chess only): from the review's line after the mistake and its line from the position before. */
  function why(j: (typeof bad)[number]): string[] {
    if (s.game !== 'chess' || !j.best) return [];
    const p = s.review.get(j.ply - 1), better = p?.best === j.best ? p.pv : [j.best];
    return explain(j.before.fen, j.at.uci, s.review.get(j.ply)?.pv ?? [], better, san => s.rules.show(san));
  }
  function make(side: Side) {
    const n = s.makeExercises(judged, side);
    made = n ? t('EXERCISES_ADDED', { n }) : t('EXERCISES_ALREADY');
  }
</script>

{#if bad.length}
  <section>
    <h2 title={t('CLICK_MISTAKE_TO_GO_BACK')}>{t('MISTAKES_WORST_FIRST')}</h2>
    <ul>
      {#each bad as j (j.ply)}
        <li><button class="bare" onclick={() => s.go(j.before)}>
          <b>{moveNo(j.at.ply, true)} {s.rules.show(j.at.san)}{j.glyph}</b> <span class="muted num">{t(GLYPH_NAME[j.glyph])}, −{j.loss.toFixed(0)}{#if j.best}; {t('BETTER')} {nameOf(s.rules, j.before.fen, j.best)}{/if}</span></button>
          {#each why(j) as w (w)}<p class="why small muted">{w}</p>{/each}</li>
      {/each}
    </ul>
    {#if !s.reviewing && sides.some(x => worth(x))}
      <div class="ex">
        {#each sides.filter(x => worth(x)) as side (side)}
          <button onclick={() => make(side)} title={t('EXERCISES_TITLE')}>{mine ? t('MAKE_MY_EXERCISES', { n: worth(side) }) : t('MAKE_SIDE_EXERCISES', { side: tx(s.def.sides[side]), n: worth(side) })}</button>
        {/each}
        {#if made}<p class="muted small" role="status">{made}</p>{/if}
      </div>
    {/if}
  </section>
{/if}

<style>
  section { margin-top: 12px; }
  ul { list-style: none; margin: 5px 0 0; padding: 0; } li { padding: 2px 0; } li button { text-align: left; }
  .ex { display: flex; flex-wrap: wrap; gap: 6px 8px; align-items: center; margin-top: 10px; }
  .small { font-size: 12px; margin: 0; flex-basis: 100%; }
  .why { margin: 1px 0 3px 14px; }
</style>
