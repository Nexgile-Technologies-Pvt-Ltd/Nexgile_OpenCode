/**
 * A database that does not answer for a moment: a restart, a switch to another server, a machine without memory left.
 * A request then ends with 503 and is asked again by whoever sent it. Work that lasts minutes anyway, such as the wait for
 * an agent's answer that was already paid for, holds out instead.
 */
import { AsyncLocalStorage } from 'node:async_hooks'
import { DbUnavailableError, isDbUnavailable } from './errors.ts'
import { openTransaction } from './open.ts'

/** How long it holds out, when the caller does not say. */
export const OUTAGE_MS = 60_000

export interface OutageOptions {
  forMs?: number
  onAway?: (err: DbUnavailableError) => void
}

/** Runs `run` until the database answered it. What `run` writes must be safe to write twice: a lost connection does not say whether it was written. */
export async function throughOutage<T>(run: () => Promise<T>, options: OutageOptions = {}): Promise<T> {
  const until = Date.now() + (options.forMs ?? OUTAGE_MS)
  for (let wait = 250; ; wait = Math.min(wait * 2, 5_000)) {
    try {
      return await run()
    } catch (err) {
      if (!isDbUnavailable(err) || err.closed || Date.now() + wait > until) throw err
      options.onAway?.(err)
    }
    await new Promise<void>((resolve) => setTimeout(resolve, wait))
  }
}

const PATIENT = new AsyncLocalStorage<{ options: OutageOptions; isOver: boolean }>()

/**
 * Runs `work`, whose own transactions hold out like this, each by itself: what one wrote is there when a later one has to wait, so nothing is
 * written twice. For work of many steps that is lost as a whole when one of them fails, such as making suggestions of an agent's answer. A
 * transaction may run twice, but only one that surely wrote nothing; where nobody knows (`maybeDone`), it fails as ever.
 */
export async function patiently<T>(work: () => Promise<T>, options: OutageOptions = {}): Promise<T> {
  const here = { options, isOver: false }
  try {
    return await PATIENT.run(here, work)
  } finally {
    // what the work left running, such as the timer of an open document, is as impatient as before
    here.isOver = true
  }
}

/** Carries what a transaction ended with past `throughOutage`. */
class Ended extends Error {}

/** The outage that `err` is, or that it was made of on its way out of the transaction, as by a service that answers "try again". */
const outageOf = (err: unknown): DbUnavailableError | null => {
  if (isDbUnavailable(err)) return err
  const cause = err instanceof Error ? err.cause : null
  return isDbUnavailable(cause) ? cause : null
}

/** `transaction`, held through an outage where the code runs in `patiently`. */
export async function asPatientAsAsked<T>(transaction: () => Promise<T>): Promise<T> {
  const here = PATIENT.getStore()
  // inside another transaction nothing waits: it holds a connection, and is run again itself
  if (!here || here.isOver || openTransaction() !== null) return transaction()
  let last: unknown
  try {
    return await throughOutage(async () => {
      try {
        return await transaction()
      } catch (err) {
        last = err
        const outage = outageOf(err)
        throw outage && !outage.maybeDone ? outage : new Ended()
      }
    }, here.options)
  } catch {
    throw last
  }
}
