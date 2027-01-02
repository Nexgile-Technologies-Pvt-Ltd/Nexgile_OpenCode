/** When somebody is away, as the Console reads it. */
import type { Absence as AbsenceRow } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import { Day } from '../http/fields.ts'

export const Absence = z.object({
  /** By the time zone of the area, as the last day. */
  firstDay: Day,
  lastDay: Day,
  /** They are away today, and not only from a later day on. */
  isNow: z.boolean(),
  /** `administrator`: somebody else said it of them. */
  saidBy: z.enum(['self', 'administrator']),
})
export const absenceOf = (personId: string, { firstDay, lastDay, isNow, saidBy }: AbsenceRow): z.output<typeof Absence> => ({ firstDay, lastDay, isNow, saidBy: saidBy === personId ? 'self' : 'administrator' })
