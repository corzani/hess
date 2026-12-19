import { invoke } from '@tauri-apps/api/core';
import { Manager } from '../../core/manager.ts';
import { Registry } from '../../core/registry.ts';
import { openSession, type Session } from '../../core/session.ts';
import type { ClientMsg, ServerMsg } from '../../shared/types.ts';
import { machine } from './machine.ts';
import { onFilesChanged, onWriteError, recheck } from './sys.ts';

const reg = new Registry(machine.dir), mgr = new Manager(reg, undefined, undefined, machine.tablebase ? JSON.parse(machine.tablebase) : undefined);
mgr.canPick = true;
// Un motore cancellato a mano deve risultare mancante: si ricontrolla all'avvio e quando si torna sulla finestra.
for (const e of reg.data.engines) reg.available(e);
if (reg.data.lc0) mgr.state();
await recheck();
onFilesChanged(() => reg.emit('change'));
addEventListener('focus', () => void recheck());

// Il "ponte" fra interfaccia e motori; nel browser al suo posto c'è un WebSocket. I messaggi si copiano e arrivano dopo, come se attraversassero due processi.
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
  pickEngine() { void invoke<string | null>('pick_engine').then(p => { if (p) void mgr.addCustom(p); }); },
};

addEventListener('keydown', e => { if (e.key === 'F11') { e.preventDefault(); void invoke('fullscreen'); } });
addEventListener('click', e => {
  const a = (e.target as Element).closest?.('a[target=_blank]');
  if (a) { e.preventDefault(); void invoke('open_url', { url: (a as HTMLAnchorElement).href }); }
});
// "Ricarica" e simili hanno senso in un browser, non qui. Nei campi di testo il menu serve.
addEventListener('contextmenu', e => { if (!(e.target as Element).closest?.('input, textarea')) e.preventDefault(); });

await import('../../src/main.ts');
