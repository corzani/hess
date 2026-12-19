<script lang="ts">
  import { Chessground } from 'chessground';
  import { Chessground as ChessgroundX } from 'chessgroundx';
  import type { Api } from 'chessground/api';
  import type { Key } from 'chessground/types';
  import { chessBoard, gameDef } from '../../shared/games';
  import { pocketsOf } from '../../shared/games/lichess';
  import { useXiangqiCss } from '../lib/xiangqiArt';
  import { useShogiCss } from '../lib/shogiArt';
  import { useDraughtsCss } from '../lib/draughtsArt';
  import { useFairyCss } from '../lib/fairyArt';
  import type { FairyId } from '../../shared/games/fairy';
  import { squareNumber } from '../../shared/games/draughts';
  import { untrack } from 'svelte';
  import type { Xray } from '../../shared/types';
  import { layoutArrows, type Arrow } from '../lib/arrows';
  import { posOf } from '../../shared/games/chess';
  import type { Rules } from '../../shared/games';
  import { explain, round, vital, worths } from '../lib/worth';

  let { rules, fen, last, orientation, arrows, xray, frozen, locked = false, onmove }: {
    rules: Rules; fen: string; last: string; orientation: 'white' | 'black'; arrows: Arrow[];
    /** frozen: anteprima, con la cornice; locked: solo niente mosse (in partita, quando non tocca a te) */
    xray: Xray | null; frozen: boolean; locked?: boolean;
    onmove: (uci: string) => void;
  } = $props();

  let el: HTMLDivElement;
  let api: Api | undefined;
  // La scacchiera si crea per un gioco e non cambia: cambiando gioco si ricrea tutta la pagina.
  const game = untrack(() => rules.id), size = gameDef(game).size;
  // Scacchi e loro varianti: chessground coi pezzi di sempre; gli altri giochi: chessgroundx.
  const wide = !chessBoard(game);
  /** chessgroundx scrive la decima traversa come ":" (a: = a10). */
  const toKey = (sq: string) => (wide ? sq.replace('10', ':') : sq) as Key;
  const fromKey = (k: string) => (wide ? k.replace(':', '10') : k);
  if (game === 'xiangqi') useXiangqiCss();
  if (game === 'shogi') useShogiCss();
  if (game === 'draughts') useDraughtsCss();
  /** Le altre varianti di Fairy-Stockfish: pezzi, nomi e misura loro. */
  const fy = gameDef(game).fairy;
  if (fy) useFairyCss(game as FairyId);
  /** La posizione come la legge chessgroundx (la dama ha una FEN sua). */
  const boardFen = (f: string) => rules.boardFen?.(f) ?? f;
  /** Shogi: una riga sopra e una sotto la scacchiera per i pezzi in mano. */
  const hands = !!gameDef(game).hands;
  /** Crazyhouse: i pezzi in mano in una riga sopra e una sotto, disegnati dalla pagina (chessground non li ha). */
  const pockets = !!gameDef(game).pockets, rows = size.ranks + (hands || pockets ? 2 : 0);
  const POCKET = [['p', 'pawn', 'Pedone'], ['n', 'knight', 'Cavallo'], ['b', 'bishop', 'Alfiere'], ['r', 'rook', 'Torre'], ['q', 'queen', 'Donna']] as const;
  const inHand = $derived(pockets ? pocketsOf(fen) : null);
  /** il pezzo in mano scelto col clic: il prossimo clic su una casa lo mette lì */
  let drop = $state<string | null>(null);
  $effect(() => { void fen; drop = null; });
  const canDrop = (color: 'white' | 'black') => !frozen && !locked && color === turn;
  function grab(e: PointerEvent, letter: string, role: string, color: 'white' | 'black') {
    if (!canDrop(color) || e.button !== 0) return;
    // Sempre una scelta, mai un interruttore: un trascinamento finito fuori non deve lasciarlo «acceso» al contrario.
    drop = letter;
    // Trascinandolo, chessground lo porta sulla scacchiera e chiama afterNewPiece.
    api?.dragNewPiece({ role: role as never, color }, e as never);
  }
  const roleLetter = (role: string) => POCKET.find(p => p[1] === role)?.[0];
  /** Rimettere un pezzo: se la mossa non è legale (pedone in prima traversa…) la scacchiera torna com'era. */
  function dropAt(letter: string, k: Key) { drop = null; onmove(`${letter.toUpperCase()}@${k}`); setTimeout(place, 0); }
  let handTop = $state<HTMLDivElement>(), handBottom = $state<HTMLDivElement>();
  const HAND = (gameDef(game).hands ?? []).map(r => `${r}-piece`);
  let promo = $state<{ from: string; to: string; color: 'white' | 'black'; choices: string[] } | null>(null);
  const turn = $derived(rules.turn(fen));

  const brush = (key: string, color: string, opacity = .85) => ({ key, color, opacity, lineWidth: 10 });
  const brushes = {
    green: brush('green', '#15781B'), red: brush('red', '#882020'), blue: brush('blue', '#003088'), yellow: brush('yellow', '#e68f00'),
  };

  function moved(fk: Key, tk: Key) {
    const from = fromKey(fk), to = fromKey(tk), choices = rules.promotions(fen, from, to);
    // Una sola possibilità (lo shogi quando la promozione è obbligata): niente domanda.
    if (choices.length === 1) onmove(from + to + choices[0]);
    else if (choices.length) promo = { from, to, color: turn, choices };
    else onmove(from + to);
  }
  /** Paracadutaggio dello shogi: chessgroundx dà il pezzo ({ role: 'b-piece' }); la mossa è "B@" + casa. */
  const dropped = (piece: { role: string }, tk: Key) => onmove(`${piece.role.replace(/-piece$/, '').toUpperCase()}@${fromKey(tk)}`);
  function choose(r: string) { const p = promo!; promo = null; onmove(p.from + p.to + r); }
  function cancel() { promo = null; place(); }

  function place() {
    const sq = last ? rules.squares(last) : null;
    api?.set({
      fen: boardFen(fen), orientation, turnColor: turn, check: rules.isCheck(fen),
      lastMove: sq ? sq.map(toKey) : undefined,
      movable: { free: false, color: frozen || locked ? undefined : turn, dests: frozen || locked ? new Map() : new Map([...rules.dests(fen)].map(([f, t]) => [toKey(f), t.map(toKey)])) },
    });
  }
  $effect(() => {
    const config = {
      animation: { duration: 140 }, premovable: { enabled: false }, highlight: { check: true, lastMove: true },
      drawable: { brushes }, movable: { events: { after: moved, ...(pockets ? { afterNewPiece: (role: string, k: Key) => dropAt(roleLetter(role)!, k) } : {}) } },
      // Pezzo in mano scelto col clic, poi la casa: si rimette lì.
      events: pockets ? { select: (k: Key) => { if (drop) { const d = drop; drop = null; dropAt(d, k); } } } : {},
    };
    // Shogi: pezzi in mano e coordinate alla giapponese (numeri in alto, lettere a destra: notazione 1 di chessgroundx).
    // chessgroundx legge i pezzi in mano dalla posizione: gliene serve una già all'avvio.
    // Dama: i numeri delle case sono nel disegno della scacchiera, le lettere non servono.
    const extra = game === 'draughts' ? { fen: untrack(() => boardFen(fen)), coordinates: false } : hands ? { pocketRoles: { white: HAND, black: HAND }, ...(game === 'shogi' ? { notation: 1 } : {}), fen: untrack(() => fen), movable: { events: { after: moved, afterNewPiece: dropped } } } : {};
    api = untrack(() => wide
      ? ChessgroundX(el, { ...config, ...extra, dimensions: { width: size.files, height: size.ranks } } as never, handTop, handBottom) as never as Api
      : Chessground(el, config));
    const ro = new ResizeObserver(() => api?.redrawAll());
    ro.observe(el);
    return () => { ro.disconnect(); api?.destroy(); };
  });
  $effect(() => { promo = null; place(); });
  const path = (pts: [number, number][]) => pts.map(p => p.map(n => n.toFixed(3)).join()).join(' ');
  const ink = (a: Arrow) => a.color === 'threat' ? '#d12f2f' : `var(--e${a.color})`;
  const drawn = $derived(layoutArrows(arrows, orientation === 'black', size.files, size.ranks));

  const placed = <T extends { sq: string }>(w: T) => {
    const file = w.sq.charCodeAt(0) - 97, rank = Number(w.sq[1]) - 1;
    return { ...w, x: orientation === 'white' ? file : 7 - file, y: orientation === 'white' ? 7 - rank : rank };
  };
  // «Valore pezzi» c'è solo per gli scacchi: la posizione di chessops serve solo lì.
  const pos = $derived(xray ? posOf(fen) : null);
  const badges = $derived(pos && xray ? worths(pos, xray).map(placed) : []);
  const mates = $derived(xray ? vital(xray).map(placed) : []);

  let hover = $state('');
  function over(e: PointerEvent) {
    const r = el.getBoundingClientRect(), x = Math.floor((e.clientX - r.left) / r.width * 8), y = Math.floor((e.clientY - r.top) / r.height * 8);
    // Col tasto premuto si sta trascinando un pezzo: il riquadro darebbe solo fastidio.
    hover = e.buttons || x < 0 || x > 7 || y < 0 || y > 7 ? '' : orientation === 'white' ? 'abcdefgh'[x] + (8 - y) : 'abcdefgh'[7 - x] + (y + 1);
  }
  const at = $derived(badges.find(b => b.sq === hover));
  const why = $derived(at && pos && explain(pos, at, xray!));
  const plain = (v: number) => round(v).toFixed(1).replace('-', '−');
  const signed = (v: number) => (v < 0 ? '−' : '+') + Math.abs(v).toFixed(1);
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="wrap {fy ? `fy-${game}` : ''}" class:xq={game === 'xiangqi'} class:sh={game === 'shogi'} class:dr={game === 'draughts'} class:fy={!!fy} style:aspect-ratio="{size.files} / {rows}" class:frozen onpointermove={over} onpointerdowncapture={() => (hover = '')} onpointerleave={() => (hover = '')}>
  <!-- chessgroundx riscrive lo stile dei contenitori dei pezzi in mano: l'altezza la dà il contenitore esterno. -->
  {#if pockets && inHand}
    {#each [['top', orientation === 'white' ? 'black' : 'white'], ['bottom', orientation]] as [where, color] (where)}
      {@const c = color as 'white' | 'black'}
      <div class="pocket cg-wrap {where}" style:height="{100 / rows}%" role="group" aria-label="Pezzi in mano al {c === 'white' ? 'Bianco' : 'Nero'}">
        {#each POCKET as [l, role, name] (l)}
          {@const n = inHand[c][l] ?? 0}
          <button class="pk" class:on={drop === l && c === turn} disabled={!n || !canDrop(c)} aria-label="{name} in mano: {n}" aria-pressed={drop === l && c === turn}
            onpointerdown={e => n && grab(e, l, role, c)}>
            <piece class="{role} {c}" class:none={!n}></piece>{#if n > 1}<span class="n">{n}</span>{/if}
          </button>
        {/each}
      </div>
    {/each}
  {/if}
  {#if hands}
    {@const sides = gameDef(game).sides}
    <div class="hand top" style:height="{100 / rows}%" role="group" aria-label="Pezzi in mano al {sides[orientation === 'white' ? 'black' : 'white']}"><div bind:this={handTop}></div></div>
    <div class="hand bottom" style:height="{100 / rows}%" role="group" aria-label="Pezzi in mano al {sides[orientation]}"><div bind:this={handBottom}></div></div>
  {/if}
  <div class="field" style:top="{hands || pockets ? 100 / rows : 0}%" style:bottom="{hands || pockets ? 100 / rows : 0}%">
  <div class="cg" bind:this={el}></div>
  <svg class="arrows" viewBox="0 0 {size.files} {size.ranks}" aria-hidden="true">
    {#each drawn as a (a.uci + a.color)}<polygon points={path(a.points)} data-move={a.uci} data-color={a.color} fill={ink(a)} />{/each}
    {#each drawn as a (a.uci + a.color)}<polygon points={path(a.head)} fill={ink(a)} />{/each}
  </svg>
  {#each badges as b (b.sq)}
    <span class="badge num {b.tone}" style:left="{b.x * 12.5}%" style:top="{b.y * 12.5}%">
      {plain(b.v)}{b.tone === 'up' ? '▲' : b.tone === 'down' ? '▼' : ''}
    </span>
  {/each}
  {#each mates as m (m.sq)}<span class="badge mid" style:left="{m.x * 12.5}%" style:top="{m.y * 12.5}%" title="Se non ci fosse: matto in {m.mate}">matto</span>{/each}
  {#if at && why && !promo}
    <div class="why" role="tooltip" style:left={at.x < 4 ? `${(at.x + 1) * 12.5 + 1}%` : null} style:right={at.x >= 4 ? `${(8 - at.x) * 12.5 + 1}%` : null}
      style:top={at.y < 4 ? `${at.y * 12.5}%` : null} style:bottom={at.y >= 4 ? `${(7 - at.y) * 12.5}%` : null}>
      <p class="head"><b>{why.title}</b><b class="num">{plain(why.total)}</b></p>
      <p>{why.verdict}</p>
      <table><tbody>
          {#each why.parts as r, i (r.label)}<tr><td>{r.label}</td><td class="num">{i ? signed(r.v) : plain(r.v)}</td></tr>{/each}
      </tbody></table>
      <ul>{#each why.facts as f (f)}<li>{f}</li>{/each}</ul>
    </div>
  {/if}
  {#if promo && game === 'draughts'}
    <!-- Due prese dalla stessa casa alla stessa casa: si sceglie quali pezzi prendere. -->
    <div class="promo words" role="dialog" aria-label="Quale presa?">
      {#each promo.choices as c (c)}
        <button onclick={() => choose(c)}>Prende {(c.match(/[a-j](?:10|[1-9])/g) ?? []).map(squareNumber).join(', ')}</button>
      {/each}
      <button class="x" onclick={cancel}>Annulla</button>
    </div>
  {:else if promo && game === 'shogi'}
    <div class="promo words" role="dialog" aria-label="Promuovere il pezzo?">
      <button onclick={() => choose('+')}>Promuovi</button>
      <button onclick={() => choose('')}>Non promuovere</button>
      <button class="x" onclick={cancel}>Annulla</button>
    </div>
  {:else if promo && fy}
    <!-- Promozione o pezzo che entra (Seirawan): i pezzi di questa variante, coi loro nomi; '' = nessuno. -->
    <div class="promo" role="dialog" aria-label="Scegli il pezzo">
      {#each promo.choices as c (c)}
        {#if c}
          <button class="pick" onclick={() => choose(c)} aria-label={fy.pieces[c]?.[0] ?? c}><piece class="{c}-piece {promo.color}"></piece></button>
        {:else}
          <button class="none" onclick={() => choose('')}>Nessuno</button>
        {/if}
      {/each}
      <button class="x" onclick={cancel}>Annulla</button>
    </div>
  {:else if promo}
    <div class="promo" role="dialog" aria-label="Scegli il pezzo">
      {#each [['q', '♛', 'Donna'], ['n', '♞', 'Cavallo'], ['r', '♜', 'Torre'], ['b', '♝', 'Alfiere']] as [r, g, n] (r)}
        <button onclick={() => choose(r)} aria-label={n}>{g}</button>
      {/each}
      <button class="x" onclick={cancel}>Annulla</button>
    </div>
  {/if}
  </div>
</div>

<style>
  .wrap { position: relative; width: 100%; aspect-ratio: 1; }
  .cg { position: absolute; inset: 0; }
  .field { position: absolute; left: 0; right: 0; }
  .hand { position: absolute; left: 0; right: 0; padding: 3px 0; background: #c9a466; border-radius: 4px; box-sizing: border-box; }
  .hand.top { top: 0; } .hand.bottom { bottom: 0; }
  .pocket { position: absolute; left: 0; right: 0; display: flex; gap: 2px; padding: 2px 0; box-sizing: border-box; }
  .pocket.top { top: 0; } .pocket.bottom { bottom: 0; }
  .pk { position: relative; flex: 0 0 12.5%; height: 100%; padding: 0; border: 0; border-radius: 4px; background: var(--sunken); }
  .pk:disabled { cursor: default; } .pk.on { outline: 2px solid var(--accent); }
  .pocket :global(piece) { position: absolute; inset: 0; width: 100%; height: 100%; transform: none; }
  .pocket :global(piece.none) { opacity: .18; }
  .pk .n { position: absolute; right: 2px; bottom: 0; z-index: 3; padding: 0 4px; border-radius: 8px; background: var(--accent); color: #fff; font-size: 11px; font-weight: 700; }
  .frozen { outline: 3px dashed var(--accent); outline-offset: 2px; border-radius: 4px; }
  .arrows { position: absolute; inset: 0; width: 100%; height: 100%; z-index: 4; pointer-events: none; }
  .arrows polygon { fill-opacity: .82; stroke: rgb(0 0 0 / .45); stroke-width: .018; stroke-linejoin: round; }
  .badge {
    position: absolute; z-index: 5; pointer-events: none; margin: 2px; padding: 0 4px; border-radius: 4px; font-size: 11px; line-height: 16px; font-weight: 650;
    background: #f4f6f3; color: #2c3430;
  }
  .badge.up { background: #0b6b1c; color: #fff; }
  .badge.down { background: #a92223; color: #fff; }
  .why {
    position: absolute; z-index: 20; width: min(290px, 48%); min-width: 220px; pointer-events: none; padding: 10px 12px; font-size: 13px; line-height: 1.35;
    background: var(--surface); border: 1px solid var(--line); border-radius: 8px; box-shadow: 0 8px 30px rgb(0 0 0 / .35);
  }
  .why p { margin: 0 0 6px; }
  .why .head { display: flex; justify-content: space-between; font-size: 15px; }
  .why table { width: 100%; border-collapse: collapse; border-block: 1px solid var(--line); margin-bottom: 6px; }
  .why td { padding: 2px 0; text-align: left; vertical-align: top; }
  .why td.num { text-align: right; padding-left: 10px; white-space: nowrap; }
  .why ul { margin: 0; padding-left: 16px; }
  .promo {
    position: absolute; z-index: 30; top: 50%; left: 50%; transform: translate(-50%, -50%); display: flex; gap: 6px; padding: 10px;
    background: var(--surface); border: 1px solid var(--line); border-radius: 8px; box-shadow: 0 8px 30px rgb(0 0 0 / .35);
  }
  .promo button { font-size: 34px; line-height: 1; padding: 6px 10px; }
  .promo .x, .promo .none { font-size: 13px; }
  .promo .pick { width: 56px; height: 56px; padding: 2px; }
  .promo .pick piece { display: block; width: 100%; height: 100%; background-size: 100%; }
  .fy .hand { background: var(--sunken); }
  .promo.words button { font-size: 15px; padding: 8px 14px; }
</style>
