/**
 * A page that shows nothing yet because the server was out of reach is there without a press once it answers again: it asks again after ten
 * seconds, and at once when the network is back or the person comes back to the tab. One question at a time, and the next one ten seconds
 * after its answer: a server that is slow is not asked more because it is slow. Nothing is asked while the tab is hidden.
 */
import { useEffect, useRef, useState } from 'react'
import type { PlatformClient } from '@nexgile/platform-client'
import { platform } from '../../shell/platform'
import type { SpecsProblem } from '../specs-errors'

export const COMES_BACK_MS = 10_000
/** How often a page looks whether the server is there again, for all its notices that wait for it (`onceAnswered`). */
export const ANSWERS_MS = 5_000
/** A project that is not there: archived for example, or not open to the person. Somebody may bring it back, or give them a role on it. */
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

/** Whether a server of ours is there: the smallest question that it answers to anybody, which reads no row. */
export const isAnswering = (client: Pick<PlatformClient, 'call'> = platform): Promise<boolean> =>
  client.call('auth.methods', {}, { retry: false }).then(() => true, () => false)

const waiting = new Set<() => void>()
let endLook = () => {}

/**
 * Calls `again` once the server answers. The lists, panels and pickers that found nobody there read anew only then, all at once and not
 * each by its own clock: until then every one keeps its words and its **Retry**, and one small question goes out for the whole page.
 */
export function onceAnswered(again: () => void, place = browser(), isThere: () => Promise<boolean> = isAnswering): () => void {
  if (waiting.size === 0) {
    endLook = keepAsking(async () => {
      if (!(await isThere())) return
      endLook()
      const all = [...waiting]
      waiting.clear()
      for (const one of all) one()
    }, place, ANSWERS_MS)
  }
  waiting.add(again)
  return () => {
    if (waiting.delete(again) && waiting.size === 0) endLook()
  }
}

/**
 * A notice whose reading found no server (`SpecsProblem.unanswered`) presses its own **Retry** once there is one. One that fails again
 * waits ten seconds more, so that what stays broken is not asked for all the time.
 */
export function useAnsweredAgain(problem: Pick<SpecsProblem, 'unanswered'> | null, onRetry: (() => void) | undefined): void {
  const latest = useRef(onRetry)
  latest.current = onRetry
  const [round, setRound] = useState(0)
  const isWaiting = onRetry !== undefined && problem?.unanswered === true
  useEffect(() => {
    if (!isWaiting) return
    let next: ReturnType<typeof setTimeout> | undefined
    const stop = onceAnswered(() => {
      next = setTimeout(() => setRound((n) => n + 1), COMES_BACK_MS)
      latest.current?.()
    })
    return () => {
      stop()
      clearTimeout(next)
    }
  }, [isWaiting, round])
}

/** `again` reads the page anew and leaves the words that stand there while it does, also when it fails once more. */
export function useComesBack(problem: Pick<SpecsProblem, 'key'> | null, again: (() => Promise<unknown>) | undefined): void {
  const latest = useRef(again)
  latest.current = again
  const isWaiting = again !== undefined && isOutOfReach(problem)
  useEffect(() => (isWaiting ? keepAsking(async () => latest.current?.(), browser()) : undefined), [isWaiting])
}
