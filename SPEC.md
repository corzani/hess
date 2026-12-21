# Specification

What has been asked and decided so far. How it is used and how it is made: [README.md](README.md).
Update this file when a decision changes.

## Goal

- The app is called **Hess** (December 2026; before, «Analysis Board»): title, window, packages and program (`hess`). The data folder (`~/.config/chess-gui`) and the saved keys keep their names, so nothing is lost.

A chess analysis GUI better than the existing ones, built by looking at what engines (Stockfish and the others) really write and at what people analysing need.

## Language

- **English everywhere by default** (December 2026): interface, code, comments, test names, data file names, README and this file. Italian can be chosen on the start page («Language»), and the choice is kept.
- Texts have **UPPERCASE codes** (`t('MANAGE_ENGINES')`), with one dictionary per language (`shared/i18n/en.ts`, `it.ts`); no keys made of English sentences. A missing translation is a type error.
- Files and keys that used to have Italian names (`motori.json` → `engines.json`, `versioni.json` → `releases.json`, `*.rotto` → `*.broken`, browser keys `chess-gui-gioco`/`-variante-…`/`-gioca` → `chess-gui-game`/`-variant-…`/`-play`, `pronto/` → `release/`) are read and moved: nothing the user had is lost.

## Platform

- **Desktop app: Tauri only** (Rust + the system WebView). Light: ~3 MB to download, ~7 MB installed. Built with `npm run dist` (in Podman) → `release/`: program, `.deb`, `.rpm`.
- **Electron was removed** (December 2026): code, packages, build and tests. It must not come back. The project was then reorganised as a single project (no longer a "main" part and a `tauri/` folder).
- It also runs in the browser (`npm start`, http://localhost:5180): same code, Node server with WebSocket.
- The chess code is one, in TypeScript (`src/`, `shared/`, `core/`). Only what talks to the computer changes: `host/node` for the browser, `host/tauri` for the app. Rust does files, downloads, processes and the window; it knows nothing about chess. Do not rewrite the chess libraries in Rust.
- **Flatpak** (December 2026): `io.github.corzani.Hess`, GNOME 51 runtime, with the Linux program built by the CI; attached to every release. In the sandbox it has the network (downloads), the home folder read only («Add from file») and its own data folder (`~/.var/app/io.github.corzani.Hess/config/chess-gui`, separate from the normal install's).
- Linux tested (Fedora). Windows (10 and 11) and macOS: allowed for in the code, **built by GitHub Actions** (December 2026; macOS universal `.dmg`, Windows `.exe` installer and `.msi`, unsigned), never tried by hand. The same workflow runs all the tests on Linux. **Branches**: on `master` only the tests; on `release` tests, packages and the release itself, with the minor version raised by one at every release (0.1.0 → 0.2.0), committed on `release` with its tag.
- GPL-3.0 licence (chessground and chessops are GPL).

## Engines

- **Managed inside the app** ("Manage engines"): you pick an engine from the list, and only then do its settings and install button appear. It downloads engines and neural nets (Leela, Maia) by itself.
- Chess catalogue: Stockfish, Leela Chess Zero, Stormphrax, PlentyChess, Viridithas, Reckless, Berserk. Leela nets (T1, T3, BT3, BT4) and Maia 1100–1900.
- Xiangqi catalogue: Pikafish (`.7z` archive with the net beside it; counts ranks from 0, the app translates) and Fairy‑Stockfish 14.0.1 XQ (net built in; gets `UCI_Variant xiangqi`). The manager shows only the engines of the game in use.
- Shogi catalogue: Fairy‑Stockfish (with `UCI_Variant shogi`, classical evaluation).
- Chess variants (Lichess's and the other Fairy‑Stockfish ones): Fairy‑Stockfish (with `UCI_Variant` equal to the variant's name, classical evaluation). Plain Stockfish knows only chess and Fischer Random.
- International draughts: **Scan** (Fabien Letouzey, GPL, lidraughts version). It publishes no executables: `scripts/scan-linux.sh` builds it (Podman) and it is added with «Add from file»; the manager explains this. It speaks **Hub**: the app starts it with the `hub` argument and translates protocol, positions (51 characters), moves (32-28, captures 28x19x23), scores (men, ±99.xx = game over) and time. Always `go analyze` (no book), and the best move is taken from the line, because in analysis Scan ends with a quick move. Variant forced to `normal`. One line only (Scan has no MultiPV), no strength levels.
- **A program that serves several games is downloaded once** (Fairy‑Stockfish for xiangqi, shogi and the chess variants): installing it for one game installs it for all, updates apply to all, and the file is deleted only when no game uses it any more. Earlier duplicate copies are reduced to one at startup. A new game served by an already installed file (chess variants for those who had Fairy‑Stockfish) is installed from the start, without downloading; if the user removes it from a game, the app remembers and does not put it back by itself. YaneuraOu on GitHub comes out only for Windows (neural-net versions) and the classical versions want an evaluation downloaded elsewhere: for it and the other **USI** engines there is «Add from file». The app recognises a USI engine by itself (it does not answer `uci`, it answers `usi`) and translates protocol, positions (SFEN), squares (7g7f ↔ c3c4), drops (P*5e ↔ P@e5) and time (`byoyomi`).
- **Fixed, tested version** for each engine (`core/tested.json`): the app installs that one without asking GitHub anything. The interface depends on the engine's version and options: a new version (e.g. Stockfish 20 with new options) shows up as "Try …", and once checked it is pinned with `npm run pin -- <engine>`.
- No bursts of requests to GitHub: version list cached for 6 hours.
- Security: an executable is installed only if its SHA-256 matches GitHub's and it passes a test (it introduces itself and plays a legal move in the starting position of its game). If the project does not publish the SHA-256 (Fairy‑Stockfish), `npm run pin` computes it and pins it in `tested.json`; newer unsigned versions are not installed.
- An engine added from disk is a chess engine, except Pikafish (recognised by name), which is xiangqi, USI engines, which are shogi, and Hub engines, which are draughts (Scan is recognised by name; the others are tried after UCI and USI).
- **Syzygy tablebases** (December 2026), chess only: a «Tablebases» entry in «Manage engines», with «Endgames up to 5 pieces» (1 GB) and «Endgames with 6 pieces» (160 GB, they bring the others along). Free and open; downloaded from Lichess, which also publishes their SHA-256: the app keeps them written down and accepts only identical files. An interrupted download resumes where it got to. All chess engines get them by themselves, not Maia (it must make mistakes like a person). When the position fits, the analysis writes «Tablebase: White/Black wins» or «it is a draw», and the score of a tablebase win is `+TB`. No Lichess online service (it would send positions out and does not work offline). Atomic and antichess have tablebases of their own: not for now.
- Lc0 on Linux has no official executable: you point to an existing `lc0`, or build one with `scripts/lc0-linux.sh`.
- Engines can be added from disk. Each engine has its settings (threads, memory, the UCI options it declares).

## Analysis

- Several engines together, chosen from the top bar; threads are shared out. Scores are always from White's point of view.
- Between engines moves and ranks are compared, not centipawns.
- Odd engine behaviour handled (see the table in the README): lowerbound/upperbound lines, a bestmove contradicting the PV, a missed mate (→ **cross-check**: the move is played and searched after it), crashes on stalemates, ignored `stop`s.
- **Threat** (M): what the opponent would do if it were their move.
- **Piece values** (V): the value of each piece in the position (a 10,000-node search without the piece, not static `eval`). Hovering over a piece explains why (how much the square counts and how much the piece type). Do not call it "X-ray": in chess that means something else.
- **Openings** (December 2026), standard chess only (not Fischer Random): the Lichess list (`lichess-org/chess-openings`, 3865 openings, public domain), **English names as on Lichess**, all inside the app without network (no online master statistics). Above the moves the ECO code and the name of the last opening along the line, with «out of theory from …» once you leave it; in the move list, the first move out of the book is marked «out of theory»; an «Openings» tab with the name of the position, the theory moves from there (those with more lines behind them first; «→» if they lead to a name further on) played with one click, and «Out of book since …» with the way back to the last named position. Transpositions count. «Copy PGN» adds `[ECO]` and `[Opening]` if missing (not when saving).
- **Book icon** (December 2026): a small book next to theory moves, both in the game's moves and in the engines' suggested moves (the first move of each line and the verdict).
- Tabs at the bottom right: **Who finds it?** (probability of each move by Maia level), **Compare**, **Over time**, **Game** (review of the whole game), **Openings**.
- **Maia** = human moves by Elo (Lichess, 1100–1900). A single node (with search it would stop imitating), temperature 1, `ucinewgame` before every question. Maia arrows are **solid, not dashed**, and **all** of them must be visible.
- FEN and PGN can be pasted or dropped anywhere; import, copy PGN/FEN, new game, variations.

## Games

- At startup a window asks **what are you playing**: Chess, Big chess, Xiangqi, Shogi, Draughts. Last time's game already has the focus (Enter is enough). Before the choice no engine works.
- **First the game, then the variant**: a game with variants (for now chess: Standard, Fischer Random…) asks «which variant?» in a second step, with «Back» (also Esc); the last variant chosen has the focus. Games without variants open straight away. The variants are listed in equal rows under headings: «Classic» (Standard, Fischer Random), «Popular variants» (the seven also played on Lichess; Lichess did not invent them, so its name is not used as a heading) and «More variants»; pictures are plain symbols, not colour emoji. Each variant has its own saved game (preferences stay per game). Italian draughts will go there too.
- You change game whenever you like with the four-squares button at the top («Change game»): engines stop, and coming back you find your game again.
- Each game has its own game and preferences (chess keeps the earlier ones).
- The chess code is behind a common interface (`Rules` in `shared/games/`): rules, notation, game end, format. Xiangqi and shogi get another implementation, not another app.
- Maia and «Piece values» exist only for chess: in the other games they do not appear.
- Shogi: Sente («white» for the app) is at the bottom and moves first. Moves in Western notation (Hodges: `P-7f`, `Bx2b+`, `B*5e`). Wedge-shaped pieces with kanji, Gote's turned round, promoted ones in red; pieces in hand in a row above (Gote) and below (Sente), with the count. Entering the zone you choose «Promote» / «Don't promote»; when it is compulsory, no question. Mate by dropping a pawn is forbidden (ffish would allow it: the app removes it). Sennichite (four repetitions) is a draw, but whoever repeats always giving check loses.
- Shogi, formats: SFEN (also `position sfen … moves …`), KIF (normal start, main line) and CSA can be pasted; «Copy SFEN» instead of «Copy FEN»; the game is saved and copied as PGN with `[Variant "shogi"]`.
- **Fischer Random (Chess960)**: a chess variant, chosen at startup (not a button in the analysis: it looked bad). «New» gives a random position (never 518, the normal one); above the moves «Fischer Random no. …» with «Choose number» (0–959, Scharnagl numbering). «Play» starts from a new random one or from the one on the board, and the rematch starts from the same one. Castling is done by moving the king onto the rook, as on Lichess, and the app writes it «king takes rook» (b1h1) in every 960 position; in normal positions it stays e1g1. Chess engines get 960 positions with `UCI_Chess960` on and «king takes rook» castling, translated by the app both ways. PGN with `[Variant "Chess960"]` and the FEN.
- **Lichess variants** (crazyhouse, atomic, king of the hill, three-check, horde, racing kings, antichess): among the chess variants at startup, but each is a game of its own (its own rules, engines and game). chessops rules, the same as Lichess; positions are written as Fairy‑Stockfish writes them (pieces in hand in [ ], checks to give `3+3`), checked with the real program. Chess board and pieces. Crazyhouse: pieces in hand in a row above and one below, with the count; dropped by dragging them or by clicking the piece and then the square, written `P@e6`; if the move is not legal the board goes back to how it was. Three-check: above the moves «Checks needed to win». Antichess: you can also promote to king. PGN with `[Variant "…"]` like Lichess. No Maia or «Piece values».
- **Other Fairy‑Stockfish variants** (December 2026, «everything else» except draughts): those known to both ffish (rules) and Fairy‑Stockfish (engine) are done, in groups. A single rules module for all (`shared/games/fairy.ts`, one row of data per variant: name, rule in one sentence, start, pieces with their names, pieces in hand); a chessgroundx board of the right size, chequered like the chess one. Pieces: the chess ones; compound pieces with the second piece small beside it (archbishop = bishop with a small knight, chancellor = rook with a small knight, amazon = queen with a small knight); the few with no likeness (grasshopper, Shako cannon and elephant) a token with the letter. Promotion and the incoming piece in Seirawan: chosen from the drawings, with «None» when it may stay out. Game end: mate, stalemate (where it is a win, saying who wins), the variant's goal with its sentence («Fifth check», «A piece type is extinct», «A king was taken»…), repetition, 50 moves. PGN with `[Variant "<Fairy‑Stockfish name>"]`. All checked with the real program: legal lines and valid moves in play.
  - Group 1, done: among the chess variants five-check, no castling, Armageddon, losers, giveaway, suicide, Codrus, extinction, kinglet, three kings, atomic without check, coregal, New Zealand, Hoppel‑Poppel, knight relay, grasshopper, almost chess, amazon, Chigorin, Knightmate, Seirawan, S‑House, Loop, Chessgi, pocket knight, placement, Gardner 5×5, Los Alamos 6×6. A new **Big chess** card: Capablanca (first), Capahouse, Gothic, Embassy, Janus, Centaur, Chancellor 9×9, Modern 9×9, Grand 10×10, Shako 10×10.
  - To do: group 2, old and Asian chess (makruk, Cambodian, makpong, ASEAN, ai‑wok, sittuyin, shatranj, chaturanga, shatar, courier); group 3, the xiangqi family (janggi, minixiangqi, manchu) and the shogi family (minishogi, kyoto, dobutsu, gorogoro, judkins, tori, euroshogi, okisaki, sho‑shogi, micro); maybe abstract games (ataxx, breakthrough, clobber, jesonmor). Out: bughouse (two boards), Capablanca Random, Opulent and Ten Cubed (pieces too odd for now), yarishogi (ffish does not know it).
- International draughts (10×10, FMJD rules): rules written in the app (no library knows them), checked with perft from the starting position and compared with Scan on thousands of positions. Compulsory capture of the largest number of pieces, flying kings, captured pieces removed at the end of the capture, promotion only at the end of the move. Draws: threefold repetition, 25 moves each with only kings, one king against three pieces (16 moves) or against two or fewer (5 moves). Whoever cannot move loses. Squares numbered 1–50 drawn on the board (they turn with it); moves written 32-28 and 28x19, with every square touched when two captures go from the same square to the same square (and then you choose which pieces to take). Positions in draughts FEN (`W:W31-50:B1-20`), games in PDN (`[GameType "20"]`, results 2-0, 0-2, 1-1), «Copy PDN». A capture that comes back to its starting square cannot be made with the mouse.
- Each engine gets only positions of its game. Threat, cross-check and review use Stockfish in chess and the first installed engine in the other games.
- In the game against the computer, engines that declare `UCI_Elo` (Stockfish, Fairy‑Stockfish) have levels; the others play at full strength.
- Plan: phase 1 (game choice and generic code) done; phase 2 xiangqi (rules with ffish.js, chessgroundx board, Pikafish and Fairy‑Stockfish engines) done; phase 3 shogi (USI protocol, YaneuraOu and Fairy‑Stockfish, SFEN/KIF/CSA formats) done; phase 4 international draughts (our rules, Hub protocol, Scan, PDN) done. Then: Fischer Random (done), Lichess variants with Fairy‑Stockfish (done), the other Fairy‑Stockfish variants (in progress, in groups). Italian and English draughts: not for now (the user said to leave it). UCCI not for now: today's engines speak UCI.

## Interface

- Space used well, nothing crammed: three aligned full-height columns
  - left: board + controls (⏮ ◀ ▶ ⏭, Flip | Threat, Piece values);
  - centre: Analysis (verdict + one box per engine);
  - right: Game (moves in two columns) and the tabs.
- **Horizontal top bar** with engines, Lines, Time, Pause and "Manage engines".
- **Custom title bar** (like VS Code): it is in the page, with minimise/maximise/close buttons; it drags, double click maximises. On Linux shadow and resize borders stay; on macOS the system buttons stay.
- The window reopens at the same size.
- Keys: ← → moves · ↑ ↓ start/end · 1–8 play line n · A pause · M threat · V piece values · U «Who finds it?» · F flip.
- Texts simple; English by default, Italian selectable (see «Language»).

## Data

- User folder: on Linux `~/.config/chess-gui` (engines, nets, `engines.json`, `releases.json`, window size). Game and interface preferences in the page's localStorage; in the app also in `page.json` (December 2026), because WebKit writes localStorage to disk about a second late and closing the window would lose the last change. Every change goes to the file at once, at startup the file counts, and the window waits (at most 3 seconds) for the page to finish writing before it closes.
- `CHESS_DATA=folder` = test mode: other data, no outside network, no system dialogs.

## Tests

- Automated tests for everything: `npm test` (logic, engines, server, installation), `npm run test:e2e` (the real Tauri window, driven with WebKitWebDriver in an invisible compositor), `scripts/build.sh cargo test` (Rust).
- Tests **do not go online** (downloads from a local server, no GitHub), use a deterministic fake engine (`test/support/fake-uci.mjs`) or the local Stockfish, and show no windows.
- Never touch the real data in `~/.config/chess-gui` during tests.

## Exercises from your own mistakes

- (December 2026) After «Analyse game», under «Mistakes, worst first», a button makes exercises from the mistakes and blunders (not the inaccuracies) where the review knows a better move: «from your mistakes» when one side is «You» (a game against the computer), otherwise one button per side. The same mistake is never added twice.
- «Exercises» in the top bar (with the number due today, highlighted) opens them: the board from the side to move, no help (no analysis, arrows, moves, tabs), «Find a better move for White», with the move played in the game. With nothing due, all the exercises of the game, as extra practice.
- The answer: the review's move is right; the game's move is wrong; any other move is played and searched after it by the engine (as the cross-check): right if about as good (less than 5 points of winning chances below), otherwise wrong. Wrong shows the reply that punishes it (arrow and line); right shows the engine's line. «Try again», «Show the solution» (arrow on the better move, and what came after the game's move), «Delete this exercise».
- Spaced repetition (Leitner): the first answer counts; right sends it 1, 3, 7, 16, 35, 75 days away, wrong (or the solution shown first) brings it back tomorrow. Per game and variant, saved in `chess-gui-exercises`.

## Playing against the computer

- «Play» button in the top bar. You choose: opponent (Maia at a level = like a person, it draws the move from the net's probabilities; Stockfish at limited strength with `UCI_LimitStrength`/`UCI_Elo` 1320–3190 or full; other engines at full strength), colour (white/black/random), start (initial or the position on the board).
- During the game no help: analysis stopped, no bar, arrows, threat, piece values, tabs. Instead of the analysis the game panel: «Your move» / «… is thinking», Take back, Resign (with confirmation). At the top «Back to analysis».
- **Premoves** (December 2026), on chess boards: while the computer thinks you can move one of your pieces in advance; its squares stay marked and it is played as soon as the computer answers, if still legal. Captures too, including a recapture made in advance onto the square of your own piece, which becomes a capture once the computer takes it. A click elsewhere cancels it; «Take back», resigning and leaving forget it.
- Automatic end: mate, stalemate, insufficient material, threefold repetition, 50 moves; plus resignation. Then «Rematch» (colours swapped), «Analyse the game» (Game tab and review), «New game».
- PGN with Event, Date, players («You» and the opponent) and result. The game in progress is found again on reopening the app.
- **Clock** (December 2026), chess and the Lichess variants for now: chosen at the start (None, 3+2, 5+0, 10+0, 15+10, 30+0; the last choice is kept). Two clocks in the game panel, the opponent's above, the one running lit, red with tenths under 10 seconds. Out of time loses, a draw if the other side could never mate (as on Lichess). Take back puts the clocks back too; closed and reopened, the game goes on with the times it had, the move in progress included. PGN with `TimeControl` and `[%clk …]` after each move.
  - Engines get the real times (`go wtime btime winc binc`) and manage them. **Maia takes human times** (only with the clock): a share of the time left (as if 60 moves were to come) plus the increment, quick on obvious moves (one move far more likely), at most half as long again when the net is unsure, very quick in the first moves, a little longer at higher levels, some chance, never more than a fifth of the time left. In 30+0: a few seconds in the opening, tens of seconds only in hard middlegames (a first version took 36 s on move 4: too long).
- `play` → `played` messages; the opposing engine has its own process.

## To do

- Possible additions to play: hint on request; the clock in xiangqi, shogi (byoyomi) and draughts.
- Proposals still without an answer: rounded corners at the top of the window; tabs under Analysis when there is a single engine; Maia arrows more or less transparent by probability; trying Maia-3; portable mode; shipping Lc0 in the package. December 2026 proposals: «why is this move wrong?» explained in words, Maia as a coach (hints on request), your profile from your games, opening book, export position as image and game as GIF, a Fairy‑Stockfish fork with automatically built versions (needed for duck chess).
- Xiangqi and shogi (see «Games»): as for chess, analysis and games against the computer, each with its engines and formats. All three phases done. For shogi still missing: handicap starts and drawn positions in KIF/CSA, KIF variations, copy as KIF, Japanese move notation, *impasse* (jishogi).
- **Italian and English draughts (8×8)**: there is no reliable engine (the strong ones are closed and for Windows; on GitHub only small, recent projects) and Scan does not adapt (board, rules and 4 million learned weights are for 10×10). Decided: our own rules and our own engine inside the app, with Scan's search ideas (GPL); later a learned evaluation from self-play. In the picker: Draughts → Italian / English / International. Scan could have a strength level (`level handicap` of the lidraughts version).
- **Cờ úp / jieqi** (xiangqi with hidden pieces): postponed. UCI engines exist (Maskfish, AB-JChess, from Pikafish's `jieqi_old` branch; all with the revealed piece at the end of the move, `a3a4P`), but they are projects a few months old by a single person: too much risk of malicious code to download their programs.
- **Engine cage** (idea): start engines on Linux without network and without access to the user's files, so that even a malicious or compromised engine cannot do damage.
