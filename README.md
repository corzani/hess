# Scacchiera di analisi

App desktop leggera (Tauri: circa 3 MB da scaricare, 7 MB installata), che funziona anche nel browser. Cosa deve fare e perché: [SPECIFICHE.md](SPECIFICHE.md).

    npm install
    npm run dist                     # costruisce l'app in pronto/ (serve Podman): programma, .deb e .rpm
    npm run app                      # la avvia

    npm run build && npm start       # in alternativa, nel browser: http://localhost:5180

## Com'è fatto

    src/          interfaccia (Svelte): scacchiera, pannelli, sessione
    shared/       tipi e funzioni comuni a interfaccia e motori (UCI, punteggi); shared/games/ regole di ogni gioco
    core/         motori: analisi, controprova, Maia, gestore, registro, catalogo e versioni provate
    host/node/    file, processi e download con Node, più il server web della versione browser
    host/tauri/   gli stessi file per l'app: chiedono a Rust. Più l'avvio dell'app (main.ts)
    src-tauri/    Rust: files.rs file e archivi, net.rs download, engines.rs processi, main.rs finestra
    scripts/      costruisci.sh e Containerfile, provata.ts, lc0-linux.sh
    test/         prove; test/e2e/ pilota la finestra vera
    pronto/       l'app costruita

- Ogni gioco (`shared/games/`) ha le sue regole dietro la stessa interfaccia `Rules`: posizione, mosse, notazione, fine partita, formato delle partite. L'interfaccia non usa chessops direttamente: passa da `s.rules`. Gli scacchi usano chessops (`shared/games/chess.ts`); xiangqi e shogi usano ffish (Fairy‑Stockfish in WebAssembly, `shared/games/xiangqi.ts` e `shogi.ts`), compilato senza `eval` perché la CSP di Tauri lo vieta (`scripts/ffish-noeval.ts`). La dama internazionale ha regole scritte da noi (`shared/games/draughts.ts`), controllate col perft e confrontate con Scan; dentro l'app le case sono algebriche (a1–j10) e una presa porta in coda le case dei pezzi presi.
- Le varianti di Lichess (`shared/games/lichess.ts`) sono giochi figli degli scacchi (`parent: 'chess'`): regole di chessops, scacchiera chessground, e Fairy‑Stockfish come motore (una voce del catalogo per variante, tutte sullo stesso file). Il crazyhouse ha i pezzi in mano disegnati dalla pagina (`pockets`), rimessi con `dragNewPiece` di chessground o col clic.
- Le altre varianti di Fairy‑Stockfish (`shared/games/fairy.ts`) sono una tabella: per ognuna nome, frase, partenza, pezzi (nome italiano e disegno) e pezzi in mano. Le regole sono di ffish, la scacchiera di chessgroundx; i disegni li fa `src/lib/fairyArt.ts` coi pezzi di chessground (`b+n` = alfiere col cavallino, `@G` = gettone). Ogni variante ha la sua voce Fairy‑Stockfish nel catalogo, sullo stesso file. Una famiglia senza scheda sua sta fra le varianti di un gioco (`family`); «Scacchi grandi» è la scheda di Capablanca (`card`).
- Un gioco può avere varianti (`variants` in `shared/games/index.ts`): si scelgono all'avvio dopo il gioco, e ognuna ha la sua partita salvata. Il Fischer Random è la variante `960` degli scacchi: stesse regole, partenza da `chess960Start` (`shared/games/chess.ts`); nelle posizioni 960 l'arrocco si scrive «re prende torre». Ai motori di scacchi lo strato dei dialetti accende `UCI_Chess960` solo per quelle posizioni e riscrive gli arrocchi, perché una partita 960 può arrivare a posizioni in cui l'app torna a scrivere e1c1.
- Un motore che non parla come l'app ha un dialetto (`shared/games/dialect.ts`): Pikafish conta le traverse da 0, Fairy‑Stockfish vuole `UCI_Variant`, i motori di shogi USI parlano un altro protocollo (conversioni in `shared/games/usi.ts`), e così i motori di dama Hub come Scan (`shared/games/hub.ts`, con uno stato per processo). Scan si compila con `scripts/scan-linux.sh`. La traduzione avviene in un solo punto, il processo del motore.
- `core/` prende file e processi da `#host/…`. Con Node li dà `package.json` (`host/node`); per l'app `vite.config.ts` usa `host/tauri`, e anche `node:path` e `node:events` lì dentro.
- `vite build` crea `dist/app`, l'app; `vite build --mode browser` (`npm run build`) crea `dist/web`, la pagina del browser.
- Rust di scacchi non sa nulla. La pagina non può scrivere fuori dalla cartella dati, scaricare da siti fuori catalogo, né avviare programmi che l'utente non ha installato o scelto.
- La barra del titolo è nella pagina (`src/lib/winbar.ts`, `src/ui/WinButtons.svelte`). Su Linux GTK tiene ombra e bordi (`hide_titlebar` in `main.rs`); su macOS restano i pulsanti del sistema.
- Su Linux richiede WebKitGTK 4.1. Windows e macOS: il codice li prevede, ma vanno costruiti su quei sistemi e non sono mai stati provati.
- La cache di compilazione sta in `~/.cache/chess-gui-tauri` e può diventare di qualche GB: si può cancellare.

## Test

    npm test                 # logica, motori, server, installazione: pochi secondi
    npm run test:e2e         # la finestra vera, sull'app già costruita in pronto/ (Linux; servono mutter e WebKitWebDriver)
    npm run test:all         # tipi + tutto
    npm run test:coverage    # quali righe restano scoperte
    CHESS_APP=/percorso/chess-gui npm run test:e2e   # su un altro eseguibile
    scripts/costruisci.sh cargo test                 # la parte Rust
    scripts/costruisci.sh cargo test -- --ignored    # l'unico che esce in rete: un download vero da GitHub

- Nessun test esce in rete: i download arrivano da un server locale.
- Quasi tutti usano `test/support/fake-uci.mjs`, un finto motore deterministico che si può far crashare, tacere o insistere.
  `aux.test.ts`, `engine.test.ts` e l'ultimo di `human.test.ts` usano i binari veri in `engines/`, e si saltano se mancano.
- `test/fixtures/` contiene output registrati dai motori veri.
- La finestra dei test vive in un compositore invisibile. `CHESS_DATA=cartella` fa partire l'app in modo prova: altri dati, nessuna rete esterna, nessuna finestra di sistema.

## Motori

Si gestiscono da **Gestisci motori**: download, aggiornamenti, reti per Leela e Maia, motori aggiunti dal disco, thread e memoria.

- Il catalogo è in `core/catalog.ts`: solo release ufficiali, con i file per ogni sistema dal più veloce al più compatibile.
- Un eseguibile si installa solo se corrisponde allo SHA-256 pubblicato su GitHub (o fissato in `tested.json` da `npm run provata`, se il progetto non lo pubblica) e supera un collaudo (si presenta e gioca una mossa legale del suo gioco).
- Archivi: zip, tar.gz e 7z (Pikafish). Nell'app li apre Rust (`sevenz-rust2` per il 7z), nel server Node `7z-wasm`.
  Le reti non hanno una firma pubblicata: se ne controllano integrità e formato.
- Lc0 non ha un eseguibile ufficiale per Linux: lì va indicato un `lc0` già presente; le reti si scaricano comunque.
  Per compilarne uno dai sorgenti ufficiali (solo CPU, serve Podman): `scripts/lc0-linux.sh`.
- Le reti Maia giocano con un solo nodo: con la ricerca smetterebbero di imitare una persona.
- «Chi la trova?» mostra la probabilità di ogni mossa per livello (`core/human.ts`). Elo di Lichess, che di solito è più alto di quello FIDE.
- `core/tested.json` fissa la versione provata di ogni motore: è quella che l'app installa, senza chiedere nulla a GitHub.
  Le più nuove compaiono come "Prova la …" e si può tornare indietro. Dopo averne verificata una: `npm run provata -- stockfish`.
- "Valore pezzi" confronta le case con `eval`, che non è UCI standard. Il collaudo lo controlla: se cambia formato spariscono solo ▲▼ e il confronto, il resto usa normali ricerche.
- Il valore viene da una ricerca di 10.000 nodi senza il pezzo, non da `eval`: quella statica a inizio partita dà 4,9 alla donna bianca e 8,8 alla nera, solo perché muove il Bianco. `eval` serve solo per confrontare le case fra loro.
- Il metro non è il valore da manuale: oltre un certo vantaggio la scala di Stockfish si schiaccia, e a inizio partita donna e torre risultano vicine. ▲▼ confrontano il pezzo con sé stesso su una casa media.
- Passando su un pezzo si vede perché vale così: lo si prova su tutte le altre case libere e si separa quanto conta la casa da quanto conta il tipo di pezzo. Togliere gli altri pezzi uno alla volta invece non spiega nulla: domina lo squilibrio di materiale.
- Ogni motore ha le sue impostazioni: thread, memoria e le opzioni UCI che dichiara. Non influenzano controprova, minaccia e revisione.
- **Tablebase Syzygy** (`core/tablebase.ts`): fino a 5 pezzi (290 file, 1 GB) e 6 pezzi (730 file, 160 GB), da `tablebase.lichess.ovh`. Nome, dimensione e SHA-256 di ogni file sono in `core/syzygy.json`, scritto da `node scripts/syzygy.ts` con gli elenchi che Lichess pubblica. Ogni file va in `tablebase/` appena controllato: un download interrotto riprende dal file dopo. I motori di scacchi ricevono `SyzygyPath` (Leela `SyzygyPaths`), salvo Maia e chi ne ha già una sua; sotto il punteggio compare «Tablebase: vince il …» o «è patta» quando la posizione ci sta e il motore le ha usate (`tbhits`). Stockfish scrive queste vittorie `cp 20000` meno le semimosse: l'app le mostra `+TB`.
- **Aperture** (`shared/openings.ts`): l'elenco di Lichess in `shared/openings.json` (ECO, nome, mosse in UCI), scritto da `node scripts/aperture.ts`, che controlla che ogni linea sia legale. All'apertura della prima partita di scacchi si costruisce l'indice per posizione (pezzi, tratto, arrocchi: valgono le trasposizioni), circa 0,2 s.
- L'elenco delle versioni resta in cache sei ore: GitHub concede 60 richieste l'ora per indirizzo IP.
- I dati stanno nella cartella dell'utente (su Linux `~/.config/chess-gui`); con `npm start` in `data/`.
- `engines.json` serve solo in sviluppo, per importare al primo avvio i binari in `engines/`.

## Giocare contro il computer

«Gioca», in alto: si sceglie l'avversario, il colore e se partire dall'inizio o dalla posizione sulla scacchiera.

- **Maia** (un livello da 1100 a 1900) gioca come una persona: estrae la mossa con le probabilità della rete, tolte quelle sotto il 5% (`core/opponent.ts`).
- **Stockfish** a forza limitata (`UCI_LimitStrength` e `UCI_Elo`, da 1320 a 3190) o piena; gli altri motori a piena forza, con le loro impostazioni. Un secondo a mossa, in un processo a parte.
- Durante la partita niente analisi, barra, frecce, minaccia, valore pezzi e schede; tasti solo per muoversi fra le mosse e girare la scacchiera. Incollare o trascinare una partita non fa nulla.
- Fine: matto, stallo, materiale insufficiente, tripla ripetizione e 50 mosse (applicate da sole), abbandono (con conferma). Poi rivincita a colori invertiti, oppure analisi della partita.
- «Annulla mossa» toglie l'ultima mossa propria e la risposta. La partita in corso si ritrova riaprendo l'app.

## Tasti

← → mosse · ↑ ↓ inizio/fine · 1–8 gioca la linea n · A pausa · M minaccia · V valore pezzi · U scheda «Chi la trova?» · F gira.
FEN e PGN si incollano o si trascinano ovunque nella pagina.

## Cosa fanno davvero i motori, e come si comporta la GUI

| Osservato nei log | Scelta |
|---|---|
| Le righe `lowerbound`/`upperbound` hanno spesso una PV di 1-2 mosse | Non sostituiscono mai la variante buona: appaiono a lato come dubbio in corso |
| Lo stesso punteggio vale probabilità diverse da un motore all'altro | Fra motori si confrontano mosse e posti in classifica, non i centesimi |
| Con un matto trovato arrivano ~250 righe in pochi ms | Il server le accorpa e aggiorna al massimo ogni 80 ms |
| Il `bestmove` può contraddire l'ultima PV, o venire da una ricerca meno profonda | Viene segnalato |
| Stockfish 19 multi-thread può proporre una mossa che prende matto in 2 | Controprova: si gioca la mossa e si cerca dalla posizione dopo |
| Lc0 riusa memoria e albero quando si cambia rete o si torna indietro: livelli diversi davano numeri identici | `ucinewgame` prima di ogni domanda a Maia |
| Lc0 appiattisce le probabilità (temperatura 1,359) | Per Maia si usa 1, come nell'addestramento |
| PlentyChess 8 va in segfault se la posizione è uno stallo | Ogni posizione è validata prima di raggiungere un motore |
| Reckless 0.9 ignora uno `stop` che arriva subito dopo il `go` | Lo `stop` viene ripetuto finché il motore non risponde |
| Viridithas e GNU Chess non hanno MultiPV; alcuni non danno WDL | L'interfaccia mostra solo ciò che il motore sa dare |

Posizione del matto mancato: `4kb1r/p2B1ppp/4qn2/4p1B1/4P3/1Q6/PPP2PPP/2KR4 b k - 0 15`

L'app desktop non apre porte: finestra e motori si parlano dentro il programma. In versione browser il server ascolta solo su 127.0.0.1 e rifiuta richieste da altre origini. chessground e chessops sono GPL-3.0:
se distribuisci il programma, va distribuito con la stessa licenza.
