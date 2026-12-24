import '../../src/lang.ts';
import { Channel, invoke } from '@tauri-apps/api/core';
import { appUpdate, isKind, parseLatest } from '../../shared/update.ts';
import { Manager } from '../../core/manager.ts';
import { Registry } from '../../core/registry.ts';
import { openSession, type Session } from '../../core/session.ts';
import type { ClientMsg, ServerMsg } from '../../shared/types.ts';
import { machine } from './machine.ts';
import { allWritten, call, getJson, onFilesChanged, onWriteError, recheck, writePage } from './sys.ts';
import { keepIn } from '../../src/lib/store.ts';
import { t } from '../../shared/i18n.ts';

// Preferences and games go to page.json as they change. When the window is asked to close, Rust waits for this.
keepIn(writePage);
(window as { __beforeClose?: () => void }).__beforeClose = () => void allWritten().finally(() => invoke('close_now'));

const reg = new Registry(machine.dir), mgr = new Manager(reg, undefined, undefined, machine.tablebase ? JSON.parse(machine.tablebase) : undefined);
mgr.canPick = true;
mgr.cage = machine.cage;
// An engine deleted by hand must show as missing: checked again at startup and when coming back to the window.
for (const e of reg.data.engines) reg.available(e);
if (reg.data.lc0) mgr.state();
await recheck();
onFilesChanged(() => reg.emit('change'));
addEventListener('focus', () => void recheck());
// The app's own engines follow the app: updated before the game picker (the page shows it).
void mgr.updateOurs();

// The "bridge" between interface and engines; in the browser a WebSocket takes its place. Messages are copied and arrive later, as if crossing two processes.
let session: Session | null = null;
window.engineBridge = {
  open(on: (m: ServerMsg) => void) {
    session?.close();
    const send = (m: ServerMsg) => { const c = structuredClone(m); queueMicrotask(() => on(c)); };
    onWriteError(message => send({ t: 'error', message }));
    session = openSession(reg, mgr, send);
  },
  send(m: ClientMsg) { session?.receive(structuredClone(m)); },
  bar: {
    native: machine.platform === 'darwin',
    act: what => void invoke('window_do', { what }),
    watch(on) { const ask = () => void invoke<boolean>('window_do', { what: 'state' }).then(on); addEventListener('resize', ask); ask(); },
  },
  save: (name, bytes) => invoke<string | null>('save_export', bytes, { headers: { name } }),
  update: {
    async check() {
      if (!machine.updateUrl || !isKind(machine.update)) return { t: 'none' };
      const r = await getJson(machine.updateUrl);
      return appUpdate(machine.update, machine.version, r.status === 200 ? parseLatest(r.json) : null);
    },
    install(progress) {
      const ch = new Channel<{ done: number; total: number }>();
      ch.onmessage = p => progress(p.done, p.total);
      return call<void>('update_install', { on: ch });
    },
  },
  pickEngine() { void invoke<string | null>('pick_engine', { title: t('CHOOSE_EXECUTABLE_OF_UCI_ENGINE'), programs: t('PROGRAMS') }).then(p => { if (p) void mgr.addCustom(p); }); },
};

addEventListener('keydown', e => { if (e.key === 'F11') { e.preventDefault(); void invoke('fullscreen'); } });
addEventListener('click', e => {
  const a = (e.target as Element).closest?.('a[target=_blank]');
  if (a) { e.preventDefault(); void invoke('open_url', { url: (a as HTMLAnchorElement).href }); }
});
// "Reload" and the like make sense in a browser, not here. In text fields the menu is needed.
addEventListener('contextmenu', e => { if (!(e.target as Element).closest?.('input, textarea')) e.preventDefault(); });

await import('../../src/main.ts');
