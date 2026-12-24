/** Updating the app itself: what the latest release offers, and what this copy can do about it. */

/** The part of the release's latest.json the page needs. */
export interface Latest { version: string }
/** latest.json as the CI writes it (Tauri's format): only a plain version counts. */
export function parseLatest(x: unknown): Latest | null {
  const v = typeof x === 'object' && x !== null && 'version' in x ? x.version : null;
  return typeof v === 'string' && /^v?\d+(\.\d+){0,3}$/.test(v) ? { version: v.replace(/^v/, '') } : null;
}
const newer = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true }) > 0;

/** How this copy was installed, as the app says: one it can replace (AppImage, Windows installer), the Flatpak,
 *  or one that can only be told (.deb, .rpm, the bare program). */
export type InstallKind = 'appimage' | 'nsis' | 'msi' | 'flatpak' | 'none';
export const RELEASES = 'https://github.com/corzani/hess/releases';
/** none: nothing to do; auto: it updates itself (signed package, no password); manual: it can only say where the new version is. */
export type AppUpdate = { t: 'none' } | { t: 'auto'; version: string } | { t: 'manual'; version: string; url: string };
export function appUpdate(kind: InstallKind, current: string, latest: Latest | null): AppUpdate {
  // The Flatpak updates from its own archive; an unknown or not newer version is nothing to do.
  if (kind === 'flatpak' || !latest || !newer(latest.version, current)) return { t: 'none' };
  return kind === 'none' ? { t: 'manual', version: latest.version, url: `${RELEASES}/tag/v${latest.version}` } : { t: 'auto', version: latest.version };
}
export const isKind = (k: unknown): k is InstallKind => typeof k === 'string' && ['appimage', 'nsis', 'msi', 'flatpak', 'none'].includes(k);
