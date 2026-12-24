import type { WinBar } from './winbar';
import type { ClientMsg, ServerMsg } from '../../shared/types.ts';
import type { AppUpdate } from '../../shared/update.ts';

/** What the app (Tauri) gives the page; missing in the browser. */
export interface Bridge {
  open(on: (m: ServerMsg) => void): void;
  send(m: ClientMsg): void;
  pickEngine(): void;
  /** an exported picture, in a place the user chooses; the path, or null if cancelled */
  save(name: string, bytes: Uint8Array): Promise<string | null>;
  bar?: WinBar;
  /** the app updating itself: what the latest release offers, and installing it (the app then starts again) */
  update?: { check(): Promise<AppUpdate>; install(progress: (done: number, total: number) => void): Promise<void> };
}
declare global {
  interface Window { engineBridge?: Bridge }
}
