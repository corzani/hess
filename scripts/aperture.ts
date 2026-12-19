/**
 * Scrive shared/openings.json: i nomi delle aperture di Lichess (lichess-org/chess-openings, pubblico dominio / CC0),
 * con le mosse già in UCI e controllate. Si lancia a mano quando si vuole aggiornare l'elenco:
 *   node scripts/aperture.ts
 */
import { writeFileSync } from 'node:fs';
import { parseUci } from 'chessops/util';
import { stdUci } from '../shared/games/chess.ts';
import { parseSan } from 'chessops/san';
import { Chess } from 'chessops/chess';

const BASE = 'https://raw.githubusercontent.com/lichess-org/chess-openings/master/';
const out: [string, string, string][] = [];
for (const vol of ['a', 'b', 'c', 'd', 'e']) {
  const r = await fetch(`${BASE}${vol}.tsv`, { headers: { 'user-agent': 'chess-gui' } });
  if (!r.ok) throw new Error(`${vol}.tsv: il server ha risposto ${r.status}`);
  const [head, ...rows] = (await r.text()).trim().split('\n');
  if (head !== 'eco\tname\tpgn') throw new Error(`${vol}.tsv: colonne cambiate (${head})`);
  for (const row of rows) {
    const [eco, name, pgn] = row.split('\t');
    const pos = Chess.default(), ucis: string[] = [];
    for (const san of pgn.split(/\s+/).filter(w => !/^\d+\.+$/.test(w))) {
      const m = parseSan(pos, san);
      if (!m) throw new Error(`${name}: mossa non valida ${san}`);
      ucis.push(stdUci(pos, m)); pos.play(m); // arrocco e1g1, come nel resto dell'app
    }
    if (!/^[A-E]\d\d$/.test(eco) || !name || !ucis.length || !ucis.every(u => parseUci(u))) throw new Error(`riga strana: ${row}`);
    out.push([eco, name, ucis.join(' ')]);
  }
}
writeFileSync(new URL('../shared/openings.json', import.meta.url), '[\n' + out.map(r => JSON.stringify(r)).join(',\n') + '\n]\n');
console.log(`${out.length} aperture`);
