<script lang="ts">
  import { t, tx } from '../../shared/i18n';
  import type { Opponent } from '../../shared/types';
  import { SF_LEVELS, opponentLabel, type Side } from '../lib/play';
  import { TIME_CONTROLS, hasClock, sameTc, tcName, type TimeControl } from '../lib/clock';
  import { s } from '../lib/session.svelte';
  import { store } from '../lib/store';

  let { open = $bindable() }: { open: boolean } = $props();
  let dlg: HTMLDialogElement;
  $effect(() => { if (open && !dlg.open) dlg.showModal(); else if (!open && dlg.open) dlg.close(); });

  const KEY = 'chess-gui-play';
  const saved: { who?: string; side?: Side | 'random'; tc?: TimeControl | null } = (() => { try { return JSON.parse(store.get(KEY) ?? '{}'); } catch { return {}; } })();

  /** The possible choices, as text for the drop-down: "maia:1500", "eng:<id>:<elo or empty>". */
  const engines = $derived(s.engines.filter(e => e.available && !e.human));
  /** the levels of an engine that can play weaker: those within its limits, plus full strength */
  const levels = (e: (typeof engines)[number]) => SF_LEVELS.filter(l => l === null || (l >= e.strength!.min && l <= e.strength!.max));
  const choices = $derived([
    ...(s.def.maia ? s.levels.map(elo => `maia:${elo}`) : []),
    ...engines.flatMap(e => e.strength ? levels(e).map(l => `eng:${e.id}:${l ?? ''}`) : [`eng:${e.id}:`]),
  ]);
  const parse = (c: string): Opponent => {
    const [k, a = '', b] = c.split(':');
    return k === 'maia' ? { kind: 'maia', elo: Number(a) } : { kind: 'engine', id: a, ...(b ? { elo: Number(b) } : {}) };
  };
  const fallback = $derived(choices.find(c => c === 'maia:1500') ?? choices.find(c => c.endsWith(':1600')) ?? choices[0]);
  let picked = $state(saved.who ?? '');
  const who = $derived(choices.includes(picked) ? picked : fallback ?? '');
  let side = $state<Side | 'random'>(saved.side ?? 'white');
  let from = $state<'start' | 'here'>('start');
  // the time control: the last one chosen, if it is still among those offered
  let tc = $state<TimeControl | null>(TIME_CONTROLS.find(x => sameTc(x, saved.tc ?? null)) ?? null);
  const timed = $derived(s.game !== null && hasClock(s.game));
  // In Fischer Random you can always start from the one on the board, or from a new one.
  const elsewhere = $derived(s.node.fen !== s.rules.start);

  function start() {
    if (!who) return;
    const opponent = parse(who);
    store.set(KEY, JSON.stringify({ who, side, tc }));
    s.startMatch({ opponent, label: opponentLabel(opponent, s.engines), side, tc: timed ? tc : null, ...(from === 'here' ? { fen: s.node.fen } : {}) });
    open = false;
  }
  const SIDES = $derived<[Side | 'random', string][]>([['white', tx(s.def.sides.white)], ['black', tx(s.def.sides.black)], ['random', t('RANDOM')]]);
</script>

<dialog bind:this={dlg} onclose={() => (open = false)} aria-labelledby="play-title">
  <h2 id="play-title">{t('PLAY_AGAINST_COMPUTER')}</h2>
  {#if !choices.length}
    <p>{t('YOU_NEED_AT_LEAST_ONE')}</p>
    <div class="acts"><button onclick={() => (open = false)}>{t('CLOSE')}</button><button class="primary" onclick={() => { open = false; s.openManager(); }}>{t('MANAGE_ENGINES')}</button></div>
  {:else}
    <label class="row">{t('OPPONENT')}
      <select aria-label={t('OPPONENT')} value={who} onchange={e => (picked = e.currentTarget.value)}>
        {#if s.def.maia && s.levels.length}
          <optgroup label={t('LIKE_PERSON_MAIA')}>{#each s.levels as elo (elo)}<option value="maia:{elo}">Maia {elo}</option>{/each}</optgroup>
        {/if}
        {#each engines as e (e.id)}
          {#if e.strength}
            <optgroup label={e.name}>{#each levels(e) as l (l)}<option value="eng:{e.id}:{l ?? ''}">{l ? `${e.name} · Elo ${l}` : `${e.name} · ${t('FULL_STRENGTH')}`}</option>{/each}</optgroup>
          {/if}
        {/each}
        {#if engines.some(e => !e.strength)}
          <optgroup label={t('OTHER_ENGINES_AT_FULL_STRENGTH')}>{#each engines.filter(e => !e.strength) as e (e.id)}<option value="eng:{e.id}:">{e.name}</option>{/each}</optgroup>
        {/if}
      </select>
    </label>
    <p class="note">
      {#if who.startsWith('maia:')}{t('IT_PICKS_MOVES_AS_PERSON')}
      {:else if who.endsWith(':')}{t('AT_FULL_STRENGTH_ENGINE_DOES')}
      {:else}{t('NAME_WITH_LIMITED_STRENGTH_IT', { name: engines.find(e => who.startsWith(`eng:${e.id}:`))?.name ?? t('ENGINE') })}{/if}
      {#if s.def.maia && !s.levels.length}<br><button class="bare link" onclick={() => { open = false; s.openManager('lc0'); }}>{t('INSTALL_MAIA_NETS')}</button> {t('FOR_OPPONENT_THAT_PLAYS_LIKE')}{/if}
    </p>
    <div class="row">{t('YOU_PLAY')}
      <div class="seg" role="group" aria-label={t('COLOUR')}>{#each SIDES as [v, name] (v)}<button aria-pressed={side === v} onclick={() => (side = v)}>{name}</button>{/each}</div>
    </div>
    {#if timed}
      <div class="row">{t('CLOCK')}
        <div class="seg" role="group" aria-label={t('CLOCK')}>{#each TIME_CONTROLS as x (x ? tcName(x) : '-')}<button aria-pressed={sameTc(tc, x)} onclick={() => (tc = x)} aria-label={x ? tcName(x) : t('NO_CLOCK')}>{x ? tcName(x) : t('NONE')}</button>{/each}</div>
      </div>
      {#if tc}<p class="note">{t('CLOCK_NOTE')}</p>{/if}
    {/if}
    {#if elsewhere}
      <div class="row">{t('START_FROM')}
        <div class="seg" role="group" aria-label={t('GO_TO_START')}><button aria-pressed={from === 'start'} onclick={() => (from = 'start')}>{t(s.vdef?.start ? 'NEW_RANDOM_ONE' : 'STARTING_POSITION')}</button><button aria-pressed={from === 'here'} onclick={() => (from = 'here')}>{t('THIS_POSITION')}</button></div>
      </div>
    {/if}
    <p class="note">{t('DURING_GAME_ANALYSIS_ARROWS_AND')}</p>
    <div class="acts"><button onclick={() => (open = false)}>{t('CANCEL')}</button><button class="primary" onclick={start}>{t('BEGIN')}</button></div>
  {/if}
</dialog>

<style>
  dialog { width: min(500px, calc(100vw - 32px)); padding: 18px 20px; border: 1px solid var(--line); border-radius: 10px; background: var(--surface); color: var(--ink); }
  dialog::backdrop { background: rgb(0 0 0 / .5); }
  h2 { margin: 0 0 14px; font-size: 17px; }
  .row { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin: 12px 0 0; color: var(--ink2); }
  .row select { min-width: 230px; color: var(--ink); }
  .seg { display: flex; } .seg button { border-radius: 0; margin-left: -1px; color: var(--ink); } .seg button:first-child { border-radius: 6px 0 0 6px; } .seg button:last-child { border-radius: 0 6px 6px 0; }
  .note { margin: 6px 0 0; font-size: 12px; line-height: 1.4; color: var(--ink2); }
  .link { color: var(--accent); text-decoration: underline; font-size: inherit; }
  .acts { display: flex; justify-content: flex-end; gap: 8px; margin-top: 18px; }
</style>
