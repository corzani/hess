<script lang="ts">
  import { t, tx } from '../../shared/i18n';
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
  import { arrowTags, centerOf, layoutArrows, oneArrowPerMove, wallRings, type Arrow } from '../lib/arrows';
  import { posOf } from '../../shared/games/chess';
  import type { Rules } from '../../shared/games';
  import { explain, round, vital, worths } from '../lib/worth';

  let { rules, fen, last, orientation, arrows, mark, xray, frozen, locked = false, still = false, premove, premoveReset = 0, onmove }: {
    rules: Rules; fen: string; last: string; orientation: 'white' | 'black'; arrows: Arrow[];
    /** a square to point out (the piece of a hint) */
    mark?: string | undefined;
    /** frozen: preview, with the frame; locked: just no moves (in a game, when it is not your turn) */
    xray: Xray | null; frozen: boolean; locked?: boolean;
    /** no animation: the board is being recorded move by move (GIF) */
    still?: boolean;
    /** while locked, this side may move in advance (a premove): it is played as soon as its turn comes, if still legal */
    premove?: 'white' | 'black' | undefined;
    /** changes when the game goes back (take back): a move made in advance is forgotten, never played */
    premoveReset?: number;
    onmove: (uci: string) => void;
  } = $props();

  let el: HTMLDivElement;
  let api: Api | undefined;
  // The board is created for one game and does not change: switching game rebuilds the whole page.
  const game = untrack(() => rules.id), size = gameDef(game).size;
  // Chess and its variants: chessground with the usual pieces; the other games: chessgroundx.
  const wide = !chessBoard(game);
  /** chessgroundx writes the tenth rank as ":" (a: = a10). */
  const toKey = (sq: string) => (wide ? sq.replace('10', ':') : sq) as Key;
  const fromKey = (k: string) => (wide ? k.replace(':', '10') : k);
  if (game === 'xiangqi') useXiangqiCss();
  if (game === 'shogi') useShogiCss();
  if (game === 'draughts') useDraughtsCss();
  /** The other Fairy-Stockfish variants: their own pieces, names and size. */
  const fy = gameDef(game).fairy;
  if (fy) useFairyCss(game as FairyId);
  /** The position as chessgroundx reads it (draughts has its own FEN). */
  const boardFen = (f: string) => rules.boardFen?.(f) ?? f;
  /** Shogi: a row above and one below the board for the pieces in hand. */
  const hands = !!gameDef(game).hands;
  /** Crazyhouse: the pieces in hand in a row above and one below, drawn by the page (chessground has none). */
  const pockets = !!gameDef(game).pockets, rows = size.ranks + (hands || pockets ? 2 : 0);
  const POCKET = [['p', 'pawn', 'PAWN'], ['n', 'knight', 'KNIGHT'], ['b', 'bishop', 'BISHOP'], ['r', 'rook', 'ROOK'], ['q', 'queen', 'QUEEN']] as const;
  const inHand = $derived(pockets ? pocketsOf(fen) : null);
  /** the piece in hand picked with a click: the next click on a square puts it there */
  let drop = $state<string | null>(null);
  $effect(() => { void fen; drop = null; });
  const canDrop = (color: 'white' | 'black') => !frozen && !locked && color === turn;
  function grab(e: PointerEvent, letter: string, role: string, color: 'white' | 'black') {
    if (!canDrop(color) || e.button !== 0) return;
    // Always a choice, never a toggle: a drag that ends outside must not leave it «on» the wrong way round.
    drop = letter;
    // When dragged, chessground carries it onto the board and calls afterNewPiece.
    api?.dragNewPiece({ role: role as never, color }, e as never);
  }
  const roleLetter = (role: string) => POCKET.find(p => p[1] === role)?.[0];
  /** Dropping a piece: if the move is not legal (pawn on the first rank…) the board goes back as it was. */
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
    // Only one possibility (shogi when promotion is compulsory): no question.
    if (choices.length === 1) finish(from, to, choices[0] ?? '');
    else if (choices.length) promo = { from, to, color: turn, choices };
    else finish(from, to, '');
  }
  /** Duck chess, the Amazons, isolation: after the move a wall is placed; with a choice, the squares are shown to click. */
  let wall = $state<{ from: string; to: string; promo: string; choices: string[] } | null>(null);
  function finish(from: string, to: string, p: string) {
    const ws = rules.walls?.(fen, from, to, p) ?? [];
    if (ws.length > 1) { wall = { from, to, promo: p, choices: ws }; return; }
    // A drop chosen promoted (Kyoto shogi) is written as the engine writes it: "+L@e1" ("L@e1+" would read as a check).
    if (from.endsWith('@')) onmove((p === '+' ? '+' : '') + from + to);
    else onmove(from + to + p + (ws[0] ? `,${to}${ws[0]}` : ''));
  }
  function placeWall(sq: string) { const w = wall; wall = null; if (w) onmove(`${w.from}${w.to}${w.promo},${w.to}${sq}`); }
  function noWall() { wall = null; place(); }
  const wallWord = fy?.wall === 'duck' ? 'THE_DUCK' : game === 'amazons' ? 'THE_ARROW' : 'THE_BLOCK';
  /** Shogi drop: chessgroundx gives the piece ({ role: 'b-piece' }); the move is "B@" + square. */
  const dropped = (piece: { role: string }, tk: Key) => moved(`${piece.role.replace(/-piece$/, '').toUpperCase()}@` as Key, tk);
  function choose(r: string) { const p = promo; promo = null; if (p) finish(p.from, p.to, r); }
  function cancel() { promo = null; place(); }

  /** chessground clears a field only when it gets undefined (an omitted field keeps the old value), but its types do not allow undefined. */
  const unset = <T,>(v: T | undefined) => v as T;
  function place() {
    const sq = last ? rules.squares(last) : null;
    api?.set({
      fen: boardFen(fen), orientation, turnColor: turn, check: rules.isCheck(fen), animation: { enabled: !still, duration: 140 },
      lastMove: unset(sq?.map(toKey)),
      movable: { free: false, color: unset(frozen ? undefined : locked ? premoving : turn), dests: frozen || locked ? new Map() : new Map([...rules.dests(fen)].map(([f, t]) => [toKey(f), t.map(toKey)])) },
    });
    if (premoveReset !== resetSeen) { resetSeen = premoveReset; api?.cancelPremove(); }
    // The turn has come: a move made in advance is played now (chessground drops it if it is no longer legal).
    if (!frozen && !locked) api?.playPremove();
    // Not waiting any more (taken back, game over, back to analysis): a move made in advance is forgotten.
    else if (!premove) api?.cancelPremove();
  }
  let resetSeen = untrack(() => premoveReset);
  /** Premoves only on chess boards (chessground knows how chess pieces move), and only for the side that is waiting. */
  const premoving = $derived(!wide && premove && premove !== turn ? premove : undefined);
  $effect(() => {
    const config = {
      animation: { duration: 140 }, premovable: { enabled: !wide }, highlight: { check: true, lastMove: true },
      drawable: { brushes }, movable: { events: { after: moved, ...(pockets ? { afterNewPiece: (role: string, k: Key) => dropAt(roleLetter(role)!, k) } : {}) } },
      // Piece in hand picked with a click, then the square: it is dropped there.
      events: pockets ? { select: (k: Key) => { if (drop) { const d = drop; drop = null; dropAt(d, k); } } } : {},
    };
    // Shogi: pieces in hand and Japanese-style coordinates (numbers on top, letters on the right: chessgroundx notation 1).
    // chessgroundx reads the pieces in hand from the position: it needs one right from the start.
    // Draughts: the square numbers are in the board drawing, letters are not needed.
    const extra = game === 'draughts' ? { fen: untrack(() => boardFen(fen)), coordinates: false } : hands ? { pocketRoles: { white: HAND, black: HAND }, ...(game === 'shogi' ? { notation: 1 } : {}), fen: untrack(() => fen), movable: { events: { after: moved, afterNewPiece: dropped } } } : {};
    api = untrack(() => wide
      ? ChessgroundX(el, { ...config, ...extra, dimensions: { width: size.files, height: size.ranks } } as never, handTop, handBottom) as never as Api
      : Chessground(el, config));
    const ro = new ResizeObserver(() => api?.redrawAll());
    ro.observe(el);
    return () => { ro.disconnect(); api?.destroy(); };
  });
  $effect(() => { promo = null; wall = null; place(); });
  const path = (pts: [number, number][]) => pts.map(p => p.map(n => n.toFixed(3)).join()).join(' ');
  const ink = (a: Arrow) => a.color === 'threat' ? '#d12f2f' : `var(--e${a.color})`;
  const drawn = $derived(layoutArrows(oneArrowPerMove(arrows), orientation === 'black', size.files, size.ranks));

  const placed = <T extends { sq: string }>(w: T) => {
    const file = w.sq.charCodeAt(0) - 97, rank = Number(w.sq[1]) - 1;
    return { ...w, x: orientation === 'white' ? file : 7 - file, y: orientation === 'white' ? 7 - rank : rank };
  };
  // «Piece values» exists only for chess: the chessops position is needed only there.
  const pos = $derived(xray ? posOf(fen) : null);
  const badges = $derived(pos && xray ? worths(pos, xray).map(placed) : []);
  const mates = $derived(xray ? vital(xray).map(placed) : []);

  let hover = $state('');
  function over(e: PointerEvent) {
    const r = el.getBoundingClientRect(), x = Math.floor((e.clientX - r.left) / r.width * 8), y = Math.floor((e.clientY - r.top) / r.height * 8);
    // With the button pressed a piece is being dragged: the box would only get in the way.
    hover = e.buttons || x < 0 || x > 7 || y < 0 || y > 7 ? '' : orientation === 'white' ? 'abcdefgh'.charAt(x) + (8 - y) : 'abcdefgh'.charAt(7 - x) + (y + 1);
  }
  const at = $derived(badges.find(b => b.sq === hover));
  const why = $derived(at && pos && explain(pos, at, xray!));
  const plain = (v: number) => round(v).toFixed(1).replace('-', '−');
  const signed = (v: number) => (v < 0 ? '−' : '+') + Math.abs(v).toFixed(1);
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="wrap {fy ? `fy-${game}` : ''}" class:xq={game === 'xiangqi'} class:sh={game === 'shogi'} class:dr={game === 'draughts'} class:fy={!!fy} style:aspect-ratio="{size.files} / {rows}" class:frozen onpointermove={over} onpointerdowncapture={() => (hover = '')} onpointerleave={() => (hover = '')}>
  <!-- chessgroundx rewrites the style of the pieces-in-hand containers: the outer container sets the height. -->
  {#if pockets && inHand}
    {#each [['top', orientation === 'white' ? 'black' : 'white'], ['bottom', orientation]] as [where, color] (where)}
      {@const c = color as 'white' | 'black'}
      <div class="pocket cg-wrap {where}" style:height="{100 / rows}%" role="group" aria-label={t('PIECES_IN_HAND_FOR_SIDE', { side: t(c === 'white' ? 'WHITE' : 'BLACK') })}>
        {#each POCKET as [l, role, name] (l)}
          {@const n = inHand[c][l] ?? 0}
          <button class="pk" class:on={drop === l && c === turn} disabled={!n || !canDrop(c)} aria-label={t('PIECE_IN_HAND_N', { piece: t(name), n })} aria-pressed={drop === l && c === turn}
            onpointerdown={e => n && grab(e, l, role, c)}>
            <piece class="{role} {c}" class:none={!n}></piece>{#if n > 1}<span class="n">{n}</span>{/if}
          </button>
        {/each}
      </div>
    {/each}
  {/if}
  {#if hands}
    {@const sides = gameDef(game).sides}
    <div class="hand top" style:height="{100 / rows}%" role="group" aria-label={t('PIECES_IN_HAND_FOR_SIDE', { side: tx(sides[orientation === 'white' ? 'black' : 'white']) })}><div bind:this={handTop}></div></div>
    <div class="hand bottom" style:height="{100 / rows}%" role="group" aria-label={t('PIECES_IN_HAND_FOR_SIDE', { side: tx(sides[orientation]) })}><div bind:this={handBottom}></div></div>
  {/if}
  <div class="field" style:top="{hands || pockets ? 100 / rows : 0}%" style:bottom="{hands || pockets ? 100 / rows : 0}%">
  <div class="cg" bind:this={el}></div>
  <svg class="arrows" viewBox="0 0 {size.files} {size.ranks}" aria-hidden="true">
    <!-- Each arrow on a white halo: it stands out from the pieces and from the arrows underneath. -->
    {#each drawn as a (a.uci + a.color)}<polygon class="halo" points={path(a.points)} /><polygon points={path(a.points)} data-move={a.uci} data-color={a.color} fill={ink(a)} stroke={ink(a)} />{/each}
    {#each drawn as a (a.uci + a.color)}<polygon class="halo" points={path(a.head)} /><polygon points={path(a.head)} fill={ink(a)} stroke={ink(a)} />{/each}
    <!-- Duck chess and the like: a ring of the arrow's colour where the move puts its wall, and the line's number on both, as they go in pairs. -->
    {#each wallRings(arrows) as w (w.sq)}{@const [cx, cy] = centerOf(w.sq, orientation === 'black', size.files, size.ranks)}
      {#each w.rings as { a, r } (a.uci + a.color)}<circle class="wallmark halo" cx={cx} cy={cy} r={r} stroke-width={a.width * .62 + .06} /><circle class="wallmark" cx={cx} cy={cy} r={r} stroke={ink(a)} stroke-width={a.width * .62} data-wall-of={a.uci} />{/each}
      {#if w.tags}<g transform="translate({cx} {cy}) scale(.01)"><text class="tag ring" data-tags-of={w.sq}>{w.tags}</text></g>{/if}
    {/each}
    {#each arrowTags(drawn, orientation === 'black', size.files, size.ranks) as g (g.sq)}{@const w = .1 + .12 * g.text.length}
      <rect class="tagbox" x={g.x - w} y={g.y - .28} width={w} height=".28" rx=".04" fill={ink(g.a)} />
      <!-- The text is drawn at a normal size and scaled down: WebKit draws fonts a fraction of a pixel high badly. -->
      <g transform="translate({g.x - w / 2} {g.y - .14}) scale(.01)"><text class="tag" data-tag-of={g.sq}>{g.text}</text></g>
    {/each}
    {#if mark}{@const [cx, cy] = centerOf(mark, orientation === 'black', size.files, size.ranks)}<circle class="mark" cx={cx} cy={cy} r=".44" data-square={mark} />{/if}
  </svg>
  {#if wall}
    <!-- The second half of the move: where the wall goes (the duck, the arrow, the removed square). -->
    <svg class="walls" viewBox="0 0 {size.files} {size.ranks}" role="group" aria-label={t('PLACE_WALL', { wall: t(wallWord) })}>
      {#each wall.choices as sq (sq)}{@const [cx, cy] = centerOf(sq, orientation === 'black', size.files, size.ranks)}
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <rect role="button" tabindex="-1" aria-label={sq} data-wall={sq} x={cx - .5} y={cy - .5} width="1" height="1" onclick={() => placeWall(sq)} />
        <circle cx={cx} cy={cy} r=".17" />
      {/each}
    </svg>
    <div class="wallbar"><span>{t('PLACE_WALL', { wall: t(wallWord) })}</span><button onclick={noWall}>{t('CANCEL')}</button></div>
  {/if}
  {#each badges as b (b.sq)}
    <span class="badge num {b.tone}" style:left="{b.x * 12.5}%" style:top="{b.y * 12.5}%">
      {plain(b.v)}{b.tone === 'up' ? '▲' : b.tone === 'down' ? '▼' : ''}
    </span>
  {/each}
  {#each mates as m (m.sq)}<span class="badge mid" style:left="{m.x * 12.5}%" style:top="{m.y * 12.5}%" title={t('WITHOUT_IT_MATE_IN_N', { n: m.mate })}>{t('MATE')}</span>{/each}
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
    <!-- Two captures from the same square to the same square: choose which pieces to take. -->
    <div class="promo words" role="dialog" aria-label={t('WHICH_CAPTURE')}>
      {#each promo.choices as c (c)}
        <button onclick={() => choose(c)}>{t('TAKES_SQUARES', { squares: (c.match(/[a-j](?:10|[1-9])/g) ?? []).map(squareNumber).join(', ') })}</button>
      {/each}
      <button class="x" onclick={cancel}>{t('CANCEL')}</button>
    </div>
  {:else if promo && (game === 'shogi' || (fy?.board === 'shogi' && promo.choices.every(c => c === '+' || c === '')))}
    <div class="promo words" role="dialog" aria-label={t('PROMOTE_PIECE')}>
      <button onclick={() => choose('+')}>{t('PROMOTE')}</button>
      <button onclick={() => choose('')}>{t('DO_NOT_PROMOTE')}</button>
      <button class="x" onclick={cancel}>{t('CANCEL')}</button>
    </div>
  {:else if promo && fy}
    <!-- Promotion or piece coming in (Seirawan): this variant's pieces, with their names; '' = none. -->
    <div class="promo" role="dialog" aria-label={t('CHOOSE_PIECE')}>
      {#each promo.choices as c (c)}
        {#if c}
          <button class="pick" onclick={() => choose(c)} aria-label={tx(fy.pieces[c]?.[0] ?? c)}><piece class="{c}-piece {promo.color}"></piece></button>
        {:else}
          <button class="none" onclick={() => choose('')}>{t('NONE')}</button>
        {/if}
      {/each}
      <button class="x" onclick={cancel}>{t('CANCEL')}</button>
    </div>
  {:else if promo}
    <div class="promo" role="dialog" aria-label={t('CHOOSE_PIECE')}>
      {#each ([['q', '♛', 'QUEEN'], ['n', '♞', 'KNIGHT'], ['r', '♜', 'ROOK'], ['b', '♝', 'BISHOP']] as const) as [r, g, n] (r)}
        <button onclick={() => choose(r)} aria-label={t(n)}>{g}</button>
      {/each}
      <button class="x" onclick={cancel}>{t('CANCEL')}</button>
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
  .walls { position: absolute; inset: 0; width: 100%; height: 100%; z-index: 6; }
  .walls rect { fill: transparent; cursor: pointer; }
  .walls rect:hover { fill: rgb(245 197 24 / .35); }
  .walls circle { fill: rgb(20 85 30 / .55); pointer-events: none; }
  .wallbar { position: absolute; z-index: 7; left: 50%; bottom: 4px; transform: translateX(-50%); display: flex; gap: 8px; align-items: center; padding: 4px 8px; font-size: 13px; background: var(--surface); border: 1px solid var(--line); border-radius: 6px; box-shadow: 0 4px 14px rgb(0 0 0 / .25); white-space: nowrap; }
  .arrows .tagbox { stroke: #fff; stroke-width: .03; }
  .arrows .tag { fill: #fff; font: 700 21px system-ui, sans-serif; text-anchor: middle; dominant-baseline: central; }
  .arrows .tag.ring { fill: #222; font-size: 24px; stroke: #fff; stroke-width: 6px; paint-order: stroke; }
  .arrows .wallmark { fill: none; } .arrows .wallmark.halo { stroke: #fff; opacity: .92; }
  .arrows .mark { fill: none; stroke: var(--e3); stroke-width: .07; stroke-opacity: .9; }
  .arrows polygon { stroke-width: .02; stroke-linejoin: round; }
  .arrows polygon.halo { fill: #fff; stroke: #fff; stroke-width: .075; opacity: .92; }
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
