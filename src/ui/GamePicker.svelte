<script lang="ts">
  import { gameDef, TOP_GAMES, variantGroups, type GameDef, type GameId, type VariantDef } from '../../shared/games';
  import { loadFfish } from '../lib/ffish';
  import { lastGame, lastVariant, s } from '../lib/session.svelte';
  import { dragBar } from '../lib/winbar';
  import WinButtons from './WinButtons.svelte';
  import { LANGS, getLang, t, tx } from '../../shared/i18n';
  import { chooseLang } from '../lang';

  const titleBar = window.engineBridge?.bar;
  // The last game may be a variant (crazyhouse…): on the first page its parent game counts.
  const last = gameDef(lastGame()).parent ?? lastGame();
  /** A typical piece of each game, as the card's picture. */
  const ICON: Partial<Record<GameId, string>> = { chess: '♞', xiangqi: '馬', shogi: '王', draughts: '⛂' };
  const focus = (el: HTMLElement, on: boolean) => { if (on) el.focus(); };

  let loading = $state<GameId | null>(null), failed = $state('');
  /** Second step: the chosen game, if it has variants. */
  let picked = $state<GameDef | null>(null);
  /** The rules of xiangqi, shogi and the Fairy variants live in ffish (WebAssembly): loaded the first time they are needed. */
  async function open(g: GameDef, v?: VariantDef) {
    if (g.variants && !v) { picked = g; return; }
    failed = '';
    try {
      // The variant's own game counts: five-check under chess needs ffish even though chess does not.
      if (g.ffish || (v?.game && gameDef(v.game).ffish)) { loading = g.id; await loadFfish(); }
      // A variant with its own rules is a game of its own; the others (Fischer Random) are just a different start.
      if (v?.game) s.choose(v.game, undefined, { family: g.id, variant: v.id });
      else s.choose(g.id, v?.id);
    } catch (e) { failed = t('CANNOT_LOAD_RULES_OF_GAME', { game: tx(v?.name ?? g.name), error: (e as Error).message }); }
    finally { loading = null; }
  }
  const back = () => { const g = picked; picked = null; queueMicrotask(() => document.querySelector<HTMLElement>(`.picker [data-game="${g?.id}"]`)?.focus()); };
</script>

<svelte:window onkeydown={e => { if (e.key === 'Escape' && picked) back(); }} />
<div class="picker" class:titled={titleBar}>
  {#if titleBar}<header use:dragBar={titleBar}><span class="app">{t('ANALYSIS_BOARD')}</span><WinButtons /></header>{/if}
  <main>
    {#if picked}
      {@const g = picked}
      {@const lastV = lastVariant(g.id)}
      <h1>{t('GAME_WHICH_VARIANT', { game: tx(g.card?.name ?? g.name) })}</h1>
      {@const groups = variantGroups(g.variants ?? [])}
      <div class="variants">
        {#each groups as grp (grp.group)}
          <section aria-label={t(grp.group)}>
            {#if groups.length > 1}<h2>{t(grp.group)}</h2>{/if}
            <ul>
              {#each grp.variants as v (v.id)}
                <li>
                  <button class="variant" data-variant={v.id} class:last={v.id === lastV} disabled={!!loading} title={tx(v.blurb)} onclick={() => open(g, v)} use:focus={v.id === lastV}>
                    <span class="icon" aria-hidden="true">{v.icon}</span>
                    <span class="name">{tx(v.name)}</span>
                    <span class="blurb">{tx(v.blurb)}</span>
                  </button>
                </li>
              {/each}
            </ul>
          </section>
        {/each}
      </div>
      <button class="quiet" onclick={back}>← {t('BACK')}</button>
    {:else}
    <h1>{t('WHAT_ARE_YOU_PLAYING')}</h1>
    <ul>
      {#each TOP_GAMES as g (g.id)}
        <li>
          <button class="game" data-game={g.id} class:last={g.id === last} disabled={!!loading} aria-busy={loading === g.id} onclick={() => open(g)} use:focus={g.id === last}>
            <span class="icon" aria-hidden="true">{g.card?.icon ?? ICON[g.id]}</span>
            <span class="name">{tx(g.card?.name ?? g.name)}</span>
            <span class="blurb">{tx(g.card?.blurb ?? g.blurb)}</span>
          </button>
        </li>
      {/each}
    </ul>
    {/if}
    {#if failed}<p class="bad" role="alert">{failed}</p>{/if}
    <p class="muted">{t('YOU_CAN_CHANGE_IT_WHENEVER')}</p>
    <label class="lang muted">{t('LANGUAGE')} <select value={getLang()} onchange={e => chooseLang(e.currentTarget.value)}>{#each LANGS as l (l.id)}<option value={l.id}>{l.name}</option>{/each}</select></label>
  </main>
</div>

<style>
  .picker { min-height: 100vh; display: flex; flex-direction: column; }
  header { display: flex; align-items: center; height: var(--tb); padding-left: 14px; border-bottom: 1px solid var(--line); background: var(--surface); user-select: none; }
  .app { flex: 1; font-weight: 600; color: var(--ink2); }
  main { flex: 1; display: grid; align-content: center; justify-items: center; gap: 18px; padding: 24px; }
  h1 { margin: 0; font-size: 24px; font-weight: 650; }
  ul { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: 16px; justify-content: center; }
  .game { width: 220px; min-height: 210px; display: grid; justify-items: center; align-content: start; gap: 6px; padding: 20px 16px; text-align: center; border-radius: 10px; }
  .game:not(:disabled):hover { border-color: var(--accent); background: var(--accent-wash); }
  .game:focus-visible { outline: 3px solid var(--accent); outline-offset: 2px; }
  .game.last:not(:disabled) { border-color: var(--accent); }
  .game:disabled { cursor: default; opacity: .6; }
  .icon { font-size: 64px; line-height: 1.1; }
  /* There are many variants: a grid of equal rows (icon, name, two lines of description), grouped under headings. */
  .variants { width: min(1080px, 100%); display: grid; gap: 22px; }
  h2 { margin: 0 0 8px; font-size: 13px; font-weight: 650; letter-spacing: .06em; text-transform: uppercase; color: var(--ink2); }
  .variants ul { display: grid; grid-template-columns: repeat(auto-fill, minmax(250px, 1fr)); gap: 8px; }
  .variant { width: 100%; height: 76px; display: grid; grid-template-columns: 44px 1fr; grid-template-rows: auto 1fr; column-gap: 12px; align-items: start;
    padding: 10px 12px; text-align: left; border-radius: 8px; }
  .variant .icon { grid-row: 1 / 3; align-self: center; justify-self: center; font-size: 30px; line-height: 1; }
  .variant .name { font-size: 15px; }
  .variant .blurb { font-size: 12.5px; line-height: 1.3; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden; }
  .variant:not(:disabled):hover { border-color: var(--accent); background: var(--accent-wash); }
  .variant:focus-visible { outline: 3px solid var(--accent); outline-offset: 2px; }
  .variant.last:not(:disabled) { border-color: var(--accent); }
  .variant:disabled { cursor: default; opacity: .6; }
  .name { font-size: 18px; font-weight: 650; }
  .blurb { color: var(--ink2); font-size: 13px; }
  .muted { color: var(--ink2); margin: 0; } .lang select { margin-left: 6px; color: var(--ink); } .bad { color: var(--bad); margin: 0; }
</style>
