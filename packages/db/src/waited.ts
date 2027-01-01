import { AsyncLocalStorage } from 'node:async_hooks'

/** How long one request has waited for connections so far. Two waits at the same time count once. */
export class Waited {
  private sum = 0
  private waiting = 0
  private since = 0
  readonly begunAt = performance.now()
  isOver = false
  /** The lines in which it had a turn already: what was done for it is lost when it is sent away now. */
  readonly hadTurnIn = new WeakSet<object>()

  constructor(readonly mostMs: number) {}

  ms(): number {
    return this.sum + (this.waiting > 0 ? performance.now() - this.since : 0)
  }

  /** Counts from now until the answer is called. */
  begin(): () => void {
    if (this.waiting++ === 0) this.since = performance.now()
    return () => {
      if (--this.waiting === 0) this.sum += performance.now() - this.since
    }
  }
}

const HERE = new AsyncLocalStorage<Waited>()

/**
 * Runs `work` as one request (LST-4). It asks the database many times, and waits for a connection each time. Without this, after an outage, when
 * everybody waits, one that asks ten times waits ten times: 39 seconds, longer than whoever asks it has patience. Here a request keeps its
 * place: the next time it goes before all that came after it. And after `mostMs` of waiting in all it ends with `DbPoolTimeoutError`.
 */
export async function asOneRequest<T>(mostMs: number, work: () => Promise<T>): Promise<T> {
  const here = new Waited(mostMs)
  try {
    return await HERE.run(here, work)
  } finally {
    // what it left running, such as the body of a stream, is no part of it
    here.isOver = true
  }
}

export function waitedSoFar(): Waited | null {
  const here = HERE.getStore()
  return here && !here.isOver ? here : null
}
