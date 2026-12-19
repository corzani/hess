/** Our own title bar (Tauri only). `native`: the system draws the buttons, as on macOS. */
export interface WinBar { native: boolean; act(what: 'drag' | 'min' | 'max' | 'close'): void; watch(on: (maximized: boolean) => void): void }

/** Dragging an empty part moves the window, double-click maximizes it. */
export function dragBar(node: HTMLElement, bar: WinBar | undefined) {
  if (!bar) return;
  let from: [number, number] | null = null;
  const down = (e: MouseEvent) => {
    if (e.button || (e.target as Element).closest('button, select, input, label')) return;
    e.preventDefault(); // no text selection
    if (e.detail === 2) { from = null; bar.act('max'); } else from = [e.clientX, e.clientY];
  };
  // Only after a few pixels: a still click is not a move, and the double click must get through.
  const move = (e: MouseEvent) => {
    if (from && !(e.buttons & 1)) from = null;
    if (from && Math.hypot(e.clientX - from[0], e.clientY - from[1]) > 3) { from = null; bar.act('drag'); }
  };
  const up = () => { from = null; };
  node.addEventListener('mousedown', down); window.addEventListener('mousemove', move); window.addEventListener('mouseup', up);
  return { destroy() { node.removeEventListener('mousedown', down); window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); } };
}
