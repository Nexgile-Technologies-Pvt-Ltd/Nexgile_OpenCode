/**
 * SRC-10 (#913): who waits for a relay in this process: a sync for the answer of its order, and a relay's own request for work.
 * PostgreSQL wakes them (`NOTIFY`, with an id and nothing else). A message can be lost while the connection to the database is
 * made again, so whoever waits also looks by themselves every second or so; nobody holds a database connection meanwhile.
 */
import type { Db } from '@nexgile/db'
import type { Logger } from '../observability/logger.ts'

/** Payload: a relay's id. It has an order to take. */
export const RELAY_ORDERS_CHANNEL = 'relay_orders'
/** Payload: an order's id. It was answered. */
export const RELAY_ANSWERS_CHANNEL = 'relay_answers'

export class RelaySignals {
  private readonly waiting = new Map<string, Set<() => void>>()
  private listening: Promise<void> | null = null
  private readonly unlisten: Array<() => Promise<void>> = []
  private closed = false

  constructor(private readonly deps: { db: Pick<Db, 'listen'>; logger: Logger }) {}

  /** Resolves when the id is called, after `ms`, or when `signal` or the process ends. Make it before looking at the row. */
  next(id: string, ms: number, signal: AbortSignal): Promise<void> & { cancel(): void } {
    void this.listen()
    let wake!: () => void
    const promise = new Promise<void>((resolve) => {
      const timer = setTimeout(() => wake(), ms)
      wake = () => {
        clearTimeout(timer)
        signal.removeEventListener('abort', wake)
        const all = this.waiting.get(id)
        all?.delete(wake)
        if (all?.size === 0) this.waiting.delete(id)
        resolve()
      }
      signal.addEventListener('abort', wake, { once: true })
      const all = this.waiting.get(id) ?? new Set()
      this.waiting.set(id, all.add(wake))
      if (signal.aborted || this.closed) wake()
    }) as Promise<void> & { cancel(): void }
    promise.cancel = () => wake()
    return promise
  }

  /** Wakes everybody, so that the process can end: a relay asks again, elsewhere. */
  async close(): Promise<void> {
    this.closed = true
    for (const all of [...this.waiting.values()]) for (const wake of [...all]) wake()
    await this.listening
    for (const stop of this.unlisten.splice(0)) await stop().catch(() => undefined)
  }

  get isClosed(): boolean {
    return this.closed
  }

  private listen(): Promise<void> {
    this.listening ??= (async () => {
      const wake = (id: string) => {
        for (const one of [...(this.waiting.get(id) ?? [])]) one()
      }
      for (const channel of [RELAY_ORDERS_CHANNEL, RELAY_ANSWERS_CHANNEL]) {
        const sub = await this.deps.db.listen(channel, wake)
        this.unlisten.push(() => sub.unlisten())
      }
    })().catch((err: unknown) => {
      this.deps.logger.warn('Relays are not told of their orders at once; they are looked for every second', { event: 'relay.listen_failed', err })
      this.listening = null
    })
    return this.listening
  }
}
