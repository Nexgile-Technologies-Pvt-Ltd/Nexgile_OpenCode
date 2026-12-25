/**
 * Who waits for a program in a customer's network in this process: a sync for the answer of a relay (SRC-10), and a relay's or a
 * Runtime's own request for work (STU-12). PostgreSQL wakes them (`NOTIFY`, with an id and nothing else). A message can be lost while the
 * connection to the database is made again, so whoever waits also looks by themselves every second or so; nobody holds a database
 * connection meanwhile.
 */
import type { Db } from '@nexgile/db'
import type { Logger } from '../observability/logger.ts'

export class LinkSignals {
  private readonly waiting = new Map<string, Set<() => void>>()
  private listening: Promise<void> | null = null
  private readonly unlisten: Array<() => Promise<void>> = []
  private closed = false

  /** `channels`: those of `NOTIFY` whose messages are ids that somebody may wait for. */
  constructor(
    private readonly deps: { db: Pick<Db, 'listen'>; logger: Logger },
    private readonly channels: readonly string[],
  ) {}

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

  /** Wakes everybody, so that the process can end: the program asks again, elsewhere. */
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
      for (const channel of this.channels) {
        const sub = await this.deps.db.listen(channel, wake)
        this.unlisten.push(() => sub.unlisten())
      }
    })().catch((err: unknown) => {
      this.deps.logger.warn('Programs in the networks of customers are not told of their orders at once; they are looked for every second', { event: 'signed_link.listen_failed', channels: this.channels.join(' '), err })
      this.listening = null
    })
    return this.listening
  }
}
