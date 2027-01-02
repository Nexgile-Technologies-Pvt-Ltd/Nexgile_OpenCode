/** The end of a pause, as somebody writes it: a day and a time on the clock of a zone, or none. */
import type { TextKey } from '../i18n/index.ts'
import { momentOfWall } from '../ui/time.ts'

export interface Until {
  isSet: boolean
  /** `2027-01-10T06:00`, what the field takes. */
  wall: string
}

/** As the Runtime takes it (`untilProblem` in `packages/agent-runtime/src/stops/switches.ts`). */
const LONGEST_MS = 366 * 86_400_000

/** The moment for the Runtime, null for no end, or what is wrong. */
export function readUntil({ isSet, wall }: Until, now: number, timeZone: string): { until: string | null } | { wrong: TextKey } {
  if (!isSet) return { until: null }
  const at = momentOfWall(wall, timeZone)
  if (at === null) return { wrong: 'agents.stop.until.missing' }
  if (at <= now) return { wrong: 'agents.stop.until.past' }
  return at - now > LONGEST_MS ? { wrong: 'agents.stop.until.far' } : { until: new Date(at).toISOString() }
}
