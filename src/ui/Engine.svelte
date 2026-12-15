<script lang="ts">
  import type { EngineInfo, Line } from '../../shared/types';
  import { fmtScore, showScore, winPctFor } from '../../shared/score';
  import { moveNo, nameOf, walkPv } from '../lib/tree';
  import { s, type EngineView } from '../lib/session.svelte';

  let { info, view }: { info: EngineInfo; view?: EngineView } = $props();
  let open = $state<number | null>(null), more = $state(false);

  const snap = $derived(view?.snap);
  const white = $derived(s.rules.turn(s.node.fen) === 'white');
  const top = $derived(snap?.lines[0]);
  const big = (n: number) => n >= 1e9 ? (n / 1e9).toFixed(1) + ' G' : n >= 1e6 ? (n / 1e6).toFixed(1) + ' M' : n >= 1e3 ? Math.round(n / 1e3) + ' k' : String(n);
  const LABEL = { off: '', starting: 'Avvio…', searching: 'Pensa', done: 'Finito', crashed: 'Arrestato', missing: 'Non trovato' };
  /** quanto si perde rispetto alla prima scelta, in punti di probabilità */
  const loss = (l: Line) => top && l !== top ? winPctFor(top.score, white) - winPctFor(l.score, white) : 0;
</script>

<section class="engine">
  <header>
    <i class="dot" style:background="var(--e{info.slot})"></i>
    <h2>{info.name}</h2>
    <span class="muted state" class:bad={view?.status === 'crashed'}>{LABEL[view?.status ?? 'off']}</span>
    {#if snap}<button class="bare stats num" aria-expanded={more} onclick={() => (more = !more)} title="Mostra o nasconde i dettagli">prof. {top?.depth ?? 0} {more ? '▴' : '▾'}</button>{/if}
  </header>

  {#if view?.status === 'crashed'}
    <p class="note">Il motore si è fermato ({view.detail}). Ripartirà alla prossima posizione.</p>
  {/if}

  {#if more && snap}<p class="note muted num">{big(snap.nodes)} posizioni · {big(snap.nps)}/s · prof. massima {top?.seldepth ?? 0}{snap.hashfull ? ` · memoria ${Math.round(snap.hashfull / 10)}%` : ''}</p>{/if}
  {#if more && top?.wdl}
    {@const [w, d, b] = top.wdl}
    <div class="wdl" title="Previsione del motore per una partita fra motori">
      <span class="num">V {(w / 10).toFixed(0)}%</span>
      <div class="stack" role="img" aria-label="{s.def.sides.white} vince {w / 10}%, patta {d / 10}%, {s.def.sides.black.toLowerCase()} vince {b / 10}%">
        <i style:flex={w} class="w"></i><i style:flex={d} class="d"></i><i style:flex={b} class="b"></i>
      </div>
      <span class="num">P {(d / 10).toFixed(0)}%</span><span class="num">S {(b / 10).toFixed(0)}%</span>
    </div>
  {/if}

  <ol>
    {#each snap?.lines ?? [] as l, rank (l.pv[0])}
      {@const steps = walkPv(s.rules, s.node.fen, s.node.ply, l.pv, open === l.mp ? 60 : 14)}
      <li>
        <button class="bare score num" onclick={() => s.play(l.pv[0])} title={info.human ? `Quanto si aspetta per il ${s.def.sides.white} in questa posizione. Gioca questa mossa` : `Gioca questa mossa${loss(l) >= .5 ? `: perde ${loss(l).toFixed(0)} punti rispetto alla prima` : ''}`}>
          <!-- Maia giudica la posizione, non le singole mosse: ripetere lo stesso numero su ogni riga ingannerebbe. -->
          {#if info.human && rank}{rank + 1}°{:else}{l.provisional ? (l.provisional === 'lower' ? '≥' : '≤') : ''}{showScore(l.score, info.human)}{/if}
        </button>
        <div class="pv" class:open={open === l.mp}>
          {#each steps as st, i (st.ply)}
            {@const no = moveNo(st.ply, i === 0)}
            <button class="bare mv" class:first={i === 0}
              onmouseenter={() => (s.preview = { fen: st.fen, uci: st.uci })} onmouseleave={() => (s.preview = null)}
              onfocus={() => (s.preview = { fen: st.fen, uci: st.uci })} onblur={() => (s.preview = null)}
              onclick={() => s.playLine(l.pv.slice(0, i + 1))}>{#if no}<span class="no num">{no}</span>{/if}{s.rules.show(st.san)}</button>
          {/each}
          {#if l.probe}
            <span class="probe num">{l.probe.move === l.pv[0] ? '' : nameOf(s.rules, s.node.fen, l.probe.move) + ' '}{l.probe.bound === 'lower' ? '≥' : '≤'} {fmtScore(l.probe.score)}?</span>
          {/if}
        </div>
        <button class="bare more" aria-expanded={open === l.mp} aria-label="Mostra tutta la variante" onclick={() => (open = open === l.mp ? null : l.mp)}>{open === l.mp ? '▴' : '▾'}</button>
      </li>
    {/each}
  </ol>
  {#if view?.caps && !view.caps.multipv && s.multipv > 1 && snap}
    <p class="note muted">Questo motore calcola una sola linea.</p>
  {/if}
</section>

<style>
  .engine { padding: 10px 16px 12px; border-top: 1px solid var(--line); }
  header { display: flex; align-items: baseline; gap: 7px; }
  .dot { width: 9px; height: 9px; border-radius: 50%; align-self: center; flex: none; }
  .state, .stats { font-size: 12px; } .stats { margin-left: auto; color: var(--ink2); white-space: nowrap; }
  .bad { color: var(--bad); }
  .wdl { display: flex; align-items: center; gap: 8px; margin: 6px 0; font-size: 11px; color: var(--ink2); }
  .stack { flex: 1; display: flex; gap: 2px; height: 7px; }
  .stack i { min-width: 0; border-radius: 2px; }
  .w { background: var(--w-fill); box-shadow: inset 0 0 0 1px var(--ink3); } .d { background: var(--d-fill); } .b { background: var(--b-fill); box-shadow: inset 0 0 0 1px var(--ink3); }
  ol { list-style: none; margin: 6px 0 0; padding: 0; }
  li { display: grid; grid-template-columns: 56px 1fr 18px; align-items: start; padding: 3px 0; }
  .score { font-weight: 600; text-align: left; } li:first-child .score { font-weight: 700; }
  .pv { height: 21px; overflow: hidden; }
  .pv.open { height: auto; }
  .mv { color: var(--ink2); } .mv.first { color: var(--ink); font-weight: 600; }
  .no { color: var(--ink3); margin-right: 2px; font-weight: 400; font-size: 12px; }
  .probe { color: var(--warn); font-size: 12px; padding-left: 4px; }
  .more { color: var(--ink3); opacity: 0; } li:hover .more, .more:focus-visible, .more[aria-expanded=true] { opacity: 1; }
  .note { margin: 6px 0 0; font-size: 12px; }
</style>
