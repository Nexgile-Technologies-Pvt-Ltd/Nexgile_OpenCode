/**
 * How many people outside have to say yes (docs/agents/outside-answers.md#how-many-have-to-say-yes): when a question is settled, and whom it still
 * needs. The Runtime decides with it, and the pages say with it what is missing.
 */
import type { Enough } from '../schema/asks.ts'

/** One who was asked. */
export interface OneAsked {
  group: string | null
  /** `gone`: they can answer no more, and have not. Another address or a new link can bring them back. */
  is: 'yes' | 'no' | 'open' | 'gone'
}

/**
 * - `reached`: enough have said yes
 * - `missed`: so many have said no that it cannot be reached any more
 * - `open`: `missing` more have to say yes, at the least
 */
export type HowItStands = { kind: 'reached' } | { kind: 'missed' } | { kind: 'open'; missing: number }

const howMany = (all: readonly OneAsked[], is: OneAsked['is']): number => all.filter((one) => one.is === is).length

function ofSoMany(all: readonly OneAsked[], needed: number): HowItStands {
  const missing = needed - howMany(all, 'yes')
  if (missing <= 0) return { kind: 'reached' }
  const no = howMany(all, 'no')
  // where too few were asked from the beginning, nobody has said no to it
  return no > 0 && all.length - no < needed ? { kind: 'missed' } : { kind: 'open', missing }
}

/** `all`: everybody who was asked, each address once. */
export function howItStands(enough: Enough, all: readonly OneAsked[]): HowItStands {
  if (enough === 'each_group') {
    const each = [...Map.groupBy(all, ({ group }) => group ?? '').values()].map((members) => ofSoMany(members, 1))
    if (each.some(({ kind }) => kind === 'missed')) return { kind: 'missed' }
    const missing = each.filter(({ kind }) => kind === 'open').length
    return missing === 0 ? { kind: 'reached' } : { kind: 'open', missing }
  }
  return ofSoMany(all, enough === 'all' ? all.length : enough === 'one' ? 1 : enough)
}

/** Whether the answer of somebody who is asked still changes something. With one of each group, a group is settled by its first yes. */
export const isStillNeeded = (enough: Enough, group: string | null, all: readonly OneAsked[]): boolean =>
  howItStands(enough, all).kind === 'open' && (enough !== 'each_group' || !all.some((one) => one.is === 'yes' && one.group === group))

/** The fewest who have to say yes, before anybody has. */
export const fewestYes = (enough: Enough, all: ReadonlyArray<Pick<OneAsked, 'group'>>): number => {
  const stands = howItStands(enough, all.map(({ group }) => ({ group, is: 'open' })))
  return stands.kind === 'open' ? stands.missing : 0
}

/** Whether what somebody has written into the form is a yes. Where the package names no answer, every one is. */
export const isYes = (yes: { field: string; is: string } | undefined, answer: unknown): boolean =>
  yes === undefined || (typeof answer === 'object' && answer !== null && (answer as Record<string, unknown>)[yes.field] === yes.is)
