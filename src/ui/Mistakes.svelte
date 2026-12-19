<script lang="ts">
  import { t } from '../../shared/i18n';
  import { mainline, moveNo, nameOf } from '../lib/tree';
  import { GLYPH_NAME, type Judged } from '../lib/insight';
  import { s } from '../lib/session.svelte';
  let { judged }: { judged: Judged[] } = $props();
  const line = $derived(mainline(s.tree.root));
  /** the mistakes with their move and the position before it, worst first */
  const bad = $derived(judged.flatMap(j => { const at = line[j.ply], before = line[j.ply - 1]; return j.glyph && at && before ? [{ ...j, glyph: j.glyph, at, before }] : []; }).sort((a, b) => b.loss - a.loss));
</script>

{#if bad.length}
  <section>
    <h2 title={t('CLICK_MISTAKE_TO_GO_BACK')}>{t('MISTAKES_WORST_FIRST')}</h2>
    <ul>
      {#each bad as j (j.ply)}
        <li><button class="bare" onclick={() => s.go(j.before)}>
          <b>{moveNo(j.at.ply, true)} {s.rules.show(j.at.san)}{j.glyph}</b> <span class="muted num">{t(GLYPH_NAME[j.glyph])}, −{j.loss.toFixed(0)}{#if j.best}; {t('BETTER')} {nameOf(s.rules, j.before.fen, j.best)}{/if}</span></button></li>
      {/each}
    </ul>
  </section>
{/if}

<style>
  section { margin-top: 12px; }
  ul { list-style: none; margin: 5px 0 0; padding: 0; } li { padding: 2px 0; } li button { text-align: left; }
</style>
