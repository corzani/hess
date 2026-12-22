<script lang="ts">
  import { t, tx, num } from '../../shared/i18n';
  import { summary, type Phase } from '../lib/profile';
  import { s } from '../lib/session.svelte';

  let { open = $bindable() }: { open: boolean } = $props();
  let dlg: HTMLDialogElement;
  $effect(() => { if (open && !dlg.open) dlg.showModal(); else if (!open && dlg.open) dlg.close(); });

  const mine = $derived(s.played.filter(g => g.game === s.game));
  const sum = $derived(s.game ? summary(s.played, s.game) : null);
  const PHASE: Record<Phase, 'PHASE_OPENING' | 'PHASE_MIDDLEGAME' | 'PHASE_ENDGAME'> = { opening: 'PHASE_OPENING', middlegame: 'PHASE_MIDDLEGAME', endgame: 'PHASE_ENDGAME' };
  const WORST = { opening: 'WORST_OPENING', middlegame: 'WORST_MIDDLEGAME', endgame: 'WORST_ENDGAME' } as const;
  const OUTCOME = { won: 'WON', lost: 'LOST', draw: 'DRAWN' } as const;
  const when = (ms: number) => new Date(ms).toLocaleDateString();
  let sure = $state(false);
</script>

<dialog bind:this={dlg} class="profile" onclose={() => { open = false; sure = false; }} aria-labelledby="profile-title">
  <h2 id="profile-title">{t('YOUR_PROFILE')} · {tx(s.def.name)}</h2>
  {#if !sum || !sum.games}
    <p class="muted">{t('PROFILE_EMPTY')}</p>
  {:else}
    <p class="lead">{t('PROFILE_RESULTS', { n: sum.games, won: sum.won, draw: sum.draw, lost: sum.lost })}{#if sum.hints} · {t('HINTS_USED', { n: sum.hints })}{/if}</p>
    {#if sum.strength}
      <p>{t('PROFILE_STRENGTH', { elo: sum.strength.elo, n: sum.strength.games })}</p>
    {:else}<p class="muted small">{t('PROFILE_STRENGTH_NEEDS')}</p>{/if}

    <h3>{t('PROFILE_MISTAKES')}</h3>
    {#if sum.reviewed}
      <table class="num"><tbody>
        {#each sum.phases as p (p.phase)}<tr class:worst={p.phase === sum.worst}><td>{t(PHASE[p.phase])}</td><td>{num(p.perGame, 1)}</td></tr>{/each}
      </tbody></table>
      <p class="small">{sum.worst ? t(WORST[sum.worst]) : t('PROFILE_NO_MISTAKES')} {t('PROFILE_REVIEWED', { n: sum.reviewed })}</p>
    {:else}<p class="muted small">{t('PROFILE_REVIEW_TO_SEE')}</p>{/if}

    {#if sum.openings.length}
      <h3>{t('PROFILE_OPENINGS')}</h3>
      <table><tbody>
        {#each sum.openings as o (o.name)}<tr><td>{o.name}</td><td class="num">{t('N_GAMES', { n: o.games })}</td><td class="num">{o.score}%</td></tr>{/each}
      </tbody></table>
    {/if}

    <h3>{t('PROFILE_RECENT')}</h3>
    <ul class="games">
      {#each mine.slice(0, 15) as g (g.id)}
        <li><span class="muted num">{when(g.when)}</span> <span class="{g.outcome}">{t(OUTCOME[g.outcome])}</span> {t('AGAINST')} {g.opponent}{#if g.opening} · <span class="muted">{g.opening}</span>{/if}
          <button class="bare link" disabled={!!s.match || !!s.practice} onclick={() => { s.openPlayed(g.id); open = false; }}>{t('OPEN')}</button></li>
      {/each}
    </ul>
  {/if}
  <div class="acts">
    {#if sum?.games}<button class:danger={sure} onclick={() => { if (sure) { s.clearPlayed(); sure = false; } else sure = true; }}>{t(sure ? 'PROFILE_CLEAR_SURE' : 'PROFILE_CLEAR')}</button>{/if}
    <button class="primary" onclick={() => (open = false)}>{t('CLOSE')}</button>
  </div>
</dialog>

<style>
  dialog { width: min(560px, calc(100vw - 32px)); max-height: calc(100vh - 60px); padding: 18px 20px; border: 1px solid var(--line); border-radius: 10px; background: var(--surface); color: var(--ink); }
  dialog::backdrop { background: rgb(0 0 0 / .5); }
  h2 { margin: 0 0 12px; font-size: 17px; } h3 { margin: 16px 0 6px; font-size: 14px; }
  p { margin: 4px 0; } .small { font-size: 12px; }
  table { border-collapse: collapse; } td { padding: 2px 14px 2px 0; } .worst td { color: var(--bad, #d12f2f); font-weight: 600; }
  .games { list-style: none; margin: 0; padding: 0; } .games li { padding: 3px 0; }
  .won { color: var(--good, #3a9d5d); } .lost { color: var(--bad, #d12f2f); }
  .link { color: var(--accent); text-decoration: underline; margin-left: 6px; }
  .acts { display: flex; justify-content: flex-end; gap: 8px; margin-top: 18px; }
</style>
