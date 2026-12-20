/**
 * Interface language. The code names every text by an uppercase code: t('ANALYSIS_PAUSED').
 * shared/i18n/en.ts has the English text of every code (the default language), it.ts the Italian one;
 * TypeScript refuses an unknown code, and a language file missing a code.
 * Placeholders: t('MATE_IN_N', { n: 3 }).
 * Changing language reloads the page, so nothing needs to react to it.
 */
import { EN, type Key } from './i18n/en.ts';
import { IT } from './i18n/it.ts';

export type { Key };
/** The app's name: the same in every language. */
export const APP_NAME = 'Hess';
export type Lang = 'en' | 'it';
export const LANGS: { id: Lang; name: string }[] = [{ id: 'en', name: 'English' }, { id: 'it', name: 'Italiano' }];
const DICTS: Record<Lang, Record<Key, string>> = { en: EN, it: IT };

let lang: Lang = 'en';
export const getLang = () => lang;
export const setLang = (l: unknown) => { lang = LANGS.some(x => x.id === l) ? l as Lang : 'en'; };

type Vars = Record<string, string | number>;
const fill = (s: string, vars?: Vars) => vars ? s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : s;

export const isKey = (s: string): s is Key => Object.hasOwn(EN, s);
export const t = (key: Key, vars?: Vars): string => fill(DICTS[lang][key], vars);
/** For texts that come from data: a code is translated, anything else (a proper name like «Seirawan») stays as it is. */
export const tx = (text: string, vars?: Vars): string => (isKey(text) ? t(text, vars) : fill(text, vars));
/** Decimal numbers as the language writes them (0.5 / 0,5). */
export const num = (n: number, digits: number) => { const s = n.toFixed(digits); return lang === 'it' ? s.replace('.', ',') : s; };
