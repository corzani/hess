# Specifiche

Cosa è stato chiesto e deciso finora. Come si usa e com'è fatto: [README.md](README.md).
Aggiornare questo file quando cambia una decisione.

## Obiettivo

Una GUI di analisi scacchistica migliore di quelle esistenti, costruita guardando cosa scrivono davvero i motori (Stockfish e gli altri) e cosa serve a chi analizza.

## Piattaforma

- **App desktop: solo Tauri** (Rust + WebView del sistema). Leggera: ~3 MB da scaricare, ~7 MB installata. Si costruisce con `npm run dist` (in Podman) → `pronto/`: programma, `.deb`, `.rpm`.
- **Electron è stato tolto** (dicembre 2026): codice, pacchetti, build e test. Non va reintrodotto. Il progetto è stato poi riordinato come un solo progetto (non più una parte "principale" e una cartella `tauri/`).
- Funziona anche nel browser (`npm start`, http://localhost:5180): stesso codice, server Node con WebSocket.
- Il codice di scacchi è uno solo, in TypeScript (`src/`, `shared/`, `core/`). Solo ciò che parla col computer cambia: `host/node` per il browser, `host/tauri` per l'app. Rust fa file, download, processi e finestra; di scacchi non sa nulla. Non riscrivere le librerie di scacchi in Rust.
- Linux provato (Fedora). Windows (10 e 11) e macOS: previsti nel codice, mai costruiti né provati.
- Licenza GPL-3.0 (chessground e chessops sono GPL).

## Motori

- **Gestione dentro l'app** ("Gestisci motori"): si sceglie un motore dall'elenco, e solo allora compaiono impostazioni e pulsante per installarlo. Scarica da sé motori e reti neurali (Leela, Maia).
- Catalogo: Stockfish, Leela Chess Zero, Stormphrax, PlentyChess, Viridithas, Reckless, Berserk. Reti Leela (T1, T3, BT3, BT4) e Maia 1100–1900.
- **Versione fissa e provata** per ogni motore (`core/tested.json`): l'app installa quella senza chiedere nulla a GitHub. L'interfaccia dipende da versione e opzioni del motore: una versione nuova (es. Stockfish 20 con opzioni nuove) compare come "Prova la …", e dopo averla verificata si fissa con `npm run provata -- <motore>`.
- Niente raffiche di richieste a GitHub: elenco versioni in cache 6 ore.
- Sicurezza: eseguibile installato solo se lo SHA-256 corrisponde a quello di GitHub e supera un collaudo (si presenta e gioca una mossa).
- Lc0 su Linux non ha un eseguibile ufficiale: si indica un `lc0` già presente, o si compila con `scripts/lc0-linux.sh`.
- Si possono aggiungere motori dal disco. Ogni motore ha le sue impostazioni (thread, memoria, opzioni UCI che dichiara).

## Analisi

- Più motori insieme, scelti dalla barra in alto; i thread si dividono. I punteggi sono sempre dal punto di vista del Bianco.
- Fra motori si confrontano mosse e posizione in classifica, non i centesimi.
- Comportamenti strani dei motori gestiti (vedi la tabella nel README): righe lowerbound/upperbound, bestmove che contraddice la PV, matto mancato (→ **controprova**: si gioca la mossa e si cerca dopo), crash su stalli, `stop` ignorati.
- **Minaccia** (M): cosa farebbe l'avversario se toccasse a lui.
- **Valore pezzi** (V): valore di ogni pezzo nella posizione (ricerca da 10.000 nodi senza il pezzo, non `eval` statica). Passando su un pezzo si spiega il perché (quanto conta la casa e quanto il tipo di pezzo). Non chiamarlo "raggi X": negli scacchi vuol dire altro.
- Schede in basso a destra: **Chi la trova?** (probabilità di ogni mossa per livello Maia), **Confronto**, **Nel tempo**, **Partita** (revisione dell'intera partita).
- **Maia** = mosse umane per Elo (Lichess, 1100–1900). Un solo nodo (con la ricerca smetterebbe di imitare), temperatura 1, `ucinewgame` prima di ogni domanda. Le frecce Maia sono **piene, non tratteggiate**, e si devono vedere **tutte**.
- FEN e PGN si incollano o trascinano ovunque; importazione, copia PGN/FEN, nuova partita, varianti.

## Interfaccia

- Spazio usato bene, niente roba ammassata: tre colonne allineate a tutta altezza
  - sinistra: scacchiera + comandi (⏮ ◀ ▶ ⏭, Gira | Minaccia, Valore pezzi);
  - centro: Analisi (giudizio + un riquadro per motore);
  - destra: Partita (mosse in due colonne) e le schede.
- **Barra in alto orizzontale** con motori, Linee, Tempo, Pausa e "Gestisci motori".
- **Barra del titolo personalizzata** (come VS Code): è nella pagina, con pulsanti riduci/ingrandisci/chiudi; si trascina, doppio clic ingrandisce. Su Linux restano ombra e bordi per ridimensionare; su macOS restano i pulsanti del sistema.
- La finestra si riapre con la stessa dimensione.
- Tasti: ← → mosse · ↑ ↓ inizio/fine · 1–8 gioca la linea n · A pausa · M minaccia · V valore pezzi · U «Chi la trova?» · F gira.
- Testi in italiano, semplici.

## Dati

- Cartella dell'utente: su Linux `~/.config/chess-gui` (motori, reti, `motori.json`, `versioni.json`, dimensione finestra). Partita e preferenze dell'interfaccia nel localStorage della pagina.
- `CHESS_DATA=cartella` = modalità prova: altri dati, niente rete esterna, niente finestre di sistema.

## Test

- Test automatici per tutto: `npm test` (logica, motori, server, installazione), `npm run test:e2e` (la finestra vera di Tauri, pilotata con WebKitWebDriver in un compositore invisibile), `scripts/costruisci.sh cargo test` (Rust).
- Le prove **non escono in rete** (download da un server locale, niente GitHub), usano un finto motore deterministico (`test/support/fake-uci.mjs`) o lo Stockfish locale, e non mostrano finestre.
- Mai toccare i dati veri in `~/.config/chess-gui` durante le prove.

## Da fare

- **Giocare contro il computer** (chiesto, non ancora iniziato). Idea:
  - avvio da un pulsante "Gioca": avversario (Maia a un livello = gioca come una persona, sceglie in base alle probabilità; Stockfish a forza limitata con `UCI_LimitStrength`/`UCI_Elo` 1320–3190, o al massimo), colore (bianco/nero/a caso), dalla posizione iniziale o da quella attuale. Senza orologio nella prima versione;
  - durante la partita niente aiuti: analisi ferma, niente barra, frecce, minaccia, valore pezzi, schede; al posto dell'analisi un pannello "Tocca a te" / "Sta pensando…", Annulla mossa, Abbandona;
  - fine: matto, stallo, materiale insufficiente, ripetizione, 50 mosse, abbandono; risultato, "Rivincita" e "Analizza partita";
  - protocollo: nuovo messaggio per chiedere la mossa al computer, con un processo motore suo.
- Proposte ancora senza risposta: angoli arrotondati in alto alla finestra; schede sotto Analisi quando c'è un solo motore; frecce Maia più o meno trasparenti secondo la probabilità; provare Maia-3; modalità portabile; build Windows tramite GitHub; includere Lc0 nel pacchetto.
