<script lang="ts">
  import type { Score } from '../shared/types';
  import { showScore, winPctFor } from '../shared/score';
  import { engineArrows } from './lib/arrows';
  import { insights, judgeGame, refuted, tbVerdict, type Glyph } from './lib/insight';
  import { exportTree, mainline, moveNo, nameOf, pathTo, sanOf } from './lib/tree';
  import { clkComments } from './lib/clock';
  import { isTheory, openingOfLine } from '../shared/openings';
  import Book from './ui/Book.svelte';
  import { chess960Number, chess960Start } from '../shared/games/chess';
  import { checksLeft } from '../shared/games/lichess';
  import { fairyDef, isFairy } from '../shared/games/fairy';
  import { CHESS_SETS, XIANGQI_SETS } from './lib/pieceSets';
  import { usePieceCss } from './lib/pieceFiles';
  import { useFairyCss } from './lib/fairyArt';
  import { s, type Tab } from './lib/session.svelte';
  import GamePicker from './ui/GamePicker.svelte';
  import Startup from './ui/Startup.svelte';
  import { appUpdate } from './lib/appupdate.svelte';
  import Board from './ui/Board.svelte';
  import Consensus from './ui/Consensus.svelte';
  import Engine from './ui/Engine.svelte';
  import EvalBar from './ui/EvalBar.svelte';
  import Evolution from './ui/Evolution.svelte';
  import Humans from './ui/Humans.svelte';
  import Manager from './ui/Manager.svelte';
  import MatchPanel from './ui/MatchPanel.svelte';
  import PracticePanel from './ui/PracticePanel.svelte';
  import type { Arrow } from './lib/arrows';
  import PlaySetup from './ui/PlaySetup.svelte';
  import Profile from './ui/Profile.svelte';
  import DuelSetup from './ui/DuelSetup.svelte';
  import DuelPanel from './ui/DuelPanel.svelte';
  import Mistakes from './ui/Mistakes.svelte';
  import Moves from './ui/Moves.svelte';
  import Review from './ui/Review.svelte';
  import Openings from './ui/Openings.svelte';
  import WinButtons from './ui/WinButtons.svelte';
  import { dragBar } from './lib/winbar';
  import { pixelsOf, pngOf, saveBytes, snapshot } from './lib/snapshot';
  import { gif, type Frame } from './lib/gif';
  import { writeKif } from '../shared/games/kif';
  import { tick } from 'svelte';
  import { t, tx } from '../shared/i18n';

  const titleBar = window.engineBridge?.bar;
  $effect(() => { s.connect(); });
  // In the app: first a look for a new version of Hess (the start screen shows it).
  appUpdate.start();
  $effect(() => s.sync());
  $effect(() => s.syncThreat());
  $effect(() => s.syncXray());
  $effect(() => s.syncHuman());
  $effect(() => s.syncMatch());
  $effect(() => s.persist());
  // While the clock runs, the time shown moves on and a fallen flag ends the game.
  $effect(() => { if (!s.clockRunning) return; const id = setInterval(() => s.tick(), 100); return () => clearInterval(id); });

  let importing = $state(false), text = $state(''), toast = $state(''), bar = $state(48), setup = $state(false), profile = $state(false), duel = $state(false);

  const on = $derived(s.engines.filter(e => s.active.includes(e.id) && e.available));
  const lead = $derived(s.primary ? s.views[s.primary]?.snap : undefined);
  const white = $derived(s.rules.turn(s.node.fen) === 'white');
  const bestMove = $derived(lead?.lines[0]?.pv[0]);
  const check = $derived(bestMove ? s.verdicts[bestMove] : undefined);
  const failed = $derived(!!check && !!lead?.lines[0] && refuted(lead.lines[0].score, check.score, white));
  // Double check: wait until the first choice settles for a moment, then test it once.
  $effect(() => {
    const m = bestMove;
    if (!m || !s.hasAux || s.ended || check || s.match || s.practice || s.duel) return;
    const t = setTimeout(() => s.verify(m), 600);
    return () => clearTimeout(t);
  });
  const tb = $derived(s.game === 'chess' ? tbVerdict(s.node.fen, lead, s.tb, s.def.sides) : null);
  const notes = $derived([...(tb ? [tb] : []), ...insights(s.rules, s.node.fen, lead, on.filter(e => e.id !== s.primary).flatMap(e => {
    const snap = s.views[e.id]?.snap; return snap ? [{ name: e.name, snap, human: e.human }] : [];
  }), check, !!tb)]);

  const threatGain = $derived.by(() => {
    const t = s.threat?.threat;
    return t ? winPctFor(t.after, !white) - winPctFor(t.before, !white) : 0;
  });

  const arrows = $derived.by(() => {
    const hinted = s.hintShown?.arrow;
    if (s.match) return hinted ? [{ uci: hinted, color: 3, width: .2 }] : [];
    if (s.duel) return [];
    if (s.preview || !s.running) return [];
    const p = on.find(e => e.id === s.primary);
    const out = engineArrows(p && { slot: p.slot, snap: lead }, on.filter(e => e !== p).map(e => ({ slot: e.slot, move: s.views[e.id]?.snap?.lines[0]?.pv[0] })), white);
    if (s.threat?.threat && threatGain >= 8) out.push({ uci: s.threat.threat.pv[0], color: 'threat', width: .17 });
    return out;
  });

  /** In an exercise the board shows its position; once answered, the move tried, with the reply that punishes it or the solution. */
  const drill = $derived.by((): { fen: string; last: string; arrows: Arrow[] } | null => {
    const e = s.exercise, step = s.practice?.step;
    if (!e || !step) return null;
    if (step.k === 'shown') return { fen: e.fen, last: '', arrows: [{ uci: e.best, color: 3, width: .2 }] };
    const moved = step.k === 'try' ? null : s.rules.play(e.fen, step.move);
    if (!moved || step.k === 'try') return { fen: e.fen, last: '', arrows: [] };
    const reply = step.k === 'wrong' ? step.reply[0] : undefined;
    return { fen: moved.fen, last: moved.uci, arrows: reply ? [{ uci: reply, color: 'threat', width: .17 }] : [] };
  });

  const game = $derived(judgeGame(s.review, s.reviewLine, s.tree.root.ply));
  const judged = $derived(game.moves);
  const glyphs = $derived(new Map<number, Glyph>(judged.flatMap(j => j.glyph ? [[j.id, j.glyph] as const] : [])));

  const end = $derived(s.rules.ending(s.node.fen));
  const ended = $derived.by((): Score | undefined => end ? end.winner ? { mate: end.winner === 'white' ? 1 : -1 } : { cp: 0 } : undefined);
  const ending = $derived(end ? `${tx(end.why)}: ${end.winner ? t('SIDE_WINS', { side: tx(s.def.sides[end.winner]) }) : t('RESULT_DRAW')}.` : '');

  function load(input: string) { if (s.load(input)) { importing = false; text = ''; } }
  // Fischer Random: «New» gives a random one; here one is picked by number (empty = random).
  let fr = $state(false), frNo = $state<number | null>(null);
  const frOk = $derived(frNo === null || (Number.isInteger(frNo) && frNo >= 0 && frNo <= 959));
  const frNow = $derived(s.game === 'chess' ? chess960Number(s.tree.root.fen) : null);
  function start960() {
    if (!frOk) return;
    s.reset(frNo === null ? undefined : chess960Start(frNo)); fr = false; frNo = null;
  }
  async function copy(body: string, what: string) {
    try { await navigator.clipboard.writeText(body); toast = t('WHAT_COPIED', { what }); } catch { toast = t('COPY_FAILED'); }
    setTimeout(() => (toast = ''), 1800);
  }
  // Pictures: the position as PNG, the game as an animated GIF (the board plays it through while recording).
  let recording = $state('');
  /** Shogi games also as KIF (the usual start only). */
  const kif = $derived(s.game === 'shogi' ? writeKif(s.tree.headers, s.tree.root.fen, mainline(s.tree.root).slice(1).map(n => n.uci)) : null);
  /** the traditional set of an old or Asian chess game, which a button swaps for Western pieces */
  const look = $derived(isFairy(s.tree.game) ? fairyDef(s.tree.game).look : undefined);
  /** which piece sets can be chosen here: xiangqi's, chess's (every game drawn with chess pieces), or none */
  /** Janggi: passing the turn is a move, made with a button (the king «moves» onto its own square). */
  const passUci = $derived(!drill && !s.preview && !s.duel && (!s.match || s.myTurn) ? s.rules.pass?.(s.node.fen) ?? null : null);
  const setMenu = $derived(s.tree.game === 'xiangqi' ? 'xiangqi' : ['shogi', 'draughts'].includes(s.tree.game) || (look && !s.western) || (isFairy(s.tree.game) && fairyDef(s.tree.game).board) ? null : 'chess');
  const sets = $derived<readonly { id: string; name: string; credit: string }[]>(setMenu === 'xiangqi' ? XIANGQI_SETS : CHESS_SETS);
  const setNow = $derived(setMenu === 'xiangqi' ? s.pieces.xiangqi : s.pieces.chess);
  $effect(() => {
    usePieceCss(s.pieces.chess, s.pieces.xiangqi);
    if (isFairy(s.tree.game)) useFairyCss(s.tree.game, s.pieces.chess);
  });
  function chooseSet(id: string) {
    if (setMenu === 'xiangqi') { const x = XIANGQI_SETS.find(o => o.id === id); if (x) s.setPieces({ xiangqi: x.id }); }
    else { const c = CHESS_SETS.find(o => o.id === id); if (c) s.setPieces({ chess: c.id }); }
  }
  const boardEl = () => document.querySelector<HTMLElement>('.boardrow .wrap');
  const fileName = (ext: string) => `${(s.tree.headers.get('White') && s.tree.headers.get('White') !== '?' ? `${s.tree.headers.get('White')} - ${s.tree.headers.get('Black')}` : 'Hess').replace(/[^A-Za-z0-9 ._-]/g, '').trim() || 'Hess'} ${new Date().toISOString().slice(0, 10)}.${ext}`;
  async function saved(name: string, bytes: Uint8Array, type: string) {
    try { const at = await saveBytes(name, bytes, type); if (at !== null) toast = at ? t('SAVED_AT', { path: at }) : t('WHAT_SAVED', { what: name }); }
    catch (e) { toast = t('SAVE_FAILED', { error: String(e) }); }
    setTimeout(() => (toast = ''), 4000);
  }
  async function exportImage() {
    const el = boardEl();
    if (el) await saved(fileName('png'), await pngOf(await snapshot(el, s.def.size, 2)), 'image/png');
  }
  /** At most this many positions: a GIF of a long game would be huge. */
  const GIF_MAX = 300;
  async function exportGif() {
    const el = boardEl(), back = s.node, running = s.running;
    if (!el || recording) return;
    const line = mainline(s.tree.root).slice(0, GIF_MAX), frames: Frame[] = [];
    s.running = false;
    let size = { w: 0, h: 0 };
    try {
      for (const [i, n] of line.entries()) {
        recording = `${i + 1}/${line.length}`;
        s.go(n); await tick(); await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        const c = await snapshot(el, s.def.size, 1);
        size = { w: c.width, h: c.height };
        frames.push({ rgba: pixelsOf(c), delay: i === 0 ? 150 : i === line.length - 1 ? 400 : 100 });
      }
    } finally { s.go(back); s.running = running; recording = ''; }
    await saved(fileName('gif'), gif(size.w, size.h, frames), 'image/gif');
  }
  async function drop(e: DragEvent) {
    const f = e.dataTransfer?.files[0];
    if (!f || s.match || s.practice || s.duel || !s.game) return;
    e.preventDefault();
    load(await f.text());
  }
  const typing = (e: Event) => e.target instanceof HTMLElement && !!e.target.closest('textarea, select, input');
  // During a game against the computer, pasting a FEN or PGN would throw the game away.
  function paste(e: ClipboardEvent) { if (s.game && !s.managing && !setup && !s.match && !s.practice && !s.duel && !typing(e)) load(e.clipboardData?.getData('text') ?? ''); }
  // A whole archive of games makes no sense in the text box: it is loaded at once.
  function pasteBig(e: ClipboardEvent) {
    const big = e.clipboardData?.getData('text') ?? '';
    if (big.length > 20_000) { e.preventDefault(); load(big); }
  }
  const TABS: [Tab, string, string][] = [
    ['human', t('WHO_FINDS_IT'), t('WHICH_MOVES_PERSON_WOULD_PLAY')],
    ['compare', t('COMPARE'), t('WHICH_MOVE_EACH_ENGINE_WANTS')],
    ['time', t('OVER_TIME'), t('HOW_EACH_ENGINE_CHANGES_ITS')],
    ['game', t('GAME'), t('REVIEW_OF_WHOLE_GAME_CHART')],
    ['book', t('OPENINGS'), t('OPENING_NAME_AND_THEORY_MOVES')],
  ];
  const bookPath = $derived(s.hasBook ? pathTo(s.node) : []);
  const book = $derived(s.hasBook ? openingOfLine(bookPath.map(n => n.fen)) : null);
  /** the first move out of the book, if the line left it */
  const leftAt = $derived(book && book.left >= 0 ? bookPath[book.left] : undefined);
  function key(e: KeyboardEvent) {
    if (!s.game || s.managing || setup || duel || typing(e) || e.ctrlKey || e.metaKey || e.altKey) return;
    // No help during a game: only moving through the moves and flipping the board remain.
    if ((s.match || s.duel) && !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'f'].includes(e.key)) return;
    // In an exercise, no help either: only flipping the board.
    if (s.practice && e.key !== 'f') return;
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

{#if s.startup.length || appUpdate.shown}<Startup />{:else if !s.game}<GamePicker />{:else}
<Manager />
<PlaySetup bind:open={setup} onduel={() => (duel = true)} />
<Profile bind:open={profile} />
<DuelSetup bind:open={duel} />
<main style:--bar="{bar}px" style:--ratio={s.def.size.files / (s.def.size.ranks + (s.def.hands ? 2 : 0))} style:--step="{s.def.size.files}px" class="cs-{s.pieces.chess} xs-{s.pieces.xiangqi}" class:titled={titleBar} class:mac={titleBar?.native} class:west={s.western}>
  <section class="panel setup" aria-label={t('ENGINES')} bind:offsetHeight={bar} use:dragBar={titleBar}>
    {#if s.practice}
    <div class="chips"><b class="playing">{t('EXERCISES')}</b></div>
    <div class="opts"><button class="quiet" onclick={() => s.leavePractice()}>{t('BACK_TO_ANALYSIS')}</button></div>
    {:else if s.duel}
    <div class="chips"><b class="playing">{t('ENGINE_MATCH')}</b></div>
    <div class="opts"><button class="quiet" onclick={() => s.leaveDuel()}>{t('BACK_TO_ANALYSIS')}</button></div>
    {:else if s.match}
    <div class="chips"><b class="playing">{t('GAME_AGAINST_WHO', { who: s.match.label })}</b></div>
    <div class="opts"><button class="quiet" onclick={() => s.leaveMatch()} title={t('GAME_STAYS_ON_BOARD_READY')}>{t('BACK_TO_ANALYSIS')}</button></div>
    {:else}
    <div class="chips">
      {#each s.engines as e (e.id)}
        <button aria-pressed={s.active.includes(e.id)} disabled={!e.available} onclick={() => s.toggle(e.id)} title={e.available ? '' : t('FILE_NOT_FOUND_OPEN_MANAGE')}>
          <i class="dot" style:background="var(--e{e.slot})"></i>{e.name}</button>
      {/each}
      <button class="quiet gear" onclick={() => s.leave()} aria-label={t('CHANGE_GAME')} title="{t('CHANGE_GAME')}: {tx(s.def.name)}{s.vdef && s.vdef !== s.def.variants?.[0] ? ` (${tx(s.vdef.name)})` : ''}">
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="4" width="6.5" height="6.5" rx="1"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1"/></svg>
      </button>
      <button class="quiet gear" onclick={() => s.openManager()} aria-label={t('MANAGE_ENGINES')} title={t('MANAGE_ENGINES_INSTALL_UPDATE_SETTINGS')}>
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>
      </button>
    </div>
    <div class="opts">
      {#if s.myExercises.length}<button class:primary={s.dueToday > 0} onclick={() => s.startPractice()} title={t('EXERCISES_TITLE')}>{s.dueToday ? t('EXERCISES_N', { n: s.dueToday }) : t('EXERCISES')}</button>{/if}
      <button onclick={() => (setup = true)} title={t('GAME_AGAINST_ENGINE_OR_AGAINST')}>{t('PLAY')}</button>
      {#if s.played.some(g => g.game === s.game)}<button onclick={() => (profile = true)} title={t('PROFILE_TITLE')}>{t('PROFILE')}</button>{/if}
      <label>{t('LINES')} <select bind:value={s.multipv}>{#each [1, 2, 3, 4, 5, 8] as n (n)}<option value={n}>{n}</option>{/each}</select></label>
      <label>{t('TIME')} <select bind:value={s.movetime}>
        <option value={5000}>5 s</option><option value={30000}>30 s</option><option value={120000}>2 min</option><option value={null}>{t('NO_LIMIT')}</option></select></label>
      <button class:primary={!s.running} onclick={() => (s.running = !s.running)} title="A">{s.running ? t('PAUSE') : t('ANALYSE')}</button>
    </div>
    {/if}
    <WinButtons />
  </section>
  <div class="left">
    <div class="boardrow">
      {#if s.match || s.practice || s.duel}<div></div>{:else}<EvalBar score={ended ?? (failed ? check?.score : lead?.lines[0]?.score)} orientation={s.orientation} />{/if}
      <!-- One board for everything: in an exercise it shows the exercise (a second board would be built and drawn again). -->
      <Board rules={s.rules} fen={drill?.fen ?? s.preview?.fen ?? s.node.fen} last={drill?.last ?? s.preview?.uci ?? s.node.uci} orientation={s.orientation} arrows={drill?.arrows ?? arrows}
        xray={drill || s.preview || s.match || !s.xrayOn || !s.xray?.values ? null : s.xray} frozen={!drill && !!s.preview}
        locked={drill ? s.practice?.step.k !== 'try' : !!s.duel || (!!s.match && !s.myTurn)}
        mark={drill ? undefined : s.hintShown?.mark} still={!!recording}
        premove={s.match && s.thinking && s.node.id === s.lastNode.id ? s.match.side : undefined} premoveReset={s.premoveReset} onmove={u => (drill ? s.tryMove(u) : s.play(u))} />
    </div>
    <div class="controls">
      {#if !s.practice}
      <button onclick={() => s.first()} aria-label={t('GO_TO_START')}>⏮</button>
      <button onclick={() => s.go(s.node.parent)} aria-label={t('BACK')}>◀</button>
      <button onclick={() => s.go(s.node.children[0])} aria-label={t('FORWARD')}>▶</button>
      <button onclick={() => s.last()} aria-label={t('END')}>⏭</button>
      {/if}
      <button onclick={() => (s.orientation = s.orientation === 'white' ? 'black' : 'white')} title="F">{t('FLIP')}</button>
      {#if look}<button aria-pressed={s.western} onclick={() => (s.western = !s.western)} title={t('WESTERN_PIECES_TITLE')}>{t('WESTERN_PIECES')}</button>{/if}
      {#if setMenu}<select class="sets" aria-label={t('PIECE_SET')} title={sets.find(o => o.id === setNow)?.credit ?? ''} value={setNow} onchange={e => chooseSet(e.currentTarget.value)}>
        {#each sets as o (o.id)}<option value={o.id} title={o.credit}>{o.id === 'cburnett' ? t('CLASSIC_PIECES') : o.name}</option>{/each}
      </select>{/if}
      {#if passUci}{@const p = passUci}<button onclick={() => s.play(p)} title={t('PASS_TITLE')}>{t('PASS')}</button>{/if}
      <span class="sp"></span>
      {#if !s.match && !s.practice && !s.duel}
      <button aria-pressed={s.threatOn} disabled={!s.hasAux} onclick={() => (s.threatOn = !s.threatOn)} title={t('WHAT_OPPONENT_WOULD_DO_IF')}>{t('THREAT')}</button>
      {#if s.def.worth}<button aria-pressed={s.xrayOn} disabled={!s.hasAux && !s.xrayOn} onclick={() => (s.xrayOn = !s.xrayOn)} title={s.hasAux ? t('HOW_MUCH_EACH_PIECE_IS') : t('NEEDS_STOCKFISH')}>{t('PIECE_VALUES')}</button>{/if}
      {/if}
    </div>
    {#if s.threatOn && s.threat && !s.match && !s.practice && !s.duel}
      <p class="hint">
        {#if s.threat.threat}
          {#if threatGain >= 8}<b class="badt">{t('THREAT')} {nameOf(s.rules, s.rules.passTurn(s.node.fen), s.threat.threat.pv[0])}</b>: {t('IT_WOULD_GAIN_N_POINTS', { n: threatGain.toFixed(0) })}
          {:else}{t('NO_SERIOUS_THREAT')}{/if}
        {:else}{tx(s.threat.reason ?? '')}{/if}
      </p>
    {/if}
    {#if s.xrayOn && s.xray && !s.match && !s.practice && !s.duel && s.def.worth}
      <p class="hint" title={t('VALUE_IN_PAWNS_FOUND_BY')}>{s.xray.values ? `${t('HOVER_OVER_PIECE_TO_SEE')} ${s.xray.compared ? t('IT_IS_BETTER_THERE_THAN') : t('THIS_VERSION_OF_STOCKFISH_CANNOT')}` : tx(s.xray.reason ?? '')}</p>
    {/if}
  </div>

  <div class="mid" class:wide={!!s.practice}>
    {#if !s.connected}<p class="panel msg">{t('CONNECTING_TO_SERVER')}</p>{/if}
    {#if s.error}<p class="panel msg badt" role="alert">{s.error} <button class="bare" onclick={() => (s.error = '')}>{t('CLOSE')}</button></p>{/if}

    {#if s.practice}<PracticePanel />{:else if s.duel}<DuelPanel oncopy={pgn => copy(pgn, 'PGN')} />{:else if s.match}<MatchPanel onnew={() => (setup = true)} />{:else}
    <section class="panel analysis">
    <div class="verdict" aria-live="off">
      {#if ending}<p class="lead">{ending}</p>
      {:else if !on.length}<p>{s.engines.length ? t('CHOOSE_AT_LEAST_ONE_ENGINE') : s.game === 'chess' ? t('NO_ENGINE_INSTALLED_DOWNLOAD_ONE') : t('NO_ENGINE_INSTALLED_FOR_GAME', { game: tx(s.def.name) })}</p>
      {:else if !s.running}<p>{t('ANALYSIS_PAUSED')}</p>
      {:else if lead?.lines[0]}
        <p class="lead" class:struck={failed}><span class="num">{showScore(lead.lines[0].score, !!on.find(e => e.id === s.primary)?.human)}</span> {s.moveText(s.node.fen, lead.lines[0].pv[0], sanOf(s.rules, s.node.fen, lead.lines[0].pv[0]), s.node.uci)}{#if s.hasBook && isTheory(s.node.fen, lead.lines[0].pv[0])}<Book />{/if}</p>
        {#each notes as n (n.text)}<p class={n.tone}>{n.text}</p>{/each}
      {:else}<p class="muted">{t('THINKING')}</p>{/if}
    </div>

    {#if !s.ended && s.running}
      {#each on as e (e.id)}<Engine info={e} view={s.views[e.id]} />{/each}
    {/if}
    </section>
    {/if}
  </div>

  {#if !s.practice}
  <div class="right">
    <section class="panel game">
      <header>
        {#if !s.match && !s.duel}<button class="quiet" onclick={() => (importing = !importing)} aria-expanded={importing}>{t('IMPORT')}</button>{/if}
        <!-- Draughts games are written in PDN: looks like PGN, different name. -->
        <button class="quiet" onclick={() => copy(exportTree(s.tree, s.clock ? clkComments(s.clock, mainline(s.tree.root).slice(1).map(n => n.uci)) : []), s.game === 'draughts' ? 'PDN' : 'PGN')}>{t('COPY_WHAT', { what: s.game === 'draughts' ? 'PDN' : 'PGN' })}</button>
        <button class="quiet" onclick={() => copy(s.rules.shareFen?.(s.node.fen) ?? s.node.fen, s.rules.shareFen ? 'SFEN' : 'FEN')}>{t('COPY_WHAT', { what: s.rules.shareFen ? 'SFEN' : 'FEN' })}</button>
        {#if kif}<button class="quiet" onclick={() => kif && copy(kif, 'KIF')}>{t('COPY_WHAT', { what: 'KIF' })}</button>{/if}
        {#if s.game === 'shogi'}<button class="quiet" aria-pressed={s.japanese} onclick={() => (s.japanese = !s.japanese)} title={t('JAPANESE_NOTATION_TITLE')}>日本式</button>{/if}
        <button class="quiet" onclick={exportImage} disabled={!!recording} title={t('SAVE_IMAGE_TITLE')}>{t('IMAGE')}</button>
        {#if mainline(s.tree.root).length > 1}<button class="quiet" onclick={exportGif} disabled={!!recording} title={t('SAVE_GIF_TITLE')}>{recording || 'GIF'}</button>{/if}
        {#if !s.match && !s.duel}<button class="quiet" onclick={() => s.reset()}>{t('NEW')}</button>{/if}
        {#if toast}<span class="muted small" role="status">{toast}</span>{/if}
      </header>
      {#if importing && !s.match && !s.duel}
        <div class="import">
          <textarea bind:value={text} onpaste={pasteBig} rows="5" placeholder={t('PASTE_FEN_OR_PGN_OR')}></textarea>
          <button class="primary" disabled={!text.trim()} onclick={() => load(text)}>{t('LOAD')}</button>
        </div>
      {/if}
      {#if fr && !s.match && !s.duel && s.variant === '960'}
        <div class="import fr">
          <label>{t('FISCHER_RANDOM_POSITION_NO')} <input type="number" min="0" max="959" step="1" bind:value={frNo} placeholder={t('RANDOM_SIDE')} aria-label={t('POSITION_NUMBER_0_959')} onkeydown={e => e.key === 'Enter' && start960()}></label>
          <button class="primary" disabled={!frOk} onclick={start960}>{t('BEGIN')}</button>
          <p class="muted small">{t('EMPTY_RANDOM_ONE_TO_CASTLE')}</p>
        </div>
      {/if}
      {#if s.game === '3check' || s.game === '5check'}
        {@const c = checksLeft(s.node.fen)}
        {#if c}<p class="names">{t('CHECKS_NEEDED_TO_WIN_WHITE', { w: c.white, b: c.black })}</p>{/if}
      {/if}
      {#if frNow !== null && frNow !== 518}
        <p class="names">{t('FISCHER_RANDOM_NO_N', { n: frNow })}
          {#if s.variant === '960' && !s.match}<button class="bare link" onclick={() => (fr = !fr)} aria-expanded={fr}>{t('CHOOSE_NUMBER')}</button>{/if}</p>
      {/if}
      {#if s.games.length}
        <select class="games" aria-label={t('GAME')} onchange={e => s.games[Number(e.currentTarget.value)]?.load()}>
          {#each s.games as g, i (i)}<option value={i}>{g.label}</option>{/each}</select>
      {:else if s.tree.headers.get('White') && s.tree.headers.get('White') !== '?'}
        <p class="names">{s.tree.headers.get('White')} – {s.tree.headers.get('Black')} {s.tree.headers.get('Result') ?? ''}</p>
      {/if}
      {#if book?.opening}<p class="names opening" title={t('ECO_CODE_AND_OPENING_NAME')}><span class="muted">{book.opening.eco}</span> {book.opening.name}{#if leftAt}<span class="muted">{' · '}{t('OUT_OF_THEORY_FROM')} {moveNo(leftAt.ply, true)}{s.rules.show(leftAt.san)}</span>{/if}</p>{/if}
      <Moves {glyphs} />
    </section>
    {#if !s.match && !s.duel}
    <section class="panel extra">
      <nav class="tabs" aria-label={t('DETAILS')}>
        {#each TABS.filter(([id]) => (id !== 'human' || s.def.maia) && (id !== 'book' || s.hasBook)) as [id, name, title] (id)}<button aria-pressed={s.shown === id} onclick={() => (s.tab = id)} {title}>{name}</button>{/each}
      </nav>
      <div class="body">
        {#if s.shown === 'book'}<Openings />
        {:else if s.shown === 'game'}
          {#if s.tree.root.children.length}<Review {judged} values={game.values} /><Mistakes {judged} />
          {:else}<p class="muted">{t('PLAY_FEW_MOVES_OR_IMPORT')}</p>{/if}
        {:else if s.ended}<p class="muted">{t('GAME_IS_OVER_THERE_IS')}</p>
        {:else if s.shown === 'human'}
          {#if s.levels.length}<Humans {lead} />
          {:else}<p class="muted">{t('SHOWS_WHICH_MOVES_PERSON_WOULD')}</p><button onclick={() => s.openManager('lc0')}>{t('INSTALL_MAIA_NETS')}</button>{/if}
        {:else if !s.running}<p class="muted">{t('ANALYSIS_PAUSED')}</p>
        {:else if s.shown === 'compare'}
          {#if on.length > 1}<Consensus engines={on} />{:else}<p class="muted">{t('TURN_ON_SECOND_ENGINE_AT')}</p>{/if}
        {:else if on.length}<Evolution engines={on} />
        {:else}<p class="muted">{t('NO_ENGINE_ON')}</p>{/if}
      </div>
    </section>
    {/if}
  </div>
  {/if}
</main>
{/if}

<style>
  /* Three blocks of equal height: board, analysis, game. The content scrolls, never the page, and nothing moves while the engines think. */
  main {
    display: grid; grid-template-columns: max(340px, calc(round(down, min((100vh - 124px - var(--bar)) * var(--ratio), 46vw - 32px, 100vw - 728px), var(--step)) + 32px)) minmax(0, 1fr) minmax(0, 1fr); grid-template-rows: auto minmax(0, 1fr);
    gap: 12px 16px; padding: 12px; height: 100vh;
  }
  /* The board width is a multiple of the number of files, as chessground draws it: so the edges line up. */
  /* With many engines the bar wraps, and the board adapts to its height. */
  .setup { grid-column: 1 / -1; display: flex; flex-wrap: wrap; gap: 6px 18px; align-items: center; padding: 6px 8px; }
  .chips, .opts { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; } .opts { margin-left: auto; gap: 10px; } .opts label { color: var(--ink2); } .opts select { color: var(--ink); margin-left: 2px; }
  .chips > button { padding-inline: 7px; } .gear { display: inline-grid; place-items: center; padding-inline: 0; width: 32px; } .gear + .gear { margin-left: -4px; }
  .playing { font-weight: 600; padding: 0 4px; line-height: 32px; }
  .dot { display: inline-block; width: 9px; height: 9px; border-radius: 50%; margin-right: 5px; } .chips [aria-pressed=false] .dot { opacity: .45; }
  .left { min-width: 0; overflow: hidden auto; }
  .boardrow { display: grid; grid-template-columns: 24px 1fr; gap: 8px; }
  /* On a narrow window the buttons go on two rows rather than out of the column; the piece menu shrinks first. */
  .controls { display: flex; flex-wrap: wrap; gap: 4px; margin: 8px 0 0 32px; } .sp { flex: 1; }
  .controls .sets { min-width: 0; flex: 0 1 auto; }
  .hint { margin: 6px 0 0 32px; font-size: 12px; line-height: 1.4; color: var(--ink2); }
  .mid, .right { display: flex; flex-direction: column; gap: 12px; min-height: 0; min-width: 0; }
  /* In the exercises the right column (the game) is not needed: the panel takes both. */
  .mid.wide { grid-column: 2 / -1; }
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
  /* The bar is also the title bar: flush with the edges and always visible. */
  .titled .setup { position: sticky; top: 0; z-index: 30; margin: -12px -12px 0; padding: 0 0 0 10px; border-width: 0 0 1px; border-radius: 0; flex-wrap: nowrap; align-items: flex-start; user-select: none; cursor: default; }
  .titled .chips { flex: 1; min-width: 0; padding: 7px 0; } .titled .opts { flex-wrap: nowrap; padding: 7px 0; white-space: nowrap; }
  .titled { grid-template-columns: max(340px, calc(round(down, min((100vh - 112px - var(--bar)) * var(--ratio), 46vw - 32px, 100vw - 728px), var(--step)) + 32px)) minmax(0, 1fr) minmax(0, 1fr); }
  .mac .setup { padding: 0 10px 0 84px; }
  /* Narrow window: everything in one column next to the board, which stays in view. */
  @media (max-width: 1080px) {
    main, .titled { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); grid-template-rows: none; height: auto; align-items: start; }
    .left { grid-row: 2 / span 2; position: sticky; top: 12px; } .mid, .right { grid-column: 2; } .game { max-height: 320px; } .extra { flex: none; min-height: 240px; }
    .titled .left { top: calc(var(--bar) + 12px); }
  }
  @media (max-width: 900px) { .titled .setup { flex-wrap: wrap; row-gap: 0; } .titled .chips { order: 3; flex: 1 1 100%; padding-top: 0; } .titled .opts { margin-left: 0; flex: 1; } }
  @media (max-width: 760px) { main, .titled { grid-template-columns: minmax(0, 1fr); } .left { grid-row: auto; position: static; } .mid, .right { grid-column: 1; } }
</style>
