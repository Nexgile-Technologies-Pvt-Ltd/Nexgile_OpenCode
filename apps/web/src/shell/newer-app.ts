/**
 * A page that was opened before a release works on with the server of today: a field that it does not know is left out of an answer
 * (`newer-answers.ts` of the platform client). A new value in a place where it must know them all, such as feedback that came in a way
 * of its own, is another matter: none of the answer can be read (`invalid_response`), another try does not help, and the page says no
 * more than that it could not be loaded. When the site begins with another script by now (`new-build.ts`), `NewerApp` says that the app
 * was updated and offers to load it again. It is not loaded by itself: the rest of the page still works, and somebody may be writing.
 */
import { useSyncExternalStore } from 'react'
import { newBuild } from './new-build'

/** A page asks for many answers, and again every minute: the site is asked no more often than this. */
export const ASK_AGAIN_MS = 30_000

/** The page (its path) whose answer could not be read since the app was updated; null when there is none, or when it was closed there. */
let page: string | null = null
const closed = new Set<string>()
const listeners = new Set<() => void>()
let askedAt = -Infinity

function set(next: string | null): void {
  if (next === page) return
  page = next
  for (const tell of listeners) tell()
}

export interface NewerAppDeps {
  now(): number
  path(): string
  newBuild(): Promise<string | null>
}
const real: NewerAppDeps = { now: () => performance.now(), path: () => window.location.pathname, newBuild: () => newBuild() }

/** An answer came that this page cannot read. */
export async function answerNotRead(deps: NewerAppDeps = real): Promise<void> {
  const path = deps.path()
  if (page !== null || closed.has(path) || deps.now() - askedAt < ASK_AGAIN_MS) return
  askedAt = deps.now()
  if ((await deps.newBuild()) !== null && deps.path() === path) set(path)
}

/** Whoever closes it goes on with this page as it is. The next page that cannot be read says it again. */
export function closeNewerApp(): void {
  if (page !== null) closed.add(page)
  askedAt = -Infinity
  set(null)
}

export const useNewerApp = (): boolean => useSyncExternalStore((tell) => {
  listeners.add(tell)
  return () => { listeners.delete(tell) }
}, () => page !== null, () => false)
