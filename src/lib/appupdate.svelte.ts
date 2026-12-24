import { s } from './session.svelte';
import { store } from './store';

/** The app updating itself, at startup (see shared/update.ts and the start screen).
 *  checking: asked GitHub (the game picker waits at most WAIT ms); manual: a bare program, told once per version;
 *  installing: a package, replaced and started again; failed: said, then the user goes on. */
export type UpdateState = { t: 'checking' } | { t: 'manual'; version: string; url: string } | { t: 'installing'; version: string; done: number; total: number }
  | { t: 'failed'; version: string; error: string } | { t: 'done' };
const WAIT = 1500;
const SEEN = 'chess-gui-update-told';

class AppUpdater {
  state = $state<UpdateState>({ t: 'done' });
  /** the check took long enough to say so on the screen (before, the screen stays empty) */
  slow = $state(false);
  /** shown instead of the game picker */
  get shown() { return this.state.t !== 'done'; }

  start() {
    const up = window.engineBridge?.update;
    if (!up) return;
    this.state = { t: 'checking' };
    const slow = setTimeout(() => { this.slow = true; }, 400);
    // Offline or slow: after a while the picker comes; a late answer still counts while it is open.
    const late = setTimeout(() => { if (this.state.t === 'checking') this.state = { t: 'done' }; }, WAIT);
    void up.check().then(r => {
      // Once a game is open it is not interrupted: the next start will do it.
      if (s.game) return void (this.state = { t: 'done' });
      if (r.t === 'auto') return this.install(r.version);
      this.state = r.t === 'manual' && store.get(SEEN) !== r.version ? r : { t: 'done' };
    }, () => { this.state = { t: 'done' }; }).finally(() => { clearTimeout(slow); clearTimeout(late); });
  }
  install(version: string) {
    const up = window.engineBridge?.update;
    if (!up) return;
    this.state = { t: 'installing', version, done: 0, total: 0 };
    up.install((done, total) => { if (this.state.t === 'installing') this.state = { ...this.state, done, total }; })
      .catch((e: unknown) => { this.state = { t: 'failed', version, error: (e as Error).message }; });
  }
  /** «Continue»: a bare program is not told about the same version again. */
  dismiss() {
    if (this.state.t === 'manual') store.set(SEEN, this.state.version);
    this.state = { t: 'done' };
  }
}
export const appUpdate = new AppUpdater();
