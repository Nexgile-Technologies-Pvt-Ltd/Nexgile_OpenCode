/** Of a day or a number that can be read in two ways, the other one: whoever says "No, take 4 March 2027" gives the agent the input with it, and it can go on. */
import { decimalIn } from '@nexgile/agent-spec/values'
import type { Language } from '../i18n/index.ts'
import { longDayIn } from '../ui/time.ts'
import type { Approval } from './words.ts'

export interface OtherReading {
  written: string
  /** As people read it. */
  value: string
  wanted: Record<string, unknown>
}

/** Only of a field of its own: one in a list is changed below, where all of it stands. Without an agent nobody could take another value. */
export function otherReadings({ agent, takesBack, input, twoWays }: Pick<Approval, 'agent' | 'takesBack' | 'input' | 'twoWays'>, language: Language): OtherReading[] {
  if (agent === null || takesBack) return []
  return twoWays.flatMap(({ path: [name = '', ...inside], kind, written, took, other }) => {
    const now = input[name]
    const sign = typeof now === 'string' && /^[-+]/.exec(now)?.[0] || ''
    if (inside.length > 0 || String(now) !== sign + took) return []
    return [{ written, value: kind === 'day' ? longDayIn(language, other) : sign + decimalIn(language, other), wanted: { ...input, [name]: typeof now === 'number' ? Number(other) : sign + other } }]
  })
}
