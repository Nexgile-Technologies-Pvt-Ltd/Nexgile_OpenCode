import { DBOS } from '@dbos-inc/dbos-sdk'
import type { Ctx, Json, StepLimits } from './contract'
import { stepFunctions } from './effects'

/**
 * DBOS gives each step a number in the order in which the workflow asks for it, and compares the names on a replay.
 * In a parallel part with several steps in a branch that order depends on which branch was faster, so a replay could
 * meet another step under a number. `inOrder` stores which branch was next, and a replay follows the stored order.
 * `TRIAL_PLAIN_ALL=1` turns it off, to show what happens then.
 */
const PLAIN = process.env.TRIAL_PLAIN_ALL === '1'
const YEARS = 50 * 365 * 24 * 3600 * 1000

export class DbosContext implements Ctx {
  #lanes: Lanes | null = null
  constructor(readonly runId: string) {}
  now = () => DBOS.now()
  changed = (name: string) => DBOS.patch(name)

  async step(key: string, name: string, input: Json, limits: Partial<StepLimits> = {}): Promise<Json> {
    const attempts = limits.attempts ?? 3
    const config = { name: key, timeoutMS: limits.timeoutMs ?? 120_000, retriesAllowed: attempts > 1, maxAttempts: attempts, intervalSeconds: 0.2 }
    const work = () => stepFunctions[name]!({ runId: this.runId, key, input, signal: DBOS.stepStatus?.cancelSignal }) as Promise<Json>
    const lane = this.#lanes?.current()
    if (!this.#lanes || lane === undefined || PLAIN) return await DBOS.runStep(work, config)
    const place = await this.#lanes.take(lane)
    return await place.run(work, config)
  }

  async waitFor(name: string, options: { until?: number }): Promise<{ kind: 'signal'; value: Json } | { kind: 'deadline' }> {
    // Without a deadline DBOS gives up after 60 seconds, so a wait without an end needs a far one.
    const got = await DBOS.recv<{ v: Json }>(name, { deadlineEpochMS: options.until ?? Date.now() + YEARS })
    return got === null ? { kind: 'deadline' } : { kind: 'signal', value: got.v }
  }

  async all(branches: ReadonlyArray<() => Promise<Json>>, options: { atOnce: number }): Promise<Json[]> {
    const results: Json[] = new Array(branches.length)
    const lanes = new Lanes(branches.length)
    this.#lanes = lanes
    let next = 0
    const worker = async () => { while (next < branches.length) { const i = next++; results[i] = await lanes.run(i, branches[i]!) } }
    const work = Promise.all(Array.from({ length: Math.min(options.atOnce, branches.length) }, worker))
    if (!PLAIN) await lanes.order(work)
    await work
    this.#lanes = null
    return results
  }
}

import { AsyncLocalStorage } from 'node:async_hooks'
class Lanes {
  static #lane = new AsyncLocalStorage<number>()
  #arrived: number[] = []
  #waiting = new Map<number, (place: ReturnType<typeof DBOS.reserveStep>) => void>()
  #bell: () => void = () => {}
  constructor(readonly size: number) {}
  current = () => Lanes.#lane.getStore()
  run = <T>(lane: number, branch: () => Promise<T>) => Lanes.#lane.run(lane, branch)
  /** A branch asks for the number of its next step. */
  take(lane: number): Promise<ReturnType<typeof DBOS.reserveStep>> {
    return new Promise((resolve) => { this.#waiting.set(lane, resolve); this.#arrived.push(lane); this.#bell() })
  }
  /** One loop gives out all numbers: first the stored decision "this branch is next", then the number itself. */
  async order(work: Promise<unknown>): Promise<void> {
    let over = false
    work.then(() => { over = true; this.#bell() }, () => { over = true; this.#bell() })
    for (;;) {
      while (this.#arrived.length === 0 && !over) await new Promise<void>((r) => { this.#bell = r })
      if (this.#arrived.length === 0) return
      const chosen = await DBOS.runStep(async () => this.#arrived[0]!, { name: 'next-branch' })
      while (!this.#waiting.has(chosen)) await new Promise<void>((r) => { this.#bell = r })
      const give = this.#waiting.get(chosen)!
      this.#waiting.delete(chosen)
      this.#arrived.splice(this.#arrived.indexOf(chosen), 1)
      give(DBOS.reserveStep())
    }
  }
}
