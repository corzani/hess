<script lang="ts">
  import { t, tx } from '../../shared/i18n';
  import { verdict } from '../lib/play';
  import { face, showTime } from '../lib/clock';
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
        {@const f = s.clock ? face(s.clock.tc, s.clocks[side]) : { ms: s.clocks[side], byo: false }}
        <div class="clock" class:on={!g.result && turn === side} class:low={f.ms < 10_000} role="timer" aria-label={t('CLOCK_OF', { who })}>
          <span class="name">{who}</span><span class="time">{#if f.byo}<small>{t('BYOYOMI')}</small> {/if}{showTime(f.ms)}</span>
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
      {#if s.hintHere}
        <div class="coach" role="status">
          {#if s.hintShown}{#each s.hintShown.lines as l (l)}<p>{l}</p>{/each}
          {:else if s.hintHere.reason}<p class="muted">{s.hintHere.reason}</p>
          {:else}<p class="muted">{t('HINT_THINKING')}</p>{/if}
        </div>
      {/if}
    {:else if s.error}
      <button onclick={() => s.retryMatch()}>{t('TRY_AGAIN')}</button>
    {/if}
    <p class="who">{t('AGAINST')} <b>{g.label}</b> · {t('YOU_PLAY_SIDE', { side: tx(s.def.sides[g.side]) })}</p>
    {#if g.hints}<p class="muted small">{t('HINTS_USED', { n: g.hints })}</p>{/if}
  </div>
  <div class="acts">
    {#if g.result}
      <button class="primary" onclick={() => s.rematch()}>{t('REMATCH')}</button>
      <button onclick={() => s.leaveMatch(true)} disabled={!s.tree.root.children.length}>{t('ANALYSE_THE_GAME')}</button>
      <button onclick={onnew}>{t('NEW_GAME')}</button>
      <button class="quiet" onclick={() => s.undo()} disabled={!s.canUndo}>{t('TAKE_BACK_LAST_MOVE')}</button>
    {:else}
      {#if s.hasAux && s.myTurn && atEnd}
        {@const h = s.hintHere}
        <button onclick={() => s.askHint()} disabled={!!h && (!h.pv || h.level === 3)} title={t('HINT_TITLE')}>{t(h ? 'HINT_MORE' : 'HINT')}</button>
      {/if}
      <button onclick={() => s.undo()} disabled={!s.canUndo} title={t('TAKES_BACK_YOUR_LAST_MOVE')}>{t('TAKE_BACK')}</button>
      <button class:danger={sure} onclick={() => { if (sure) { sure = false; s.resign(); } else sure = true; }}>{t(sure ? 'SURE_RESIGN' : 'RESIGN')}</button>
    {/if}
  </div>
</section>

<style>
  .match { display: flex; flex-direction: column; }
  .coach { margin: 10px 0 0; padding: 8px 12px; border-left: 3px solid var(--e3); background: var(--bg2, transparent); }
  .coach p { margin: 2px 0; }
  .small { font-size: 12px; }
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
