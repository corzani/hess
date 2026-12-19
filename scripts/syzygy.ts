/**
 * Writes core/syzygy.json: the Syzygy tablebase files (3-4-5 and 6 pieces) with size and SHA-256,
 * taken from the lists Lichess publishes next to the files. Run by hand, once:
 *   node scripts/syzygy.ts
 * The app then accepts only files identical to these.
 */
import { writeFileSync } from 'node:fs';
import { field } from '../shared/fp.ts';

const BASE = 'https://tablebase.lichess.ovh/tables/standard/';
const get = async (name: string) => {
  const r = await fetch(BASE + name, { headers: { 'user-agent': 'chess-gui' } });
  if (!r.ok) throw new Error(`${name}: the server answered ${r.status}`);
  return r.text();
};
const bytes = new Map((await get('bytes.tsv')).trim().split('\n').map(l => { const [n, f = ''] = l.split('\t'); return [f, Number(n)] as const; }));
const out: Record<'345' | '6', [string, number, string][]> = { '345': [], '6': [] };
for (const l of (await get('sha256')).trim().split('\n')) {
  const [sha = '', name = ''] = l.split(/\s+/);
  const men = field(name, 0, '.').replace('v', '').length;
  const set = men <= 5 ? '345' : men === 6 ? '6' : null;
  if (!set) continue;
  const size = bytes.get(name);
  if (!size || !/^[0-9a-f]{64}$/.test(sha)) throw new Error(`${name}: missing data`);
  out[set].push([name, size, sha]);
}
for (const [k, n] of [['345', 290], ['6', 730]] as const) if (out[k].length !== n) throw new Error(`${k}: ${out[k].length} files instead of ${n}`);
writeFileSync(new URL('../core/syzygy.json', import.meta.url), JSON.stringify(out).replace(/\],\[/g, '],\n[') + '\n');
console.log(Object.entries(out).map(([k, v]) => `${k}: ${v.length} files, ${(v.reduce((a, f) => a + f[1], 0) / 1e9).toFixed(2)} GB`).join('\n'));
