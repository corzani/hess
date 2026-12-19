import { invoke } from '@tauri-apps/api/core';
/** Asked once, before everything else: registry and manager read right away and cannot wait. */
export const machine = await invoke<{
  dir: string; sep: string; cores: number; platform: string; arch: string; flags: string | null; files: Record<string, string | null>;
  /** tests only: list and address of the fake tablebases */
  tablebase: string | null;
}>('boot');
