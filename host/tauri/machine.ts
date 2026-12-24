import { invoke } from '@tauri-apps/api/core';
/** Asked once, before everything else: registry and manager read right away and cannot wait. */
export const machine = await invoke<{
  dir: string; sep: string; cores: number; platform: string; arch: string; flags: string | null; files: Record<string, string | null>;
  /** tests only: list and address of the fake tablebases */
  tablebase: string | null;
  /** what the engines' cage can do here; null = no cage (not Linux) */
  cage: { files: boolean; network: boolean } | null;
  /** the app's version, how it was installed, and where the latest release lists its packages (null = no check) */
  version: string; update: string; updateUrl: string | null;
}>('boot');
