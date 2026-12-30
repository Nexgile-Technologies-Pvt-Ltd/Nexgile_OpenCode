/** What comes after a try that failed. Pure, so that each case of it stands in a test. */
import type { FailedAs } from './why.ts'
import { LONGEST_PAUSE_MS, type SeriesSetting } from './setting.ts'

/** The words are part of the API, so they never change. */
export type SeriesWhy =
  // over
  /** It was the last one. */
  | 'last'
  /** The next one would begin after the time that was said. */
  | 'too_late'
  /** A rule or a person has refused it, or a limit is reached. */
  | 'refused'
  /** It failed in a way that is not tried again. */
  | 'other_failure'
  /** Its release may not begin runs any more. */
  | 'release_gone'
  /** The key or the person that began the first run has no access any more. */
  | 'starter_gone'
  /** The data of the first run was deleted, or the content rules do not let it in any more. */
  | 'input_gone'
  | 'budget_over'
  // asks
  /** Something was changed outside already, and the package does not say how it goes on. */
  | 'changed'
  /** Nobody can say whether an action happened. */
  | 'unknown'
  // stopped
  | 'canceled'
  | 'by_person'
  /** A person has repeated the run by hand. */
  | 'by_hand'

/** What the runs of the series have done outside. `open`: a system still has to say what became of a call. */
export interface DoneOutside {
  done: number
  unknown: number
  open: number
}

export interface TryThatFailed {
  setting: Pick<SeriesSetting, 'times' | 'pauseMs' | 'longer' | 'errors' | 'begins'>
  /** Which one it was: 1 for the first run. */
  number: number
  endedAt: Date
  notAfter: Date | null
  as: FailedAs
  /** The step at which it failed. Null: it failed at none. */
  step: string | null
  outside: DoneOutside
}

export type WhatNext = { state: 'waits'; nextAt: Date } | { state: 'over' | 'asks' | 'stopped'; why: SeriesWhy } | /** Somebody still has to say what became of a call. */ { state: 'runs' }

/** The pause after the try with this number. */
export const pauseAfter = ({ pauseMs, longer }: Pick<SeriesSetting, 'pauseMs' | 'longer'>, number: number): number => (longer ? Math.min(pauseMs * 2 ** (number - 1), LONGEST_PAUSE_MS) : pauseMs)

const isTried = (errors: SeriesSetting['errors'], as: FailedAs): boolean => errors.includes('any') || (as === 'away' && errors.includes('system_away')) || (as === 'time_up' && errors.includes('time_up'))

/** Why nothing may be done again now, whatever the time is. Null: a try is safe. */
export function whyNotSafe({ begins }: Pick<SeriesSetting, 'begins'>, step: string | null, { done, unknown }: DoneOutside): 'unknown' | 'changed' | null {
  if (unknown > 0) return 'unknown'
  const goesOn = begins === 'from_start' || (begins === 'from_failed_step' && step !== null)
  return done > 0 && !goesOn ? 'changed' : null
}

export function whatNext({ setting, number, endedAt, notAfter, as, step, outside }: TryThatFailed): WhatNext {
  if (as === 'canceled') return { state: 'stopped', why: 'canceled' }
  if (outside.open > 0) return { state: 'runs' }
  if (outside.unknown > 0 || as === 'unknown') return { state: 'asks', why: 'unknown' }
  if (as === 'refused') return { state: 'over', why: 'refused' }
  if (!isTried(setting.errors, as)) return { state: 'over', why: 'other_failure' }
  if (number > setting.times) return { state: 'over', why: 'last' }
  const unsafe = whyNotSafe(setting, step, outside)
  if (unsafe) return { state: 'asks', why: unsafe }
  const nextAt = new Date(endedAt.getTime() + pauseAfter(setting, number))
  return notAfter !== null && nextAt > notAfter ? { state: 'over', why: 'too_late' } : { state: 'waits', nextAt }
}

/** When the tries after the next one, which has this number, would begin, if each of them failed at once: the earliest times. */
export function timesAfter(setting: Pick<SeriesSetting, 'times' | 'pauseMs' | 'longer'>, { number, nextAt, notAfter }: { number: number; nextAt: Date; notAfter: Date | null }): Date[] {
  const times: Date[] = []
  let at = nextAt
  // the first run is no try: three tries are the runs 2, 3 and 4
  for (let one = number; one <= setting.times; one++) {
    at = new Date(at.getTime() + pauseAfter(setting, one))
    if (notAfter !== null && at > notAfter) break
    times.push(at)
  }
  return times
}
