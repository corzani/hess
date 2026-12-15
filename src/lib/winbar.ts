/** Barra del titolo fatta da noi (solo Tauri). `native`: i pulsanti li mette il sistema, come su macOS. */
export interface WinBar { native: boolean; act(what: 'drag' | 'min' | 'max' | 'close'): void; watch(on: (maximized: boolean) => void): void }

/** Trascinare una parte vuota sposta la finestra, il doppio clic la ingrandisce. */
export function dragBar(node: HTMLElement, bar: WinBar | undefined) {
  if (!bar) return;
  let from: [number, number] | null = null;
  const down = (e: MouseEvent) => {
    if (e.button || (e.target as Element).closest('button, select, input, label')) return;
    e.preventDefault(); // niente selezione di testo
    if (e.detail === 2) { from = null; bar.act('max'); } else from = [e.clientX, e.clientY];
  };
  // Solo dopo qualche pixel: un clic fermo non è uno spostamento, e il doppio clic deve poter arrivare.
  const move = (e: MouseEvent) => {
    if (from && !(e.buttons & 1)) from = null;
    if (from && Math.hypot(e.clientX - from[0], e.clientY - from[1]) > 3) { from = null; bar.act('drag'); }
  };
  const up = () => { from = null; };
  node.addEventListener('mousedown', down); window.addEventListener('mousemove', move); window.addEventListener('mouseup', up);
  return { destroy() { node.removeEventListener('mousedown', down); window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); } };
}
