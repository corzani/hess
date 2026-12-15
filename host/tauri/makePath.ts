/** Le poche funzioni di node:path che usano registro e gestore, per Windows e per gli altri. */
export function makePath(sep: string) {
  const win = sep === '\\', cut = win ? /[\\/]+/ : /\/+/;
  const isAbsolute = (p: string) => (win ? /^([a-z]:)?[\\/]/i.test(p) : p.startsWith('/'));
  /** Senza parti vuote o "."; ".." sale di un livello. */
  const join = (...p: string[]) => {
    const all = p.filter(Boolean).join(sep), root = win ? /^([a-z]:)?[\\/]{0,2}/i.exec(all)![0].replaceAll('/', sep) : all.startsWith('/') ? '/' : '', out: string[] = [];
    for (const x of all.slice(root.length).split(cut)) { if (x === '..') out.pop(); else if (x && x !== '.') out.push(x); }
    return root + out.join(sep);
  };
  /** Qui non esiste una cartella corrente: vale l'ultimo percorso assoluto. */
  const resolve = (...p: (string | undefined)[]) => join(...p.reduce<string[]>((a, x) => (!x ? a : isAbsolute(x) ? [x] : [...a, x]), []));
  const basename = (p: string) => p.split(cut).filter(Boolean).at(-1) ?? '';
  const dirname = (p: string) => join(p, '..');
  return { sep, isAbsolute, join, resolve, basename, dirname };
}
