<script lang="ts">
  import { t, tx } from '../../shared/i18n';
  import { GLYPH_NAME } from '../lib/insight';
  import { lineText } from '../lib/exercises';
  import { explain } from '../lib/explain';
  import { nameOf } from '../lib/tree';
  import { s } from '../lib/session.svelte';

  const p = $derived(s.practice!);
  const e = $derived(s.exercise);
  const name = (u: string) => (e ? nameOf(s.rules, e.fen, u) : u);
  const after = (u: string) => (e && s.rules.play(e.fen, u)?.fen) || '';
  /** Why a move is wrong, in words (chess only). */
  const why = (move: string, reply: readonly string[]) => (e && s.game === 'chess' ? explain(e.fen, move, reply, e.line, san => s.rules.show(san)) : []);
  /** A repertoire card: the moves that lead to it, from the start. */
  const lead = $derived(e?.kind === 'repertoire' && s.rules.start ? lineText(s.rules, s.rules.start, e.path) : '');
</script>

<section class="panel analysis practice" aria-label={t('EXERCISES')}>
  <div class="verdict" aria-live="polite">
    {#if !e}
      <p class="lead">{t('ROUND_DONE', { right: p.right, n: p.queue.length })}</p>
      <p class="muted">{t('ROUND_DONE_NOTE')}</p>
    {:else}
      <p class="muted small">{t('EXERCISE_N_OF', { n: p.at + 1, total: p.queue.length }) + (e.from ? ` · ${e.from}` : '')}</p>
      {#if p.extra && p.at === 0}<p class="muted small">{t('EXTRA_PRACTICE')}</p>{/if}
      {#if e.kind === 'repertoire'}
        {#if p.step.k === 'try'}
          <p class="lead">{t('REPERTOIRE_FIND', { side: tx(s.def.sides[e.side]) })}</p>
          <p>{lead ? t('REPERTOIRE_AFTER', { line: lead }) : t('REPERTOIRE_FROM_START')}</p>
        {:else if p.step.k === 'right'}
          <p class="lead good">{t('RIGHT_ANSWER')}</p>
          <p>{t('REPERTOIRE_LINE', { line: lineText(s.rules, e.fen, e.line) })}</p>
        {:else if p.step.k === 'wrong'}
          <p class="lead bad">{t('NOT_THIS_ONE')}</p>
          <p>{t('REPERTOIRE_NOT_YOURS', { move: name(p.step.move) })}</p>
        {:else if p.step.k === 'shown'}
          <p>{t('REPERTOIRE_LINE', { line: lineText(s.rules, e.fen, e.line) })}</p>
        {/if}
      {:else if p.step.k === 'try'}
        <p class="lead">{t('FIND_BETTER_MOVE', { side: tx(s.def.sides[e.side]) })}</p>
        <p>{t('IN_GAME_MOVE_WAS_PLAYED', { move: name(e.played) + e.glyph, glyph: t(GLYPH_NAME[e.glyph]) })}</p>
        {#if !s.hasAux}<p class="muted small">{t('NO_ENGINE_ONLY_BEST')}</p>{/if}
      {:else if p.step.k === 'checking'}
        <p class="lead muted">{t('CHECKING_MOVE', { move: name(p.step.move) })}</p>
      {:else if p.step.k === 'right'}
        <p class="lead good">{t('RIGHT_ANSWER')}</p>
        {#if p.step.good}<p>{t('ALSO_GOOD', { move: name(p.step.move), best: name(e.best) })}</p>{/if}
        <p>{t('BETTER_LINE', { line: lineText(s.rules, e.fen, e.line) })}</p>
      {:else if p.step.k === 'wrong'}
        <p class="lead bad">{t('NOT_THIS_ONE')}</p>
        {#if p.step.move === e.played}<p>{t('THAT_WAS_GAME_MOVE')}</p>{/if}
        {#if p.step.reply.length}<p>{t('AFTER_IT_COMES', { line: lineText(s.rules, after(p.step.move), p.step.reply.slice(0, 4)) })}</p>{/if}
        {#each why(p.step.move, p.step.reply) as w (w)}<p class="why">{w}</p>{/each}
      {:else}
        <p>{t('THE_BETTER_MOVE', { line: lineText(s.rules, e.fen, e.line) })}</p>
        {#if e.punish.length}<p class="muted">{t('IN_GAME_MOVE_WAS_PLAYED', { move: name(e.played) + e.glyph, glyph: t(GLYPH_NAME[e.glyph]) })} {t('AFTER_IT_COMES', { line: lineText(s.rules, after(e.played), e.punish) })}</p>{/if}
        {#each why(e.played, e.punish) as w (w)}<p class="why">{w}</p>{/each}
      {/if}
    {/if}
  </div>
  <div class="acts">
    {#if !e}
      <button class="primary" onclick={() => s.leavePractice()}>{t('BACK_TO_ANALYSIS')}</button>
    {:else if p.step.k === 'try'}
      <button onclick={() => s.showSolution()}>{t('SHOW_SOLUTION')}</button>
    {:else if p.step.k !== 'checking'}
      <button class="primary" onclick={() => s.nextExercise()}>{t('NEXT_EXERCISE')}</button>
      {#if p.step.k === 'wrong'}<button onclick={() => s.retryExercise()}>{t('TRY_AGAIN')}</button><button onclick={() => s.showSolution()}>{t('SHOW_SOLUTION')}</button>{/if}
    {/if}
    {#if e}<button class="quiet" onclick={() => s.deleteExercise()}>{t('DELETE_EXERCISE')}</button>{/if}
  </div>
</section>

<style>
  .practice { display: flex; flex-direction: column; }
  .verdict { padding: 14px 16px; } .verdict p { margin: 3px 0; } .verdict .lead { font-size: 24px; font-weight: 650; line-height: 1.25; margin: 4px 0 8px; }
  .small { font-size: 12px; }
  .good { color: var(--good); } .bad { color: var(--bad); } .muted { color: var(--ink2); }
  .acts { display: flex; flex-wrap: wrap; gap: 8px; padding: 0 16px 14px; }
</style>
