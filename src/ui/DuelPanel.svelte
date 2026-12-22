<script lang="ts">
  import { t, tx } from '../../shared/i18n';
  import { gameAt, standings, totalGames } from '../lib/duel';
  import { s } from '../lib/session.svelte';

  let { oncopy }: { oncopy: (pgn: string) => void } = $props();
  const d = $derived(s.duel!);
  const all = $derived(totalGames(d.setup));
  const now = $derived(gameAt(d.setup, d.at));
  const table = $derived(standings(d.setup.players.length, d.done));
  const two = $derived(d.setup.players.length === 2);
  const name = (i: number) => d.setup.labels[i] ?? '?';
  const elo = (x: { elo: number | null; margin: number | null }) => (x.elo === null ? '' : `${x.elo > 0 ? '+' : ''}${x.elo}${x.margin ? ` ± ${x.margin}` : ''}`);
  const pts = (n: number) => (Number.isInteger(n) ? String(n) : `${Math.floor(n)}½`.replace(/^0½/, '½'));
</script>

<section class="panel analysis duel" aria-label={t('ENGINE_MATCH')}>
  <div class="verdict" aria-live="polite">
    {#if d.error}
      <p class="lead bad">{t('MATCH_STOPPED')}</p><p>{d.error}</p>
    {:else if d.over}
      <p class="lead">{t(d.done.length < all ? 'MATCH_STOPPED' : 'MATCH_OVER')}</p>
    {:else}
      <p class="lead">{t('GAME_N_OF', { n: d.at + 1, of: all })}</p>
      <p>{name(now.white)} – {name(now.black)}{now.opening.name ? ` · ${now.opening.name}` : ''}</p>
    {/if}
  </div>

  <table class="table" aria-label={t('STANDINGS')}>
    <thead><tr><th></th><th>{t('PLAYER')}</th><th>{t('POINTS')}</th><th title={t('WINS_DRAWS_LOSSES')}>{t('W')} {t('D')} {t('L')}</th>{#if two}<th title={t('ELO_DIFFERENCE_TITLE')}>Elo</th>{/if}</tr></thead>
    <tbody>
      {#each table as r, i (r.player)}
        <tr><td>{i + 1}</td><td class="name">{name(r.player)}</td><td class="num">{pts(r.points)}/{r.games}</td><td class="num">{r.wins} {r.draws} {r.losses}</td>{#if two}<td class="num">{elo(r)}</td>{/if}</tr>
      {/each}
    </tbody>
  </table>

  {#if d.done.length}
    <ol class="games" aria-label={t('GAMES')}>
      {#each d.done as g, i (i)}
        <li><span class="res">{g.score.replace('1/2-1/2', '½-½')}</span> {name(g.white)} – {name(g.black)} <span class="muted">· {tx(g.why)}{g.opening ? ` · ${g.opening}` : ''}</span></li>
      {/each}
    </ol>
  {/if}

  <div class="acts">
    {#if !d.over}<button onclick={() => s.stopDuel()}>{t('STOP_MATCH')}</button>{/if}
    {#if d.done.length}<button onclick={() => oncopy(s.duelPgn)}>{t('COPY_ALL_GAMES')}</button>{/if}
    <button class:primary={d.over} onclick={() => s.leaveDuel()}>{t('BACK_TO_ANALYSIS')}</button>
  </div>
</section>

<style>
  .duel { display: flex; flex-direction: column; overflow: auto; }
  .verdict { padding: 14px 16px; } .verdict p { margin: 3px 0; } .verdict .lead { font-size: 22px; font-weight: 650; line-height: 1.2; margin: 0 0 6px; }
  .table { margin: 0 16px; border-collapse: collapse; font-size: 14px; }
  .table th { white-space: nowrap; text-align: left; font-weight: 500; color: var(--ink2); padding: 4px 8px; border-bottom: 1px solid var(--line); }
  .table td { padding: 4px 8px; }
  .table .num { font-variant-numeric: tabular-nums; white-space: nowrap; }
  .table .name { overflow: hidden; text-overflow: ellipsis; }
  .games { margin: 12px 16px 0; padding-left: 26px; font-size: 13px; line-height: 1.6; }
  .res { font-variant-numeric: tabular-nums; font-weight: 600; }
  .muted { color: var(--ink2); } .bad { color: var(--bad); }
  .acts { display: flex; flex-wrap: wrap; gap: 8px; padding: 14px 16px; }
</style>
