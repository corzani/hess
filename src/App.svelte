<script lang="ts">
  import type { Score } from '../shared/types';
  import { showScore, winPctFor } from '../shared/score';
  import { engineArrows } from './lib/arrows';
  import { insights, judgeGame, refuted, tbVerdict, type Glyph } from './lib/insight';
  import { exportTree, nameOf, pathTo } from './lib/tree';
  import { openingOfLine } from '../shared/openings';
  import { chess960Number, chess960Start } from '../shared/games/chess';
  import { checksLeft } from '../shared/games/lichess';
  import { s, type Tab } from './lib/session.svelte';
  import GamePicker from './ui/GamePicker.svelte';
  import Board from './ui/Board.svelte';
  import Consensus from './ui/Consensus.svelte';
  import Engine from './ui/Engine.svelte';
  import EvalBar from './ui/EvalBar.svelte';
  import Evolution from './ui/Evolution.svelte';
  import Humans from './ui/Humans.svelte';
  import Manager from './ui/Manager.svelte';
  import MatchPanel from './ui/MatchPanel.svelte';
  import PlaySetup from './ui/PlaySetup.svelte';
  import Mistakes from './ui/Mistakes.svelte';
  import Moves from './ui/Moves.svelte';
  import Review from './ui/Review.svelte';
  import Openings from './ui/Openings.svelte';
  import WinButtons from './ui/WinButtons.svelte';
  import { dragBar } from './lib/winbar';

  const titleBar = window.engineBridge?.bar;
  $effect(() => { s.connect(); });
  $effect(() => s.sync());
  $effect(() => s.syncThreat());
  $effect(() => s.syncXray());
  $effect(() => s.syncHuman());
  $effect(() => s.syncMatch());
  $effect(() => s.persist());

  let importing = $state(false), text = $state(''), toast = $state(''), bar = $state(48), setup = $state(false);

  const on = $derived(s.engines.filter(e => s.active.includes(e.id) && e.available));
  const lead = $derived(s.primary ? s.views[s.primary]?.snap : undefined);
  const white = $derived(s.rules.turn(s.node.fen) === 'white');
  const bestMove = $derived(lead?.lines[0]?.pv[0]);
  const check = $derived(bestMove ? s.verdicts[bestMove] : undefined);
  const failed = $derived(!!check && !!lead && refuted(lead.lines[0].score, check.score, white));
  // Controprova: aspetta che la prima scelta resti ferma un attimo, poi la mette alla prova una volta.
  $effect(() => {
    const m = bestMove;
    if (!m || !s.hasAux || s.ended || check || s.match) return;
    const t = setTimeout(() => s.verify(m), 600);
    return () => clearTimeout(t);
  });
  const tb = $derived(s.game === 'chess' ? tbVerdict(s.node.fen, lead, s.tb, s.def.sides) : null);
  const notes = $derived([...(tb ? [tb] : []), ...insights(s.rules, s.node.fen, lead, on.filter(e => e.id !== s.primary).flatMap(e => {
    const snap = s.views[e.id]?.snap; return snap ? [{ name: e.name, snap, human: e.human }] : [];
  }), check)]);

  const threatGain = $derived.by(() => {
    const t = s.threat?.threat;
    return t ? winPctFor(t.after, !white) - winPctFor(t.before, !white) : 0;
  });

  const arrows = $derived.by(() => {
    if (s.preview || !s.running || s.match) return [];
    const p = on.find(e => e.id === s.primary);
    const out = engineArrows(p && { slot: p.slot, snap: lead }, on.filter(e => e !== p).map(e => ({ slot: e.slot, move: s.views[e.id]?.snap?.lines[0]?.pv[0] })), white);
    if (s.threat?.threat && threatGain >= 8) out.push({ uci: s.threat.threat.pv[0], color: 'threat', width: .17 });
    return out;
  });

  const game = $derived(judgeGame(s.review, s.reviewLine, s.tree.root.ply));
  const judged = $derived(game.moves);
  const glyphs = $derived(new Map<number, Glyph>(judged.flatMap(j => j.glyph ? [[j.id, j.glyph] as const] : [])));

  const end = $derived(s.rules.ending(s.node.fen));
  const ended = $derived.by((): Score | undefined => end ? end.winner ? { mate: end.winner === 'white' ? 1 : -1 } : { cp: 0 } : undefined);
  const ending = $derived(end ? `${end.why}: ${end.winner ? `vince il ${s.def.sides[end.winner].toLowerCase()}` : 'patta'}.` : '');

  function load(t: string) { if (s.load(t)) { importing = false; text = ''; } }
  // Fischer Random: «Nuova» ne dà una a caso; qui se ne sceglie una col numero (vuoto = a caso).
  let fr = $state(false), frNo = $state<number | null>(null);
  const frOk = $derived(frNo === null || (Number.isInteger(frNo) && frNo >= 0 && frNo <= 959));
  const frNow = $derived(s.game === 'chess' ? chess960Number(s.tree.root.fen) : null);
  function start960() {
    if (!frOk) return;
    s.reset(frNo === null ? undefined : chess960Start(frNo)); fr = false; frNo = null;
  }
  async function copy(t: string, what: string) {
    try { await navigator.clipboard.writeText(t); toast = `${what} copiato`; } catch { toast = 'Copia non riuscita'; }
    setTimeout(() => (toast = ''), 1800);
  }
  async function drop(e: DragEvent) {
    const f = e.dataTransfer?.files[0];
    if (!f || s.match || !s.game) return;
    e.preventDefault();
    load(await f.text());
  }
  const typing = (e: Event) => e.target instanceof HTMLElement && !!e.target.closest('textarea, select, input');
  // Durante una partita contro il computer incollare una FEN o un PGN la butterebbe via.
  function paste(e: ClipboardEvent) { if (s.game && !s.managing && !setup && !s.match && !typing(e)) load(e.clipboardData?.getData('text') ?? ''); }
  // Un archivio di partite intero non ha senso nella casella di testo: si carica subito.
  function pasteBig(e: ClipboardEvent) {
    const t = e.clipboardData?.getData('text') ?? '';
    if (t.length > 20_000) { e.preventDefault(); load(t); }
  }
  const TABS: [Tab, string, string][] = [
    ['human', 'Chi la trova?', 'Quali mosse giocherebbe una persona, livello per livello (U)'],
    ['compare', 'Confronto', 'Quali mosse vuole ogni motore'],
    ['time', 'Nel tempo', 'Come cambia idea ogni motore mentre pensa'],
    ['game', 'Partita', 'Revisione della partita: grafico ed errori'],
    ['book', 'Aperture', 'Nome dell\'apertura e mosse di teoria'],
  ];
  const opening = $derived(s.hasBook ? openingOfLine(pathTo(s.node).map(n => n.fen)).opening : null);
  function key(e: KeyboardEvent) {
    if (!s.game || s.managing || setup || typing(e) || e.ctrlKey || e.metaKey || e.altKey) return;
    // In partita niente aiuti: restano solo muoversi fra le mosse e girare la scacchiera.
    if (s.match && !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'f'].includes(e.key)) return;
    const line = /^[1-8]$/.test(e.key) ? lead?.lines[Number(e.key) - 1] : undefined;
    if (line) s.play(line.pv[0]);
    else if (e.key === 'ArrowLeft') s.go(s.node.parent);
    else if (e.key === 'ArrowRight') s.go(s.node.children[0]);
    else if (e.key === 'ArrowUp' || e.key === 'Home') s.first();
    else if (e.key === 'ArrowDown' || e.key === 'End') s.last();
    else if (e.key === 'f') s.orientation = s.orientation === 'white' ? 'black' : 'white';
    else if (e.key === 'a') s.running = !s.running;
    else if (e.key === 'm') s.threatOn = !s.threatOn;
    else if (e.key === 'u' && s.def.maia) s.tab = s.shown === 'human' ? 'time' : 'human';
    else if (e.key === 'v' && s.def.worth && (s.hasAux || s.xrayOn)) s.xrayOn = !s.xrayOn;
    else return;
    e.preventDefault();
  }
</script>

<svelte:window onkeydown={key} onpaste={paste} ondrop={drop} ondragover={e => e.preventDefault()} />

{#if !s.game}<GamePicker />{:else}
<Manager />
<PlaySetup bind:open={setup} />
<main style:--bar="{bar}px" style:--ratio={s.def.size.files / (s.def.size.ranks + (s.def.hands ? 2 : 0))} style:--step="{s.def.size.files}px" class:titled={titleBar} class:mac={titleBar?.native}>
  <section class="panel setup" aria-label="Motori" bind:offsetHeight={bar} use:dragBar={titleBar}>
    {#if s.match}
    <div class="chips"><b class="playing">Partita contro {s.match.label}</b></div>
    <div class="opts"><button class="quiet" onclick={() => s.leaveMatch()} title="La partita resta sulla scacchiera, da analizzare">Torna all'analisi</button></div>
    {:else}
    <div class="chips">
      {#each s.engines as e (e.id)}
        <button aria-pressed={s.active.includes(e.id)} disabled={!e.available} onclick={() => s.toggle(e.id)} title={e.available ? '' : 'File non trovato: apri Gestisci motori'}>
          <i class="dot" style:background="var(--e{e.slot})"></i>{e.name}</button>
      {/each}
      <button class="quiet gear" onclick={() => s.leave()} aria-label="Cambia gioco" title="Cambia gioco: {s.def.name}{s.vdef && s.vdef !== s.def.variants?.[0] ? ` (${s.vdef.name})` : ''}">
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="4" width="6.5" height="6.5" rx="1"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1"/></svg>
      </button>
      <button class="quiet gear" onclick={() => s.openManager()} aria-label="Gestisci motori" title="Gestisci motori: installa, aggiorna, impostazioni">
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>
      </button>
    </div>
    <div class="opts">
      <button onclick={() => (setup = true)} title="Una partita contro un motore, o contro Maia che gioca come una persona">Gioca</button>
      <label>Linee <select bind:value={s.multipv}>{#each [1, 2, 3, 4, 5, 8] as n (n)}<option value={n}>{n}</option>{/each}</select></label>
      <label>Tempo <select bind:value={s.movetime}>
        <option value={5000}>5 s</option><option value={30000}>30 s</option><option value={120000}>2 min</option><option value={null}>Senza limite</option></select></label>
      <button class:primary={!s.running} onclick={() => (s.running = !s.running)} title="A">{s.running ? 'Pausa' : 'Analizza'}</button>
    </div>
    {/if}
    <WinButtons />
  </section>
  <div class="left">
    <div class="boardrow">
      {#if s.match}<div></div>{:else}<EvalBar score={ended ?? (failed ? check?.score : lead?.lines[0]?.score)} orientation={s.orientation} />{/if}
      <Board rules={s.rules} fen={s.preview?.fen ?? s.node.fen} last={s.preview?.uci ?? s.node.uci} orientation={s.orientation} {arrows}
        xray={s.preview || s.match || !s.xrayOn || !s.xray?.values ? null : s.xray} frozen={!!s.preview} locked={!!s.match && !s.myTurn} onmove={u => s.play(u)} />
    </div>
    <div class="controls">
      <button onclick={() => s.first()} aria-label="Inizio">⏮</button>
      <button onclick={() => s.go(s.node.parent)} aria-label="Indietro">◀</button>
      <button onclick={() => s.go(s.node.children[0])} aria-label="Avanti">▶</button>
      <button onclick={() => s.last()} aria-label="Fine">⏭</button>
      <button onclick={() => (s.orientation = s.orientation === 'white' ? 'black' : 'white')} title="F">Gira</button>
      <span class="sp"></span>
      {#if !s.match}
      <button aria-pressed={s.threatOn} disabled={!s.hasAux} onclick={() => (s.threatOn = !s.threatOn)} title="Cosa farebbe l'avversario se toccasse a lui (M)">Minaccia</button>
      {#if s.def.worth}<button aria-pressed={s.xrayOn} disabled={!s.hasAux && !s.xrayOn} onclick={() => (s.xrayOn = !s.xrayOn)} title={s.hasAux ? 'Quanto vale ogni pezzo in questa posizione (V)' : 'Serve Stockfish'}>Valore pezzi</button>{/if}
      {/if}
    </div>
    {#if s.threatOn && s.threat && !s.match}
      <p class="hint">
        {#if s.threat.threat}
          {#if threatGain >= 8}<b class="badt">Minaccia {nameOf(s.rules, s.rules.passTurn(s.node.fen), s.threat.threat.pv[0])}</b>: guadagnerebbe {threatGain.toFixed(0)} punti.
          {:else}Nessuna minaccia seria.{/if}
        {:else}{s.threat.reason}{/if}
      </p>
    {/if}
    {#if s.xrayOn && s.xray && !s.match && s.def.worth}
      <p class="hint" title="Valore in pedoni, ricavato togliendo il pezzo. “Matto”: senza quel pezzo c’è matto. I decimali ballano un po’.">{s.xray.values ? `Passa su un pezzo per sapere perché vale così. ${s.xray.compared ? '▲ sta meglio lì che altrove, ▼ peggio.' : 'Questa versione di Stockfish non permette il confronto fra case: mancano ▲ e ▼.'}` : s.xray.reason}</p>
    {/if}
  </div>

  <div class="mid">
    {#if !s.connected}<p class="panel msg">Collegamento al server…</p>{/if}
    {#if s.error}<p class="panel msg badt" role="alert">{s.error} <button class="bare" onclick={() => (s.error = '')}>Chiudi</button></p>{/if}

    {#if s.match}<MatchPanel onnew={() => (setup = true)} />{:else}
    <section class="panel analysis">
    <div class="verdict" aria-live="off">
      {#if ending}<p class="lead">{ending}</p>
      {:else if !on.length}<p>{s.engines.length ? 'Scegli almeno un motore qui sopra.' : s.game === 'chess' ? 'Nessun motore installato: scaricane uno con l’ingranaggio in alto (Gestisci motori).' : `Nessun motore installato per ${s.def.name}: scaricane uno con l’ingranaggio in alto (Gestisci motori).`}</p>
      {:else if !s.running}<p>Analisi in pausa.</p>
      {:else if lead?.lines[0]}
        <p class="lead" class:struck={failed}><span class="num">{showScore(lead.lines[0].score, !!on.find(e => e.id === s.primary)?.human)}</span> {nameOf(s.rules, s.node.fen, lead.lines[0].pv[0])}</p>
        {#each notes as n (n.text)}<p class={n.tone}>{n.text}</p>{/each}
      {:else}<p class="muted">Sto pensando…</p>{/if}
    </div>

    {#if !s.ended && s.running}
      {#each on as e (e.id)}<Engine info={e} view={s.views[e.id]} />{/each}
    {/if}
    </section>
    {/if}
  </div>

  <div class="right">
    <section class="panel game">
      <header>
        {#if !s.match}<button class="quiet" onclick={() => (importing = !importing)} aria-expanded={importing}>Importa</button>{/if}
        <!-- La dama scrive le partite in PDN: stesso aspetto del PGN, altro nome. -->
        <button class="quiet" onclick={() => copy(exportTree(s.tree), s.game === 'draughts' ? 'PDN' : 'PGN')}>{s.game === 'draughts' ? 'Copia PDN' : 'Copia PGN'}</button>
        <button class="quiet" onclick={() => copy(s.rules.shareFen?.(s.node.fen) ?? s.node.fen, s.rules.shareFen ? 'SFEN' : 'FEN')}>{s.rules.shareFen ? 'Copia SFEN' : 'Copia FEN'}</button>
        {#if !s.match}<button class="quiet" onclick={() => s.reset()}>Nuova</button>{/if}
        {#if toast}<span class="muted small" role="status">{toast}</span>{/if}
      </header>
      {#if importing && !s.match}
        <div class="import">
          <textarea bind:value={text} onpaste={pasteBig} rows="5" placeholder="Incolla una FEN o un PGN, oppure trascina un file"></textarea>
          <button class="primary" disabled={!text.trim()} onclick={() => load(text)}>Carica</button>
        </div>
      {/if}
      {#if fr && !s.match && s.variant === '960'}
        <div class="import fr">
          <label>Fischer Random, posizione n. <input type="number" min="0" max="959" step="1" bind:value={frNo} placeholder="a caso" aria-label="Numero della posizione (0–959)" onkeydown={e => e.key === 'Enter' && start960()}></label>
          <button class="primary" disabled={!frOk} onclick={start960}>Inizia</button>
          <p class="muted small">Vuoto: una a caso. L’arrocco si fa portando il re sulla torre.</p>
        </div>
      {/if}
      {#if s.game === '3check' || s.game === '5check'}
        {@const c = checksLeft(s.node.fen)}
        {#if c}<p class="names">Scacchi da dare per vincere: Bianco {c.white} · Nero {c.black}</p>{/if}
      {/if}
      {#if frNow !== null && frNow !== 518}
        <p class="names">Fischer Random n. {frNow}
          {#if s.variant === '960' && !s.match}<button class="bare link" onclick={() => (fr = !fr)} aria-expanded={fr}>Scegli numero</button>{/if}</p>
      {/if}
      {#if s.games.length}
        <select class="games" aria-label="Partita" onchange={e => s.games[Number(e.currentTarget.value)].load()}>
          {#each s.games as g, i (i)}<option value={i}>{g.label}</option>{/each}</select>
      {:else if s.tree.headers.get('White') && s.tree.headers.get('White') !== '?'}
        <p class="names">{s.tree.headers.get('White')} – {s.tree.headers.get('Black')} {s.tree.headers.get('Result') ?? ''}</p>
      {/if}
      {#if opening}<p class="names opening" title="Codice ECO e nome dell'apertura (elenco di Lichess)"><span class="muted">{opening.eco}</span> {opening.name}</p>{/if}
      <Moves {glyphs} />
    </section>
    {#if !s.match}
    <section class="panel extra">
      <nav class="tabs" aria-label="Approfondimenti">
        {#each TABS.filter(([id]) => (id !== 'human' || s.def.maia) && (id !== 'book' || s.hasBook)) as [id, name, title] (id)}<button aria-pressed={s.shown === id} onclick={() => (s.tab = id)} {title}>{name}</button>{/each}
      </nav>
      <div class="body">
        {#if s.shown === 'book'}<Openings />
        {:else if s.shown === 'game'}
          {#if s.tree.root.children.length}<Review {judged} values={game.values} /><Mistakes {judged} />
          {:else}<p class="muted">Gioca qualche mossa o importa una partita: qui la puoi far analizzare tutta.</p>{/if}
        {:else if s.ended}<p class="muted">La partita è finita: non c’è più nulla da analizzare.</p>
        {:else if s.shown === 'human'}
          {#if s.levels.length}<Humans {lead} />
          {:else}<p class="muted">Mostra quali mosse giocherebbe una persona, livello per livello. Servono le reti Maia.</p><button onclick={() => s.openManager('lc0')}>Installa le reti Maia</button>{/if}
        {:else if !s.running}<p class="muted">Analisi in pausa.</p>
        {:else if s.shown === 'compare'}
          {#if on.length > 1}<Consensus engines={on} />{:else}<p class="muted">Accendi un secondo motore, in alto, per confrontare le loro scelte.</p>{/if}
        {:else if on.length}<Evolution engines={on} />
        {:else}<p class="muted">Nessun motore acceso.</p>{/if}
      </div>
    </section>
    {/if}
  </div>
</main>
{/if}

<style>
  /* Tre blocchi alti uguali: scacchiera, analisi, partita. Scorre il contenuto, mai la pagina, e nulla si sposta mentre i motori pensano. */
  main {
    display: grid; grid-template-columns: max(340px, calc(round(down, min((100vh - 124px - var(--bar)) * var(--ratio), 46vw - 32px, 100vw - 728px), var(--step)) + 32px)) minmax(0, 1fr) minmax(0, 1fr); grid-template-rows: auto minmax(0, 1fr);
    gap: 12px 16px; padding: 12px; height: 100vh;
  }
  /* La larghezza della scacchiera è un multiplo del numero di colonne, come la disegna chessground: così i bordi combaciano. */
  /* Con tanti motori la barra va a capo, e la scacchiera si regola sulla sua altezza. */
  .setup { grid-column: 1 / -1; display: flex; flex-wrap: wrap; gap: 6px 18px; align-items: center; padding: 6px 8px; }
  .chips, .opts { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; } .opts { margin-left: auto; gap: 10px; } .opts label { color: var(--ink2); } .opts select { color: var(--ink); margin-left: 2px; }
  .chips > button { padding-inline: 7px; } .gear { display: inline-grid; place-items: center; padding-inline: 0; width: 32px; } .gear + .gear { margin-left: -4px; }
  .playing { font-weight: 600; padding: 0 4px; line-height: 32px; }
  .dot { display: inline-block; width: 9px; height: 9px; border-radius: 50%; margin-right: 5px; } .chips [aria-pressed=false] .dot { opacity: .45; }
  .left { min-width: 0; overflow: hidden auto; }
  .boardrow { display: grid; grid-template-columns: 24px 1fr; gap: 8px; }
  .controls { display: flex; gap: 4px; margin: 8px 0 0 32px; } .sp { flex: 1; }
  .hint { margin: 6px 0 0 32px; font-size: 12px; line-height: 1.4; color: var(--ink2); }
  .mid, .right { display: flex; flex-direction: column; gap: 12px; min-height: 0; min-width: 0; }
  .analysis { flex: 1; min-height: 0; overflow-y: auto; }
  .verdict { padding: 14px 16px; min-height: 136px; } .verdict p { margin: 3px 0; } .verdict .lead { font-size: 26px; font-weight: 650; line-height: 1.2; margin: 0 0 6px; }
  .struck { text-decoration: line-through; text-decoration-color: var(--bad); text-decoration-thickness: 2px; }
  .good { color: var(--good); } .warn { color: var(--warn); } .bad { color: var(--bad); }
  .small { font-size: 12px; } .msg { margin: 0; padding: 9px 11px; } .badt { color: var(--bad); }
  .game { display: flex; flex-direction: column; flex: 1; min-height: 0; } .game header { display: flex; flex-wrap: wrap; align-items: center; padding: 6px 8px; border-bottom: 1px solid var(--line); } .game header button { padding-inline: 6px; }
  .import { padding: 10px 14px 0; display: grid; gap: 6px; } textarea { width: 100%; background: var(--sunken); border: 1px solid var(--line); border-radius: 6px; padding: 7px; resize: vertical; }
  .fr input { width: 7em; margin-left: 6px; } .fr p { margin: 0; } .names .link { margin-left: 8px; font-weight: 400; }
  .games { margin: 10px 14px 0; min-width: 0; } .names { margin: 10px 14px 0; font-weight: 600; }
  .extra { display: flex; flex-direction: column; flex: 0 0 clamp(240px, 44%, 400px); min-height: 0; }
  .tabs { display: flex; flex-wrap: wrap; padding: 0 6px; border-bottom: 1px solid var(--line); }
  .tabs button { background: none; border: 0; border-bottom: 2px solid transparent; border-radius: 0; padding: 7px; margin-bottom: -1px; color: var(--ink2); font-size: 13px; }
  .tabs button:hover { color: var(--ink); } .tabs [aria-pressed=true] { color: var(--ink); font-weight: 600; border-color: var(--accent); }
  .body { flex: 1; min-height: 0; overflow-y: auto; padding: 12px 14px; } .body > p { margin: 0 0 10px; }
  /* La barra fa anche da barra del titolo: attaccata ai bordi e sempre in vista. */
  .titled .setup { position: sticky; top: 0; z-index: 30; margin: -12px -12px 0; padding: 0 0 0 10px; border-width: 0 0 1px; border-radius: 0; flex-wrap: nowrap; align-items: flex-start; user-select: none; cursor: default; }
  .titled .chips { flex: 1; min-width: 0; padding: 7px 0; } .titled .opts { flex-wrap: nowrap; padding: 7px 0; white-space: nowrap; }
  .titled { grid-template-columns: max(340px, calc(round(down, min((100vh - 112px - var(--bar)) * var(--ratio), 46vw - 32px, 100vw - 728px), var(--step)) + 32px)) minmax(0, 1fr) minmax(0, 1fr); }
  .mac .setup { padding: 0 10px 0 84px; }
  /* Finestra stretta: tutto in una colonna accanto alla scacchiera, che resta ferma in vista. */
  @media (max-width: 1080px) {
    main, .titled { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); grid-template-rows: none; height: auto; align-items: start; }
    .left { grid-row: 2 / span 2; position: sticky; top: 12px; } .mid, .right { grid-column: 2; } .game { max-height: 320px; } .extra { flex: none; min-height: 240px; }
    .titled .left { top: calc(var(--bar) + 12px); }
  }
  @media (max-width: 900px) { .titled .setup { flex-wrap: wrap; row-gap: 0; } .titled .chips { order: 3; flex: 1 1 100%; padding-top: 0; } .titled .opts { margin-left: 0; flex: 1; } }
  @media (max-width: 760px) { main, .titled { grid-template-columns: minmax(0, 1fr); } .left { grid-row: auto; position: static; } .mid, .right { grid-column: 1; } }
</style>
