/** What an agent and a run read when something has to wait for the morning. */
import { untilWords } from '../stops/planned-times.ts'
import type { HeldForMorning } from './look.ts'
import { clockThere, type WhyNotNow } from './rule.ts'

const DAYS = { mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday' } as const

export function heldWords({ until, because, zone, what, hours }: HeldForMorning, now: Date): string {
  const here = clockThere(now, zone)
  const [from, to] = hours.split('-')
  const why: Record<WhyNotNow, string> = {
    early: `only between ${from} and ${to}`, late: `only between ${from} and ${to}`, day: `never on a ${DAYS[here.weekday]}`, holiday: 'never on a public holiday',
  }
  const reaches = what === 'phone' ? 'may make a telephone ring' : 'may reach the mailbox of somebody outside'
  return `It is ${here.time} on ${DAYS[here.weekday]} where this arrives (${zone}), and by a rule of the area an agent ${reaches} there ${why[because]}. It may go out from ${untilWords(until.toISOString(), zone)} on.`
}
