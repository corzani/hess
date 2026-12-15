<script lang="ts">
  import type { Opponent } from '../../shared/types';
  import { SF_LEVELS, opponentLabel, type Side } from '../lib/play';
  import { s } from '../lib/session.svelte';
  import { chess960Start, random960 } from '../../shared/games/chess';

  let { open = $bindable() }: { open: boolean } = $props();
  let dlg: HTMLDialogElement;
  $effect(() => { if (open && !dlg.open) dlg.showModal(); else if (!open && dlg.open) dlg.close(); });

  const KEY = 'chess-gui-gioca';
  const saved: { who?: string; side?: Side | 'random' } = (() => { try { return JSON.parse(localStorage.getItem(KEY) ?? '{}'); } catch { return {}; } })();

  /** Le scelte possibili, come testo per la tendina: "maia:1500", "eng:<id>:<elo o vuoto>". */
  const engines = $derived(s.engines.filter(e => e.available && !e.human));
  /** i livelli di un motore che sa giocare più debole: quelli dentro i suoi limiti, più la piena forza */
  const levels = (e: (typeof engines)[number]) => SF_LEVELS.filter(l => l === null || (l >= e.strength!.min && l <= e.strength!.max));
  const choices = $derived([
    ...(s.def.maia ? s.levels.map(elo => `maia:${elo}`) : []),
    ...engines.flatMap(e => e.strength ? levels(e).map(l => `eng:${e.id}:${l ?? ''}`) : [`eng:${e.id}:`]),
  ]);
  const parse = (c: string): Opponent => {
    const [k, a, b] = c.split(':');
    return k === 'maia' ? { kind: 'maia', elo: Number(a) } : { kind: 'engine', id: a, ...(b ? { elo: Number(b) } : {}) };
  };
  const fallback = $derived(choices.find(c => c === 'maia:1500') ?? choices.find(c => c.endsWith(':1600')) ?? choices[0]);
  let picked = $state(saved.who ?? '');
  const who = $derived(choices.includes(picked) ? picked : fallback);
  let side = $state<Side | 'random'>(saved.side ?? 'white');
  let from = $state<'start' | 'here' | '960'>('start');
  const elsewhere = $derived(s.node.fen !== s.rules.start);

  function start() {
    if (!who) return;
    const opponent = parse(who);
    try { localStorage.setItem(KEY, JSON.stringify({ who, side })); } catch { /* pazienza */ }
    const fen = from === 'here' ? s.node.fen : from === '960' ? chess960Start(random960()) : undefined;
    s.startMatch({ opponent, label: opponentLabel(opponent, s.engines), side, fen });
    open = false;
  }
  const SIDES = $derived<[Side | 'random', string][]>([['white', s.def.sides.white], ['black', s.def.sides.black], ['random', 'A caso']]);
</script>

<dialog bind:this={dlg} onclose={() => (open = false)} aria-labelledby="play-title">
  <h2 id="play-title">Gioca contro il computer</h2>
  {#if !choices.length}
    <p>Serve almeno un motore. Installane uno da «Gestisci motori».</p>
    <div class="acts"><button onclick={() => (open = false)}>Chiudi</button><button class="primary" onclick={() => { open = false; s.openManager(); }}>Gestisci motori</button></div>
  {:else}
    <label class="row">Avversario
      <select aria-label="Avversario" value={who} onchange={e => (picked = e.currentTarget.value)}>
        {#if s.def.maia && s.levels.length}
          <optgroup label="Come una persona (Maia)">{#each s.levels as elo (elo)}<option value="maia:{elo}">Maia {elo}</option>{/each}</optgroup>
        {/if}
        {#each engines as e (e.id)}
          {#if e.strength}
            <optgroup label={e.name}>{#each levels(e) as l (l)}<option value="eng:{e.id}:{l ?? ''}">{l ? `${e.name} · Elo ${l}` : `${e.name} · piena forza`}</option>{/each}</optgroup>
          {/if}
        {/each}
        {#if engines.some(e => !e.strength)}
          <optgroup label="Altri motori, a piena forza">{#each engines.filter(e => !e.strength) as e (e.id)}<option value="eng:{e.id}:">{e.name}</option>{/each}</optgroup>
        {/if}
      </select>
    </label>
    <p class="note">
      {#if who.startsWith('maia:')}Sceglie le mosse come le giocherebbe una persona di quel livello (Elo Lichess): sbaglia come sbagliano le persone.
      {:else if who.endsWith(':')}A piena forza un motore non perde: serve per mettersi alla prova, non per vincere.
      {:else}{engines.find(e => who.startsWith(`eng:${e.id}:`))?.name ?? 'Il motore'} con la forza limitata: gioca più debole, ma i suoi errori non somigliano a quelli di una persona.{/if}
      {#if s.def.maia && !s.levels.length}<br><button class="bare link" onclick={() => { open = false; s.openManager('lc0'); }}>Installa le reti Maia</button> per un avversario che gioca come una persona.{/if}
    </p>
    <div class="row">Giochi con il
      <div class="seg" role="group" aria-label="Colore">{#each SIDES as [v, name] (v)}<button aria-pressed={side === v} onclick={() => (side = v)}>{name}</button>{/each}</div>
    </div>
    {#if elsewhere || s.game === 'chess'}
      <div class="row">Si parte da
        <div class="seg" role="group" aria-label="Partenza">
          <button aria-pressed={from === 'start'} onclick={() => (from = 'start')}>Posizione iniziale</button>
          {#if elsewhere}<button aria-pressed={from === 'here'} onclick={() => (from = 'here')}>Questa posizione</button>{/if}
          {#if s.game === 'chess'}<button aria-pressed={from === '960'} onclick={() => (from = '960')} title="Fischer Random: pezzi della prima traversa mescolati, una delle 960 posizioni a caso">Fischer Random</button>{/if}
        </div>
      </div>
    {/if}
    <p class="note">Durante la partita analisi, frecce e suggerimenti sono spenti. Alla fine puoi farla analizzare.</p>
    <div class="acts"><button onclick={() => (open = false)}>Annulla</button><button class="primary" onclick={start}>Inizia</button></div>
  {/if}
</dialog>

<style>
  dialog { width: min(460px, calc(100vw - 32px)); padding: 18px 20px; border: 1px solid var(--line); border-radius: 10px; background: var(--surface); color: var(--ink); }
  dialog::backdrop { background: rgb(0 0 0 / .5); }
  h2 { margin: 0 0 14px; font-size: 17px; }
  .row { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin: 12px 0 0; color: var(--ink2); }
  .row select { min-width: 230px; color: var(--ink); }
  .seg { display: flex; } .seg button { border-radius: 0; margin-left: -1px; color: var(--ink); } .seg button:first-child { border-radius: 6px 0 0 6px; } .seg button:last-child { border-radius: 0 6px 6px 0; }
  .note { margin: 6px 0 0; font-size: 12px; line-height: 1.4; color: var(--ink2); }
  .link { color: var(--accent); text-decoration: underline; font-size: inherit; }
  .acts { display: flex; justify-content: flex-end; gap: 8px; margin-top: 18px; }
</style>
