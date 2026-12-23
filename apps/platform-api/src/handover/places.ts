/**
 * The places of an approval policy that name a person (SPC-07's list, SGN-1's steps, the rules of a phase): found while
 * they are in it, remembered when they leave (the policy forgets them), and given to somebody else.
 */
import type { ApprovalPolicy, PhaseApprovalRule } from '@nexgile/platform-client'
import { z } from 'zod'

/** `phase` null: the policy's own rule. `stepId` null: the rule's own list. */
export const PolicyPlace = z.object({ phase: z.string().max(40).nullable(), stepId: z.string().max(100).nullable() })
export type PolicyPlace = z.output<typeof PolicyPlace>

type Rule = Pick<PhaseApprovalRule, 'approvers' | 'steps'>

const rulesOf = (policy: ApprovalPolicy): Array<[string | null, Rule]> => [[null, policy], ...Object.entries(policy.phases ?? {}).flatMap(([phase, rule]): Array<[string, Rule]> => (rule ? [[phase, rule]] : []))]

/** Where the policy names `userId`. A rule with steps names people in its steps alone: its own list is their total. */
export function placesOf(policy: ApprovalPolicy, userId: string): PolicyPlace[] {
  return rulesOf(policy).flatMap(([phase, rule]): PolicyPlace[] => {
    if (rule.steps) return rule.steps.filter((s) => s.approvers.includes(userId)).map((s) => ({ phase, stepId: s.id }))
    return rule.approvers.includes(userId) ? [{ phase, stepId: null }] : []
  })
}

/** The places kept in `handover_things.detail`; none for a value that does not fit. */
export function placesIn(detail: Record<string, unknown> | null | undefined): PolicyPlace[] {
  const parsed = z.array(PolicyPlace).max(200).safeParse(detail?.places)
  return parsed.success ? parsed.data : []
}

/** What changes in `policy` when `to` stands in `places` and `from` in none of them; null when nothing does. */
export function withPlaces(policy: ApprovalPolicy, places: readonly PolicyPlace[], from: string | null, to: string): Partial<Pick<ApprovalPolicy, 'approvers' | 'steps' | 'phases'>> | null {
  const next = (list: readonly string[]): string[] => [...new Set([...list.map((id) => (id === from ? to : id)), to])]
  let changed = false
  const patched = (phase: string | null, rule: Rule): Rule => {
    const here = places.filter((p) => p.phase === phase)
    if (here.length === 0) return rule
    if (rule.steps) {
      const steps = rule.steps.map((s) => {
        if (!here.some((p) => p.stepId === s.id)) return s
        changed = true
        return { ...s, approvers: next(s.approvers) }
      })
      return { ...rule, steps }
    }
    if (!here.some((p) => p.stepId === null)) return rule
    changed = true
    return { ...rule, approvers: next(rule.approvers) }
  }
  const own = patched(null, policy)
  const phases = policy.phases && Object.fromEntries(Object.entries(policy.phases).map(([phase, rule]) => [phase, rule && patched(phase, rule)]))
  if (!changed) return null
  return { ...(own === policy ? {} : own.steps ? { steps: own.steps } : { approvers: own.approvers }), ...(phases ? { phases: phases as NonNullable<ApprovalPolicy['phases']> } : {}) }
}
