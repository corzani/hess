<script lang="ts">
  import type { Score, Snapshot } from '../../shared/types';
  import { winPctFor } from '../../shared/score';
  import { nameOf } from '../lib/tree';
  import { humanRows, humanNote } from '../lib/human';
  import { s } from '../lib/session.svelte';
  let { lead }: { lead?: Snapshot } = $props();

  const white = $derived(s.rules.turn(s.node.fen) === 'white');
  const levels = $derived(s.human?.levels ?? []);
  const best = $derived(lead?.lines[0]?.pv[0]);
  const rows = $derived(humanRows(levels, best));
  /** punti persi rispetto alla migliore: dalle linee del motore guida, o da una ricerca breve di Stockfish per le altre mosse */
  const cost = $derived.by(() => {
    const m = new Map<string, number>(), first = lead?.lines[0];
    if (!first) return m;
    const loss = (x: Score) => Math.max(0, winPctFor(first.score, white) - winPctFor(x, white));
    for (const u of rows) if (s.verdicts[u]) m.set(u, loss(s.verdicts[u].score));
    for (const l of lead!.lines) m.set(l.pv[0], loss(l.score));
    return m;
  });
  // Una alla volta: ogni risposta fa partire la richiesta seguente.
  const missing = $derived(s.hasAux && s.running && lead ? rows.find(u => !cost.has(u)) : undefined);
  $effect(() => {
    const u = missing;
    if (!u) return;
    const t = setTimeout(() => s.verify(u), 250);
    return () => clearTimeout(t);
  });
  const san = (u: string) => nameOf(s.rules, s.node.fen, u);
  const note = $derived(humanNote(levels, best, cost, san));
  const pct = (n: number) => n > 0 && n < 1 ? '<1%' : `${Math.round(n)}%`;
</script>

<section class="humans">
  {#if s.human?.reason}<p class="muted">{s.human.reason}</p>
  {:else if !levels.length}<p class="muted">Chiedo a Maia…</p>
  {:else}
    {#if note}<p>{note}</p>{/if}
    <p class="cap">Quanto spesso la gioca una persona, per Elo di Lichess, secondo Maia.</p>
    <div class="scroll"><table>
      <thead><tr><th>Mossa</th>{#each levels as l (l.elo)}<th class="num">{l.elo}</th>{/each}<th class="num" title="Punti di probabilità di vittoria persi rispetto alla migliore">Costa</th></tr></thead>
      <tbody>
        {#each rows as u (u)}
          <tr><th><button class="bare" onclick={() => s.play(u)} title="Gioca questa mossa">{san(u)}</button>{#if u === best}<small title="La migliore secondo il motore principale">migliore</small>{/if}</th>
            {#each levels as l (l.elo)}{@const p = l.moves[u] ?? 0}<td class="num" style:--p="{Math.min(60, p * .6)}%">{pct(p)}</td>{/each}
            <td class="num cost">{cost.has(u) ? (cost.get(u)! < .5 ? '0' : `−${cost.get(u)!.toFixed(0)}`) : '…'}</td></tr>
        {/each}
      </tbody>
    </table></div>
  {/if}
</section>

<style>
  p { margin: 0 0 4px; } .scroll { overflow-x: auto; }
  table { width: 100%; border-collapse: separate; border-spacing: 2px; }
  th { text-align: left; font-weight: 600; white-space: nowrap; } thead th { font-size: 12px; color: var(--ink2); } thead .num, td { text-align: right; }
  thead .num { font-size: 11px; } td { font-size: 13px; padding: 2px 3px; border-radius: 4px; background: color-mix(in srgb, var(--accent) var(--p, 0%), transparent); }
  small { display: block; margin: -3px 0 0 3px; font-size: 10px; line-height: 1.2; font-weight: 400; color: var(--ink2); } .cost { color: var(--ink2); }
</style>
