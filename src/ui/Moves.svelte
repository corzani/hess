<script lang="ts">
  import { mainline, moveNo, type TreeNode } from '../lib/tree';
  import { GLYPH_NAME, type Glyph } from '../lib/insight';
  import { s } from '../lib/session.svelte';
  let { glyphs }: { glyphs: Map<number, Glyph> } = $props();
  let box: HTMLDivElement;
  const show = () => {
    const c = box?.querySelector<HTMLElement>('.cur');
    if (!c) return;
    const a = c.getBoundingClientRect(), b = box.getBoundingClientRect();
    if (a.top < b.top) box.scrollTop -= b.top - a.top + 8;
    else if (a.bottom > b.bottom) box.scrollTop += a.bottom - b.bottom + 8;
  };
  $effect(() => { s.node; show(); });
  // L'elenco si accorcia quando compaiono altri riquadri: la mossa corrente deve restare in vista.
  $effect(() => { const ro = new ResizeObserver(show); ro.observe(box); return () => ro.disconnect(); });
  const line = $derived(mainline(s.tree.root).slice(1));
</script>

{#snippet mv(n: TreeNode, force: boolean)}
  {@const g = glyphs.get(n.id)}
  <button class="bare mv" class:black={n.ply % 2 === 0} class:cur={n.id === s.node.id} aria-current={n.id === s.node.id} onclick={() => s.go(n)} title={g ? GLYPH_NAME[g] : undefined}>
    {#if moveNo(n.ply, force)}<span class="no num">{moveNo(n.ply, force)}</span>{/if}{s.rules.show(n.san)}{#if g}<b class={g === '??' ? 'bad' : 'warn'}>{g}</b>{/if}</button>
{/snippet}

{#snippet variation(n: TreeNode)}
  {@const seq = mainline(n)}
  <span class="var">({#each seq as m, i (m.id)}{@render mv(m, i === 0)}{#if i > 0}{#each m.parent!.children.slice(1) as alt (alt.id)}{@render variation(alt)}{/each}{/if}{/each}<button class="bare del" aria-label="Elimina variante" title="Elimina variante" onclick={() => s.remove(n)}>×</button>)</span>
{/snippet}

<div class="moves" bind:this={box}>
  {#each line as n, i (n.id)}
    {@const prevAlt = i > 0 && line[i - 1].parent!.children.length > 1}
    {@render mv(n, i === 0 || prevAlt)}
    {#each n.parent!.children.slice(1) as alt (alt.id)}{@render variation(alt)}{/each}
  {:else}
    <p class="muted">Muovi un pezzo, oppure incolla una FEN o un PGN in qualsiasi punto della pagina.</p>
  {/each}
</div>

<style>
  .moves { overflow-y: auto; flex: 1; min-height: 0; padding: 10px 14px; display: grid; grid-template-columns: 1fr 1fr; gap: 2px 6px; align-content: start; align-items: start; }
  /* Bianco a sinistra, nero a destra; le varianti occupano tutta la riga. */
  .moves > .mv { grid-column: 1; text-align: left; margin: 0; padding: 3px 6px; } .moves > .mv.black { grid-column: 2; } .moves > .mv .no { display: inline-block; min-width: 26px; }
  .moves > .var { grid-column: 1 / -1; padding: 2px 0 4px 10px; border-left: 2px solid var(--line); margin-left: 6px; line-height: 1.7; } .moves > p { grid-column: 1 / -1; }
  .mv { padding: 1px 4px; margin-right: 2px; } .cur { background: var(--accent) !important; color: var(--accent-ink); } .cur .no, .cur b { color: inherit; }
  .no { color: var(--ink3); font-size: 12px; margin-right: 2px; }
  .var { color: var(--ink2); font-size: 13px; } .del { color: var(--ink3); }
  .warn { color: var(--warn); } .bad { color: var(--bad); } p { margin: 4px 0; line-height: 1.45; }
</style>
