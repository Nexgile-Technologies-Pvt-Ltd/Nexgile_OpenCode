/**
 * An approval policy as it is stored and changed (SPC-10, SGN-1): the two columns it is kept in (`approval_policy` and
 * `approval_steps`, of a spec and of an organisation's template), a patch of it, and what both check before they write.
 * Who may approve, and when, is approvals.ts.
 */
import type { OrgTx } from '@nexgile/db'
import {
  APPROVAL_LIMITS,
  BIDI_CONTROLS_MESSAGE,
  ApprovalPolicy as ApprovalPolicySchema,
  ApprovalStepRules as ApprovalStepRulesSchema,
  DEFAULT_APPROVAL_POLICY,
  noBidiControls,
  type ApprovalPolicy,
  type ApprovalStepRules,
  type PhaseApprovalRule,
  type UpdateApprovalPolicyBody,
} from '@nexgile/platform-client'
import { hasSteps, requiredInAll, stepsOfPhase, type ApprovalStepRule } from '@nexgile/spec-model/approval-steps'
import type { FlagKey } from '../flags/registry.ts'
import { ApiError } from '../http/errors.ts'
import { readSetting } from '../stored-setting.ts'

/** SGN-1's kill switch: while off no steps can be set; the policies that have them keep counting by step. */
export const APPROVAL_STEPS_FLAG = 'specs.approval_steps' satisfies FlagKey
/** SGN-11's kill switch. */
export const SIGNATURES_FLAG = 'specs.signatures' satisfies FlagKey

/**
 * The stored policy (`specs.approval_policy`, and `specs.approval_steps` for its steps; without the fields of a later
 * release), or the default for a value that does not parse (never stricter than the stored one allows, so without
 * REG-1.3's `blockOnOpenPoints`).
 */
export function policyOf(raw: unknown, steps?: unknown): ApprovalPolicy {
  const parsed = readSetting(ApprovalPolicySchema, raw).result
  const base: ApprovalPolicy = parsed.success ? parsed.data : withoutPointsRule(DEFAULT_APPROVAL_POLICY)
  if (steps === null || steps === undefined) return base
  const rules = ApprovalStepRulesSchema.safeParse(steps)
  return rules.success ? { ...base, ...rules.data } : base
}

function withoutPointsRule({ blockOnOpenPoints: _, ...policy }: ApprovalPolicy): ApprovalPolicy {
  return policy
}

const STEP_FIELDS = ['steps', 'phases', 'allowSamePerson', 'earlierApprovals', 'remindAfterDays'] as const satisfies readonly (keyof ApprovalStepRules)[]

/**
 * What `specs.approval_steps` keeps of a policy; null for nothing. Its steps, and REG-1.3's `blockOnOpenPoints` with REG-4's
 * `blockOnAssumptions`, IMP-1's `requireImpactLookedAt`, SGN-11's `signature` and IMP-4's `requireBreakingChangePlans`: a release that does not know
 * a field there leaves it out, where one in `approval_policy` would make it read none of the policy, and every new spec has the first of them.
 */
export function stepRulesOf(policy: ApprovalPolicy): ApprovalStepRules | null {
  const out = Object.fromEntries((['blockOnOpenPoints', 'blockOnAssumptions', 'requireImpactLookedAt', 'signature', 'requireBreakingChangePlans', ...STEP_FIELDS] as const).filter((f) => policy[f] !== undefined).map((f) => [f, policy[f]])) as ApprovalStepRules
  return Object.keys(out).length > 0 ? out : null
}

/**
 * The policy's own fields, as `specs.approval_policy` keeps them: `requireBreakingChangeReasons` (DSI-1),
 * `blockOnChangedSources` (TRC-2) and `requireRehearsal` (RPL-2) only when they are on, so a release before them, which does not know the keys, still reads
 * every other policy.
 */
export function basePolicyOf(policy: ApprovalPolicy): Omit<ApprovalPolicy, 'requireRehearsal' | 'requireBreakingChangeReasons' | 'blockOnChangedSources'> & { requireRehearsal?: true; requireBreakingChangeReasons?: true; blockOnChangedSources?: true } {
  const { approverRoles, approvers, required, blockOnOpenComments, blockOnPendingSuggestions, requireBreakingChangeReasons, blockOnChangedSources, requireRehearsal } = policy
  return {
    approverRoles,
    approvers,
    required,
    blockOnOpenComments,
    blockOnPendingSuggestions,
    ...(requireBreakingChangeReasons ? { requireBreakingChangeReasons } : {}),
    ...(blockOnChangedSources ? { blockOnChangedSources } : {}),
    ...(requireRehearsal ? { requireRehearsal } : {}),
  }
}

export type PolicyPatch = Partial<UpdateApprovalPolicyBody>

const WHO_FIELDS = ['approverRoles', 'approvers', 'required'] as const
/** The fields of a policy, in the order the activity names them. */
export const POLICY_FIELDS = [...WHO_FIELDS, 'blockOnOpenComments', 'blockOnPendingSuggestions', 'blockOnOpenPoints', 'blockOnAssumptions', 'requireImpactLookedAt', 'signature', 'requireBreakingChangeReasons', 'requireBreakingChangePlans', 'blockOnChangedSources', 'requireRehearsal', ...STEP_FIELDS] as const

/** A rule with steps names their people and their total itself, for readers that know nothing of steps. */
function withTotals<T extends PhaseApprovalRule>(rule: T): T {
  if (!rule.steps) return rule
  return {
    ...rule,
    approverRoles: [...new Set(rule.steps.flatMap((s) => s.approverRoles))],
    approvers: [...new Set(rule.steps.flatMap((s) => s.approvers))].slice(0, APPROVAL_LIMITS.approvers),
    required: Math.min(APPROVAL_LIMITS.requiredMax, requiredInAll(rule.steps)),
  }
}

/** The steps of a policy or of a patch, each with the path of the rule that holds it. */
const namedSteps = (policy: PolicyPatch) =>
  [['', policy.steps] as const, ...Object.entries(policy.phases ?? {}).map(([phase, rule]) => [`phases.${phase}.`, rule?.steps] as const)]
    .flatMap(([at, steps]) => (steps ?? []).map((step, i) => ({ path: `${at}steps.${i}.name`, id: step.id, name: step.name })))

/**
 * SEC-013: 400 for a step name that holds a character which turns text around. The schema cannot refuse it, because a
 * policy is sent whole: a step that has such a name from before keeps it until somebody renames it.
 */
export function requireReadableStepNames(before: PolicyPatch, patch: PolicyPatch): void {
  const old = new Set(namedSteps(before).map((s) => `${s.id} ${s.name}`))
  const bad = namedSteps(patch).filter((s) => !noBidiControls(s.name) && !old.has(`${s.id} ${s.name}`))
  if (bad.length > 0) throw new ApiError('validation_failed', undefined, { details: bad.map(({ path }) => ({ path, message: BIDI_CONTROLS_MESSAGE })) })
}

/** `policy` with the fields of `patch` (`null` takes one away). Pure. 400 when a policy of steps gets a list of its own. */
export function patchedPolicy(policy: ApprovalPolicy, patch: PolicyPatch): ApprovalPolicy {
  const next = { ...policy, ...patch } as Record<string, unknown>
  for (const f of ['signature', ...STEP_FIELDS] as const) if (next[f] === null || next[f] === undefined) delete next[f]
  // what applies without the field is not kept
  if (next.allowSamePerson === false) delete next.allowSamePerson
  if (next.earlierApprovals === 'again_if_changed') delete next.earlierApprovals
  const out = next as unknown as ApprovalPolicy
  if (out.phases) {
    const phases = Object.fromEntries(Object.entries(out.phases).filter(([, rule]) => rule !== undefined).map(([phase, rule]) => [phase, withTotals(rule)]))
    if (Object.keys(phases).length > 0) out.phases = phases
    else delete out.phases
  }
  const own = WHO_FIELDS.find((f) => patch[f] !== undefined)
  if (out.steps && patch.steps === undefined && own) {
    throw new ApiError('validation_failed', 'This policy goes by steps: change who approves in each step.', { details: [{ path: own, message: 'is worked out from the steps' }] })
  }
  return withTotals(out)
}

/** The people a rule names, over all its steps. */
const namedIn = (rule: Partial<PhaseApprovalRule>) => [...(rule.approvers ?? []), ...(rule.steps ?? []).flatMap((s) => s.approvers)]

/** The people a policy, or a patch of one, names. */
export const namedInPolicy = (policy: PolicyPatch): string[] => [
  ...new Set([...namedIn({ approvers: policy.approvers, steps: policy.steps ?? undefined }), ...Object.values(policy.phases ?? {}).flatMap((rule) => (rule ? namedIn(rule) : []))]),
]

/** The steps of the policy's own rule and of each phase that has another. */
export function everyRuleOf(policy: ApprovalPolicy): ApprovalStepRule[][] {
  const { phases, ...own } = policy
  return [stepsOfPhase(own, 'own'), ...Object.values(phases ?? {}).flatMap((rule) => (rule ? [stepsOfPhase(rule, 'own')] : []))]
}

/** 422 `not_org_member` for people who are not in the organisation. */
export async function requireOrgMembers(tx: OrgTx, userIds: readonly string[], guests: ReadonlySet<string> = new Set()): Promise<void> {
  if (userIds.length === 0) return
  const members = await tx.named('specs.approvals.org_members')<{ userId: string }>`
    select user_id::text as "userId" from memberships where org_id = ${tx.orgId} and user_id = any(${`{${userIds.join(',')}}`}::uuid[])`
  const known = new Set(members.map((m) => m.userId))
  const missing = userIds.filter((id) => !known.has(id) && !guests.has(id))
  if (missing.length > 0) throw new ApiError('not_org_member', undefined, { details: { userIds: missing } })
}

/** 403 `feature_disabled` for a policy with steps, or rules of a phase, while the kill switch is off. */
export function requireStepsFlag(enabled: ((key: FlagKey, ctx: { orgId: string; userId: string }) => boolean) | undefined, orgId: string, userId: string, policy: PolicyPatch): void {
  if ((policy.steps || policy.phases) && enabled && !enabled(APPROVAL_STEPS_FLAG, { orgId, userId })) throw new ApiError('feature_disabled', undefined, { details: { flag: APPROVAL_STEPS_FLAG } })
}

/**
 * 403 `feature_disabled` for a policy that starts to ask for signatures while the kill switch is off. One that asks already
 * goes on asking: nobody signs until the switch is on again, and nothing is approved without the signature it asks for.
 */
export function requireSignatureFlag(enabled: ((key: FlagKey, ctx: { orgId: string; userId: string }) => boolean) | undefined, orgId: string, userId: string, policy: PolicyPatch): void {
  if (policy.signature && enabled && !enabled(SIGNATURES_FLAG, { orgId, userId })) throw new ApiError('feature_disabled', undefined, { details: { flag: SIGNATURES_FLAG } })
}

/** Stored step rules without a person in any step; null when they do not parse. */
export function withoutPerson(raw: unknown, userId: string): ApprovalStepRules | null {
  const parsed = ApprovalStepRulesSchema.safeParse(raw)
  if (!parsed.success) return null
  const who = <T extends { approvers: string[] }>(rule: T): T => ({ ...rule, approvers: rule.approvers.filter((id) => id !== userId) })
  const rule = (r: PhaseApprovalRule): PhaseApprovalRule => ({ ...who(r), ...(r.steps ? { steps: r.steps.map(who) } : {}) })
  const { steps, phases } = parsed.data
  return {
    ...parsed.data,
    ...(steps ? { steps: steps.map(who) } : {}),
    ...(phases ? { phases: Object.fromEntries(Object.entries(phases).flatMap(([phase, r]) => (r ? [[phase, rule(r)]] : []))) } : {}),
  }
}
