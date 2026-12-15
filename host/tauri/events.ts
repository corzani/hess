/** Quanto basta di node:events. */
export class EventEmitter {
  private on_ = new Map<string, Set<() => void>>();
  setMaxListeners() {}
  on(e: string, f: () => void) { (this.on_.get(e) ?? this.on_.set(e, new Set()).get(e)!).add(f); return this; }
  off(e: string, f: () => void) { this.on_.get(e)?.delete(f); return this; }
  emit(e: string) { for (const f of [...(this.on_.get(e) ?? [])]) f(); }
}
