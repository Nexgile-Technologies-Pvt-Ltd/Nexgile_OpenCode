import type { ApprovalRequest } from '@nexgile/agent-runtime/contracts'
import { writeMoment } from '@nexgile/agent-spec/expr'
import { z } from 'zod'

/** `2027-01-13T11:00:00+01:00`: by the clock of `timeZone`. */
const AsWritten = z.iso.datetime({ offset: true })
/** Something else stands in the calendar at the time of this appointment, or that time is over (docs/agents/appointments.md). */
export const OddTime = z.object({
  /** When it would be. Of a series, its first date. */
  from: AsWritten,
  until: AsWritten,
  isSeries: z.boolean(),
  /** By the clock of which place all these times are written. */
  timeZone: z.string(),
  /** Who is busy then, the first ten. `of`: by the address. Null: the calendar into which the appointment goes. `isOurs`: another agent takes this time in the same moment. What stands there, nobody has read. */
  taken: z.array(z.object({ of: z.string().nullable(), kind: z.enum(['calendar', 'guest', 'room']), from: AsWritten, until: AsWritten, isOurs: z.boolean() })),
  /** How many more of them there are. */
  more: z.int(),
  isPast: z.boolean(),
  /** When all of them are free, near to it. */
  free: z.array(z.object({ from: AsWritten, until: AsWritten })),
})

const NANO = 1_000_000n
export function oddTimeView({ appointment }: Pick<ApprovalRequest, 'appointment'>): z.input<typeof OddTime> | null {
  if (!appointment) return null
  const { from, until, isSeries, timeZone, taken, more, isPast, free } = appointment
  const written = (at: string): string => writeMoment(BigInt(Date.parse(at)) * NANO, timeZone) ?? at
  const both = (one: { from: string; until: string }) => ({ from: written(one.from), until: written(one.until) })
  return { ...both({ from, until }), isSeries, timeZone, taken: taken.map(({ of, kind, isOurs, ...one }) => ({ of, kind, ...both(one), isOurs: isOurs === true })), more, isPast, free: free.map(both) }
}
