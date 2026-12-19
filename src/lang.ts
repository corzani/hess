/** The interface language, chosen on the start page and kept in this browser profile. Imported first of all,
 *  so every module already sees the right language when it loads. Old Italian storage keys are moved here too. */
import { getLang, setLang, t } from '../shared/i18n.ts';
import { migrateStorage } from './lib/storage.ts';

try { migrateStorage(localStorage); } catch { /* storage not available: nothing to move */ }

const KEY = 'chess-gui-lang';
setLang(localStorage.getItem(KEY));
document.documentElement.lang = getLang(); document.title = t('ANALYSIS_BOARD');
/** Changing language reloads the page: nothing needs to react to it. */
export function chooseLang(lang: string) { localStorage.setItem(KEY, lang); location.reload(); }
