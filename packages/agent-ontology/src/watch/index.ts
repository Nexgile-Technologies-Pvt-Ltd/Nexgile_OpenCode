/**
 * What the changes of a source mean for the use of an entry, by the clock. Without a database and without a look: only the rules. The watch of the Runtime
 * (docs/agents/map-watch.md) and the one of the company map (CMP-8) decide with the same ones.
 */
import { nameOfChanges, type Change } from '../evidence/change.ts'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
export const DAY = 24 * HOUR

/** A whole table can be away while a new version of the business system is put in. */
export const SECOND_LOOK_MS = 30 * MINUTE
export const LOOK_EVERY_MS = DAY
/** While an entry is not used, somebody waits for the source to be right again. */
export const LOOK_AT_STOPPED_EVERY_MS = 30 * MINUTE
export const LOOK_AGAIN_AFTER_FAILURE_MS = HOUR
/** So long nobody could look at a source: the owners of its entries and the operators are told. */
export const TELL_UNSEEN_AFTER_MS = 3 * DAY

/** `waiting`: for a second look. `asked`: its owner, while it stays in use. `stopped`: nobody gets an answer out of it. */
export type FindingState = 'waiting' | 'asked' | 'stopped'

export interface Decision {
  state: FindingState
  /** Names all changes together. */
  seen: string
  until: Date | null
  foundAt: Date
  /** Its owner has not heard of it as it is now. */
  isNews: boolean
}

/** What is known from the last look. `digest`: of the content that it was about. */
export interface Before {
  state: FindingState
  until: Date | null
  foundAt: Date
  seen: string
  digest: string
}

/** Null: the entry is right. `before` is what is known from the last look, `askForMs` how long an entry stays in use while its owner is asked. */
export function decide(changes: readonly Change[], before: Before | null, { at, digest, askForMs }: { at: Date; digest: string; askForMs: number }): Decision | null {
  const seen = nameOfChanges(changes)
  if (seen === null) return null
  const foundAt = before?.foundAt ?? at
  // a new version of the entry, or something else that has changed: the owner reads it again
  const isOther = before === null || before.seen !== seen || before.digest !== digest
  const stopped = (until: Date | null): Decision => ({ state: 'stopped', seen, until, foundAt, isNews: isOther || before.state !== 'stopped' })

  const broken = changes.filter(({ effect }) => effect === 'broken')
  if (broken.length > 0) {
    if (before?.state !== 'stopped' && broken.every(({ isWhole }) => isWhole)) {
      const until = before?.state === 'waiting' ? before.until! : new Date(at.getTime() + SECOND_LOOK_MS)
      if (at < until) return { state: 'waiting', seen, until, foundAt, isNews: false }
    }
    return stopped(null)
  }
  // the time runs from the first change on, also when the source changes again meanwhile
  const isAsked = before !== null && before.state !== 'waiting' && before.until !== null && before.digest === digest
  const until = isAsked ? before.until! : new Date(at.getTime() + askForMs)
  return at < until ? { state: 'asked', seen, until, foundAt, isNews: isOther } : stopped(until)
}

/** When a source is looked at again, after a look that saw it. */
export function nextLook(startedAt: Date, at: Date, findings: ReadonlyArray<Pick<Before, 'state' | 'until'>>): Date {
  const times = [startedAt.getTime() + LOOK_EVERY_MS]
  for (const { state, until } of findings) {
    if (state === 'waiting') times.push(until!.getTime())
    if (state === 'stopped') times.push(at.getTime() + LOOK_AT_STOPPED_EVERY_MS)
  }
  return new Date(Math.min(...times))
}
