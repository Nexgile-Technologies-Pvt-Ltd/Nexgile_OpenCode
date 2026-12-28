/** The times by which people see a memory. Pure. */
import { dayOf, startOfDay } from '../ledger/index.ts'

/** When this month and the ones before it began in this time zone, the oldest first. */
export function monthsBefore(now: Date, timeZone: string, count: number): Date[] {
  const [year, month] = dayOf(now, timeZone).split('-').map(Number) as [number, number]
  return Array.from({ length: count }, (_, at) => {
    const first = new Date(Date.UTC(year, month - count + at, 1))
    return startOfDay(first.getUTCFullYear(), first.getUTCMonth() + 1, 1, timeZone)
  })
}

/** The same day a year ago. Of 29 February it is the 28th. */
export function yearBefore(now: Date): Date {
  const then = new Date(now)
  then.setUTCFullYear(now.getUTCFullYear() - 1)
  if (then.getUTCMonth() !== now.getUTCMonth()) then.setUTCDate(0)
  return then
}
