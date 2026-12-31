/**
 * Words that are not stored yet in a form of the page, or a file that is on its way (QAL). The browser asks before the tab goes, and the
 * app asks before a link, Back or a sign-out leaves the page: `LeaveQuestion` draws the question. A form that was sent goes on by itself,
 * without a link, and nobody is asked. A page with a sheet asks for itself (`SideSheet`).
 */
import { useSyncExternalStore } from 'react'
import { guardLeaving } from './router'

export interface AskedToLeave {
  /** What would be lost, as a key of the words; without it: what was written. */
  about?: string
  go(): void
}

interface Holder {
  about?: string
  inQuery: readonly string[]
}
const holders: Holder[] = []
let stop: (() => void) | null = null
/** The parts of the query that `stop` was made with. */
let watched: readonly string[] = []
let question: AskedToLeave | null = null
const listeners = new Set<() => void>()

function ask(next: AskedToLeave | null): void {
  question = next
  for (const listener of [...listeners]) listener()
}

/**
 * From now on the page is not left without a question. The end of it is given back. `inQuery`: the parts of the query that say what is open,
 * such as the database of the settings; with another value of one of them it is another page.
 */
export function holdPage(about?: string, inQuery: readonly string[] = []): () => void {
  const holder: Holder = { ...(about ? { about } : {}), inQuery }
  holders.push(holder)
  if (stop === null || inQuery.some((name) => !watched.includes(name))) {
    stop?.()
    watched = [...new Set(holders.flatMap((one) => one.inQuery))]
    stop = guardLeaving((go, signsOut, _to, byLink) => (byLink || signsOut ? ask({ about: holders.at(-1)?.about, go }) : go()), watched)
  }
  return () => {
    holders.splice(holders.indexOf(holder), 1)
    if (holders.length > 0) return
    stop?.()
    stop = null
    if (question) ask(null)
  }
}

/** The question that stands, if one does. */
export const useAskedToLeave = (): AskedToLeave | null => useSyncExternalStore((onChange) => {
  listeners.add(onChange)
  return () => listeners.delete(onChange)
}, () => question, () => null)

/** The person stays, or goes and lets go of the words. */
export function answerLeaving(goes: boolean): void {
  const asked = question
  ask(null)
  if (goes) asked?.go()
}
