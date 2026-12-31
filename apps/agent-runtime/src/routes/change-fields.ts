/** What the list of the changes of an area and the numbers above it are asked for (SEE-6): the same words mean the same changes. */
import { spanOf } from '@nexgile/agent-runtime/evidence'
import { dayAfter, dayOf } from '@nexgile/agent-runtime/ledger'
import { type AreaRow, type AreaTx, CHANGE_RESULTS, getArea, type WhichChanges } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import { HttpError } from '../http/errors.ts'
import { Day, Id, Search } from '../http/fields.ts'

/** `content`, `models.main`. */
export const SettingName = z.string().min(1).max(200).regex(/^[A-Za-z][A-Za-z0-9]*(?:\.[A-Za-z0-9._-]+)?$/, 'is not the name of a setting such as content or models.main')

/** More of them would make a chart with too many bars. */
const MOST_DAYS = 3660

export const DAYS = {
  /** The first day, in the time zone of the area. Without it and without `days`, the day on which the area was made. */
  from: Day.optional(),
  /** In place of `from`: so many days up to the last one, such as 30. */
  days: z.coerce.number().int().min(1).max(MOST_DAYS).optional(),
  /** The last day, which is in it too. Without it, today. */
  to: Day.optional(),
}
/** The filters of the list. Each number is the number of lines that the list has with them. */
export const WHICH = {
  /** A part of the name of a setting, of a reason, or of the name or the address of a person. */
  search: Search.optional(),
  name: SettingName.optional(),
  /** Whoever made it, and whoever agreed to it. */
  person: Id.optional(),
  /** `new`: another value. `back`: the value of an earlier change again. `file`: what the settings file says holds again. `refused`: another administrator said no. `outdated`: the setting was changed before anybody had decided. */
  result: z.enum(CHANGE_RESULTS).optional(),
}
/** Of the keys that somebody left out nothing is left. */
export const given = <T extends object>(fields: T): { [K in keyof T]?: Exclude<T[K], undefined> } => Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as { [K in keyof T]?: Exclude<T[K], undefined> }

type AskedDays = { [Name in keyof typeof DAYS]?: z.output<(typeof DAYS)[Name]> }
export function daysOf({ timeZone, createdAt }: AreaRow, { from, to, days }: AskedDays, now: Date): { from: string; to: string } {
  if (from !== undefined && days !== undefined) throw new HttpError('bad_request', 'The time has a first day and a number of days.', { fields: [{ field: 'days', message: 'goes only without a first day' }] })
  const first = dayOf(createdAt, timeZone)
  const last = to ?? dayOf(now, timeZone)
  const begin = from ?? (days !== undefined ? dayAfter(last, 1 - days) : null) ?? [first < last ? first : last, dayAfter(last, 1 - MOST_DAYS)].sort().at(-1)!
  if (begin > last) throw new HttpError('bad_request', 'from is after the last day.', { fields: [{ field: 'from', message: 'is after the last day' }] })
  if (dayAfter(begin, MOST_DAYS) <= last) throw new HttpError('bad_request', 'The time is too long.', { fields: [{ field: 'from', message: `is more than ${MOST_DAYS} days before the last day` }] })
  return { from: begin, to: last }
}

/** Without a day: all that there ever were. */
export const spanOfDays = async (tx: AreaTx, days: AskedDays, now: Date): Promise<Pick<WhichChanges, 'from' | 'to'>> => {
  if (Object.values(days).every((one) => one === undefined)) return {}
  const row = (await getArea(tx))!
  return spanOf(daysOf(row, days, now), row.timeZone)
}
