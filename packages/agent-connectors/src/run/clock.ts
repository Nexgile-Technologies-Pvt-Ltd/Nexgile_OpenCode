/** Days and times as the clock of a place shows them. A day in thousandths of a second is not always 24 hours long. */
import { startOf } from '@nexgile/agent-spec/cut'
import { clockAt, isZone, momentOf, writeMoment } from '@nexgile/agent-spec/expr'
import { BadInput } from '../calls/fill.ts'
import type { Json } from '../json.ts'

export const MINUTE = 60_000
export const DAY = 86_400_000
const NANO = 1_000_000n

/** The moment at which the clock there shows this day, counted from 1970, and this minute of it. */
export const momentAt = (day: number, minute: number, zone: string): number => Number(momentOf({ day, time: BigInt(Math.round(minute * MINUTE)) * NANO }, zone).moment / NANO)
export const dayAt = (at: number, zone: string): number => clockAt(BigInt(at) * NANO, zone).day
export const minuteAt = (at: number, zone: string): number => Number(clockAt(BigInt(at) * NANO, zone).time / NANO) / MINUTE
/** `2027-03-30T10:00:00+02:00` */
export function written(at: number, zone: string): string {
  if (!Number.isSafeInteger(at)) throw new TypeError('This is no time.')
  return writeMoment(BigInt(at) * NANO, zone)!
}
/** `2027-03-30` */
export const dateOf = (day: number): string => new Date(day * DAY).toISOString().slice(0, 10)
export const dayOf = (date: string): number => Math.round(Date.parse(`${date}T00:00:00Z`) / DAY)
/** 1 is Monday, and 7 is Sunday. */
export const weekday = (day: number): number => ((((day + 3) % 7) + 7) % 7) + 1

export function zoneIn(value: Json | undefined): string | null {
  if (value === undefined || value === null || value === '') return null
  if (typeof value !== 'string' || !isZone(value)) throw new BadInput(`"${startOf(String(value), 60)}" is no time zone. Write one such as "Europe/Berlin".`)
  return value
}
/** `09:30` as the minutes since midnight. */
export function minuteIn(value: Json | undefined, name: string, usual: number): number {
  if (value === undefined || value === null || value === '') return usual
  const found = /^(\d{1,2}):(\d{2})$/.exec(String(value).trim())
  const minute = found ? Number(found[1]) * 60 + Number(found[2]) : Number.NaN
  if (!(minute >= 0 && minute <= 24 * 60) || Number(found![2]) > 59) throw new BadInput(`"${name}" is a time of the day, such as "09:30".`)
  return minute
}
