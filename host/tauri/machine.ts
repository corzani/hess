import { invoke } from '@tauri-apps/api/core';
/** Chiesto una volta, prima di tutto il resto: registro e gestore leggono subito e non sanno aspettare. */
export const machine = await invoke<{
  dir: string; sep: string; cores: number; platform: string; arch: string; flags: string | null; files: Record<string, string | null>;
  /** solo nelle prove: elenco e indirizzo delle tablebase finte */
  tablebase: string | null;
}>('boot');
