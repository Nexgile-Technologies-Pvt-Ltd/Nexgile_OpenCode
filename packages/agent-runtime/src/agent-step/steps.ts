/** How the durable steps of an agent step are tried (RTM-4). */

import type { DurableContext, Json, StepOptions } from '../contracts/index.ts'

/** Writing an event. The same key is written once, so it may be tried again. */
export const RECORD_OPTIONS: StepOptions = { timeoutMs: 30_000, attempts: 5, backoffMs: 1_000, retryOn: 'any_error' }

/**
 * A call through the gateway. It may be sent again after an error or a restart: the gateway knows it by its key, and
 * the ledger decides what is known about it.
 */
export const TOOL_OPTIONS: StepOptions = { timeoutMs: 600_000, attempts: 3, backoffMs: 1_000, retryOn: 'any_error' }

/** A model call. Only what comes before the call can throw, such as a price that cannot be read. */
export function modelOptions(leftMs: number): StepOptions {
  // The time limit of the step is ours. The engine's comes later, for a client that does not listen to its signal.
  return { timeoutMs: leftMs + 30_000, attempts: 3, backoffMs: 1_000, retryOn: 'any_error' }
}

/**
 * Reads what a run only has to know now, outside of the steps of the engine: a step would write it down each time. When it cannot be read there, it
 * is read as the step `key` after all, because the engine waits in a step until a database that is away is back. Outside of one the run would end.
 */
export const readOrStep = <T extends Json>(ctx: DurableContext, key: string, read: () => Promise<T>): Promise<T> => read().catch(() => ctx.step(key, read, RECORD_OPTIONS))
