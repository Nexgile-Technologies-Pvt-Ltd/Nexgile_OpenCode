/** What the connected Runtimes and the tests of the projects show for the ready sets of rules (SAF-8, GRD-1), and how it stands with each rule by that. */
import { useCallback, useMemo } from 'react'
import { asksPerson, findLawSet, howItStands, type LawRule, type LawSetId, NOTHING_SEEN, type RuleStands, type SeenOutside, seenOutside, withSets, type WrittenRules } from '@nexgile/agent-spec/content-rules'
import type { StudioContentRulesPage, StudioRuleSetsSeen } from '@nexgile/platform-client'
import { serverNow } from '../../server-clock'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import type { StudioClient } from '../home-store'
import { useKept } from '../tests/use-kept'
import type { Rules } from './rules'

export interface SetsSeen {
  /** Null: it is still read, or it could not be. */
  seen: StudioRuleSetsSeen | null
  outside: SeenOutside
  error: unknown
  again(): void
}

/** A Runtime tells of a changed setting within half a minute, and the page names it soon after. */
const LOOK_MS = 15_000

export function useSetsSeen(client: StudioClient, orgId: string): SetsSeen {
  const read = useCallback((signal: AbortSignal) => client.call('studio.contentRules.setsSeen', { params: { orgId } }, { signal }), [client, orgId])
  const { value: seen, error, reading, again } = useKept(read)
  // an answer that takes longer than the time between two looks is waited for
  usePeriodicRefresh(() => { if (!reading) again() }, LOOK_MS)
  return useMemo(() => ({ seen, outside: seen ? seenOutside({ ...seen, now: new Date(serverNow()).toISOString() }) : NOTHING_SEEN, error, again }), [seen, error, again])
}

/** Who wrote an answer or a lawyer in. Whoever has just done so stands on the page before the names are read again. */
export const personIn = ({ seen }: SetsSeen, { draft, newest }: StudioContentRulesPage, id: string | null | undefined) =>
  [...(draft?.version.writers ?? []), draft?.version.changed.by, ...(newest?.version.writers ?? []), ...(seen?.people ?? [])].find((person) => person?.id === id) ?? null

export interface RuleNow extends RuleStands {
  rule: LawRule
}
export function rulesNow(id: LawSetId, rules: Rules, outside: SeenOutside): RuleNow[] {
  const holds = withSets(rules as WrittenRules)
  return findLawSet(id).rules.map((rule) => ({ rule, ...howItStands(rule, holds, rules.sets?.[id]?.answers, outside) }))
}
/** So many rules wait for the answer of a person. */
export const openQuestions = (id: LawSetId, rules: Rules, outside: SeenOutside): number => rulesNow(id, rules, outside).filter(({ rule, state }) => (state === 'needs_answer' || state === 'old') && asksPerson(rule)).length
