/**
 * A page that shows nothing yet because the server was out of reach is there without a press once it answers again: it asks again after ten
 * seconds, and at once when the network is back or the person comes back to the tab. One question at a time, and the next one ten seconds
 * after its answer: a server that is slow is not asked more because it is slow. Nothing is asked while the tab is hidden.
 */
import { useEffect, useRef } from 'react'
import type { SpecsProblem } from '../specs-errors'

export const COMES_BACK_MS = 10_000
/** A project that was open and is not there any more, archived for example: somebody may bring it back. */
export const REOPENS_MS = 30_000

const OUT_OF_REACH: readonly string[] = ['specs.project.errors.offline', 'specs.project.errors.unavailable']

/** Whether nothing is wrong but that the server could not be asked. */
export const isOutOfReach = (problem: Pick<SpecsProblem, 'key'> | null): boolean => problem !== null && OUT_OF_REACH.includes(problem.key)

export interface ComesBackPlace {
  window: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>
  document: Pick<EventTarget, 'addEventListener' | 'removeEventListener'> & { readonly visibilityState: string }
  after(ms: number, run: () => void): () => void
}

/** Asks as said above until the function that it answers is called. */
export function keepAsking(again: () => Promise<unknown>, place: ComesBackPlace, everyMs = COMES_BACK_MS): () => void {
  let cancel = () => {}
  let isAsking = false
  let isOver = false
  const later = () => {
    cancel = place.after(everyMs, now)
  }
  const ask = async () => {
    if (isAsking || isOver) return
    cancel()
    // coming back to the tab asks at once
    if (place.document.visibilityState === 'hidden') return
    isAsking = true
    try {
      await again()
    } catch {
      // the page says what is wrong
    }
    isAsking = false
    if (!isOver) later()
  }
  const now = () => void ask()
  later()
  place.window.addEventListener('online', now)
  place.document.addEventListener('visibilitychange', now)
  return () => {
    isOver = true
    cancel()
    place.window.removeEventListener('online', now)
    place.document.removeEventListener('visibilitychange', now)
  }
}

export const browser = (): ComesBackPlace => ({
  window,
  document,
  after: (ms, run) => {
    const timer = setTimeout(run, ms)
    return () => clearTimeout(timer)
  },
})

/** `again` reads the page anew and leaves the words that stand there while it does, also when it fails once more. */
export function useComesBack(problem: Pick<SpecsProblem, 'key'> | null, again: (() => Promise<unknown>) | undefined): void {
  const latest = useRef(again)
  latest.current = again
  const isWaiting = again !== undefined && isOutOfReach(problem)
  useEffect(() => (isWaiting ? keepAsking(async () => latest.current?.(), browser()) : undefined), [isWaiting])
}
