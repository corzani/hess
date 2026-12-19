/** Small functional helpers used across the app. No dependencies. */

/** The outcome of something that can fail as a normal event (reading a FEN, testing an engine): no exceptions. */
export type Result<T, E = string> = { ok: true; value: T } | { ok: false; error: E };
export const ok = <T>(value: T): Result<T, never> => ({ ok: true, value });
export const err = <E>(error: E): Result<never, E> => ({ ok: false, error });
/** Runs f and turns a thrown error into a Result: the bridge from code that throws. */
export function attempt<T>(f: () => T): Result<T, Error> {
  try { return ok(f()); } catch (e) { return err(e instanceof Error ? e : new Error(String(e))); }
}
export async function attemptAsync<T>(f: () => Promise<T>): Promise<Result<T, Error>> {
  try { return ok(await f()); } catch (e) { return err(e instanceof Error ? e : new Error(String(e))); }
}
/** The value, or the fallback if it failed. */
export const orElse = <T, U>(r: Result<T, unknown>, fallback: U): T | U => (r.ok ? r.value : fallback);

/**
 * The element at i, when the code guarantees it is there (a fixed table, an index from the same array).
 * If the guarantee is broken it is a bug: it throws instead of carrying an undefined along.
 */
export function at<T>(xs: readonly T[], i: number): T {
  const x = xs[i];
  if (x === undefined) throw new RangeError(`index ${i} out of range (length ${xs.length})`);
  return x;
}
/** The value, when the code guarantees it is there; otherwise a bug, with a message saying what was missing. */
export function must<T>(x: T | undefined | null, what: string): T {
  if (x === undefined || x === null) throw new Error(`missing: ${what}`);
  return x;
}

/** A list with at least one element: its first one is always there. */
export type NonEmpty<T> = [T, ...T[]];
export const isNonEmpty = <T>(xs: readonly T[] | undefined): xs is NonEmpty<T> => !!xs && xs.length > 0;
/** T with the fields that may be undefined made optional instead (absent, never undefined). */
export type Defined<T> = { [K in keyof T as undefined extends T[K] ? never : K]: T[K] } & { [K in keyof T as undefined extends T[K] ? K : never]?: Exclude<T[K], undefined> };
/** Only the fields that have a value: for objects with optional fields, which must be absent rather than undefined. */
export function defined<T extends object>(o: T): Defined<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Defined<T>;
}
/** The i-th field of a text split by sep ('' if missing): "rnbqkbnr/… w KQkq" → field(fen, 1) = "w". */
export const field = (text: string, i: number, sep: string | RegExp = ' ') => text.split(sep)[i] ?? '';
