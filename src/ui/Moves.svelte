<script lang="ts">
  import { t } from '../../shared/i18n';
  import { mainline, moveNo, type TreeNode } from '../lib/tree';
  import { GLYPH_NAME, type Glyph } from '../lib/insight';
  import { s } from '../lib/session.svelte';
  import { isTheory, leavesBook } from '../../shared/openings';
  import Book from './Book.svelte';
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
  // The list gets shorter when other panels appear: the current move must stay in view.
  $effect(() => { const ro = new ResizeObserver(show); ro.observe(box); return () => ro.disconnect(); });
  const line = $derived(mainline(s.tree.root).slice(1));
</script>

{#snippet mv(n: TreeNode, force: boolean)}
  {@const g = glyphs.get(n.id)}
  {@const out = s.hasBook && !!n.parent && leavesBook(n.parent.fen, n.fen)}
  {@const book = s.hasBook && !!n.parent && isTheory(n.parent.fen, n.uci)}
  <button class="bare mv" class:black={n.ply % 2 === 0} class:cur={n.id === s.node.id} aria-current={n.id === s.node.id} onclick={() => s.go(n)} title={[g && t(GLYPH_NAME[g]), out && t('FIRST_MOVE_OUT_OF_THEORY')].filter(Boolean).join(' · ') || undefined}>
    {#if moveNo(n.ply, force)}<span class="no num">{moveNo(n.ply, force)}</span>{/if}{n.parent ? s.moveText(n.parent.fen, n.uci, n.san, n.parent.uci) : s.rules.show(n.san)}{#if book}<Book />{/if}{#if g}<b class={g === '??' ? 'bad' : 'warn'}>{g}</b>{/if}{#if out}<small class="out">{t('OUT_OF_THEORY')}</small>{/if}</button>
{/snippet}

{#snippet variation(n: TreeNode)}
  {@const seq = mainline(n)}
  <span class="var">({#each seq as m, i (m.id)}{@render mv(m, i === 0)}{#if i > 0}{#each m.parent!.children.slice(1) as alt (alt.id)}{@render variation(alt)}{/each}{/if}{/each}<button class="bare del" aria-label={t('DELETE_VARIATION')} title={t('DELETE_VARIATION')} onclick={() => s.remove(n)}>×</button>)</span>
{/snippet}

<div class="moves" bind:this={box}>
  {#each line as n, i (n.id)}
    {@const prevAlt = (line[i - 1]?.parent?.children.length ?? 0) > 1}
    {@render mv(n, i === 0 || prevAlt)}
    {#each n.parent!.children.slice(1) as alt (alt.id)}{@render variation(alt)}{/each}
  {:else}
    <p class="muted">{t('MOVE_PIECE_OR_PASTE_FEN')}</p>
  {/each}
</div>

<style>
  .moves { overflow-y: auto; flex: 1; min-height: 0; padding: 10px 14px; display: grid; grid-template-columns: 1fr 1fr; grid-auto-rows: max-content; gap: 2px 6px; align-content: start; align-items: start; }
  /* max-content: with a long, scrolling list WebKit squeezes 'auto' rows to a few pixels and the moves overlap. */
  /* White on the left, Black on the right; variations take the whole row. */
  .moves > .mv { grid-column: 1; text-align: left; margin: 0; padding: 3px 6px; } .moves > .mv.black { grid-column: 2; } .moves > .mv .no { display: inline-block; min-width: 26px; }
  .moves > .var { grid-column: 1 / -1; padding: 2px 0 4px 10px; border-left: 2px solid var(--line); margin-left: 6px; line-height: 1.7; } .moves > p { grid-column: 1 / -1; }
  .mv { padding: 1px 4px; margin-right: 2px; } .cur { background: var(--accent) !important; color: var(--accent-ink); } .cur .no, .cur b { color: inherit; }
  .no { color: var(--ink3); font-size: 12px; margin-right: 2px; }
  .var { color: var(--ink2); font-size: 13px; } .del { color: var(--ink3); }
  .out { font-size: 10px; color: var(--ink3); margin-left: 5px; letter-spacing: .02em; } .cur .out { color: inherit; opacity: .8; }
  .warn { color: var(--warn); } .bad { color: var(--bad); } p { margin: 4px 0; line-height: 1.45; }
</style>
