<script lang="ts">
  import { openingAt, openingOfLine, theory } from '../../shared/openings';
  import { moveNo, nameOf, pathTo } from '../lib/tree';
  import { s } from '../lib/session.svelte';

  const path = $derived(pathTo(s.node));
  const here = $derived(openingAt(s.node.fen));
  const line = $derived(openingOfLine(path.map(n => n.fen)));
  const moves = $derived(theory(s.node.fen));
  const label = (i: number) => `${moveNo(path[i].ply, true)}${s.rules.show(path[i].san)}`;
</script>

<section class="book">
  {#if here}<p class="now"><span class="eco">{here.eco}</span> {here.name}</p>
  {:else if line.opening}<p class="now muted"><span class="eco">{line.opening.eco}</span> {line.opening.name}</p>{/if}
  {#if line.left >= 0}
    <p class="muted">Fuori dal libro da {label(line.left)}.
      {#if line.at >= 0}<button class="bare link" onclick={() => s.go(path[line.at])}>Torna all'ultima posizione con nome</button>{/if}</p>
  {:else if moves.length}
    <p class="cap">Mosse di teoria da qui, prima le principali. Con «→» la mossa porta verso quell'apertura.</p>
    <ul>
      {#each moves as m (m.uci)}
        <li><button class="bare" onclick={() => s.play(m.uci)}>
          <b>{moveNo(s.node.ply + 1, true)}{nameOf(s.rules, s.node.fen, m.uci)}</b>
          <span class="muted">{m.named ? '' : '→ '}<span class="eco">{m.opening.eco}</span> {m.opening.name}</span></button></li>
      {/each}
    </ul>
  {:else}<p class="muted">Fine della teoria per questa linea: da qui non ci sono altre mosse con nome.</p>{/if}
</section>

<style>
  .now { font-weight: 600; margin: 0 0 6px; } .eco { font-variant-numeric: tabular-nums; color: var(--ink2); font-weight: 400; }
  .cap { font-size: 12px; color: var(--ink2); margin: 6px 0 4px; }
  ul { list-style: none; margin: 0; padding: 0; } li button { display: grid; grid-template-columns: 5.5em 1fr; width: 100%; text-align: left; padding: 3px 4px; border-radius: 4px; }
  li button:hover { background: var(--accent-wash); }
  .link { text-decoration: underline; }
</style>
