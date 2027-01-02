/** Who would get this for real from an area for tests (docs/agents/only-a-test.md): the check names the fields, and here stands what is written there. With one press the agent sends it to whoever decides, in their place. */
import { REAL_PEOPLE_CHECK, realPeopleOf } from '@nexgile/agent-spec/content'
import { changedAt } from './other-reading.ts'
import type { Approval } from './words.ts'

export interface RealNow {
  /** As it stands in the request. Empty where whoever reads this does not see the values. */
  written: string[]
  /** There are others beside those. */
  hasMore: boolean
  inPackage: boolean
  answers: boolean
  everybody: boolean
}

type View = Pick<Approval, 'agent' | 'checks' | 'input' | 'takesBack'>
function found({ checks, input }: Pick<View, 'checks' | 'input'>) {
  const reason = checks.find(({ name }) => name === REAL_PEOPLE_CHECK)?.reason
  const real = reason ? realPeopleOf(reason) : null
  return real && {
    real,
    stands: real.at.flatMap((at) => {
      const path = at.slice(1).split('/')
      const written = path.reduce<unknown>((value, name) => (typeof value === 'object' && value !== null && Object.hasOwn(value, name) ? (value as Record<string, unknown>)[name] : undefined), input)
      return typeof written === 'string' || typeof written === 'number' ? [{ path, written: String(written) }] : []
    }),
  }
}

/** Null: nobody outside gets it, or this is an area for real work. */
export function realNow(view: Pick<View, 'checks' | 'input'>): RealNow | null {
  const all = found(view)
  if (all === null) return null
  const { real: { hasMore, inPackage, answers, everybody }, stands } = all
  return { written: [...new Set(stands.map(({ written }) => written))], hasMore, inPackage, answers, everybody }
}

/** The same input with the address `mine` wherever somebody outside stands. Null: there is no agent that could send it, or more than addresses in its fields stands against it. */
export function toMeIn(view: View, mine: string | null): Record<string, unknown> | null {
  const all = found(view)
  if (all === null || mine === null || view.agent === null || view.takesBack) return null
  const { real: { at, hasMore, inPackage, answers, everybody }, stands } = all
  if (hasMore || inPackage || answers || everybody || stands.length < at.length || !stands.every(({ written }) => written.includes('@'))) return null
  // from the last one on, because a list in which it stands already gets shorter
  return stands.toReversed().reduce<Record<string, unknown>>((input, { path }) => {
    const [list, place] = [path.slice(0, -1), path.at(-1)!]
    const isListed = (value: unknown): value is unknown[] => Array.isArray(value) && value.every((one) => typeof one === 'string')
    const shorter = changedAt(input, list, (value) => (isListed(value) && value.some((one, index) => String(index) !== place && one === mine) ? value.toSpliced(Number(place), 1) : undefined))
    return (shorter ?? changedAt(input, path, () => mine)) as Record<string, unknown>
  }, view.input as Record<string, unknown>)
}
