/**
 * Calls of one key taken together, one batch at a time: what comes while one runs waits and goes into the next, so a storm at one address
 * holds one database connection and not all, and its senders are answered in the time of two transactions (BTN-4, AUT-1).
 *
 * `take` answers for each call, or null when the key opens nothing. A call that fails is tried alone, so it takes no other with it.
 */
interface Waiting<C, O> {
  call: C
  done: (outcome: O | null) => void
  failed: (err: unknown) => void
}

export function batches<C, O>(take: (key: string, calls: readonly C[]) => Promise<readonly O[] | null>, together: number): (key: string, call: C) => Promise<O | null> {
  const queues = new Map<string, Array<Waiting<C, O>>>()
  const drain = async (key: string, queue: Array<Waiting<C, O>>): Promise<void> => {
    while (queue.length > 0) {
      const batch = queue.splice(0, together)
      try {
        const outcomes = await take(key, batch.map((w) => w.call))
        batch.forEach((w, i) => w.done(outcomes && outcomes[i]!))
      } catch (err) {
        if (batch.length === 1) batch[0]!.failed(err)
        else for (const w of batch) await take(key, [w.call]).then((o) => w.done(o && o[0]!), w.failed)
      }
    }
    queues.delete(key)
  }
  return (key, call) =>
    new Promise((done, failed) => {
      const waiting = { call, done, failed }
      const queue = queues.get(key)
      if (queue) return void queue.push(waiting)
      const own = [waiting]
      queues.set(key, own)
      void drain(key, own)
    })
}
