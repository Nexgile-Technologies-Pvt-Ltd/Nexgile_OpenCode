/** A press that is repeated, because the answer to the first one never came. */
import { useState } from 'react'
import { createIdempotencyKey } from '@nexgile/platform-client'

/** Sends a change. `what` is what the person wants: the same again, after a failure, goes out with the same key. */
export type Once = <T>(what: unknown, send: (idempotencyKey: string) => Promise<T>) => Promise<T>

/**
 * The service may have done what was asked although its answer got lost. It knows the key again, does nothing twice, and gives the answer
 * that it gave then. Once an answer has arrived, the next press is a new change, also when it says the same.
 */
export function makeOnce(): Once {
  /** By what was asked and has no answer yet: two questions on one page can be answered at the same time. */
  const keys = new Map<string, string>()
  return async (what, send) => {
    const text = JSON.stringify(what)
    const key = keys.get(text) ?? createIdempotencyKey()
    keys.set(text, key)
    const answer = await send(key)
    keys.delete(text)
    return answer
  }
}

/** For as long as the page or the form is open. */
export const useOnce = (): Once => useState(makeOnce)[0]
