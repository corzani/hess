<script lang="ts">
  import { t } from '../../shared/i18n';
  import { bookLines } from '../../shared/openings';
  import { engineLevels, opponentLabel, parseChoice, playerChoices } from '../lib/play';
  import { GAME_COUNTS, MAX_PLAYERS, MOVETIMES, pickOpenings, totalGames } from '../lib/duel';
  import { s } from '../lib/session.svelte';
  import { store } from '../lib/store';

  let { open = $bindable() }: { open: boolean } = $props();
  let dlg: HTMLDialogElement;
  $effect(() => { if (open && !dlg.open) dlg.showModal(); else if (!open && dlg.open) dlg.close(); });

  const KEY = 'chess-gui-match';
  const saved: { who?: string[]; games?: number; movetime?: number; book?: boolean } = (() => { try { return JSON.parse(store.get(KEY) ?? '{}'); } catch { return {}; } })();

  const engines = $derived(s.engines.filter(e => e.available && !e.human));
  const choices = $derived(playerChoices(s.def.maia ? s.levels : [], engines));
  let picked = $state<string[]>(saved.who ?? []);
  /** the players: those chosen last time if still there, otherwise the first two different ones */
  const who = $derived.by(() => {
    const kept = picked.filter(c => choices.includes(c)).slice(0, MAX_PLAYERS);
    for (const c of choices) if (kept.length < 2 && !kept.includes(c)) kept.push(c);
    return kept;
  });
  let games = $state<number>(GAME_COUNTS.find(n => n === saved.games) ?? 10);
  let movetime = $state<number>(MOVETIMES.find(n => n === saved.movetime) ?? 300);
  // Book openings only in standard chess, where they mean something.
  const canBook = $derived(s.game === 'chess' && !s.vdef?.start);
  let book = $state(saved.book ?? true);
  const label = (c: string) => opponentLabel(parseChoice(c), s.engines);

  function set(i: number, c: string) { const w = [...who]; w[i] = c; picked = w; }
  function start() {
    if (who.length < 2) return;
    store.set(KEY, JSON.stringify({ who, games, movetime, book }));
    const players = who.map(parseChoice), labels = who.map(label);
    const setup = { players, labels, games, movetime, openings: [] as { name: string; moves: string[] }[] };
    // A different book opening for every pair of games (both colours), of 4 to 8 plies: varied, not yet decided.
    if (canBook && book) setup.openings = pickOpenings(bookLines(4, 8), Math.ceil(totalGames(setup) / 2));
    s.startDuel(setup);
    open = false;
  }
</script>

<dialog bind:this={dlg} onclose={() => (open = false)} aria-labelledby="duel-title">
  <h2 id="duel-title">{t('ENGINE_MATCH')}</h2>
  {#if choices.length < 2}
    <p>{t('MATCH_NEEDS_TWO')}</p>
    <div class="acts"><button onclick={() => (open = false)}>{t('CLOSE')}</button><button class="primary" onclick={() => { open = false; s.openManager(); }}>{t('MANAGE_ENGINES')}</button></div>
  {:else}
    {#each who as c, i (i)}
      <label class="row">{t('PLAYER_N', { n: i + 1 })}
        <span class="pick">
          <select aria-label={t('PLAYER_N', { n: i + 1 })} value={c} onchange={e => set(i, e.currentTarget.value)}>
            {#if s.def.maia && s.levels.length}
              <optgroup label={t('LIKE_PERSON_MAIA')}>{#each s.levels as elo (elo)}<option value="maia:{elo}">Maia {elo}</option>{/each}</optgroup>
            {/if}
            {#each engines as e (e.id)}
              {#if e.strength}
                <optgroup label={e.name}>{#each engineLevels(e.strength) as l (l)}<option value="eng:{e.id}:{l ?? ''}">{l ? `${e.name} · Elo ${l}` : `${e.name} · ${t('FULL_STRENGTH')}`}</option>{/each}</optgroup>
              {/if}
            {/each}
            {#if engines.some(e => !e.strength)}
              <optgroup label={t('OTHER_ENGINES_AT_FULL_STRENGTH')}>{#each engines.filter(e => !e.strength) as e (e.id)}<option value="eng:{e.id}:">{e.name}</option>{/each}</optgroup>
            {/if}
          </select>
          {#if who.length > 2}<button class="bare" aria-label={t('REMOVE_PLAYER_N', { n: i + 1 })} onclick={() => (picked = who.filter((_, k) => k !== i))}>✕</button>{/if}
        </span>
      </label>
    {/each}
    {#if who.length < MAX_PLAYERS}<p class="more"><button class="bare link" onclick={() => (picked = [...who, choices.find(c => !who.includes(c)) ?? choices[0] ?? ''])}>{t('ADD_PLAYER')}</button></p>{/if}
    <div class="row">{t(who.length > 2 ? 'GAMES_PER_PAIRING' : 'GAMES')}
      <div class="seg" role="group" aria-label={t('GAMES')}>{#each GAME_COUNTS as n (n)}<button aria-pressed={games === n} onclick={() => (games = n)}>{n}</button>{/each}</div>
    </div>
    <div class="row">{t('TIME_PER_MOVE')}
      <div class="seg" role="group" aria-label={t('TIME_PER_MOVE')}>{#each MOVETIMES as ms (ms)}<button aria-pressed={movetime === ms} onclick={() => (movetime = ms)}>{ms / 1000} s</button>{/each}</div>
    </div>
    {#if canBook}
      <label class="row">{t('BOOK_OPENINGS')}<input type="checkbox" bind:checked={book} /></label>
    {/if}
    <p class="note">{t('MATCH_NOTE', { n: totalGames({ players: who.map(parseChoice), labels: [], games, movetime, openings: [] }) })}</p>
    <div class="acts"><button onclick={() => (open = false)}>{t('CANCEL')}</button><button class="primary" onclick={start}>{t('BEGIN')}</button></div>
  {/if}
</dialog>

<style>
  dialog { width: min(520px, calc(100vw - 32px)); padding: 18px 20px; border: 1px solid var(--line); border-radius: 10px; background: var(--surface); color: var(--ink); }
  dialog::backdrop { background: rgb(0 0 0 / .5); }
  h2 { margin: 0 0 14px; font-size: 17px; }
  .row { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin: 12px 0 0; color: var(--ink2); }
  .pick { display: flex; align-items: center; gap: 6px; }
  .row select { min-width: 230px; color: var(--ink); }
  .seg { display: flex; } .seg button { border-radius: 0; margin-left: -1px; color: var(--ink); } .seg button:first-child { border-radius: 6px 0 0 6px; } .seg button:last-child { border-radius: 0 6px 6px 0; }
  .more { margin: 8px 0 0; }
  .note { margin: 12px 0 0; font-size: 12px; line-height: 1.4; color: var(--ink2); }
  .link { color: var(--accent); text-decoration: underline; font-size: inherit; }
  .acts { display: flex; justify-content: flex-end; gap: 8px; margin-top: 18px; }
</style>
