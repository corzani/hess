<script lang="ts">
  import { t, tx } from '../../shared/i18n';
  import { verdict } from '../lib/play';
  import { showTime } from '../lib/clock';
  import { s } from '../lib/session.svelte';

  let { onnew }: { onnew: () => void } = $props();
  const g = $derived(s.match!);
  const atEnd = $derived(s.node.id === s.lastNode.id);
  const check = $derived(s.rules.isCheck(s.node.fen));
  const how = $derived(g.result && verdict(g.result, g.side));
  const TITLE = { won: 'YOU_WON', lost: 'YOU_LOST', draw: 'DRAW' } as const;
  // The clocks: the opponent's above, yours below, as on the board; the one running is lit.
  const turn = $derived(s.rules.turn(s.lastNode.fen));
  const rows = $derived(s.clocks ? ([[g.side === 'white' ? 'black' : 'white', g.label], [g.side, t('YOU')]] as const) : []);

  // Resigning asks for confirmation with a second click, valid for a few seconds.
  let sure = $state(false);
  $effect(() => { if (!sure) return; const id = setTimeout(() => (sure = false), 3000); return () => clearTimeout(id); });
</script>

<section class="panel analysis match" aria-label={t('GAME_AGAINST_COMPUTER')}>
  {#if s.clocks}
    <div class="clocks">
      {#each rows as [side, who] (side)}
        {@const ms = s.clocks[side]}
        <div class="clock" class:on={!g.result && turn === side} class:low={ms < 10_000} role="timer" aria-label={t('CLOCK_OF', { who })}>
          <span class="name">{who}</span><span class="time">{showTime(ms)}</span>
        </div>
      {/each}
    </div>
  {/if}
  <div class="verdict" aria-live="polite">
    {#if g.result && how}
      <p class="lead {how}">{t(TITLE[how])}</p><p>{tx(g.result.why)}.</p>
    {:else if !atEnd}
      <p class="lead">{t('YOU_ARE_LOOKING_AT_EARLIER')}</p>
      <button onclick={() => s.last()}>{t('BACK_TO_GAME')}</button>
    {:else if s.thinking}
      <p class="lead muted">{t('NAME_IS_THINKING', { name: g.label })}</p>
    {:else if s.myTurn}
      <p class="lead">{t('YOUR_MOVE')}</p>{#if check}<p class="bad">{t('YOU_ARE_IN_CHECK')}</p>{/if}
    {:else if s.error}
      <button onclick={() => s.retryMatch()}>{t('TRY_AGAIN')}</button>
    {/if}
    <p class="who">{t('AGAINST')} <b>{g.label}</b> · {t('YOU_PLAY_SIDE', { side: tx(s.def.sides[g.side]) })}</p>
  </div>
  <div class="acts">
    {#if g.result}
      <button class="primary" onclick={() => s.rematch()}>{t('REMATCH')}</button>
      <button onclick={() => s.leaveMatch(true)} disabled={!s.tree.root.children.length}>{t('ANALYSE_THE_GAME')}</button>
      <button onclick={onnew}>{t('NEW_GAME')}</button>
      <button class="quiet" onclick={() => s.undo()} disabled={!s.canUndo}>{t('TAKE_BACK_LAST_MOVE')}</button>
    {:else}
      <button onclick={() => s.undo()} disabled={!s.canUndo} title={t('TAKES_BACK_YOUR_LAST_MOVE')}>{t('TAKE_BACK')}</button>
      <button class:danger={sure} onclick={() => { if (sure) { sure = false; s.resign(); } else sure = true; }}>{t(sure ? 'SURE_RESIGN' : 'RESIGN')}</button>
    {/if}
  </div>
</section>

<style>
  .match { display: flex; flex-direction: column; }
  .clocks { display: flex; flex-direction: column; gap: 6px; padding: 14px 16px 0; }
  .clock { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 6px 12px; border: 1px solid var(--line); border-radius: 8px; color: var(--ink2); }
  .clock .name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .clock .time { font-size: 28px; font-weight: 650; font-variant-numeric: tabular-nums; line-height: 1.1; }
  .clock.on { border-color: var(--accent); color: var(--ink); background: color-mix(in srgb, var(--accent) 14%, transparent); }
  .clock.low .time { color: var(--bad); }
  .verdict { padding: 14px 16px; } .verdict p { margin: 3px 0; } .verdict .lead { font-size: 26px; font-weight: 650; line-height: 1.2; margin: 0 0 6px; }
  .verdict > button { margin: 4px 0 6px; }
  .who { margin-top: 10px !important; color: var(--ink2); }
  .won { color: var(--good); } .lost { color: var(--bad); } .bad { color: var(--bad); } .muted { color: var(--ink2); }
  .acts { display: flex; flex-wrap: wrap; gap: 8px; padding: 0 16px 14px; }
  .danger { background: var(--bad); border-color: var(--bad); color: #fff; }
</style>
