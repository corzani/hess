/** The few node:path functions that registry and manager use, for Windows and for the others. */
export function makePath(sep: string) {
  const win = sep === '\\', cut = win ? /[\\/]+/ : /\/+/;
  const isAbsolute = (p: string) => (win ? /^([a-z]:)?[\\/]/i.test(p) : p.startsWith('/'));
  /** Without empty parts or "."; ".." goes up one level. */
  const join = (...p: string[]) => {
    const all = p.filter(Boolean).join(sep), root = win ? /^([a-z]:)?[\\/]{0,2}/i.exec(all)![0].replaceAll('/', sep) : all.startsWith('/') ? '/' : '', out: string[] = [];
    for (const x of all.slice(root.length).split(cut)) { if (x === '..') out.pop(); else if (x && x !== '.') out.push(x); }
    return root + out.join(sep);
  };
  /** There is no current folder here: the last absolute path counts. */
  const resolve = (...p: (string | undefined)[]) => join(...p.reduce<string[]>((a, x) => (!x ? a : isAbsolute(x) ? [x] : [...a, x]), []));
  const basename = (p: string) => p.split(cut).filter(Boolean).at(-1) ?? '';
  const dirname = (p: string) => join(p, '..');
  return { sep, isAbsolute, join, resolve, basename, dirname };
}
