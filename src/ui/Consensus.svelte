<script lang="ts">
  import type { EngineInfo } from '../../shared/types';
  import { shortName, showScore } from '../../shared/score';
  import { nameOf } from '../lib/tree';
  import { s } from '../lib/session.svelte';
  let { engines }: { engines: EngineInfo[] } = $props();
  const rows = $derived.by(() => {
    const m = new Map<string, { uci: string; cells: Record<string, { rank: number; text: string }>; pts: number }>();
    for (const e of engines) (s.views[e.id]?.snap?.lines ?? []).forEach((l, i) => {
      const r = m.get(l.pv[0]) ?? { uci: l.pv[0], cells: {}, pts: 0 };
      r.cells[e.id] = { rank: i + 1, text: e.human && i ? '' : showScore(l.score, e.human) };
      r.pts += 1 / (i + 1);
      m.set(l.pv[0], r);
    });
    return [...m.values()].sort((a, b) => b.pts - a.pts).slice(0, 8);
  });
</script>

<section class="compare">
  <p class="cap" title="I punteggi di motori diversi non sono sulla stessa scala. Per Maia è quanto si aspetta per il Bianco.">A che posto la mette ogni motore. Conta il posto, più del punteggio.</p>
  <div class="scroll"><table>
    <thead><tr><th>Mossa</th>{#each engines as e (e.id)}<th><i class="key" style:background="var(--e{e.slot})"></i>{shortName(e, engines)}</th>{/each}</tr></thead>
    <tbody>
      {#each rows as r (r.uci)}
        <tr><th><button class="bare" onclick={() => s.play(r.uci)}>{nameOf(s.rules, s.node.fen, r.uci)}</button></th>
          {#each engines as e (e.id)}{@const c = r.cells[e.id]}
            <td class="num" class:top={c?.rank === 1}>{#if c}<b>{c.rank}°</b> {c.text}{:else}<span class="muted">–</span>{/if}</td>{/each}
        </tr>
      {/each}
    </tbody>
  </table></div>
</section>

<style>
  .scroll { overflow-x: auto; } table { border-collapse: collapse; width: 100%; }
  th, td { text-align: left; padding: 4px 8px 4px 0; border-top: 1px solid var(--line); font-weight: 400; white-space: nowrap; }
  thead th { border: 0; font-size: 12px; color: var(--ink2); } tbody th { font-weight: 650; }
  td { color: var(--ink2); } td b { font-weight: 400; } td.top { color: var(--ink); } td.top b { font-weight: 700; }
</style>
