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
- Catalogo scacchi: Stockfish, Leela Chess Zero, Stormphrax, PlentyChess, Viridithas, Reckless, Berserk. Reti Leela (T1, T3, BT3, BT4) e Maia 1100–1900.
- Catalogo xiangqi: Pikafish (archivio `.7z` con la rete accanto; conta le traverse da 0, l'app traduce) e Fairy‑Stockfish 14.0.1 XQ (rete già dentro; riceve `UCI_Variant xiangqi`). Il gestore mostra solo i motori del gioco in uso.
- Catalogo shogi: Fairy‑Stockfish (con `UCI_Variant shogi`, valutazione classica).
- Varianti degli scacchi (di Lichess e le altre di Fairy‑Stockfish): Fairy‑Stockfish (con `UCI_Variant` uguale al nome della variante, valutazione classica). Stockfish normale conosce solo scacchi e Fischer Random.
- Dama internazionale: **Scan** (Fabien Letouzey, GPL, versione di lidraughts). Non pubblica eseguibili: lo compila `scripts/scan-linux.sh` (Podman) e lo si aggiunge con «Aggiungi da file»; il gestore lo spiega. Parla **Hub**: l'app lo avvia con l'argomento `hub` e traduce protocollo, posizioni (51 caratteri), mosse (32-28, prese 28x19x23), punteggi (pedine, ±99.xx = fine partita) e tempo. Sempre `go analyze` (niente libro), e la mossa migliore si prende dalla linea, perché in analisi Scan chiude con una mossa rapida. Variante forzata a `normal`. Una sola linea (Scan non ha MultiPV), niente livelli di forza.
- **Un programma che serve più giochi si scarica una volta** (Fairy‑Stockfish per xiangqi, shogi e le varianti degli scacchi): installarlo per un gioco lo installa per tutti, gli aggiornamenti valgono per tutti, e il file si cancella solo quando nessun gioco lo usa più. Le copie doppie di prima si riducono a una all'avvio. Un gioco nuovo servito da un file già installato (le varianti degli scacchi per chi aveva Fairy‑Stockfish) risulta installato da subito, senza scaricare; se l'utente lo toglie da un gioco, l'app se lo ricorda e non lo rimette da sola. YaneuraOu su GitHub esce solo per Windows (versioni a rete neurale) e le versioni classiche vogliono una valutazione scaricata altrove: per lui e gli altri motori **USI** c'è «Aggiungi da file». L'app riconosce da sola un motore USI (non risponde a `uci`, risponde a `usi`) e traduce protocollo, posizioni (SFEN), case (7g7f ↔ c3c4), paracadutaggi (P*5e ↔ P@e5) e tempo (`byoyomi`).
- **Versione fissa e provata** per ogni motore (`core/tested.json`): l'app installa quella senza chiedere nulla a GitHub. L'interfaccia dipende da versione e opzioni del motore: una versione nuova (es. Stockfish 20 con opzioni nuove) compare come "Prova la …", e dopo averla verificata si fissa con `npm run provata -- <motore>`.
- Niente raffiche di richieste a GitHub: elenco versioni in cache 6 ore.
- Sicurezza: eseguibile installato solo se lo SHA-256 corrisponde a quello di GitHub e supera un collaudo (si presenta e gioca una mossa legale nella posizione iniziale del suo gioco). Se il progetto non pubblica lo SHA-256 (Fairy‑Stockfish), lo calcola `npm run provata` e lo fissa in `tested.json`; le versioni più nuove senza firma non si installano.
- Un motore aggiunto dal disco è di scacchi, salvo Pikafish (riconosciuto dal nome), che è di xiangqi, i motori USI, che sono di shogi, e i motori Hub, che sono di dama (Scan si riconosce dal nome; gli altri si provano dopo UCI e USI).
- **Tablebase Syzygy** (dicembre 2026), solo per gli scacchi: voce «Tablebase» in «Gestisci motori», con «Finali fino a 5 pezzi» (1 GB) e «Finali con 6 pezzi» (160 GB, si portano dietro le altre). Gratis e libere; si scaricano da Lichess, che ne pubblica anche gli SHA-256: l'app li tiene scritti e accetta solo file identici. Un download interrotto riprende da dove era arrivato. Le ricevono da sole tutti i motori di scacchi, non Maia (deve sbagliare come una persona). Quando la posizione ci sta, l'analisi scrive «Tablebase: vince il Bianco/Nero» o «è patta», e il punteggio di una vittoria da tablebase è `+TB`. Niente servizio online di Lichess (manderebbe fuori le posizioni e senza rete non va). Atomica e antiscacchi hanno tablebase loro: per ora no.
- Lc0 su Linux non ha un eseguibile ufficiale: si indica un `lc0` già presente, o si compila con `scripts/lc0-linux.sh`.
- Si possono aggiungere motori dal disco. Ogni motore ha le sue impostazioni (thread, memoria, opzioni UCI che dichiara).

## Analisi

- Più motori insieme, scelti dalla barra in alto; i thread si dividono. I punteggi sono sempre dal punto di vista del Bianco.
- Fra motori si confrontano mosse e posizione in classifica, non i centesimi.
- Comportamenti strani dei motori gestiti (vedi la tabella nel README): righe lowerbound/upperbound, bestmove che contraddice la PV, matto mancato (→ **controprova**: si gioca la mossa e si cerca dopo), crash su stalli, `stop` ignorati.
- **Minaccia** (M): cosa farebbe l'avversario se toccasse a lui.
- **Valore pezzi** (V): valore di ogni pezzo nella posizione (ricerca da 10.000 nodi senza il pezzo, non `eval` statica). Passando su un pezzo si spiega il perché (quanto conta la casa e quanto il tipo di pezzo). Non chiamarlo "raggi X": negli scacchi vuol dire altro.
- **Aperture** (dicembre 2026), solo scacchi normali (non Fischer Random): elenco di Lichess (`lichess-org/chess-openings`, 3865 aperture, pubblico dominio), **nomi in inglese come su Lichess**, tutto dentro l'app senza rete (niente statistiche online dei maestri). Sopra le mosse il codice ECO e il nome dell'ultima apertura lungo la linea; scheda «Aperture» con il nome della posizione, le mosse di teoria da lì (prima quelle con più linee dietro; «→» se portano verso un nome più avanti) che si giocano con un clic, e «Fuori dal libro da …» con il ritorno all'ultima posizione con nome. Le trasposizioni valgono. «Copia PGN» aggiunge `[ECO]` e `[Opening]` se mancano (non nel salvataggio).
- Schede in basso a destra: **Chi la trova?** (probabilità di ogni mossa per livello Maia), **Confronto**, **Nel tempo**, **Partita** (revisione dell'intera partita).
- **Maia** = mosse umane per Elo (Lichess, 1100–1900). Un solo nodo (con la ricerca smetterebbe di imitare), temperatura 1, `ucinewgame` prima di ogni domanda. Le frecce Maia sono **piene, non tratteggiate**, e si devono vedere **tutte**.
- FEN e PGN si incollano o trascinano ovunque; importazione, copia PGN/FEN, nuova partita, varianti.

## Giochi

- All'avvio una finestra chiede **a che cosa giochi**: Scacchi, Scacchi grandi, Xiangqi, Shogi, Dama. Il gioco dell'ultima volta ha già il fuoco (basta Invio). Prima della scelta nessun motore lavora.
- **Prima il gioco, poi la variante**: un gioco con varianti (per ora gli scacchi: Classici, Fischer Random) chiede «quale variante?» in un secondo passo, con «Indietro» (anche Esc); l'ultima variante scelta ha il fuoco. I giochi senza varianti si aprono subito. Ogni variante ha la sua partita salvata (le preferenze restano del gioco). Lì andrà anche la dama italiana.
- Si cambia gioco quando si vuole col pulsante a quattro quadrati in alto («Cambia gioco»): i motori si fermano, e tornando si ritrova la partita.
- Ogni gioco ha partita e preferenze sue (gli scacchi tengono quelle di prima).
- Il codice di scacchi è dietro un'interfaccia comune (`Rules` in `shared/games/`): regole, notazione, fine partita, formato. Per xiangqi e shogi si aggiungerà un'altra implementazione, non un'altra app.
- Maia e «Valore pezzi» esistono solo per gli scacchi: negli altri giochi non compaiono.
- Shogi: il Sente («white» per l'app) è in basso e muove per primo. Mosse in notazione occidentale (Hodges: `P-7f`, `Bx2b+`, `B*5e`). Pezzi a cuneo coi kanji, quelli del Gote girati, i promossi in rosso; i pezzi in mano in una riga sopra (Gote) e sotto (Sente), col numero. Entrando nella zona si sceglie «Promuovi» / «Non promuovere»; quando è obbligata, nessuna domanda. Vietato dare matto paracadutando un pedone (ffish lo permetterebbe: lo toglie l'app). Sennichite (quattro ripetizioni) è patta, ma chi ripete dando sempre scacco perde.
- Shogi, formati: si incollano SFEN (anche `position sfen … moves …`), KIF (partenza normale, linea principale) e CSA; «Copia SFEN» al posto di «Copia FEN»; la partita si salva e si copia in PGN con `[Variant "shogi"]`.
- **Fischer Random (Chess960)**: variante degli scacchi, scelta all'avvio (non un pulsante nell'analisi: si vedeva male). «Nuova» dà una posizione a caso (mai la 518, la normale); sopra le mosse «Fischer Random n. …» con «Scegli numero» (0–959, numerazione di Scharnagl). «Gioca» parte da una nuova a caso o da quella sulla scacchiera, e la rivincita riparte dalla stessa. L'arrocco si fa portando il re sulla torre, come su Lichess, e l'app lo scrive «re prende torre» (b1h1) in ogni posizione 960; nelle posizioni normali resta e1g1. I motori di scacchi ricevono le posizioni 960 con `UCI_Chess960` acceso e l'arrocco «re prende torre», tradotto dall'app in entrata e in uscita. PGN con `[Variant "Chess960"]` e la FEN.
- **Varianti di Lichess** (crazyhouse, atomica, re della collina, tre scacchi, orda, corsa dei re, antiscacchi): fra le varianti degli scacchi all'avvio, ma ognuna è un gioco a sé (regole, motori e partita suoi). Regole di chessops, le stesse di Lichess; le posizioni si scrivono come le scrive Fairy‑Stockfish (pezzi in mano tra [ ], scacchi da dare `3+3`), controllato col programma vero. Scacchiera e pezzi degli scacchi. Crazyhouse: i pezzi in mano in una riga sopra e una sotto, col numero; si rimettono trascinandoli o con clic sul pezzo e poi sulla casa, scritti `P@e6`; se la mossa non è legale la scacchiera torna com'era. Tre scacchi: sopra le mosse «Scacchi da dare per vincere». Antiscacchi: si promuove anche a re. PGN con `[Variant "…"]` come Lichess. Maia e «Valore pezzi» no.
- **Altre varianti di Fairy‑Stockfish** (dicembre 2026, «tutto il resto» tranne la dama): si fanno quelle che conoscono sia ffish (regole) sia Fairy‑Stockfish (motore), a gruppi. Un solo modulo di regole per tutte (`shared/games/fairy.ts`, una riga di dati per variante: nome, regola in una frase, partenza, pezzi coi nomi italiani, pezzi in mano); scacchiera di chessgroundx della misura giusta, a scacchi come quella degli scacchi. Pezzi: quelli degli scacchi; i pezzi composti col secondo pezzo piccolo accanto (arcivescovo = alfiere col cavallino, cancelliere = torre col cavallino, amazzone = donna col cavallino); i pochi senza somiglianze (cavalletta, cannone ed elefante dello Shako) un gettone con la lettera. Promozione e pezzo che entra nel Seirawan: si sceglie dai disegni, con «Nessuno» se si può non farlo entrare. Fine partita: matto, stallo (dove vale la vittoria, scritto chi vince), lo scopo della variante con la sua frase («Quinto scacco», «Estinto un tipo di pezzo», «Preso un re»…), ripetizione, 50 mosse. PGN con `[Variant "<nome di Fairy‑Stockfish>"]`. Controllate tutte col programma vero: linee legali e mosse valide in partita.
  - Gruppo 1, fatto: fra le varianti degli Scacchi cinque scacchi, senza arrocco, Armageddon, perdenti, giveaway, suicidio, Codrus, estinzione, reuccio, tre re, atomica senza scacco, coregale, Nuova Zelanda, Hoppel‑Poppel, cavaliere, cavalletta, quasi scacchi, amazzone, Čigorin, Knightmate, Seirawan, S‑House, Loop, Chessgi, cavallo in tasca, piazzamento, Gardner 5×5, Los Alamos 6×6. Nuova scheda **Scacchi grandi**: Capablanca (per prima), Capahouse, Gothic, Embassy, Janus, Centauro, Cancelliere 9×9, Moderni 9×9, Grand 10×10, Shako 10×10.
  - Da fare: gruppo 2, scacchi antichi e asiatici (makruk, cambogiani, makpong, ASEAN, ai‑wok, sittuyin, shatranj, chaturanga, shatar, courier); gruppo 3, famiglia dello xiangqi (janggi, minixiangqi, manchu) e dello shogi (minishogi, kyoto, dobutsu, gorogoro, judkins, tori, euroshogi, okisaki, sho‑shogi, micro); forse giochi astratti (ataxx, breakthrough, clobber, jesonmor). Fuori: bughouse (due scacchiere), Capablanca Random, Opulent e Ten Cubed (pezzi troppo strani per ora), yarishogi (ffish non lo conosce).
- Dama internazionale (10×10, regole FMJD): regole scritte nell'app (nessuna libreria le conosce), verificate col perft dalla posizione iniziale e confrontate con Scan su migliaia di posizioni. Presa obbligatoria e del maggior numero di pezzi, dame volanti, pezzi presi tolti a fine presa, promozione solo a fine mossa. Patte: tripla ripetizione, 25 mosse a testa di sole dame, una dama contro tre pezzi (16 mosse) o contro due o meno (5 mosse). Chi non può muovere perde. Case numerate 1–50 disegnate sulla scacchiera (girano con lei); mosse scritte 32-28 e 28x19, con tutte le case toccate quando due prese vanno dalla stessa casa alla stessa casa (e allora si sceglie quali pezzi prendere). Posizioni in FEN della dama (`W:W31-50:B1-20`), partite in PDN (`[GameType "20"]`, risultati 2-0, 0-2, 1-1), «Copia PDN». Una presa che torna sulla casa di partenza non si può fare col mouse.
- Ogni motore riceve solo posizioni del suo gioco. Minaccia, controprova e revisione usano Stockfish negli scacchi e il primo motore installato negli altri giochi.
- Nella partita contro il computer, chi dichiara `UCI_Elo` (Stockfish, Fairy‑Stockfish) ha i livelli; gli altri giocano a piena forza.
- Piano: fase 1 (scelta del gioco e codice generico) fatta; fase 2 xiangqi (regole con ffish.js, scacchiera chessgroundx, motori Pikafish e Fairy‑Stockfish) fatta; fase 3 shogi (protocollo USI, YaneuraOu e Fairy‑Stockfish, formati SFEN/KIF/CSA) fatta; fase 4 dama internazionale (regole nostre, protocollo Hub, Scan, PDN) fatta. Poi: Fischer Random (fatto), varianti di Lichess con Fairy‑Stockfish (fatto), le altre varianti di Fairy‑Stockfish (in corso, a gruppi). La dama italiana e inglese: per ora no (l'utente ha detto di lasciarla stare). UCCI per ora no: i motori di oggi parlano UCI.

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

## Giocare contro il computer

- Pulsante «Gioca» nella barra in alto. Si sceglie: avversario (Maia a un livello = come una persona, estrae la mossa con le probabilità della rete; Stockfish a forza limitata con `UCI_LimitStrength`/`UCI_Elo` 1320–3190 o piena; altri motori a piena forza), colore (bianco/nero/a caso), partenza (iniziale o la posizione sulla scacchiera).
- Durante la partita niente aiuti: analisi ferma, niente barra, frecce, minaccia, valore pezzi, schede. Al posto dell'analisi il pannello della partita: «Tocca a te» / «… sta pensando», Annulla mossa, Abbandona (con conferma). In alto «Torna all'analisi».
- Fine automatica: matto, stallo, materiale insufficiente, tripla ripetizione, 50 mosse; più l'abbandono. Poi «Rivincita» (colori invertiti), «Analizza la partita» (scheda Partita e revisione), «Nuova partita».
- PGN con Event, Date, giocatori («Tu» e l'avversario) e risultato. La partita in corso si ritrova riaprendo l'app.
- Messaggi `play` → `played`; il motore avversario ha un processo suo. Senza orologio, per ora.

## Da fare

- Possibili aggiunte al gioco: orologio, suggerimento a richiesta, scelta del tempo per mossa.
- Proposte ancora senza risposta: angoli arrotondati in alto alla finestra; schede sotto Analisi quando c'è un solo motore; frecce Maia più o meno trasparenti secondo la probabilità; provare Maia-3; modalità portabile; build Windows tramite GitHub; includere Lc0 nel pacchetto. Proposte di dicembre 2026: esercizi dai propri errori (la revisione ripropone le mosse sbagliate), libro delle aperture, esportare posizione come immagine e partita come GIF, fork di Fairy‑Stockfish con le versioni compilate in automatico (serve per il duck chess).
- Xiangqi e shogi (vedi «Giochi»): come per gli scacchi, analisi e partita contro il computer, ognuno con i suoi motori e formati. Fatte tutte e tre le fasi. Per lo shogi mancano: partenze con handicap e posizioni disegnate nei KIF/CSA, varianti dei KIF, copia in KIF, notazione giapponese delle mosse, l'*impasse* (jishogi).
- **Dama italiana e inglese (8×8)**: non c'è un motore affidabile (quelli forti sono chiusi e per Windows; su GitHub solo progetti piccoli e recenti) e Scan non si adatta (scacchiera, regole e 4 milioni di pesi imparati sono del 10×10). Deciso: regole nostre e un motore nostro dentro l'app, con le idee di ricerca di Scan (GPL); più avanti una valutazione imparata giocando contro sé stesso. Nella scelta: Dama → Italiana / Inglese / Internazionale. Scan potrebbe avere un livello di forza (`level handicap` della versione di lidraughts).
- **Cờ úp / jieqi** (xiangqi coi pezzi coperti): rimandato. Motori UCI esistono (Maskfish, AB-JChess, dal ramo `jieqi_old` di Pikafish; tutti col pezzo scoperto in coda alla mossa, `a3a4P`), ma sono progetti di pochi mesi con una persona sola: troppo rischio di codice malevolo per scaricarne i programmi.
- **Gabbia per i motori** (idea): avviarli su Linux senza rete e senza accesso ai file dell'utente, così anche un motore malevolo o compromesso non può fare danni.
