<script lang="ts">
  import { t, tx } from '../../shared/i18n';
  import type { Side } from '../../shared/games';
  import { openingAt, openingOfLine, theory } from '../../shared/openings';
  import { moveNo, nameOf, pathTo } from '../lib/tree';
  import { s } from '../lib/session.svelte';

  const path = $derived(pathTo(s.node));
  const here = $derived(openingAt(s.node.fen));
  const line = $derived(openingOfLine(path.map(n => n.fen)));
  const moves = $derived(theory(s.node.fen));
  const label = (n: { ply: number; san: string }) => `${moveNo(n.ply, true)}${s.rules.show(n.san)}`;
  /** where the line left the book, and the last named position (-1 in line = none: no node) */
  const leftAt = $derived(path[line.left]);
  const namedAt = $derived(path[line.at]);
  let said = $state('');
  $effect(() => { void s.node; said = ''; });
  function add(side: Side) { const n = s.addToRepertoire(side); said = n ? t('REPERTOIRE_ADDED', { n }) : t('REPERTOIRE_ALREADY'); }
</script>

<section class="book">
  {#if s.node.parent || s.repertoire.white || s.repertoire.black}
  <div class="rep">
    <p class="cap">{t('REPERTOIRE')}</p>
    {#if s.repertoire.white || s.repertoire.black}<p class="muted small">{t('REPERTOIRE_COUNT', s.repertoire)}</p>{/if}
    {#if s.node.parent}
      <div class="acts">
        {#each ['white', 'black'] as const as side (side)}<button onclick={() => add(side)} title={t('REPERTOIRE_ADD_TITLE')}>{t('REPERTOIRE_ADD_AS', { side: tx(s.def.sides[side]) })}</button>{/each}
        {#if s.lineInRepertoire}<button class="quiet" onclick={() => { s.removeFromRepertoire(); said = ''; }}>{t('REPERTOIRE_REMOVE')}</button>{/if}
      </div>
    {/if}
    {#if s.inRepertoire}<p class="small">{t('REPERTOIRE_HERE')}</p>{/if}
    {#if said}<p class="muted small" role="status">{said}</p>{/if}
  </div>
  {/if}

  {#if here}<p class="now"><span class="eco">{here.eco}</span> {here.name}</p>
  {:else if line.opening}<p class="now muted"><span class="eco">{line.opening.eco}</span> {line.opening.name}</p>{/if}
  {#if leftAt}
    <p class="muted">{t('OUT_OF_BOOK_SINCE_MOVE', { move: label(leftAt) })}
      {#if namedAt}<button class="bare link" onclick={() => s.go(namedAt)}>{t('BACK_TO_LAST_NAMED_POSITION')}</button>{/if}</p>
  {:else if moves.length}
    <p class="cap">{t('THEORY_MOVES_FROM_HERE_MAIN')}</p>
    <ul>
      {#each moves as m (m.uci)}
        <li><button class="bare" onclick={() => s.play(m.uci)}>
          <b>{moveNo(s.node.ply + 1, true)}{nameOf(s.rules, s.node.fen, m.uci)}</b>
          <span class="muted">{m.named ? '' : '→ '}<span class="eco">{m.opening.eco}</span> {m.opening.name}</span></button></li>
      {/each}
    </ul>
  {:else}<p class="muted">{t('END_OF_THEORY_FOR_THIS')}</p>{/if}

</section>

<style>
  .now { font-weight: 600; margin: 0 0 6px; } .eco { font-variant-numeric: tabular-nums; color: var(--ink2); font-weight: 400; }
  .cap { font-size: 12px; color: var(--ink2); margin: 6px 0 4px; }
  ul { list-style: none; margin: 0; padding: 0; } li button { display: grid; grid-template-columns: 5.5em 1fr; width: 100%; text-align: left; padding: 3px 4px; border-radius: 4px; }
  li button:hover { background: var(--accent-wash); }
  .link { text-decoration: underline; }
  .rep { margin: 0 0 10px; border-bottom: 1px solid var(--line); padding-bottom: 8px; }
  .rep .acts { display: flex; flex-wrap: wrap; gap: 6px; } .small { font-size: 12px; margin: 4px 0; }
</style>
