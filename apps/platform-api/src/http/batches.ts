/**
 * Calls of one key taken together, one batch at a time: what comes while one runs waits and goes into the next, so a storm at one address
 * holds one database connection and not all, and its senders are answered in the time of two transactions (BTN-4, AUT-1).
 *
 * `take` answers for each call, or null when the key opens nothing. A call that fails is tried alone, so it takes no other with it. When the
 * database has no connection for them, that is no call's own fault: all are told at once. Tried one after the other, each would wait as long
 * again, and the last of twenty for half a minute (LST-4).
 */
import { AsyncLocalStorage } from 'node:async_hooks'
import { isDbUnavailable } from '@nexgile/db'

interface Waiting<C, O> {
  call: C
  /** Runs as part of the request that the call came with: how long that one waited counts, and not the one that began the batches. */
  within: <T>(work: () => T) => T
  done: (outcome: O | null) => void
  failed: (err: unknown) => void
}

export function batches<C, O>(take: (key: string, calls: readonly C[]) => Promise<readonly O[] | null>, together: number): (key: string, call: C) => Promise<O | null> {
  const queues = new Map<string, Array<Waiting<C, O>>>()
  /** After a batch failed: each of its calls for itself, for as long as the database has room for them. */
  const alone = async (key: string, batch: ReadonlyArray<Waiting<C, O>>, why: unknown): Promise<void> => {
    for (const w of batch) {
      if (batch.length === 1 || isDbUnavailable(why)) {
        w.failed(why)
        continue
      }
      try {
        const outcome = await w.within(() => take(key, [w.call]))
        w.done(outcome && outcome[0]!)
      } catch (err) {
        w.failed((why = err))
      }
    }
  }
  const drain = async (key: string, queue: Array<Waiting<C, O>>): Promise<void> => {
    while (queue.length > 0) {
      const batch = queue.splice(0, together)
      try {
        const outcomes = await batch[0]!.within(() => take(key, batch.map((w) => w.call)))
        batch.forEach((w, i) => w.done(outcomes && outcomes[i]!))
      } catch (err) {
        await alone(key, batch, err)
      }
    }
    queues.delete(key)
  }
  return (key, call) =>
    new Promise((done, failed) => {
      const waiting = { call, done, failed, within: AsyncLocalStorage.snapshot() }
      const queue = queues.get(key)
      if (queue) return void queue.push(waiting)
      const own = [waiting]
      queues.set(key, own)
      void drain(key, own)
    })
}
