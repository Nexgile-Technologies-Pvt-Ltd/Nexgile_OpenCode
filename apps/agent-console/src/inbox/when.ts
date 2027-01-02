/** When a yes counts: at once, or at a time that the person names. Then nothing leaves before it, and it can still be stopped (docs/agents/approvals.md, "A yes for later"). */
import type { TextKey } from '../i18n/index.ts'
import { dayOf, momentOfWall } from '../ui/time.ts'
import { standing } from './standing.ts'
import type { Approval } from './words.ts'

/** `wall`: what stands in the field for a day with its time. It stays when the person looks at another choice in between. */
export interface When {
  how: 'now' | 'tomorrow' | 'at'
  wall: string
}

export const AT_ONCE: When = { how: 'now', wall: '' }

const DAY_MS = 86_400_000

/** Tomorrow at nine in the time zone of the person, or null where it has to go out before. */
export function tomorrowAt(now: number, timeZone: string, latest: string): number | null {
  // the day after this one, also on a day with 23 or 25 hours
  const at = momentOfWall(`${new Date(Date.parse(`${dayOf(now, timeZone)}T00:00Z`) + DAY_MS).toISOString().slice(0, 10)}T09:00`, timeZone)
  return at !== null && at < Date.parse(latest) ? at : null
}

export type Read = { goesAt: string | null } | { wrong: TextKey }

/** The time that is sent, or what is wrong with it. Null: at once. */
export function readWhen({ how, wall }: When, view: Pick<Approval, 'latest'>, now: number, timeZone: string): Read {
  if (how === 'now' || view.latest === null) return { goesAt: null }
  const at = how === 'tomorrow' ? tomorrowAt(now, timeZone, view.latest) : momentOfWall(wall, timeZone)
  if (at === null) return { wrong: how === 'tomorrow' ? 'inbox.problem.time_too_late' : 'inbox.problem.time_wrong' }
  if (at <= now) return { wrong: 'inbox.problem.time_over' }
  return at < Date.parse(view.latest) ? { goesAt: new Date(at).toISOString() } : { wrong: 'inbox.problem.time_too_late' }
}

/** Whether what the person said last is there: a yes with this time, or a no. */
export const isSaid = (view: Pick<Approval, 'decisions'>, said: { answer: 'yes' | 'no'; goesAt: string | null }): boolean =>
  standing(view.decisions).some(({ isMine, answer, goesAt }) => isMine && answer === said.answer && (answer === 'no' || Date.parse(goesAt ?? '') === Date.parse(said.goesAt ?? '') || (goesAt ?? null) === said.goesAt))
