# Hess

A chess analysis board with several engines (also xiangqi, shogi, draughts and many variants): a light desktop app (Tauri: about 3 MB to download, 7 MB installed) that also runs in the browser. What it must do and why: [SPEC.md](SPEC.md).

    npm install
    npm run dist                     # builds the app in release/ (needs Podman): program, .deb and .rpm
    npm run app                      # starts it

    npm run build && npm start       # or in the browser: http://localhost:5180

## How it is made

    src/          interface (Svelte): board, panels, session
    shared/       types and functions shared by the interface and the engines (UCI, scores); shared/games/ the rules of each game;
                  shared/i18n/ the texts, by code (en.ts, it.ts)
    core/         engines: analysis, cross-check, Maia, manager, registry, catalogue and tested versions
    host/node/    files, processes and downloads with Node, plus the web server of the browser version
    host/tauri/   the same files for the app: they ask Rust. Plus the app's startup (main.ts)
    src-tauri/    Rust: files.rs files and archives, net.rs downloads, engines.rs processes, main.rs window
    scripts/      build.sh and Containerfile, pin.ts, openings.ts, syzygy.ts, lc0-linux.sh, scan-linux.sh
    test/         tests; test/e2e/ drives the real window
    release/      the built app

- **Texts**: every text of the interface has an UPPERCASE code (`t('MANAGE_ENGINES')`). `shared/i18n/en.ts` holds the English texts and defines the codes; `shared/i18n/it.ts` must have every code (TypeScript refuses a missing one). English is the default; Italian is chosen on the start page and kept in the browser profile. Game data (names, sides, pieces, reasons) holds codes, or proper names that stay as they are, and is shown with `tx()`. Rust's messages are English and are mapped to codes in `host/tauri/sys.ts` (`fromRust`). `test/i18n.test.ts` checks that every code is used and that both languages have the same `{placeholders}`.
- Each game (`shared/games/`) has its rules behind the same `Rules` interface: position, moves, notation, game end, game format. The interface does not use chessops directly: it goes through `s.rules`. Chess uses chessops (`shared/games/chess.ts`); xiangqi and shogi use ffish (Fairy‑Stockfish in WebAssembly, `shared/games/xiangqi.ts` and `shogi.ts`; in `vendor/ffish-es6/`, from the same release as the Fairy‑Stockfish engine the app installs, see SPEC), built without `eval` because Tauri's CSP forbids it (`scripts/ffish-noeval.ts`). International draughts has rules written by us (`shared/games/draughts.ts`), checked with perft and compared with Scan; inside the app squares are algebraic (a1–j10) and a capture carries the squares of the captured pieces at its end.
- The Lichess variants (`shared/games/lichess.ts`) are child games of chess (`parent: 'chess'`): chessops rules, chessground board, and Fairy‑Stockfish as engine (one catalogue entry per variant, all on the same file). Crazyhouse has its pieces in hand drawn by the page (`pockets`), dropped with chessground's `dragNewPiece` or by clicking.
- The other Fairy‑Stockfish variants (`shared/games/fairy.ts`) are a table: for each one name, sentence, start, pieces (name and drawing) and pieces in hand. The rules come from ffish, the board from chessgroundx; `src/lib/fairyArt.ts` draws the pieces from chessground's (`b+n` = bishop with a small knight, `-q` = a small queen, `@G` = token). The old and Asian chess games have a traditional set by default (`look`: Thai or Arab, drawn in `src/lib/oldArt.ts`); the «Western pieces» button puts class `west` on the page and the chessground drawings come back. Other piece sets (`src/lib/pieceSets.ts`, files and credits in `src/assets/pieces`) become CSS only when chosen, scoped by a class on the page (`cs-<set>`, `xs-<set>`); Fairy‑Stockfish pieces are composed again from the chosen set. Each variant has its own Fairy‑Stockfish catalogue entry, on the same file. A family without a card of its own sits among the variants of a game (`family`); «Big chess» is Capablanca's card (`card`). «Old and Asian chess» is makruk's and «Other board games» flipello's; the xiangqi and shogi families sit under Xiangqi and Shogi, drawn on their own boards (`board`: wooden shogi board with wedges, points with palaces, the green Reversi board). Walls placed after the move (`e2e4,e4e5`) come from `Rules.walls`: the board asks for the square in a second step; passing (janggi, Reversi) is `Rules.pass`, a button under the board.
- A game can have variants (`variants` in `shared/games/index.ts`): they are chosen at startup after the game, and each one has its own saved game. Fischer Random is chess's `960` variant: same rules, start from `chess960Start` (`shared/games/chess.ts`); in 960 positions castling is written «king takes rook». For chess engines the dialect layer turns on `UCI_Chess960` only for those positions and rewrites castling, because a 960 game can reach positions where the app goes back to writing e1c1.
- An engine that does not speak like the app has a dialect (`shared/games/dialect.ts`): Pikafish counts ranks from 0, Fairy‑Stockfish wants `UCI_Variant`, USI shogi engines speak another protocol (conversions in `shared/games/usi.ts`), and so do Hub draughts engines like Scan (`shared/games/hub.ts`, with a state per process). Scan is built with `scripts/scan-linux.sh`. Translation happens in a single place, the engine process.
- `core/` takes files and processes from `#host/…`. With Node `package.json` provides them (`host/node`); for the app `vite.config.ts` uses `host/tauri`, and also `node:path` and `node:events` in there.
- `vite build` makes `dist/app`, the app; `vite build --mode browser` (`npm run build`) makes `dist/web`, the browser page.
- Rust knows nothing about chess. The page cannot write outside the data folder, download from sites outside the catalogue, or start programs the user has not installed or chosen.
- The title bar is in the page (`src/lib/winbar.ts`, `src/ui/WinButtons.svelte`). On Linux GTK it keeps shadow and borders (`hide_titlebar` in `main.rs`); on macOS the system buttons stay.
- On Linux it needs WebKitGTK 4.1. Windows and macOS: built by GitHub Actions (below), never tried by hand. The packages are not signed: Windows SmartScreen and macOS Gatekeeper warn the first time (on macOS: right click → Open).
- The build cache is in `~/.cache/chess-gui-tauri` and can grow to a few GB: it can be deleted.

## Tests

    npm test                 # logic, engines, server, installation: a few seconds
    npm run test:e2e         # the real window, on the app already built in release/, inside a container (Linux, Podman)
    npm run test:all         # types + everything
    npm run test:coverage    # which lines stay uncovered
    CHESS_APP=/path/hess npm run test:e2e   # on another executable
    scripts/build.sh cargo test                  # the Rust part
    scripts/build.sh cargo test -- --ignored     # the only one that goes online: a real download from GitHub

- No test goes online: downloads come from a local server.
- Almost all use `test/support/fake-uci.mjs`, a deterministic fake engine that can be made to crash, stay silent or insist.
  `auxengine.test.ts`, `engine.test.ts` and the last one of `human.test.ts` use the real binaries in `engines/`, and are skipped if they are missing.
- `test/fixtures/` holds output recorded from real engines.
- The tests on the real app always run inside the container of `scripts/Containerfile.e2e` (`scripts/e2e.sh`), here and on GitHub: the same WebKit, mutter, fonts and Node, pinned (images by digest, Ubuntu packages from the archive snapshot of one day), and no network. So a test that measures the layout gives the same result everywhere; before, GitHub's fonts made a row 11 pixels wider than here. To update them, change the digests or the date in the Containerfile.
- On GitHub (`.github/workflows/ci.yml`). On `master` and in pull requests, only the tests: type check, `npm test` (with the pinned Stockfish 19, checked against its SHA-256), the Rust tests, and `npm run test:e2e` on the Linux program built on Ubuntu 22.04, in the same container as on the developer's machine. The flatpak (`packaging/flatpak/`, GNOME 51 runtime, the CI's Linux program inside) is built every time and, installed, must find all its libraries; the Flatpak archive for GitHub Pages (`scripts/flatpak-pages.sh`) is made too, signed with a throwaway key, and Flatpak must install from it and refuse it with another key. On the `release` branch, also the packages for Linux (program, `.deb`, `.rpm`, AppImage, `.flatpak`) and Windows (`.exe` installer and `.msi`); macOS (universal `.dmg`) is paused, see SPEC; if everything passes, the minor version goes up by one (`scripts/version.ts`, the five files where it is written), the commit «Release vX.Y.0» and its tag go on `release`, and the release is published with the packages. Then the Flatpak archive goes on GitHub Pages (https://corzani.github.io/hess/), signed with the key in the `FLATPAK_GPG_KEY` secret (its public half is `packaging/flatpak/hess-repo.gpg`), and the release's `.flatpak` is the one made from it, which updates from the archive. Without the secret the release still goes out, with a warning and a bundle that does not update. The AppImage and the Windows installers update themselves: the CI signs them with the key in the `TAURI_SIGNING_PRIVATE_KEY` secret (public half in `src-tauri/tauri.conf.json`) and puts `latest.json` (`scripts/latest-json.ts`) on the release, which the app reads at startup; without the secret, a warning and no `latest.json`. To release, merge `master` into `release` and push: `git switch release && git merge master && git push && git switch master` (the first time, `git push origin master:release` creates the branch). `release` is merged into, never overwritten. Once the release is out, `master` is moved up to `release` (`git merge --ff-only origin/release && git push`), so it has the version commit too.
- The test window lives in an invisible compositor. `CHESS_DATA=folder` starts the app in test mode: other data, no outside network, no system dialogs.

## Engines

They are handled from **Manage engines**: downloads, updates, nets for Leela and Maia, engines added from disk, threads and memory.

- The catalogue is in `core/catalog.ts`: official releases only, with the files for each system from the fastest to the most compatible.
- An executable is installed only if it matches the SHA-256 published on GitHub (or pinned in `tested.json` by `npm run pin`, if the project does not publish one) and passes a test (it introduces itself and plays a legal move of its game).
- **Cage** (Linux app, `src-tauri/src/cage.rs`): each engine starts in a network namespace of its own (no network) and under Landlock: it reads only the system's folders, its own folder, files named in its arguments and the downloaded engines, nets and tablebases; it writes nowhere. Whatever the kernel lacks is skipped, and «Common settings» says what is in force.
- Archives: zip, tar.gz and 7z (Pikafish). In the app Rust opens them (`sevenz-rust2` for 7z), in the Node server `7z-wasm`.
  Nets have no published checksum: their integrity and format are checked.
- Lc0 has no official executable for Linux: there you point to an existing `lc0`; the nets are downloaded anyway.
  To build one from the official sources (CPU only, needs Podman): `scripts/lc0-linux.sh`.
- Maia nets play with a single node: with search they would stop imitating a person.
- «Who finds it?» shows the probability of each move by level (`core/human.ts`). Lichess Elo, usually higher than FIDE.
- `core/tested.json` pins the tested version of each engine: that is the one the app installs, without asking GitHub anything.
  Newer ones show up as "Try …" and you can go back. After checking one: `npm run pin -- stockfish`.
- "Piece values" compares squares with `eval`, which is not standard UCI. The engine test checks it: if the format changes only ▲▼ and the comparison go away, the rest uses normal searches.
- The value comes from a 10,000-node search without the piece, not from `eval`: the static one at the start of the game gives 4.9 to the white queen and 8.8 to the black one, only because White is to move. `eval` is used only to compare squares with each other.
- The yardstick is not the textbook value: beyond a certain advantage Stockfish's scale flattens, and at the start of the game queen and rook come out close. ▲▼ compare the piece with itself on an average square.
- Hovering over a piece shows why it is worth that much: it is tried on every other free square, separating how much the square counts from how much the piece type counts. Removing the other pieces one at a time explains nothing instead: the material imbalance dominates.
- Each engine has its settings: threads, memory and the UCI options it declares. They do not affect cross-check, threat and review.
- **Syzygy tablebases** (`core/tablebase.ts`): up to 5 pieces (290 files, 1 GB) and 6 pieces (730 files, 160 GB), from `tablebase.lichess.ovh`. Name, size and SHA-256 of each file are in `core/syzygy.json`, written by `node scripts/syzygy.ts` from the lists Lichess publishes. Each file goes into `tablebase/` as soon as it is checked: an interrupted download resumes from the next file. Chess engines get `SyzygyPath` (Leela `SyzygyPaths`), except Maia and engines that already have their own; under the score «Tablebase: … wins» or «it is a draw» appears when the position fits and the engine used them (`tbhits`). Stockfish writes these wins as `cp 20000` minus the plies: the app shows them as `+TB`.
- **Openings** (`shared/openings.ts`): the Lichess list in `shared/openings.json` (ECO, name, moves in UCI), written by `node scripts/openings.ts`, which checks that every line is legal. When the first chess game opens, the index by position is built (pieces, side to move, castling: transpositions count), about 0.2 s.
- The version list stays cached for six hours: GitHub allows 60 requests an hour per IP address.
- Data is in the user's folder (on Linux `~/.config/chess-gui`: `engines.json`, `releases.json`, `page.json` with the games and preferences, engines, nets, tablebases); with `npm start` in `data/`. Older versions used Italian names (`motori.json`, `versioni.json`, browser keys `chess-gui-gioco`…): they are read and moved, nothing is lost.
- The `engines.json` at the root of the project is for development only, to import the binaries in `engines/` on first start.

## Playing against the computer

«Play», at the top: you choose the opponent, the colour, the clock and whether to start from the beginning or from the position on the board.

- **Maia** (a level from 1100 to 1900) plays like a person: it draws the move from the net's probabilities, dropping those under 5% (`core/opponent.ts`).
- **Stockfish** at limited strength (`UCI_LimitStrength` and `UCI_Elo`, from 1320 to 3190) or full; the other engines at full strength, with their settings. One second per move without the clock, in a separate process.
- During the game no analysis, bar, arrows, threat, piece values or tabs; keys only to move through the moves and flip the board. Pasting or dropping a game does nothing.
- End: mate, stalemate, insufficient material, threefold repetition and 50 moves (applied by themselves), resignation (with confirmation). Then a rematch with colours swapped, or the analysis of the game.
- Premoves: while the computer thinks, a move of yours is marked and played as soon as it answers, if still legal (chessground's premoves; on chess boards).
- «Take back» removes your last move and the reply. The game in progress is found again on reopening the app.
- **Clock** (chess, the Lichess variants, xiangqi, draughts; shogi with byoyomi 5′+10″, 10′+30″, 30′+60″): 3+2, 5+0, 10+0, 15+10, 30+0 or none. USI engines get Sente's time as `btime`; Scan (Hub) a time per move worked out from its clock (`shared/games/hub.ts`). Out of time loses (a draw if the other side could never mate). Engines get both times and manage their own; Maia takes the time a person would: quick on obvious moves and in the opening, longer when unsure, faster when short of time (`humanDelay` in `core/opponent.ts`). The clocks follow the line (`src/lib/clock.ts`): take back puts them back, and the copied PGN has `TimeControl` and `[%clk …]`.

- **Hints** (`src/lib/hint.ts`): one 300,000-node search per position, then the idea, the piece, the move, one step at a time.
- **Profile** (`src/lib/profile.ts`): finished games are archived (latest 500); results, performance against rated opponents, mistakes by phase, openings.

## Engine matches

From the «Play» window: two engines (or Maia levels), or up to six in a round robin, play on the board one game after the other (`src/lib/duel.ts`, `startDuel` in the session). Each player keeps its own process (`seat` in the `play` message). Pairs of games share an opening (standard chess: a random book line of 4–8 plies) with colours swapped; standings with points and, between two, the Elo difference with its 95% margin.

## Pictures

«Image» draws the board on a canvas from the drawings already on screen (`src/lib/snapshot.ts`) and saves a PNG; «GIF» plays the main line through and encodes the frames with the app's own GIF encoder (`src/lib/gif.ts`: one palette from the most used colours, LZW). The app saves with the system dialog (`save_export` in `src-tauri/src/main.rs`, raw bytes in the request body, only a plain file name from the page).

## Exercises from your own mistakes

After «Analyse game» the mistakes and blunders become exercises (`src/lib/exercises.ts`): the position before, the move played, the better one with its line, and the reply that punished the mistake. «Exercises» at the top gives those due today; a move other than the review's is checked by the engine (`verify`, as the cross-check) and is right if about as good. Spaced repetition: right → 1, 3, 7, 16, 35, 75 days; wrong → tomorrow.

## Keys

← → moves · ↑ ↓ start/end · 1–8 play line n · A pause · M threat · V piece values · U «Who finds it?» tab · F flip.
FEN and PGN can be pasted or dropped anywhere in the page.

## What engines really do, and how the GUI behaves

| Seen in the logs | Choice |
|---|---|
| `lowerbound`/`upperbound` lines often have a PV of 1-2 moves | They never replace the good line: they appear on the side as a doubt in progress |
| The same score means different probabilities from one engine to another | Between engines moves and ranks are compared, not centipawns |
| With a mate found ~250 lines arrive in a few ms | The server merges them and updates at most every 80 ms |
| The `bestmove` can contradict the last PV, or come from a shallower search | It is flagged |
| Multi-threaded Stockfish 19 can suggest a move that gets mated in 2 | Cross-check: the move is played and searched from the position after it |
| Lc0 reuses memory and tree when the net changes or you go back: different levels gave identical numbers | `ucinewgame` before every question to Maia |
| Lc0 flattens the probabilities (temperature 1.359) | For Maia 1 is used, as in training |
| PlentyChess 8 segfaults if the position is a stalemate | Every position is validated before it reaches an engine |
| Reckless 0.9 ignores a `stop` that arrives right after `go` | The `stop` is repeated until the engine answers |
| Viridithas and GNU Chess have no MultiPV; some give no WDL | The interface shows only what the engine can give |

Position of the missed mate: `4kb1r/p2B1ppp/4qn2/4p1B1/4P3/1Q6/PPP2PPP/2KR4 b k - 0 15`

The desktop app opens no ports: window and engines talk inside the program. In the browser version the server listens only on 127.0.0.1 and refuses requests from other origins. chessground and chessops are GPL-3.0:
if you distribute the program, it must be distributed under the same licence.
