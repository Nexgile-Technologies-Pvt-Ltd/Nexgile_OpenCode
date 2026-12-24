/** RUL-6: the words of **Second look**, and how its rules are listed. Apart from React and requests. */
import { AGENT_JOB_ERRORS, SECOND_LOOK_LIMITS, type SecondLookDifference, type SecondLookPair, type SecondLookRefusal, type SecondLookResult } from '@nexgile/platform-client'
import { codeOf, reasonOf } from '../../shell/errors'
import { agentProblem } from '../agent/model'
import { specsProblem, type SpecsProblem } from '../specs-errors'

/** What a person has to look at comes first. */
export const GROUPS = ['different', 'more', 'less', 'elsewhere', 'same'] as const
export type Group = (typeof GROUPS)[number]

export const GROUP_WORDS: Readonly<Record<Group, { title: string; help: string | null }>> = {
  different: { title: 'specs.secondLook.group.different', help: 'specs.secondLook.group.differentHelp' },
  more: { title: 'specs.secondLook.group.more', help: 'specs.secondLook.group.moreHelp' },
  less: { title: 'specs.secondLook.group.less', help: 'specs.secondLook.group.lessHelp' },
  elsewhere: { title: 'specs.secondLook.group.elsewhere', help: 'specs.secondLook.group.elsewhereHelp' },
  same: { title: 'specs.secondLook.group.same', help: null },
}

export function groupOf(pair: Pick<SecondLookPair, 'first' | 'second' | 'difference' | 'elsewhere'>): Group {
  if (!pair.first) return 'more'
  if (!pair.second) return pair.elsewhere ? 'elsewhere' : 'less'
  return pair.difference === null ? 'same' : 'different'
}

/**
 * The rules by what a person has to look at. Of two that say the same only the document's words are shown, so one that the
 * second look wrote as two rules stands there once.
 */
export function groupsOf(pairs: readonly SecondLookPair[]): Array<{ group: Group; pairs: SecondLookPair[] }> {
  return GROUPS.flatMap((group) => {
    const all = pairs.filter((p) => groupOf(p) === group)
    const own = group === 'same' ? all.filter((p, i) => all.findIndex((o) => o.first!.ruleId === p.first!.ruleId) === i) : all
    return own.length > 0 ? [{ group, pairs: own }] : []
  })
}

/** How many of the document's rules the second look found again, of those whose code it read. One that it wrote as two rules counts once. */
export function foundAgain(pairs: SecondLookResult['pairs']): { found: number; of: number } {
  const compared = pairs.filter((p) => p.first && groupOf(p) !== 'elsewhere')
  const rules = (of: readonly SecondLookPair[]) => new Set(of.map((p) => p.first!.ruleId)).size
  return { found: rules(compared.filter((p) => p.second)), of: rules(compared) }
}

/** The rules one press takes over together: those only the second look has, as many as one call takes. */
export const takesTogether = (pairs: readonly SecondLookPair[]): number[] => pairs.filter((p) => !p.first && p.may.includes('suggestion')).slice(0, SECOND_LOOK_LIMITS.take).map((p) => p.n)

export const DIFFERENCE_WORDS: Readonly<Record<SecondLookDifference, string>> = {
  number: 'specs.secondLook.difference.number',
  negation: 'specs.secondLook.difference.negation',
  term: 'specs.secondLook.difference.term',
  words: 'specs.secondLook.difference.words',
}

const REFUSED: Readonly<Record<SecondLookRefusal, string>> = {
  no_repository: 'specs.secondLook.refused.noRepository',
  repository_not_read: 'specs.secondLook.refused.repositoryNotRead',
  about_release: 'specs.secondLook.refused.aboutRelease',
  looked_again: 'specs.secondLook.refused.lookedAgain',
  approved: 'specs.secondLook.approved',
}

/** Why the last one ended without a result, in the words of agent jobs. */
export const failedKey = (code: string | null): string => AGENT_JOB_ERRORS[code !== null && Object.hasOwn(AGENT_JOB_ERRORS, code) ? (code as keyof typeof AGENT_JOB_ERRORS) : 'turn_failed']

/** The words of a refused press; `stale`: the page shows something older than what is there. */
export function lookProblem(error: unknown): SpecsProblem & { stale?: boolean } {
  const reason = reasonOf(error)
  if (reason !== undefined && Object.hasOwn(REFUSED, reason)) return { key: REFUSED[reason as SecondLookRefusal], stale: true }
  const code = codeOf(error)
  if (code === 'feature_disabled') return { key: 'specs.secondLook.off', stale: true }
  if (code === 'job_running') return { ...agentProblem(error), stale: true }
  const problem = specsProblem(error)
  if (problem.gone || problem.notAllowed) return { ...problem, stale: true }
  return code === 'agent_not_ready' || code === 'quota_exceeded' || code === 'rate_limited' ? agentProblem(error) : problem
}
