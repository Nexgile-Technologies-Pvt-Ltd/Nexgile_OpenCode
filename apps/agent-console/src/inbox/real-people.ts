/** An agent is tried in an area for tests, and somebody outside of the company would get it for real (docs/agents/only-a-test.md): with one press the agent sends it to whoever decides, in their place. */
import { realNow } from '@nexgile/agent-spec/content'
import { changedAt } from './other-reading.ts'
import type { Approval } from './words.ts'

/** The same input with the address `mine` wherever somebody outside stands. Null: there is no agent that could send it, or more than addresses in its fields stands against it. */
export function toMeIn({ agent, checks, input: now, takesBack }: Pick<Approval, 'agent' | 'checks' | 'input' | 'takesBack'>, mine: string | null): Record<string, unknown> | null {
  const real = realNow(checks, now)
  if (real === null || mine === null || agent === null || takesBack) return null
  const { stands, hasMore, inPackage, answers, everybody } = real
  if (hasMore || inPackage || answers || everybody || stands.length === 0 || !stands.every(({ written }) => written.includes('@'))) return null
  // from the last one on, because a list in which it stands already gets shorter
  return stands.toReversed().reduce<Record<string, unknown>>((input, { path }) => {
    const [list, place] = [path.slice(0, -1), path.at(-1)!]
    const isListed = (value: unknown): value is unknown[] => Array.isArray(value) && value.every((one) => typeof one === 'string')
    const shorter = changedAt(input, list, (value) => (isListed(value) && value.some((one, index) => String(index) !== place && one === mine) ? value.toSpliced(Number(place), 1) : undefined))
    return (shorter ?? changedAt(input, path, () => mine)) as Record<string, unknown>
  }, now as Record<string, unknown>)
}
