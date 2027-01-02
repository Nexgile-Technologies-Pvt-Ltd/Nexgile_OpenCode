/**
 * What somebody can give the agent in place of what it took, with one press: of a day or a number that can be read in two ways the other one ("No, take
 * 4 March 2027"), and of an address that the agent has read nowhere one that it did read and that is nearly the same.
 */
import { decimalIn } from '@nexgile/agent-spec/values'
import type { Language } from '../i18n/index.ts'
import { longDayIn } from '../ui/time.ts'
import type { Approval } from './words.ts'

export interface OtherReading {
  kind: 'reading' | 'address'
  written: string
  /** As people read it. */
  value: string
  wanted: Record<string, unknown>
}

/** Without an agent nobody could take another value. */
export function otherReadings({ agent, takesBack, input, twoWays, unread }: Pick<Approval, 'agent' | 'takesBack' | 'input' | 'twoWays' | 'unread'>, language: Language): OtherReading[] {
  if (agent === null || takesBack) return []
  return [
    // only of a field of its own: one in a list is changed below, where all of it stands
    ...twoWays.flatMap(({ path: [name = '', ...inside], kind, written, took, other }): OtherReading[] => {
      const now = input[name]
      const sign = typeof now === 'string' && /^[-+]/.exec(now)?.[0] || ''
      if (inside.length > 0 || String(now) !== sign + took) return []
      return [{ kind: 'reading', written, value: kind === 'day' ? longDayIn(language, other) : sign + decimalIn(language, other), wanted: { ...input, [name]: typeof now === 'number' ? Number(other) : sign + other } }]
    }),
    ...unread.flatMap(({ path, address, near }) =>
      near.flatMap((one): OtherReading[] => {
        const wanted = changedAt(input, path, (now) => {
          const at = typeof now === 'string' ? now.toLowerCase().indexOf(address) : -1
          return at < 0 ? undefined : (now as string).slice(0, at) + one + (now as string).slice(at + address.length)
        })
        return wanted === undefined ? [] : [{ kind: 'address', written: address, value: one, wanted: wanted as Record<string, unknown> }]
      }),
    ),
  ]
}

/** `value` with another one at `path`. Undefined when nothing like that stands there. */
function changedAt(value: unknown, [name, ...inside]: readonly string[], change: (now: unknown) => unknown): unknown {
  if (name === undefined) return change(value)
  if (typeof value !== 'object' || value === null || !Object.hasOwn(value, name)) return undefined
  const now = changedAt((value as Record<string, unknown>)[name], inside, change)
  if (now === undefined) return undefined
  return Array.isArray(value) ? value.with(Number(name), now) : { ...value, [name]: now }
}
