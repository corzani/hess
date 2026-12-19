import { makePgn, Node as PgnNode, ChildNode, type PgnNodeData } from 'chessops/pgn';
import type { Board } from 'ffish-es6';
import { ff, withBoard } from './ffish.ts';
import { parseRawPgn } from './pgn.ts';
import type { Ending, GameId, GameRecord, RecordNode, Rules, Side } from './types.ts';

/**
 * Le altre varianti di Fairy-Stockfish, con le regole di ffish: un solo modulo per tutte, i dati di ognuna in FAIRY.
 * Posizioni e mosse come le scrive Fairy-Stockfish ("e1g1h" = arrocco mettendo il falco in e1, "N@e4" = pezzo
 * rimesso dalla mano), così il motore e le regole parlano la stessa lingua.
 */

/**
 * Come si disegna un pezzo. Le lettere sono i pezzi degli scacchi (k q r b n p); "b+n" = il primo pezzo
 * col secondo piccolo accanto (l'arcivescovo muove da alfiere e da cavallo); "@X" = un gettone con la lettera X.
 */
export type Art = string;
/** Lettera della FEN → nome in italiano e disegno. */
export type Pieces = Record<string, [name: string, art: Art]>;
const CHESS: Pieces = { k: ['Re', 'k'], q: ['Donna', 'q'], r: ['Torre', 'r'], b: ['Alfiere', 'b'], n: ['Cavallo', 'n'], p: ['Pedone', 'p'] };
const ARCH: [string, Art] = ['Arcivescovo', 'b+n'], CHANC: [string, Art] = ['Cancelliere', 'r+n'];

export interface FairyDef {
  id: string;
  /** nome della variante per ffish e per Fairy-Stockfish (UCI_Variant) */
  variant: string;
  name: string;
  blurb: string;
  /** immagine della scheda */
  icon: string;
  /** il gioco che la elenca fra le sue varianti */
  family: 'chess' | 'capablanca';
  /** posizione iniziale, come la scrive Fairy-Stockfish (controllata nelle prove) */
  start: string;
  pieces: Pieces;
  /** pezzi che possono stare in mano, nell'ordine in cui si mostrano */
  hand?: string[];
  /** perché finisce la partita quando si raggiunge lo scopo della variante (estinzione, scacchi contati…) */
  why?: string;
  /** perché finisce quando chi deve muovere non può (dove lo stallo non è patta) */
  stuck?: string;
}

const P = (over: Pieces = {}, drop: string[] = []): Pieces => {
  const out = { ...CHESS, ...over };
  for (const k of drop) delete out[k];
  return out;
};
const HAND_CHESS = ['p', 'n', 'b', 'r', 'q'];

export const FAIRY = [
  // Scacchi 8×8 con regole diverse.
  { id: '5check', variant: '5check', name: 'Cinque scacchi', blurb: 'Vince anche chi dà scacco cinque volte.', icon: '+5', family: 'chess', start: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 5+5 0 1', pieces: CHESS, why: 'Quinto scacco' },
  { id: 'nocastle', variant: 'nocastle', name: 'Senza arrocco', blurb: 'Le regole di sempre, ma l’arrocco non c’è.', icon: '♜', family: 'chess', start: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w - - 0 1', pieces: CHESS },
  { id: 'armageddon', variant: 'armageddon', name: 'Armageddon', blurb: 'La patta vale come vittoria del Nero.', icon: '⚖', family: 'chess', start: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', pieces: CHESS, why: 'Patta: vince il Nero', stuck: 'Stallo: è patta, quindi vince il Nero' },
  { id: 'losers', variant: 'losers', name: 'Perdenti', blurb: 'Mangiare è obbligatorio: vince chi resta col solo re, o subisce matto o stallo.', icon: '♔', family: 'chess', start: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', pieces: CHESS, why: 'Rimasto col solo re', stuck: 'Nessuna mossa possibile: vince chi deve muovere' },
  { id: 'giveaway', variant: 'giveaway', name: 'Giveaway', blurb: 'Come gli antiscacchi, ma si può arroccare: vince chi resta senza pezzi o senza mosse.', icon: '⇄', family: 'chess', start: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', pieces: CHESS, why: 'Ha dato via tutti i pezzi', stuck: 'Nessuna mossa possibile: vince chi deve muovere' },
  { id: 'suicide', variant: 'suicide', name: 'Suicidio', blurb: 'Come gli antiscacchi, ma se nessuno può più muovere vince chi ha meno pezzi.', icon: '⇵', family: 'chess', start: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w - - 0 1', pieces: CHESS, why: 'Ha dato via tutti i pezzi', stuck: 'Nessuna mossa possibile: vince chi ha meno pezzi' },
  { id: 'codrus', variant: 'codrus', name: 'Codrus', blurb: 'Mangiare è obbligatorio: vince chi si fa prendere il re.', icon: '♕', family: 'chess', start: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', pieces: CHESS, why: 'Ha perso il re', stuck: 'Nessuna mossa possibile: vince chi deve muovere' },
  { id: 'extinction', variant: 'extinction', name: 'Estinzione', blurb: 'Il re si può prendere: vince chi elimina tutti i pezzi di un tipo (re, donne, torri, alfieri, cavalli o pedoni).', icon: '☠', family: 'chess', start: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', pieces: CHESS, why: 'Estinto un tipo di pezzo' },
  { id: 'kinglet', variant: 'kinglet', name: 'Reuccio', blurb: 'Il re si può prendere e i pedoni promuovono solo a re: vince chi mangia tutti i pedoni avversari.', icon: '♙', family: 'chess', start: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', pieces: CHESS, why: 'Mangiati tutti i pedoni' },
  { id: 'threekings', variant: 'threekings', name: 'Tre re', blurb: 'Tre re a testa, che si possono prendere: vince chi ne prende uno per primo.', icon: '♚', family: 'chess', start: 'knbqkbnk/pppppppp/8/8/8/8/PPPPPPPP/KNBQKBNK w - - 0 1', pieces: CHESS, why: 'Preso un re' },
  { id: 'nocheckatomic', variant: 'nocheckatomic', name: 'Atomica senza scacco', blurb: 'Come l’atomica, ma il re non è sotto scacco: vince chi lo fa saltare.', icon: '✺', family: 'chess', start: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', pieces: CHESS, why: 'Re saltato in aria' },
  { id: 'coregal', variant: 'coregal', name: 'Coregale', blurb: 'La donna conta come un secondo re: si vince dando matto all’uno o all’altra.', icon: '♛', family: 'chess', start: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', pieces: CHESS, why: 'Donna presa' },
  { id: 'newzealand', variant: 'newzealand', name: 'Nuova Zelanda', blurb: 'Torri e cavalli si muovono come sempre, ma la torre mangia da cavallo e il cavallo da torre.', icon: '🥝', family: 'chess', start: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', pieces: CHESS },
  { id: 'hoppelpoppel', variant: 'hoppelpoppel', name: 'Hoppel-Poppel', blurb: 'Alfieri e cavalli si muovono come sempre, ma l’alfiere mangia da cavallo e il cavallo da alfiere.', icon: '🐇', family: 'chess', start: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', pieces: CHESS },
  { id: 'nightrider', variant: 'nightrider', name: 'Cavaliere', blurb: 'Il cavallo può ripetere il salto più volte nella stessa direzione.', icon: '♘', family: 'chess', start: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', pieces: P({ n: ['Cavaliere', 'n+n'] }) },
  { id: 'grasshopper', variant: 'grasshopper', name: 'Cavalletta', blurb: 'Otto cavallette a testa: saltano un pezzo lungo righe, colonne o diagonali e si fermano subito dopo.', icon: '🦗', family: 'chess', start: 'rnbqkbnr/gggggggg/pppppppp/8/8/PPPPPPPP/GGGGGGGG/RNBQKBNR w KQkq - 0 1', pieces: P({ g: ['Cavalletta', '@G'] }) },
  { id: 'almost', variant: 'almost', name: 'Quasi scacchi', blurb: 'Il cancelliere (torre più cavallo) al posto della donna.', icon: '♜', family: 'chess', start: 'rnbckbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBCKBNR w KQkq - 0 1', pieces: P({ c: CHANC }, ['q']) },
  { id: 'amazon', variant: 'amazon', name: 'Amazzone', blurb: 'La donna muove anche da cavallo.', icon: '♛', family: 'chess', start: 'rnbakbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBAKBNR w KQkq - 0 1', pieces: P({ a: ['Amazzone', 'q+n'] }, ['q']) },
  { id: 'chigorin', variant: 'chigorin', name: 'Čigorin', blurb: 'Il Bianco ha quattro cavalli e il cancelliere, il Nero quattro alfieri e la donna.', icon: '♞', family: 'chess', start: 'rbbqkbbr/pppppppp/8/8/8/8/PPPPPPPP/RNNCKNNR w KQkq - 0 1', pieces: P({ c: CHANC }) },
  { id: 'knightmate', variant: 'knightmate', name: 'Knightmate', blurb: 'Il re muove da cavallo; al posto dei cavalli due «uomini», che muovono come un re ma si possono prendere.', icon: '♞', family: 'chess', start: 'rmbqkbmr/pppppppp/8/8/8/8/PPPPPPPP/RMBQKBMR w KQkq - 0 1', pieces: P({ k: ['Re', 'n+k'], m: ['Uomo', 'k'] }, ['n']) },
  { id: 'seirawan', variant: 'seirawan', name: 'Seirawan', blurb: 'In mano un falco (alfiere più cavallo) e un elefante (torre più cavallo): entrano dove un pezzo lascia la prima traversa.', icon: '🦅', family: 'chess', start: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR[EHeh] w KQBCDFGkqbcdfg - 0 1', pieces: P({ h: ['Falco', 'b+n'], e: ['Elefante', 'r+n'] }), hand: ['h', 'e'] },
  { id: 'shouse', variant: 'shouse', name: 'S-House', blurb: 'Seirawan e crazyhouse insieme: anche i pezzi presi si rimettono in gioco.', icon: '🦅', family: 'chess', start: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR[EHeh] w KQBCDFGkqbcdfg - 0 1', pieces: P({ h: ['Falco', 'b+n'], e: ['Elefante', 'r+n'] }), hand: [...HAND_CHESS, 'h', 'e'] },
  { id: 'loop', variant: 'loop', name: 'Loop', blurb: 'Come il crazyhouse, ma un pezzo promosso, se preso, resta quel pezzo.', icon: '↻', family: 'chess', start: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR[] w KQkq - 0 1', pieces: CHESS, hand: HAND_CHESS },
  { id: 'chessgi', variant: 'chessgi', name: 'Chessgi', blurb: 'Come Loop, e i pedoni si possono rimettere anche in prima traversa.', icon: '↺', family: 'chess', start: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR[] w KQkq - 0 1', pieces: CHESS, hand: HAND_CHESS },
  { id: 'pocketknight', variant: 'pocketknight', name: 'Cavallo in tasca', blurb: 'Un cavallo in più in mano, da mettere sulla scacchiera quando si vuole, al posto di una mossa.', icon: '♘', family: 'chess', start: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR[Nn] w KQkq - 0 1', pieces: CHESS, hand: ['n'] },
  { id: 'placement', variant: 'placement', name: 'Piazzamento', blurb: 'Prima si mettono a turno i pezzi in prima traversa (alfieri su case di colore diverso), poi si gioca.', icon: '⬇', family: 'chess', start: '8/pppppppp/8/8/8/8/PPPPPPPP/8[KQRRBBNNkqrrbbnn] w - - 0 1', pieces: CHESS, hand: ['k', 'q', 'r', 'b', 'n'] },
  { id: 'gardner', variant: 'gardner', name: 'Minischacchi di Gardner', blurb: 'Su una scacchiera 5×5, con un pezzo di ogni tipo.', icon: '▦', family: 'chess', start: 'rnbqk/ppppp/5/PPPPP/RNBQK w - - 0 1', pieces: CHESS },
  { id: 'losalamos', variant: 'losalamos', name: 'Los Alamos', blurb: 'Su una scacchiera 6×6, senza alfieri: la prima partita giocata da un computer (1956).', icon: '⚛', family: 'chess', start: 'rnqknr/pppppp/6/6/PPPPPP/RNQKNR w - - 0 1', pieces: P({}, ['b']) },
  // Scacchi su scacchiere più grandi, con pezzi composti.
  { id: 'capablanca', variant: 'capablanca', name: 'Capablanca', blurb: '10×8, con l’arcivescovo (alfiere più cavallo) e il cancelliere (torre più cavallo).', icon: '♜', family: 'capablanca', start: 'rnabqkbcnr/pppppppppp/10/10/10/10/PPPPPPPPPP/RNABQKBCNR w KQkq - 0 1', pieces: P({ a: ARCH, c: CHANC }) },
  { id: 'capahouse', variant: 'capahouse', name: 'Capahouse', blurb: 'Capablanca e crazyhouse insieme: i pezzi presi si rimettono in gioco.', icon: '♘', family: 'capablanca', start: 'rnabqkbcnr/pppppppppp/10/10/10/10/PPPPPPPPPP/RNABQKBCNR[] w KQkq - 0 1', pieces: P({ a: ARCH, c: CHANC }), hand: [...HAND_CHESS, 'a', 'c'] },
  { id: 'gothic', variant: 'gothic', name: 'Gothic', blurb: 'Come Capablanca, con un’altra disposizione dei pezzi.', icon: '⛪', family: 'capablanca', start: 'rnbqckabnr/pppppppppp/10/10/10/10/PPPPPPPPPP/RNBQCKABNR w KQkq - 0 1', pieces: P({ a: ARCH, c: CHANC }) },
  { id: 'embassy', variant: 'embassy', name: 'Embassy', blurb: 'Come Capablanca, con un’altra disposizione dei pezzi e il re che arrocca di tre case.', icon: '🏛', family: 'capablanca', start: 'rnbqkcabnr/pppppppppp/10/10/10/10/PPPPPPPPPP/RNBQKCABNR w KQkq - 0 1', pieces: P({ a: ARCH, c: CHANC }) },
  { id: 'janus', variant: 'janus', name: 'Janus', blurb: '10×8 con due giani (alfiere più cavallo) a testa.', icon: '♝', family: 'capablanca', start: 'rjnbkqbnjr/pppppppppp/10/10/10/10/PPPPPPPPPP/RJNBKQBNJR w KQkq - 0 1', pieces: P({ j: ['Giano', 'b+n'] }) },
  { id: 'centaur', variant: 'centaur', name: 'Centauro', blurb: '10×8 con due centauri (re più cavallo) a testa.', icon: '♞', family: 'capablanca', start: 'rcnbqkbncr/pppppppppp/10/10/10/10/PPPPPPPPPP/RCNBQKBNCR w KQkq - 0 1', pieces: P({ c: ['Centauro', 'k+n'] }) },
  { id: 'chancellor', variant: 'chancellor', name: 'Cancelliere', blurb: '9×9 con il cancelliere (torre più cavallo).', icon: '♜', family: 'capablanca', start: 'rnbqkcnbr/ppppppppp/9/9/9/9/9/PPPPPPPPP/RNBQKCNBR w KQkq - 0 1', pieces: P({ c: CHANC }) },
  { id: 'modern', variant: 'modern', name: 'Moderni', blurb: '9×9 con il ministro (alfiere più cavallo).', icon: '♝', family: 'capablanca', start: 'rnbqkmbnr/ppppppppp/9/9/9/9/9/PPPPPPPPP/RNBMKQBNR w KQkq - 0 1', pieces: P({ m: ['Ministro', 'b+n'] }) },
  { id: 'grand', variant: 'grand', name: 'Grand', blurb: '10×10 con arcivescovo e cancelliere; i pedoni promuovono solo a pezzi già persi.', icon: '♛', family: 'capablanca', start: 'r8r/1nbqkcabn1/pppppppppp/10/10/10/10/PPPPPPPPPP/1NBQKCABN1/R8R w - - 0 1', pieces: P({ a: ARCH, c: CHANC }) },
  { id: 'shako', variant: 'shako', name: 'Shako', blurb: '10×10 con il cannone dello xiangqi e l’elefante (salta in diagonale di una o due case).', icon: '炮', family: 'capablanca', start: 'c8c/ernbqkbnre/pppppppppp/10/10/10/10/PPPPPPPPPP/ERNBQKBNRE/C8C w KQkq - 0 1', pieces: P({ c: ['Cannone', '@C'], e: ['Elefante', '@E'] }) },
] as const satisfies readonly FairyDef[];

export type FairyId = (typeof FAIRY)[number]['id'];
export const isFairy = (id: string): id is FairyId => FAIRY.some(v => v.id === id);
export const fairyDef = (id: FairyId): FairyDef => FAIRY.find(v => v.id === id)!;

const SQ = '[a-l](?:10|[1-9])';
/** "e2e4", "b7b8q", "e1g1h" (con un pezzo che entra), "N@e4" (pezzo rimesso dalla mano), "b2b1+" */
const MOVE = new RegExp(`^(?:(${SQ})|([A-Z])@)(${SQ})([a-z+-]?)$`);
const turnOf = (fen: string): Side => (fen.split(' ')[1] === 'b' ? 'black' : 'white');
const legal = (b: Board) => (b.legalMoves() || '').split(' ').filter(Boolean);
const boardPart = (fen: string) => fen.split(' ')[0].replace(/\[.*$/, '');

export function sizeOf(start: string) {
  const ranks = boardPart(start).split('/');
  const files = ranks[0].replace(/\d+/g, n => '.'.repeat(Number(n))).replace(/[+~*]/g, '').length;
  return { files, ranks: ranks.length };
}

/** Pezzi in mano dalla FEN: "[HEhe]" → { white: { h: 1, e: 1 }, black: … }. */
export function handOf(fen: string): Record<Side, Record<string, number>> {
  const out: Record<Side, Record<string, number>> = { white: {}, black: {} };
  for (const c of /\[([^\]]*)\]/.exec(fen.split(' ')[0])?.[1] ?? '') {
    if (!/[a-z]/i.test(c)) continue;
    const side: Side = c === c.toUpperCase() ? 'white' : 'black', r = c.toLowerCase();
    out[side][r] = (out[side][r] ?? 0) + 1;
  }
  return out;
}

/** Stessa posizione con l'altro a muovere (senza la presa al varco, che non varrebbe più). */
function flip(fen: string) {
  const f = fen.split(' ');
  f[1] = f[1] === 'w' ? 'b' : 'w';
  if (f[3] && new RegExp(`^${SQ}$`).test(f[3])) f[3] = '-';
  return f.join(' ');
}

export function fairyRules(def: FairyDef): Rules {
  const V = def.variant, size = sizeOf(def.start);
  function valid(text: string): string {
    const fen = text.trim();
    if (boardPart(fen).split('/').length !== size.ranks || ff().validateFen(fen, V) !== 1) throw new Error(`posizione di ${def.name} non valida`);
    return withBoard(V, fen, b => b.fen());
  }
  /** Fine decisa dalla sola posizione: matto, stallo o lo scopo della variante raggiunto. */
  function positionEnd(b: Board, turn: Side): Ending | null {
    if (!b.isGameOver(false)) return null;
    const r = b.result(false), winner: Side | null = r === '1-0' ? 'white' : r === '0-1' ? 'black' : null;
    if (!legal(b).length) {
      // Scopo della variante raggiunto (quinto scacco, un tipo di pezzo estinto…): ffish non dà mosse a nessuno dei due.
      // Matto e stallo invece riguardano solo chi deve muovere.
      // Gli scacchi da dare ("0+5") contano solo per chi li ha finiti: lì basta guardare il contatore.
      const counted = /^(0\+\d+|\d+\+0)$/.test(b.fen().split(' ').find(x => x.includes('+') && !x.includes('/')) ?? '');
      if (counted || !withBoard(V, flip(b.fen()), x => legal(x).length)) return { winner, why: def.why ?? 'Fine secondo le regole della variante' };
      if (b.isCheck()) return { winner, why: 'Scacco matto' };
      return { winner, why: winner === null ? 'Stallo' : def.stuck ?? (winner === turn ? 'Nessuna mossa possibile: vince chi deve muovere' : 'Nessuna mossa possibile: perde chi deve muovere') };
    }
    if (winner === null && b.isInsufficientMaterial()) return { winner, why: 'Materiale insufficiente per vincere' };
    return { winner, why: def.why ?? 'Fine secondo le regole della variante' };
  }
  const rules: Rules = {
    id: def.id as GameId,
    start: def.start,
    isFen: t => !t.includes('\n') && /^[\w+~*/]+(\[[A-Za-z+~-]*\])? [wb]( |$)/.test(t.trim()) && boardPart(t.trim()).split('/').length === size.ranks,
    fen: valid,
    turn: turnOf,
    ply(fen) {
      const f = fen.split(' '), full = Number(f.at(-1)) || 1;
      return (full - 1) * 2 + (f[1] === 'b' ? 1 : 0);
    },
    play(fen, uci) {
      if (!MOVE.test(uci)) return null;
      return withBoard(V, fen, b => {
        if (!legal(b).includes(uci)) return null;
        const san = b.sanMove(uci);
        b.push(uci);
        return { uci, san, fen: b.fen() };
      });
    },
    dests(fen) {
      const out = new Map<string, string[]>();
      for (const m of withBoard(V, fen, legal)) {
        const x = MOVE.exec(m);
        if (!x) continue;
        const from = x[1] ?? `${x[2]}@`, list = out.get(from) ?? [];
        if (!list.includes(x[3])) list.push(x[3]);
        out.set(from, list);
      }
      return out;
    },
    /** Le scelte arrivando su `to`: pezzo della promozione o pezzo che entra (Seirawan); '' = nessuno. */
    promotions(fen, from, to) {
      const all = withBoard(V, fen, legal).filter(m => m.startsWith(from + to) && MOVE.exec(m)?.[3] === to);
      // Prima i pezzi, poi '' (nessuno), se c'è.
      const extra = all.map(m => m.slice((from + to).length)).sort((a, b) => Number(!a) - Number(!b));
      return extra.some(Boolean) ? extra : [];
    },
    squares(uci) { const m = MOVE.exec(uci); return m ? [m[1] ?? m[3], m[3]] : null; },
    isCheck: fen => withBoard(V, fen, b => b.isCheck()),
    ending: fen => withBoard(V, fen, b => positionEnd(b, turnOf(fen))),
    outcome(fens, moves) {
      const last = fens.at(-1)!;
      return withBoard(V, fens[0], b => {
        if (moves.length) b.pushMoves(moves.join(' '));
        const end = positionEnd(b, turnOf(last));
        if (end || !b.isGameOver(true)) return end;
        const r = b.result(true), winner: Side | null = r === '1-0' ? 'white' : r === '0-1' ? 'black' : null;
        const key = (f: string) => f.split(' ').slice(0, -2).join(' ');
        if (fens.filter(f => key(f) === key(last)).length >= 3) return { winner, why: winner ? 'Ripetizione' : 'Tripla ripetizione' };
        if (b.halfmoveClock() >= 100) return { winner, why: 'Regola delle 50 mosse' };
        return { winner, why: def.why ?? 'Fine secondo le regole della variante' };
      });
    },
    passTurn: flip,
    show: san => san,
    fromSan(fen, san) {
      if (rules.play(fen, san)) return san;
      return withBoard(V, fen, b => (b.pushSan(san) ? b.moveStack().split(' ').at(-1)! : null));
    },
    readGames: text => parseRawPgn(text).filter(g => g.moves.length || g.headers.has('FEN')).map(g => {
      let start: string | null = null;
      try { start = valid(g.headers.get('FEN') ?? def.start); } catch { /* FEN non valida */ }
      return { headers: g.headers, start, moves: g.moves };
    }),
    writeGame(g: GameRecord) {
      const moves = new PgnNode<PgnNodeData>();
      const copy = (src: RecordNode[], dst: PgnNode<PgnNodeData>) => {
        for (const c of src) { const n = new ChildNode<PgnNodeData>({ san: c.san }); dst.children.push(n); copy(c.children, n); }
      };
      copy(g.moves, moves);
      const headers = new Map(g.headers);
      headers.set('Variant', V);
      if (g.start && g.start !== def.start) { headers.set('SetUp', '1'); headers.set('FEN', g.start); } else { headers.delete('SetUp'); headers.delete('FEN'); }
      return makePgn({ headers, moves });
    },
  };
  return rules;
}

