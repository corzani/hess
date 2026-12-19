/**
 * Writes shared/openings.json: the Lichess opening names (lichess-org/chess-openings, public domain / CC0),
 * with the moves already in UCI and checked. Run by hand to update the list:
 *   node scripts/openings.ts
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
  if (!r.ok) throw new Error(`${vol}.tsv: the server answered ${r.status}`);
  const [head, ...rows] = (await r.text()).trim().split('\n');
  if (head !== 'eco\tname\tpgn') throw new Error(`${vol}.tsv: columns changed (${head})`);
  for (const row of rows) {
    const [eco = '', name = '', pgn = ''] = row.split('\t');
    const pos = Chess.default(), ucis: string[] = [];
    for (const san of pgn.split(/\s+/).filter(w => !/^\d+\.+$/.test(w))) {
      const m = parseSan(pos, san);
      if (!m) throw new Error(`${name}: invalid move ${san}`);
      ucis.push(stdUci(pos, m)); pos.play(m); // castling e1g1, as in the rest of the app
    }
    if (!/^[A-E]\d\d$/.test(eco) || !name || !ucis.length || !ucis.every(u => parseUci(u))) throw new Error(`odd row: ${row}`);
    out.push([eco, name, ucis.join(' ')]);
  }
}
writeFileSync(new URL('../shared/openings.json', import.meta.url), '[\n' + out.map(r => JSON.stringify(r)).join(',\n') + '\n]\n');
console.log(`${out.length} openings`);
