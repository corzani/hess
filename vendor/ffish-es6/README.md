# ffish.js for Hess

ffish.js is Fairy-Stockfish's rules compiled to WebAssembly, by Fabian Fichter, Johannes Czech and the
Fairy-Stockfish authors (GPL-3.0). These files are not built here: they come from the release of
https://github.com/corzani/Fairy-Stockfish (branch `hess`) that also gives Hess its Fairy-Stockfish engine, so the
rules in the page and the engine are the same code. `npm run pin -- fairy` copies them, checked against the release's
SHA-256, and pins the same digests in `core/tested.json`; a test checks that they still match.
