export type EventHandler<T> = (payload: T) => void

export class TypedEventEmitter<Events extends object> {
  private listeners = new Map<keyof Events, Set<EventHandler<unknown>>>()

  on<K extends keyof Events>(event: K, handler: EventHandler<Events[K]>): () => void {
    let set = this.listeners.get(event)
    if (!set) {
      set = new Set()
      this.listeners.set(event, set)
    }
    set.add(handler as EventHandler<unknown>)
    return () => this.off(event, handler)
  }

  once<K extends keyof Events>(event: K, handler: EventHandler<Events[K]>): () => void {
    const wrapper: EventHandler<Events[K]> = (payload) => {
      this.off(event, wrapper)
      handler(payload)
    }
    return this.on(event, wrapper)
  }

  off<K extends keyof Events>(event: K, handler: EventHandler<Events[K]>): void {
    const set = this.listeners.get(event)
    if (!set) return
    set.delete(handler as EventHandler<unknown>)
    if (set.size === 0) {
      this.listeners.delete(event)
    }
  }

  emit<K extends keyof Events>(
    event: K,
    ...args: Events[K] extends void ? [payload?: void] : [payload: Events[K]]
  ): void {
    const set = this.listeners.get(event)
    if (!set || set.size === 0) return
    const payload = args[0]
    for (const fn of Array.from(set)) {
      try {
        fn(payload)
      } catch (err) {
        console.error(`[BiliPlayer] Error in "${String(event)}" listener:`, err)
      }
    }
  }

  clear(): void {
    this.listeners.clear()
  }
}
