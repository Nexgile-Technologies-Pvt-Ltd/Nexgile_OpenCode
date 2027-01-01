/**
 * After a request whose answer got lost, nobody knows whether it was done. The next answer of the Runtime says what holds, so the page finds out
 * by itself and leaves nobody alone with "not known". Either it was done, and the page goes on as after an answer, or it was not, and the page says so (`NoAnswer`).
 * Whoever sends something asks for what holds at once afterwards (`refresh`), so an answer that comes later than `since` belongs to a question that was asked later.
 */
import { serverNow } from '@nexgile/ui/server-clock'
import { useEffect, useRef } from 'react'
import { ApiError } from '../api/client.ts'

/** No answer came. `since`: when that was. */
export class Lost {
  readonly since = serverNow()
}

/** Why something failed: the Runtime said no, or nobody knows. */
export const failureOf = (error: unknown): ApiError | Lost => (error instanceof ApiError ? error : new Lost())

/** Whether the page has heard what holds. `at`: when the last answer came, as `useAnswer` gives it. */
export const isHeard = (at: number | null | undefined, since: number): boolean => (at ?? 0) > since

/**
 * For the page of what a person deletes: it is gone then, whoever did it. `onLeave`: from now on, "it does not exist" is no mistake, because the news can come before the
 * answer, or instead of it. False: the Runtime said no, or the answer is here, and the page goes on by itself.
 */
export async function isGone(work: Promise<unknown>, onLeave: (isLeaving: boolean) => void): Promise<void> {
  onLeave(true)
  try {
    await work
  } catch (error) {
    if (!(error instanceof ApiError)) throw error
    if (error.code !== 'not_found') {
      onLeave(false)
      throw error
    }
  }
  onLeave(false)
}

/**
 * For what a person takes away: its row, with the button, is gone when it was done, so the page has to say it, in `onGone`. Of the two functions that come back, call the first
 * when the answer says that it was done, and the second when the answer got lost: as soon as an answer has it no more, `onGone` runs too. It runs once, also when the
 * person has pressed again in between. `question`: what the page asks for now. Another search does not show it either, which says nothing.
 */
export function useLostRemoval<T extends { id: string }>(question: string, at: number | null, isThere: (one: T) => boolean, onGone: (one: T) => void): [gone: (one: T) => void, lost: (one: T) => void] {
  const lost = useRef<{ one: T; since: number; question: string } | null>(null)
  useEffect(() => {
    if (lost.current === null) return
    const { one, since, question: before } = lost.current
    if (question === before && (!isHeard(at, since) || isThere(one))) return
    lost.current = null
    if (question === before) onGone(one)
  }, [at, question])
  return [
    (one) => {
      lost.current = null
      onGone(one)
    },
    (one) => {
      lost.current = { one, since: serverNow(), question }
    },
  ]
}
