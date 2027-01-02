/** A press that is repeated, because the answer to the first one never came. */
import { useState } from 'react'
import { createIdempotencyKey } from '@nexgile/platform-client'
import { reasonOf, statusOf } from '../shell/errors'
import { isNewer } from './seen'

/** Sends a change. `what` is what the person wants: the same again, after a failure, goes out with the same key. */
export interface Once {
  <T>(what: unknown, send: (idempotencyKey: string) => Promise<T>): Promise<T>
  /**
   * For a change that names the version it was made on. A page looks again after a failure, and may then know a newer version, which the lost
   * change itself has made. The same wish goes out with the body of the first time, or the service would take it for a second change. Where the
   * service then says that this body is too old, the first one was never done, and it goes out as the page shows it now.
   */
  <T, B>(what: unknown, send: (idempotencyKey: string, body: B) => Promise<T>, body: B): Promise<T>
}

/** The service has said no, so the change is not made. Without an answer, or with one of a service that broke, nobody knows. */
export const isRefused = (error: unknown): boolean => {
  const status = statusOf(error)
  return typeof status === 'number' && status >= 400 && status < 500 && reasonOf(error) !== 'idempotency_in_progress'
}

/**
 * The service may have done what was asked although its answer got lost. It knows the key again, does nothing twice, and gives the answer
 * that it gave then. Once an answer has arrived, the next press is a new change, also when it says the same.
 */
export function makeOnce(): Once {
  /** By what was asked and has no answer yet: two questions on one page can be answered at the same time. */
  const unanswered = new Map<string, { key: string; body: unknown }>()
  const once = async <T, B>(what: unknown, send: (idempotencyKey: string, body: B) => Promise<T>, body?: B): Promise<T> => {
    const text = JSON.stringify(what)
    const { key, body: first } = unanswered.get(text) ?? { key: createIdempotencyKey(), body }
    unanswered.set(text, { key, body: first })
    try {
      const answer = await send(key, first as B)
      unanswered.delete(text)
      return answer
    } catch (error) {
      // the next press is about the version that the page shows by then
      if (body === undefined || !isRefused(error)) throw error
      unanswered.delete(text)
      if (isNewer(error) && JSON.stringify(first) !== JSON.stringify(body)) return once(what, send, body)
      throw error
    }
  }
  return once
}

/** For as long as the page or the form is open. */
export const useOnce = (): Once => useState(makeOnce)[0]
