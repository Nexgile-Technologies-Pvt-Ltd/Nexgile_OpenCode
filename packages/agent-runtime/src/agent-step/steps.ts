/** How the durable steps of an agent step are tried (RTM-4). */

import type { StepOptions } from '../contracts/index.ts'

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
