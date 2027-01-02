/**
 * For an appointment at a time at which something else stands in the calendar: the free times, which somebody gives the agent with one press ("No, take Wednesday,
 * 13 January 2027 at 12:30"). Begin and end move together, wherever they stand in the request (docs/agents/appointments.md).
 */
import type { Language } from '../i18n/index.ts'
import { asWrittenIn } from '../ui/time.ts'
import type { Approval } from './words.ts'

export interface OtherTime {
  /** As people read them: the one of the request, and the free one. */
  written: string
  value: string
  wanted: Record<string, unknown>
}

const IN_FULL = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/i

/** The nearest first. Without an agent nobody could take another time. */
export function otherTimesFree({ agent, takesBack, input, appointment }: Pick<Approval, 'agent' | 'takesBack' | 'input' | 'appointment'>, language: Language): OtherTime[] {
  if (agent === null || takesBack || appointment === null) return []
  const [from, until] = [Date.parse(appointment.from), Date.parse(appointment.until)]
  const far = (one: { from: string }): number => Math.abs(Date.parse(one.from) - from)
  return appointment.free.toSorted((a, b) => far(a) - far(b)).flatMap((free) => {
    let isThere = false
    const change = (value: unknown): unknown => {
      if (Array.isArray(value)) return value.map(change)
      if (typeof value === 'object' && value !== null) return Object.fromEntries(Object.entries(value).map(([name, one]) => [name, change(one)]))
      const at = typeof value === 'string' && IN_FULL.test(value) ? Date.parse(value) : Number.NaN
      if (at === from) isThere = true
      return at === from ? free.from : at === until ? free.until : value
    }
    const wanted = change(input) as Record<string, unknown>
    return isThere ? [{ written: asWrittenIn(language, appointment.from), value: asWrittenIn(language, free.from), wanted }] : []
  })
}
