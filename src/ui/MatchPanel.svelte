<script lang="ts">
  import { verdict } from '../lib/play';
  import { posOf } from '../lib/tree';
  import { s } from '../lib/session.svelte';

  let { onnew }: { onnew: () => void } = $props();
  const g = $derived(s.match!);
  const atEnd = $derived(s.node.id === s.lastNode.id);
  const check = $derived(posOf(s.node.fen).isCheck());
  const how = $derived(g.result && verdict(g.result, g.side));
  const TITLE = { won: 'Hai vinto!', lost: 'Hai perso', draw: 'Patta' };

  // Abbandonare chiede conferma con un secondo clic, che vale per qualche secondo.
  let sure = $state(false);
  $effect(() => { if (!sure) return; const t = setTimeout(() => (sure = false), 3000); return () => clearTimeout(t); });
</script>

<section class="panel analysis match" aria-label="Partita contro il computer">
  <div class="verdict" aria-live="polite">
    {#if g.result && how}
      <p class="lead {how}">{TITLE[how]}</p><p>{g.result.why}.</p>
    {:else if !atEnd}
      <p class="lead">Stai guardando una mossa precedente</p>
      <button onclick={() => s.last()}>Torna alla partita</button>
    {:else if s.thinking}
      <p class="lead muted">{g.label} sta pensando…</p>
    {:else if s.myTurn}
      <p class="lead">Tocca a te</p>{#if check}<p class="bad">Sei sotto scacco.</p>{/if}
    {:else if s.error}
      <button onclick={() => s.retryMatch()}>Riprova</button>
    {/if}
    <p class="who">Contro <b>{g.label}</b> · hai il {g.side === 'white' ? 'Bianco' : 'Nero'}</p>
  </div>
  <div class="acts">
    {#if g.result}
      <button class="primary" onclick={() => s.rematch()}>Rivincita</button>
      <button onclick={() => s.leaveMatch(true)} disabled={!s.tree.root.children.length}>Analizza la partita</button>
      <button onclick={onnew}>Nuova partita</button>
      <button class="quiet" onclick={() => s.undo()} disabled={!s.canUndo}>Annulla l'ultima mossa</button>
    {:else}
      <button onclick={() => s.undo()} disabled={!s.canUndo} title="Toglie la tua ultima mossa e la risposta del computer">Annulla mossa</button>
      <button class:danger={sure} onclick={() => { if (sure) { sure = false; s.resign(); } else sure = true; }}>{sure ? 'Sicuro? Abbandona' : 'Abbandona'}</button>
    {/if}
  </div>
</section>

<style>
  .match { display: flex; flex-direction: column; }
  .verdict { padding: 14px 16px; } .verdict p { margin: 3px 0; } .verdict .lead { font-size: 26px; font-weight: 650; line-height: 1.2; margin: 0 0 6px; }
  .verdict > button { margin: 4px 0 6px; }
  .who { margin-top: 10px !important; color: var(--ink2); }
  .won { color: var(--good); } .lost { color: var(--bad); } .bad { color: var(--bad); } .muted { color: var(--ink2); }
  .acts { display: flex; flex-wrap: wrap; gap: 8px; padding: 0 16px 14px; }
  .danger { background: var(--bad); border-color: var(--bad); color: #fff; }
</style>
