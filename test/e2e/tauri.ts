import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { alive, sleep } from '../support/util.ts';
import type { Entry } from '../../core/registry.ts';

/**
 * Pilota la finestra vera attraverso WebKitWebDriver, con le stesse funzioni di Playwright, che il WebKit di sistema non lo sa usare. Clic e tasti sono eventi veri. La finestra vive in un compositore invisibile.
 */
type Text = string | { re: string; flags: string };
type Step = { css: string } | { text: Text } | { role: string; name?: Text; exact?: boolean } | { label: Text; exact?: boolean } | { hasText: Text } | { has: Step[] } | { and: Step[] } | { or: Step[] } | { nth: number };
const txt = (t: string | RegExp): Text => (typeof t === 'string' ? t : { re: t.source, flags: t.flags });

/** Gira nella pagina. */
function find(steps: Step[]): Element[] {
  const norm = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
  const ok = (s: string, t: Text, exact?: boolean) => typeof t !== 'string' ? new RegExp(t.re, t.flags).test(s) : exact ? s === norm(t) : s.toLowerCase().includes(norm(t).toLowerCase());
  const under = (root: ParentNode, css: string) => [...root.querySelectorAll(css)];
  const label = (e: Element) => norm(e.getAttribute('aria-label')) || norm([...((e as HTMLInputElement).labels ?? [])].map(l => l.textContent).join(' '));
  const ROLE: Record<string, string> = { button: 'button, [role=button]', heading: 'h1, h2, h3, h4, h5, h6', dialog: 'dialog, [role=dialog]', group: '[role=group], fieldset' };
  const run = (list: Step[], root: ParentNode): Element[] => {
    let cur: ParentNode[] = [root];
    for (const s of list) {
      const each = (f: (r: ParentNode) => Element[]) => { cur = [...new Set(cur.flatMap(f))].sort((a, b) => (a.compareDocumentPosition(b) & 4 ? -1 : 1)); };
      if ('css' in s) each(r => under(r, s.css));
      else if ('role' in s) each(r => under(r, ROLE[s.role]).filter(e => (e as HTMLElement).checkVisibility() && (s.name === undefined || ok(norm(e.getAttribute('aria-label')) || norm(e.textContent) || norm(e.getAttribute('title')), s.name, s.exact))));
      else if ('label' in s) each(r => under(r, 'input, select, textarea, [aria-label]').filter(e => label(e) && ok(label(e), s.label, s.exact)));
      else if ('text' in s) each(r => [...(r instanceof Element ? [r] : []), ...under(r, '*')].filter(e => !/^(SCRIPT|STYLE|HEAD|TITLE)$/.test(e.tagName) && ok(norm(e.textContent), s.text) && ![...e.children].some(c => ok(norm(c.textContent), s.text))));
      else if ('hasText' in s) cur = cur.filter(e => ok(norm((e as Element).textContent), s.hasText));
      else if ('has' in s) cur = cur.filter(e => run(s.has, e).length);
      else if ('and' in s) { const o = run(s.and, document); cur = cur.filter(e => o.includes(e as Element)); }
      else if ('or' in s) cur = [...cur, ...run(s.or, document).filter(e => !cur.includes(e))];
      else cur = cur.slice(s.nth, s.nth + 1);
    }
    return cur as Element[];
  };
  return run(steps, document);
}

const KEYS: Record<string, string> = { ArrowLeft: '\uE012', ArrowUp: '\uE013', ArrowRight: '\uE014', ArrowDown: '\uE015', Home: '\uE011', End: '\uE010', Escape: '\uE00C', Enter: '\uE007', F11: '\uE03B' };

class Driver {
  base = ''; timeout = 8000;
  async call(method: string, path: string, body?: unknown): Promise<any> {
    const r = await (await fetch(this.base + path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })).json() as { value: any };
    if (r.value?.error) throw new Error(`${r.value.error}: ${r.value.message}`);
    return r.value;
  }
  async js(f: Function | string, ...args: unknown[]): Promise<any> {
    const r = await this.call('POST', '/execute/async', { script: `const done = arguments[arguments.length - 1], a = [...arguments].slice(0, -1); const find = ${find}; (async () => (${f})(...a))().then(v => done({ v }), e => done({ e: String(e) }));`, args });
    if (r?.e) throw new Error(r.e);
    return r?.v;
  }
  async until<T>(what: string, f: () => Promise<T>, ms = this.timeout): Promise<NonNullable<T>> {
    const end = Date.now() + ms;
    for (;;) { const v = await f(); if (v) return v; if (Date.now() > end) throw new Error(`mai avvenuto: ${what}`); await sleep(30); }
  }
  keys(...k: string[]) {
    return this.call('POST', '/actions', { actions: [{ type: 'key', id: 'keys', actions: k.flatMap(x => [{ type: 'keyDown', value: KEYS[x] ?? x }, { type: 'keyUp', value: KEYS[x] ?? x }]) }] });
  }
  /** Preme in un punto, si sposta a passi e rilascia nell'altro: un trascinamento vero. */
  drag(x1: number, y1: number, x2: number, y2: number) {
    const at = (f: number) => ({ type: 'pointerMove', duration: 30, x: Math.round(x1 + (x2 - x1) * f), y: Math.round(y1 + (y2 - y1) * f) });
    return this.call('POST', '/actions', { actions: [{ type: 'pointer', id: 'mouse', parameters: { pointerType: 'mouse' }, actions: [{ ...at(0), duration: 0 }, { type: 'pointerDown', button: 0 }, at(.25), at(.5), at(.75), at(1), { type: 'pointerUp', button: 0 }] }] });
  }
  pointer(x: number, y: number, click: boolean) {
    return this.call('POST', '/actions', { actions: [{ type: 'pointer', id: 'mouse', parameters: { pointerType: 'mouse' }, actions: [{ type: 'pointerMove', duration: 0, x: Math.round(x), y: Math.round(y) }, ...(click ? [{ type: 'pointerDown', button: 0 }, { type: 'pointerUp', button: 0 }] : [])] }] });
  }
}

class Locator {
  private d: Driver; readonly steps: Step[];
  constructor(d: Driver, steps: Step[]) { this.d = d; this.steps = steps; }
  private with(...s: Step[]) { return new Locator(this.d, [...this.steps, ...s]); }
  locator(css: string, o: { hasText?: string | RegExp; has?: Locator } = {}) { return this.with({ css }, ...(o.hasText ? [{ hasText: txt(o.hasText) }] : []), ...(o.has ? [{ has: o.has.steps }] : [])); }
  getByText(t: string | RegExp) { return this.with({ text: txt(t) }); }
  getByRole(role: string, o: { name?: string | RegExp; exact?: boolean } = {}) { return this.with({ role, name: o.name === undefined ? undefined : txt(o.name), exact: o.exact }); }
  getByLabel(t: string | RegExp, o: { exact?: boolean } = {}) { return this.with({ label: txt(t), exact: o.exact }); }
  and(o: Locator) { return this.with({ and: o.steps }); }
  or(o: Locator) { return this.with({ or: o.steps }); }
  nth(n: number) { return this.with({ nth: n }); }
  first() { return this.nth(0); }

  /** Aspetta che ci sia un solo elemento (visibile) e ci lavora sopra. */
  private one(f: Function, arg?: unknown, visible = true, ms?: number) {
    return this.d.until(JSON.stringify(this.steps), () => this.d.js(`(steps, arg, visible) => {
      const all = find(steps); if (all.length > 1) throw new Error('più di un elemento: ' + JSON.stringify(steps));
      const e = all[0]; if (!e || visible && !e.checkVisibility()) return null;
      return Promise.resolve((${f})(e, arg)).then(v => ({ v }));
    }`, this.steps, arg, visible), ms).then((r: any) => r.v);
  }
  waitFor(o: { state?: string; timeout?: number } = {}) { return this.one(() => 1, undefined, o.state !== 'attached', o.timeout); }
  count(): Promise<number> { return this.d.js('s => find(s).length', this.steps); }
  async isVisible() { return !!await this.d.js('s => !!find(s)[0]?.checkVisibility()', this.steps); }
  allInnerTexts(): Promise<string[]> { return this.d.js('s => find(s).map(e => e.innerText ?? e.textContent)', this.steps); }
  innerText() { return this.one((e: HTMLElement) => e.innerText); }
  inputValue() { return this.one((e: HTMLInputElement) => e.value); }
  getAttribute(n: string) { return this.one((e: Element, a: string) => e.getAttribute(a), n, false); }
  isDisabled() { return this.one((e: HTMLButtonElement) => e.disabled); }
  isEnabled() { return this.one((e: HTMLButtonElement) => !e.disabled); }
  evaluate<R>(f: (e: Element) => R): Promise<Awaited<R>> { return this.one(f, undefined, false); }
  boundingBox() { return this.one((e: Element) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; }); }
  blur() { return this.one((e: HTMLElement) => e.blur()); }

  /** Centro dell'elemento, quando è fermo, attivo e non coperto da altro. */
  private async spot() {
    const r = await this.d.until('cliccabile: ' + JSON.stringify(this.steps), () => this.one(async (e: HTMLButtonElement) => {
      e.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      const a = e.getBoundingClientRect(); await new Promise(f => setTimeout(f, 20)); const b = e.getBoundingClientRect();
      const x = b.x + b.width / 2, y = b.y + b.height / 2, hit = document.elementFromPoint(x, y);
      return a.x === b.x && a.y === b.y && !e.disabled && hit && (e.contains(hit) || hit.contains(e) || (hit.closest('label') as HTMLLabelElement | null)?.control === e) ? [x, y] : null;
    }));
    return r as [number, number];
  }
  async click() { await this.d.pointer(...await this.spot(), true); }
  async hover(o: { position?: { x: number; y: number } } = {}) { const b = await this.boundingBox(), p = o.position ?? { x: b.width / 2, y: b.height / 2 }; await this.d.pointer(b.x + p.x, b.y + p.y, false); }
  async setChecked(v: boolean) { if (await this.one((e: HTMLInputElement) => e.checked) !== v) await this.click(); }
  check() { return this.setChecked(true); }
  async fill(text: string) {
    const number = await this.one((e: HTMLInputElement, t: string) => {
      e.focus(); if (e.type === 'number') { e.select(); return true; }
      e.value = t; e.dispatchEvent(new Event('input', { bubbles: true })); return false;
    }, text);
    // Nei numeri conta l'evento "change", che il browser manda solo se si è scritto davvero.
    if (number) await this.d.keys(...text);
  }
  selectOption(v: string) { return this.one((e: HTMLSelectElement, t: string) => { e.value = [...e.options].find(o => o.value === t || o.label === t)!.value; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); }, v); }
}

export type Page = ReturnType<typeof page>;
function page(d: Driver) {
  let url = '';
  const root = new Locator(d, []);
  const p = {
    locator: root.locator.bind(root), getByText: root.getByText.bind(root), getByRole: root.getByRole.bind(root), getByLabel: root.getByLabel.bind(root),
    evaluate: async <R, A = undefined>(f: (arg: A) => R, arg?: A): Promise<Awaited<R>> => { const r = await d.js(f, arg); url = await d.call('GET', '/url'); return r; },
    waitForFunction: <A = undefined>(f: (arg: A) => unknown, arg?: A) => d.until(String(f), () => d.js(f, arg)),
    waitForTimeout: async (ms: number) => { await sleep(ms); url = await d.call('GET', '/url'); },
    url: () => url,
    mouse: { move: (x: number, y: number) => d.pointer(x, y, false), click: (x: number, y: number) => d.pointer(x, y, true), drag: (x1: number, y1: number, x2: number, y2: number) => d.drag(x1, y1, x2, y2) },
    keyboard: { press: (k: string) => d.keys(k) },
    /** foto della pagina, in PNG: per guardare com'è venuta */
    screenshot: async (file: string) => writeFileSync(file, Buffer.from(await d.call('GET', '/screenshot') as string, 'base64')),
  };
  return p;
}

const freePort = () => new Promise<number>(ok => { const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address() as { port: number }; s.close(() => ok(port)); }); });
const stop = (c?: ChildProcess) => { try { if (c?.pid) process.kill(-c.pid); } catch { /* già chiuso */ } };

let screen: Promise<string> | undefined, mutter: ChildProcess | undefined;
/** Un solo schermo invisibile per tutto il file di prove. */
const display = () => (screen ??= (async () => {
  const name = `prova-${process.pid}`, socket = join(process.env.XDG_RUNTIME_DIR!, name);
  mutter = spawn('dbus-run-session', ['--', 'mutter', '--headless', '--wayland', '--no-x11', '--wayland-display', name, '--virtual-monitor', '2400x1400'], { stdio: 'ignore', detached: true });
  for (let i = 0; i < 200 && !existsSync(socket); i++) await sleep(50);
  await sleep(500);
  return name;
})());
// Non "after": questo file si carica dentro il primo test, e lo schermo si spegnerebbe con lui.
process.on('exit', () => stop(mutter));
for (const s of ['SIGTERM', 'SIGINT'] as const) process.once(s, () => process.exit(1));

const procs = (dir: string) => readdirSync('/proc').filter(p => /^\d+$/.test(p)).map(Number).filter(p => { try { return readFileSync(`/proc/${p}/comm`, 'utf8').trim() === 'chess-gui' && readFileSync(`/proc/${p}/environ`, 'utf8').split('\0').includes('CHESS_DATA=' + dir); } catch { return false; } });

export interface App {
  p: Page; dir: string; log: string; close(): Promise<void>;
  /** dimensione interna della finestra */
  resize(w: number, h: number): Promise<void>;
  /** cosa risponderà la finestra "scegli un file" */
  pick(file: string): Promise<void>;
  /** chiude come il pulsante della finestra, e aspetta che il processo finisca */
  quit(): Promise<void>;
  data(): { engines: Entry[]; threads: number; hash: number; tablebase?: { sets: string[] } };
}

export async function launchTauri(t: TestContext, bin: string, dir: string, log: string): Promise<App> {
  if (!existsSync(join(dir, 'window.json'))) writeFileSync(join(dir, 'window.json'), '{"width":1400,"height":880}');
  const env: NodeJS.ProcessEnv = { ...process.env, WAYLAND_DISPLAY: await display(), GDK_BACKEND: 'wayland', CHESS_DATA: dir, TAURI_AUTOMATION: 'true', TAURI_WEBVIEW_AUTOMATION: 'true' };
  delete env.DISPLAY;
  const port = await freePort(), drv = spawn('WebKitWebDriver', [`--port=${port}`], { env, stdio: 'ignore', detached: true }), d = new Driver();
  for (let i = 0; i < 100; i++) { if (await fetch(`http://127.0.0.1:${port}/status`).then(r => r.ok, () => false)) break; await sleep(30); }
  d.base = `http://127.0.0.1:${port}`;
  const s = await d.call('POST', '/session', { capabilities: { alwaysMatch: { 'webkitgtk:browserOptions': { binary: bin, args: [] } } } });
  d.base += '/session/' + s.sessionId;
  await d.until('pagina pronta', () => d.js(() => !!document.querySelector('main')));
  await d.js(() => { const w = window as never as { __errori: string[] }; w.__errori = []; addEventListener('error', e => w.__errori.push(e.message)); addEventListener('unhandledrejection', e => w.__errori.push(String(e.reason))); });
  const p = page(d);
  let open = true;
  const invoke = (cmd: string) => d.js((c: string) => { void (window as never as { __TAURI_INTERNALS__: { invoke(c: string): Promise<void> } }).__TAURI_INTERNALS__.invoke(c); }, cmd);
  const quit = async () => {
    open = false; await invoke('close').catch(() => {}); // la risposta può non arrivare: la finestra se n'è andata
    await d.until('processo finito', async () => !procs(dir).length);
    await d.call('DELETE', '').catch(() => {}); stop(drv);
  };
  const close = async () => {
    if (!open) return;
    const errors = await d.js(() => (window as never as { __errori: string[] }).__errori);
    await quit();
    assert.deepEqual(errors, [], 'errori nella pagina'); assert.deepEqual(alive(log), [], 'motori rimasti accesi');
  };
  t.after(() => close().finally(() => stop(drv)));
  return {
    p, dir, log, close, quit,
    async resize(w, h) {
      const [iw, ih] = await d.js(() => [innerWidth, innerHeight]), r = await d.call('GET', '/window/rect');
      await d.call('POST', '/window/rect', { width: r.width + w - iw, height: r.height + h - ih });
      await d.until(`finestra ${w}×${h}`, () => d.js((x: number, y: number) => innerWidth === x && innerHeight === y, w, h));
    },
    async pick(file) { writeFileSync(join(dir, 'scelta'), file); },
    data: () => JSON.parse(readFileSync(join(dir, 'motori.json'), 'utf8')),
  };
}
