/**
 * An approval policy while it is edited (SPC-07, SGN-1), as data: one list of people for a phase, or steps in an order,
 * for every phase and where wanted for one phase alone. Used by a spec's Approval settings and by an organisation's
 * approval templates (`PolicyFields.tsx` shows it).
 *
 * The steps are a list with a mark "at the same time as the step above" instead of order numbers. The marks belong to
 * the places, so moving a step lets two steps trade places and keeps which places run side by side.
 */
import {
  APPROVAL_LIMITS,
  APPROVER_ROLES,
  noBidiControls,
  type ApprovalPolicy,
  type ApprovalStep,
  type ApproverRole,
  type EarlierApprovals,
  type PhaseApprovalRule,
  type SpecPhase,
  type UpdateApprovalPolicyBody,
} from '@nexgile/platform-client'
import { shortSteps, stepsOfPhase, type ApprovalStepRule } from '@nexgile/spec-model/approval-steps'
import { mergeSettings } from '../../settings/merge-settings'
import { meaningsFault, meaningsOf, sameRule as sameSignature } from '../signatures/model'

export interface StepDraft {
  id: string
  name: string
  /** Runs at the same time as the step above (never the first). */
  together: boolean
  approverRoles: ApproverRole[]
  approvers: string[]
  /** NaN while the field is empty. */
  required: number
}

export interface RuleDraft {
  approverRoles: ApproverRole[]
  approvers: string[]
  required: number
  /** null: one list, no steps. */
  steps: StepDraft[] | null
}

export interface PolicyDraft {
  rule: RuleDraft
  phases: Partial<Record<SpecPhase, RuleDraft>>
  blockOnOpenComments: boolean
  blockOnPendingSuggestions: boolean
  /** REG-1.3: nobody approves while an open point concerns the spec. */
  blockOnOpenPoints: boolean
  /** REG-4: nor while the spec rests on an assumption nobody confirmed. */
  blockOnAssumptions: boolean
  /** TRC-2: sources that changed since somebody looked keep the phase from being approved. */
  blockOnChangedSources: boolean
  /** RPL-2: the last approval waits for a rehearsal in which every check held (a spec that moves data only). */
  requireRehearsal: boolean
  /** DSI-1: whoever approves the design gives a reason for each breaking change of an API contract. */
  requireBreakingChangeReasons: boolean
  /** IMP-1: nobody approves the design while an entry of the spec's impact report is open. */
  requireImpactLookedAt: boolean
  /** SGN-11: the meanings a signature can have, one in each line; null: approvals are not signed. */
  signature: string | null
  /** IMP-4: nobody approves the design while a contract breaks those who call its API and has no plan for it. */
  requireBreakingChangePlans: boolean
  allowSamePerson: boolean
  earlierApprovals: EarlierApprovals
  /** null: nobody is reminded; NaN while the field is empty. */
  remindAfterDays: number | null
}

/**
 * Someone a policy can name and count. `role`: on the project (absent for an organisation's template); a guest (SGN-2)
 * has none, and approves only the phases they were invited for.
 */
export interface PolicyCandidate {
  userId: string
  displayName: string | null
  role?: ApproverRole | 'guest'
  guest?: { domain: string; phases: readonly SpecPhase[] }
  /** The policy names them, but they may not approve now: counted nowhere, and only shown where they are named. */
  gone?: { guestDomain?: string }
}

/** `phase`: a rule of one phase; null: the rule of every phase. */
export type RuleScope = SpecPhase | null

// ---- from and to a policy ----

function ruleDraft(rule: PhaseApprovalRule): RuleDraft {
  const steps = rule.steps ? [...rule.steps].map((step, index) => ({ step, index })).sort((a, b) => a.step.order - b.step.order || a.index - b.index).map(({ step }) => step) : null
  return {
    approverRoles: [...rule.approverRoles],
    approvers: [...rule.approvers],
    required: rule.required,
    steps: steps ? steps.map((s, i) => ({ id: s.id, name: s.name, together: i > 0 && steps[i - 1]!.order === s.order, approverRoles: [...s.approverRoles], approvers: [...s.approvers], required: s.required })) : null,
  }
}

export function draftOf(policy: ApprovalPolicy): PolicyDraft {
  return {
    rule: ruleDraft(policy),
    phases: Object.fromEntries(Object.entries(policy.phases ?? {}).flatMap(([phase, rule]) => (rule ? [[phase, ruleDraft(rule)]] : []))),
    blockOnOpenComments: policy.blockOnOpenComments,
    blockOnPendingSuggestions: policy.blockOnPendingSuggestions,
    blockOnOpenPoints: policy.blockOnOpenPoints ?? false,
    blockOnAssumptions: policy.blockOnAssumptions ?? false,
    blockOnChangedSources: policy.blockOnChangedSources ?? false,
    requireRehearsal: policy.requireRehearsal,
    requireBreakingChangeReasons: policy.requireBreakingChangeReasons ?? false,
    requireImpactLookedAt: policy.requireImpactLookedAt ?? false,
    signature: policy.signature?.meanings.join('\n') ?? null,
    requireBreakingChangePlans: policy.requireBreakingChangePlans ?? false,
    allowSamePerson: policy.allowSamePerson ?? false,
    earlierApprovals: policy.earlierApprovals ?? 'again_if_changed',
    remindAfterDays: policy.remindAfterDays ?? null,
  }
}

/** The turn of each step, from 1: steps at the same time share one. */
export function turnsOf(steps: readonly Pick<StepDraft, 'together'>[]): number[] {
  let turn = 0
  return steps.map((s, i) => (i > 0 && s.together ? turn : ++turn))
}

function ruleOf(draft: RuleDraft): PhaseApprovalRule {
  if (!draft.steps) return { approverRoles: draft.approverRoles, approvers: draft.approvers, required: draft.required }
  const turns = turnsOf(draft.steps)
  const steps: ApprovalStep[] = draft.steps.map((s, i) => ({ id: s.id, name: s.name.trim(), order: turns[i]!, approverRoles: s.approverRoles, approvers: s.approvers, required: s.required }))
  // what a reader that knows no steps goes by; the server works out the same
  return {
    approverRoles: APPROVER_ROLES.filter((role) => steps.some((s) => s.approverRoles.includes(role))),
    approvers: [...new Set(steps.flatMap((s) => s.approvers))].slice(0, APPROVAL_LIMITS.approvers),
    required: Math.min(APPROVAL_LIMITS.requiredMax, steps.reduce((sum, s) => sum + s.required, 0)),
    steps,
  }
}

/** The whole policy (a template is saved so). */
export function policyOfDraft(draft: PolicyDraft): ApprovalPolicy {
  const phases = Object.fromEntries(Object.entries(draft.phases).flatMap(([phase, rule]) => (rule ? [[phase, ruleOf(rule)]] : [])))
  return {
    ...ruleOf(draft.rule),
    blockOnOpenComments: draft.blockOnOpenComments,
    blockOnPendingSuggestions: draft.blockOnPendingSuggestions,
    // said when it is off too: a template that says nothing of open points has them block
    blockOnOpenPoints: draft.blockOnOpenPoints,
    ...(draft.blockOnAssumptions ? { blockOnAssumptions: true } : {}),
    requireRehearsal: draft.requireRehearsal,
    ...(draft.blockOnChangedSources ? { blockOnChangedSources: true } : {}),
    ...(draft.requireBreakingChangeReasons ? { requireBreakingChangeReasons: true } : {}),
    ...(draft.requireImpactLookedAt ? { requireImpactLookedAt: true } : {}),
    ...(draft.signature !== null ? { signature: { meanings: meaningsOf(draft.signature) } } : {}),
    ...(draft.requireBreakingChangePlans ? { requireBreakingChangePlans: true } : {}),
    ...(Object.keys(phases).length > 0 ? { phases } : {}),
    ...(draft.allowSamePerson ? { allowSamePerson: true } : {}),
    ...(draft.earlierApprovals !== 'again_if_changed' ? { earlierApprovals: draft.earlierApprovals } : {}),
    ...(draft.remindAfterDays !== null ? { remindAfterDays: draft.remindAfterDays } : {}),
  }
}

const sameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x) => b.includes(x))
const sameWho = (a: PhaseApprovalRule, b: PhaseApprovalRule) => sameSet(a.approverRoles, b.approverRoles) && sameSet(a.approvers, b.approvers) && a.required === b.required
const sameSteps = (a: readonly ApprovalStep[] | undefined, b: readonly ApprovalStep[] | undefined) =>
  (a?.length ?? 0) === (b?.length ?? 0) && (a ?? []).every((s, i) => s.id === b![i]!.id && s.name === b![i]!.name && s.order === b![i]!.order && sameWho(s, b![i]!))
const sameRule = (a: PhaseApprovalRule | undefined, b: PhaseApprovalRule | undefined) => (a && b ? sameWho(a, b) && sameSteps(a.steps, b.steps) : a === b)

/** Somebody else changed the policy meanwhile: theirs with what this person changed in `before`, field by field. */
export function policyOfBoth(draft: PolicyDraft, before: ApprovalPolicy, now: ApprovalPolicy): PolicyDraft {
  // through the same words, where a rule that is off is written the same everywhere
  const said = (policy: ApprovalPolicy) => policyOfDraft(draftOf(policy))
  return draftOf(mergeSettings(policyOfDraft(draft), said(before), said(now)))
}

/** The fields that differ from `before`, as the change of a spec's policy is sent (empty when nothing changed; `null` takes a field away). */
export function policyChanges(before: ApprovalPolicy, after: ApprovalPolicy): Partial<UpdateApprovalPolicyBody> {
  const out: Partial<UpdateApprovalPolicyBody> = {}
  // with steps, the list and the number are worked out from them and never sent
  if (!after.steps) {
    if (!sameSet(before.approverRoles, after.approverRoles)) out.approverRoles = after.approverRoles
    if (!sameSet(before.approvers, after.approvers)) out.approvers = after.approvers
    if (before.required !== after.required) out.required = after.required
  }
  if (before.blockOnOpenComments !== after.blockOnOpenComments) out.blockOnOpenComments = after.blockOnOpenComments
  if (before.blockOnPendingSuggestions !== after.blockOnPendingSuggestions) out.blockOnPendingSuggestions = after.blockOnPendingSuggestions
  if ((before.blockOnOpenPoints ?? false) !== (after.blockOnOpenPoints ?? false)) out.blockOnOpenPoints = after.blockOnOpenPoints ?? false
  if ((before.blockOnAssumptions ?? false) !== (after.blockOnAssumptions ?? false)) out.blockOnAssumptions = after.blockOnAssumptions ?? false
  if ((before.blockOnChangedSources ?? false) !== (after.blockOnChangedSources ?? false)) out.blockOnChangedSources = after.blockOnChangedSources ?? false
  if (before.requireRehearsal !== after.requireRehearsal) out.requireRehearsal = after.requireRehearsal
  if ((before.requireBreakingChangeReasons ?? false) !== (after.requireBreakingChangeReasons ?? false)) out.requireBreakingChangeReasons = after.requireBreakingChangeReasons ?? false
  if ((before.requireImpactLookedAt ?? false) !== (after.requireImpactLookedAt ?? false)) out.requireImpactLookedAt = after.requireImpactLookedAt ?? false
  if (!sameSignature(before.signature, after.signature)) out.signature = after.signature ?? null
  if ((before.requireBreakingChangePlans ?? false) !== (after.requireBreakingChangePlans ?? false)) out.requireBreakingChangePlans = after.requireBreakingChangePlans ?? false
  if (!sameSteps(before.steps, after.steps)) out.steps = after.steps ?? null
  const phases = new Set([...Object.keys(before.phases ?? {}), ...Object.keys(after.phases ?? {})]) as Set<SpecPhase>
  if ([...phases].some((phase) => !sameRule(before.phases?.[phase], after.phases?.[phase]))) out.phases = after.phases ?? null
  if ((before.allowSamePerson ?? false) !== (after.allowSamePerson ?? false)) out.allowSamePerson = after.allowSamePerson ?? false
  if ((before.earlierApprovals ?? 'again_if_changed') !== (after.earlierApprovals ?? 'again_if_changed')) out.earlierApprovals = after.earlierApprovals ?? 'again_if_changed'
  if ((before.remindAfterDays ?? null) !== (after.remindAfterDays ?? null)) out.remindAfterDays = after.remindAfterDays ?? null
  return out
}

// ---- editing the steps ----

/** An id no step of the draft has; `taken` adds the ids the saved policy had, whose approvals name them. */
export function freshStepId(draft: PolicyDraft, taken: Iterable<string> = []): string {
  const used = new Set([...taken, ...[draft.rule, ...Object.values(draft.phases)].flatMap((rule) => rule?.steps?.map((s) => s.id) ?? [])])
  let n = 1
  while (used.has(`step-${n}`)) n++
  return `step-${n}`
}

/** A rule that one press turned into another one: the steps that became one list, or the rule of one phase that gave way to the rule of all. */
export interface PutAside {
  was: RuleDraft
  /** What holds in its place since then. */
  became: RuleDraft
}

/** The press back: the rule as it was, with the names of its steps, unless what took its place was changed since. */
export const broughtBack = (aside: PutAside | undefined, now: RuleDraft): RuleDraft | null =>
  aside && JSON.stringify(aside.became) === JSON.stringify(now) ? aside.was : null

/** The ids of every step a policy has. */
export function stepIdsOf(policy: ApprovalPolicy): string[] {
  return [policy, ...Object.values(policy.phases ?? {})].flatMap((rule) => rule?.steps?.map((s) => s.id) ?? [])
}

/** The step at `index` trades places with its neighbour; what runs side by side stays with the places. */
export function moveStep(steps: readonly StepDraft[], index: number, by: -1 | 1): StepDraft[] {
  const to = index + by
  if (index < 0 || to < 0 || index >= steps.length || to >= steps.length) return [...steps]
  const out = [...steps]
  out[index] = { ...steps[to]!, together: steps[index]!.together }
  out[to] = { ...steps[index]!, together: steps[to]!.together }
  return out
}

/** Without the step at `index`; the step after it never joins the turn before by that. */
export function removeStep(steps: readonly StepDraft[], index: number): StepDraft[] {
  const gone = steps[index]
  return steps.filter((_, i) => i !== index).map((s, i) => (i === index && gone && !gone.together ? { ...s, together: false } : i === 0 ? { ...s, together: false } : s))
}

// ---- what is wrong with it ----

export type StepFault = 'nameEmpty' | 'nameTwice' | 'nameTooLong' | 'nameTurned' | 'nobody' | 'required'

const requiredOk = (n: number) => Number.isInteger(n) && n >= APPROVAL_LIMITS.requiredMin && n <= APPROVAL_LIMITS.requiredMax

/** What a step still misses, by its place. */
export function stepFaults(steps: readonly StepDraft[]): StepFault[][] {
  const names = steps.map((s) => s.name.trim().toLowerCase())
  return steps.map((s, i) => {
    const out: StepFault[] = []
    if (!names[i]) out.push('nameEmpty')
    else if (s.name.trim().length > APPROVAL_LIMITS.stepNameChars) out.push('nameTooLong')
    else if (!noBidiControls(s.name)) out.push('nameTurned')
    else if (names.indexOf(names[i]!) !== i) out.push('nameTwice')
    if (s.approverRoles.length === 0 && s.approvers.length === 0) out.push('nobody')
    if (!requiredOk(s.required)) out.push('required')
    return out
  })
}

/** Whether every field of a rule holds something the server takes (whether people are enough is `shortOf`). */
export function ruleComplete(rule: RuleDraft): boolean {
  return rule.steps ? rule.steps.length > 0 && stepFaults(rule.steps).every((f) => f.length === 0) : requiredOk(rule.required)
}

export const remindersOk = (draft: PolicyDraft) => draft.remindAfterDays === null || (Number.isInteger(draft.remindAfterDays) && draft.remindAfterDays >= 1 && draft.remindAfterDays <= APPROVAL_LIMITS.reminderDaysMax)

/** The rules that something is missing in: a step without a name or without anybody, or a number that is none. */
export function unfinishedScopes(draft: PolicyDraft): RuleScope[] {
  const rules = [[null, draft.rule], ...Object.entries(draft.phases)] as Array<[RuleScope, RuleDraft | undefined]>
  return rules.filter(([, rule]) => rule && !ruleComplete(rule)).map(([scope]) => scope)
}

export function draftComplete(draft: PolicyDraft): boolean {
  return remindersOk(draft) && (draft.signature === null || meaningsFault(draft.signature) === null) && unfinishedScopes(draft).length === 0
}

/** One list instead of steps: everyone the steps name now, and as many approvals as they need together (at most 5). */
export function listOfSteps(rule: RuleDraft): RuleDraft {
  const steps = rule.steps ?? []
  const approverRoles = APPROVER_ROLES.filter((role) => steps.some((s) => s.approverRoles.includes(role)))
  const approvers = [...new Set(steps.flatMap((s) => s.approvers))]
  // steps that name nobody yet say nothing: the list stays as it was
  if (approverRoles.length + approvers.length === 0) return { ...rule, steps: null }
  const needed = steps.reduce((sum, s) => sum + (Number.isInteger(s.required) ? s.required : 0), 0)
  return { ...rule, approverRoles, approvers, required: Math.min(Math.max(needed, APPROVAL_LIMITS.requiredMin), APPROVAL_LIMITS.requiredMax), steps: null }
}

export interface ShortRule {
  scope: RuleScope
  /** The step that lacks people; null for a rule of one list. */
  step: string | null
  people: number
  required: number
  /** There are enough people for the step alone, but another step needs them too. */
  shared: boolean
  /** Guests named here who may not approve every phase that goes by the rule, with the phases they were not invited for. */
  guests?: Array<{ name: string | null; phases: SpecPhase[] }>
}

/**
 * The steps nobody could complete with the people there are, for a sentence before the policy is saved. `candidates`
 * with a role are a project's people. Without one (an organisation's template) a role stands for any number of people.
 * `phases`: the spec's, so that a guest counts for a rule only when they may approve every phase that goes by it (a
 * list stands for every phase, as the server counts it).
 */
export function shortOf(draft: PolicyDraft, all: readonly PolicyCandidate[], phases: readonly SpecPhase[] = []): ShortRule[] {
  const everyone = all.filter((c) => !c.gone)
  const byRole = everyone.some((c) => c.role !== undefined)
  const out: ShortRule[] = []
  for (const [scope, rule] of [[null, draft.rule], ...Object.entries(draft.phases)] as Array<[RuleScope, RuleDraft | undefined]>) {
    if (!rule || !ruleComplete(rule)) continue
    const covered = scope !== null ? [scope] : rule.steps ? phases.filter((phase) => !draft.phases[phase]) : phases
    const candidates = everyone.filter((c) => covered.every((phase) => c.guest?.phases.includes(phase) ?? true))
    const known = new Set(candidates.map((c) => c.userId))
    const steps = stepsOfPhase(ruleOf(rule), 'any')
    const most = steps.reduce((sum, s) => sum + s.required, 0)
    const people = (step: ApprovalStepRule) => {
      const named = step.approvers.filter((id) => known.has(id))
      // a guest Approver counts in a rule without steps, named or not; in a step they are named (as the server counts)
      const inRole = (role: PolicyCandidate['role']) => (role === 'guest' ? !rule.steps : role !== undefined && step.approverRoles.includes(role))
      if (byRole) return candidates.filter((c) => inRole(c.role) || named.includes(c.userId)).map((c) => c.userId)
      return step.approverRoles.length > 0 ? [...named, ...Array.from({ length: most }, (_, i) => `someone ${i}`)] : named
    }
    const guestsOf = (step: string | null) => {
      const named = new Set(steps.find((s) => s.name === step)?.approvers)
      return everyone.filter((c) => c.guest && named.has(c.userId) && !known.has(c.userId)).map((c) => ({ name: c.displayName, phases: covered.filter((phase) => !c.guest!.phases.includes(phase)) }))
    }
    for (const s of shortSteps(steps, people, { allowSamePerson: draft.allowSamePerson })) {
      const guests = guestsOf(s.name)
      out.push({ scope, step: s.name, people: s.people, required: s.required, shared: s.people >= s.required, ...(guests.length > 0 ? { guests } : {}) })
    }
  }
  return out
}

/** Whether any rule of the draft has steps (the settings about steps are shown then). */
export const draftHasSteps = (draft: PolicyDraft) => [draft.rule, ...Object.values(draft.phases)].some((rule) => rule?.steps)
