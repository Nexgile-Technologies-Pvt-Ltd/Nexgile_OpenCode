/** Times as a clock on the wall of a place shows them, for the words that an agent or a person reads. */
import { clockAt, momentOf } from '@nexgile/agent-spec/expr'

const [MINUTE, DAY_MINUTES, NANO] = [60_000, 24 * 60, 1_000_000n]
/** `day`: days since 1970. `minute`: of this day. */
export const onClock = (at: number, zone: string): { day: number; minute: number } => {
  const { day, time } = clockAt(BigInt(at) * NANO, zone)
  return { day, minute: Number(time / NANO) / MINUTE }
}
export const momentAt = (day: number, minute: number, zone: string): number => Number(momentOf({ day, time: BigInt(Math.round(minute * MINUTE)) * NANO }, zone).moment / NANO)
/** `2027-03-22` */
export const dateOf = (day: number): string => new Date(day * DAY_MINUTES * MINUTE).toISOString().slice(0, 10)
/** Monday is 0. */
export const weekdayOf = (day: number): number => (((day + 3) % 7) + 7) % 7

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
const clock = (minute: number): string => `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(Math.floor(minute % 60)).padStart(2, '0')}`
/** "Monday 2027-03-22, 10:00 to 11:00" */
export function timeWords({ from, until }: { from: string; until: string }, zone: string): string {
  const [begins, ends] = [onClock(Date.parse(from), zone), onClock(Date.parse(until), zone)]
  const last = ends.day === begins.day || (ends.day === begins.day + 1 && ends.minute === 0)
  return `${DAYS[weekdayOf(begins.day)]} ${dateOf(begins.day)}, ${clock(begins.minute)} to ${last ? '' : `${dateOf(ends.day)}, `}${ends.minute === 0 && ends.day > begins.day && last ? '24:00' : clock(ends.minute)}`
}
