/**
 * Approval steps of a phase (SGN-1): ordered groups that each give their own approvals. Pure rules, used by
 * platform-api (who counts) and by the web app (what a policy would mean before it is saved).
 *
 * - A rule without `steps` is one step, `DEFAULT_STEP_ID`, with the rule's own roles, people and number: what a policy
 *   meant before steps existed.
 * - Steps with the same `order` run side by side; a step opens when every step with a lower order has its approvals.
 * - An approval counts in the one step it was given for. `outdated` approvals (of an earlier text) do not count.
 * - One person counts in one step of a phase, unless the policy allows more (`allowSamePerson`).
 * - An approval a deputy gave for somebody (SGN-8, `forUserId`) is one approval and takes the turn of both.
 */

/** The id of the one step a rule without steps has (also the step of every approval given before SGN-1). */
export const DEFAULT_STEP_ID = 'default'

export interface ApprovalStepRule {
  id: string
  /** null for the one step of a rule without steps. */
  name: string | null
  order: number
  approverRoles: readonly string[]
  approvers: readonly string[]
  required: number
}

export interface ApprovalRuleLike {
  approverRoles: readonly string[]
  approvers: readonly string[]
  required: number
  steps?: ReadonlyArray<ApprovalStepRule & { name: string }> | undefined
}

export interface PhasedApprovalRule<P extends string = string> extends ApprovalRuleLike {
  phases?: Partial<Record<P, ApprovalRuleLike>> | undefined
}

/** The rule of one phase: its own, or the policy's. */
export function ruleOfPhase<P extends string>(policy: PhasedApprovalRule<P>, phase: P): ApprovalRuleLike {
  return policy.phases?.[phase] ?? policy
}

/** Whether a phase goes by named steps. */
export function hasSteps<P extends string>(policy: PhasedApprovalRule<P>, phase: P): boolean {
  return (ruleOfPhase(policy, phase).steps?.length ?? 0) > 0
}

/** The steps of a phase, by order and then as listed. */
export function stepsOfPhase<P extends string>(policy: PhasedApprovalRule<P>, phase: P): ApprovalStepRule[] {
  const rule = ruleOfPhase(policy, phase)
  if (!rule.steps || rule.steps.length === 0) {
    return [{ id: DEFAULT_STEP_ID, name: null, order: 1, approverRoles: rule.approverRoles, approvers: rule.approvers, required: rule.required }]
  }
  return rule.steps.map((step, index) => ({ step, index })).sort((a, b) => a.step.order - b.step.order || a.index - b.index).map(({ step }) => step)
}

/** The approvals a phase needs in all. */
export function requiredInAll(steps: readonly Pick<ApprovalStepRule, 'required'>[]): number {
  return steps.reduce((sum, s) => sum + s.required, 0)
}

export interface GivenApproval {
  id: string
  /** null when the person deleted their account: the approval still counts. */
  userId: string | null
  /** SGN-8: the person `userId` stood in for as they gave it. */
  forUserId?: string | null
  stepId: string
  /** Given for an earlier text: it does not count until it is given again. */
  outdated?: boolean
}

/** Whether an approval takes the turn of a person: they gave it, or their deputy gave it for them. */
export const isApprovalOf = (a: Pick<GivenApproval, 'userId' | 'forUserId'>, userId: string): boolean => a.userId === userId || a.forUserId === userId

/** `open`: its people may approve now; `waiting`: an earlier step is not done. */
export type ApprovalStepState = 'done' | 'open' | 'waiting'

export interface ApprovalStepProgress {
  step: ApprovalStepRule
  state: ApprovalStepState
  /** The approvals that count in this step (can be more than `required` after the number was lowered). */
  count: number
}

export interface ApprovalProgress {
  steps: ApprovalStepProgress[]
  /** Every step has its approvals. */
  complete: boolean
  /** The approvals that count, at most `required` of each step. */
  count: number
  required: number
}

/** Where a phase stands with the approvals it has. */
export function approvalProgress(steps: readonly ApprovalStepRule[], approvals: readonly GivenApproval[]): ApprovalProgress {
  const counts = new Map<string, number>()
  for (const a of approvals) if (!a.outdated) counts.set(a.stepId, (counts.get(a.stepId) ?? 0) + 1)
  // the lowest order that still misses approvals: its steps are open, later ones wait
  let openOrder = Number.POSITIVE_INFINITY
  for (const s of steps) if ((counts.get(s.id) ?? 0) < s.required && s.order < openOrder) openOrder = s.order
  const out = steps.map((step): ApprovalStepProgress => {
    const count = counts.get(step.id) ?? 0
    return { step, count, state: count >= step.required ? 'done' : step.order === openOrder ? 'open' : 'waiting' }
  })
  return {
    steps: out,
    complete: out.every((s) => s.state === 'done'),
    count: out.reduce((sum, s) => sum + Math.min(s.count, s.step.required), 0),
    required: requiredInAll(steps),
  }
}

/** The names of the steps a phase waits for now, for "Waiting for Legal". */
export function openStepNames(progress: ApprovalProgress): string[] {
  return progress.steps.filter((s) => s.state === 'open').map((s) => s.step.name ?? '').filter(Boolean)
}

/** Somebody who may approve in steps. */
export interface ApprovingPerson {
  userId: string
  mayApprove(step: ApprovalStepRule): boolean
}

/** Where an approval counts, and for whom it is: null for the person who gives it, else whom they stand in for. */
export interface ApprovalTurn {
  step: ApprovalStepRule
  forUserId: string | null
}

/**
 * Where an approval of `who` would count: in the step asked for, else the first open step they may approve in,
 * preferring one that still leaves every other place fillable (`leavesRoom`). A person counts in one step only unless
 * `allowSamePerson`; an outdated approval of theirs is given again in its own step. SGN-8: in a step that is not theirs
 * they approve for the first of `standsInFor` whose step it is and whose turn is not taken. Their own turn is taken
 * with it, so nobody gives two approvals where one person may give one.
 */
export function turnToApprove(
  progress: ApprovalProgress,
  approvals: readonly GivenApproval[],
  who: ApprovingPerson & { standsInFor?: readonly ApprovingPerson[] | undefined },
  opts: { allowSamePerson?: boolean | undefined; stepId?: string | undefined; leavesRoom?: ((step: ApprovalStepRule, forUserId: string | null) => boolean) | undefined } = {},
): ApprovalTurn | null {
  const counted = approvals.filter((a) => !a.outdated)
  const free = (userId: string, step: ApprovalStepRule) => !counted.some((a) => isApprovalOf(a, userId) && (!opts.allowSamePerson || a.stepId === step.id))
  const turnIn = (step: ApprovalStepRule): ApprovalTurn | null => {
    if (!free(who.userId, step)) return null
    if (who.mayApprove(step)) return { step, forUserId: null }
    const person = who.standsInFor?.find((p) => p.mayApprove(step) && free(p.userId, step))
    return person ? { step, forUserId: person.userId } : null
  }
  const open = progress.steps.filter((s) => s.state === 'open' && (opts.stepId === undefined || s.step.id === opts.stepId)).flatMap((s) => turnIn(s.step) ?? [])
  if (open.length <= 1) return open[0] ?? null
  const again = new Set(approvals.filter((a) => a.outdated && isApprovalOf(a, who.userId)).map((a) => a.stepId))
  return open.find((t) => again.has(t.step.id)) ?? open.find((t) => opts.leavesRoom?.(t.step, t.forUserId) ?? true) ?? open[0]!
}

/** The step of `turnToApprove` for somebody who stands in for nobody. */
export function stepToApprove(
  progress: ApprovalProgress,
  approvals: readonly GivenApproval[],
  userId: string,
  mayApprove: (step: ApprovalStepRule) => boolean,
  opts: { allowSamePerson?: boolean | undefined; stepId?: string | undefined; leavesRoom?: ((step: ApprovalStepRule) => boolean) | undefined } = {},
): ApprovalStepRule | null {
  return turnToApprove(progress, approvals, { userId, mayApprove }, opts)?.step ?? null
}

/** A step that has fewer people than the approvals it needs. */
export interface ShortStep {
  stepId: string
  name: string | null
  /** The people who may approve in it. */
  people: number
  required: number
}

/**
 * The steps that cannot get all their approvals from `peopleOf` (their ids by step): too few people, or, when one
 * person counts in one step only, people that other steps need too. `given` are approvals already counted.
 */
export function shortSteps(
  steps: readonly ApprovalStepRule[],
  peopleOf: (step: ApprovalStepRule) => readonly string[],
  opts: { allowSamePerson?: boolean | undefined; given?: readonly GivenApproval[] | undefined } = {},
): ShortStep[] {
  const given = (opts.given ?? []).filter((a) => !a.outdated)
  const people = new Map(steps.map((s) => [s.id, [...new Set(peopleOf(s))]]))
  const short = (s: ApprovalStepRule): ShortStep => ({ stepId: s.id, name: s.name, people: people.get(s.id)!.length, required: s.required })
  const places = (s: ApprovalStepRule) => Math.max(0, s.required - given.filter((a) => a.stepId === s.id).length)
  if (opts.allowSamePerson) {
    return steps.filter((s) => people.get(s.id)!.filter((id) => !given.some((a) => a.stepId === s.id && isApprovalOf(a, id))).length < places(s)).map(short)
  }
  // one place per missing approval, matched to people by augmenting paths (at most 50 places)
  const used = new Set(given.flatMap((a) => [a.userId, a.forUserId]))
  const holder = new Map<string, number>()
  const slots: ApprovalStepRule[] = steps.flatMap((s) => Array.from({ length: places(s) }, () => s))
  const seat = (slot: number, seen: Set<string>): boolean => {
    for (const id of people.get(slots[slot]!.id)!) {
      if (used.has(id) || seen.has(id)) continue
      seen.add(id)
      const before = holder.get(id)
      if (before === undefined || seat(before, seen)) {
        holder.set(id, slot)
        return true
      }
    }
    return false
  }
  const missing = new Set<string>()
  slots.forEach((s, slot) => {
    if (!seat(slot, new Set())) missing.add(s.id)
  })
  return steps.filter((s) => missing.has(s.id)).map(short)
}

export interface Refit {
  /** The approvals that stay, with the step each counts in now. */
  kept: Map<string, string>
  dropped: string[]
}

/**
 * Open approvals (oldest first) under a changed rule: an approval stays in its step while the step exists and its
 * person may still approve there; else it moves to the first open step its person may approve; else it is dropped. A
 * rule without steps keeps one approval of every person who may approve. `mayApprove` is asked with whom the approval
 * was given for (SGN-8).
 */
export function refitApprovals(steps: readonly ApprovalStepRule[], approvals: readonly GivenApproval[], mayApprove: (userId: string, step: ApprovalStepRule, forUserId: string | null) => boolean, opts: { allowSamePerson?: boolean | undefined } = {}): Refit {
  const kept = new Map<string, string>()
  const taken: GivenApproval[] = []
  const free = (a: GivenApproval, step: ApprovalStepRule) =>
    [a.userId, a.forUserId].every((id) => !id || !taken.some((t) => isApprovalOf(t, id) && (t.stepId === step.id || !opts.allowSamePerson)))
  const may = (a: GivenApproval, step: ApprovalStepRule) => a.userId !== null && mayApprove(a.userId, step, a.forUserId ?? null)
  const keep = (a: GivenApproval, step: ApprovalStepRule) => {
    kept.set(a.id, step.id)
    taken.push({ ...a, stepId: step.id })
  }
  const rest: GivenApproval[] = []
  for (const a of approvals) {
    const own = steps.find((s) => s.id === a.stepId)
    if (own && free(a, own) && (a.userId === null || may(a, own))) keep(a, own)
    else rest.push(a)
  }
  const single = steps.length === 1 && steps[0]!.id === DEFAULT_STEP_ID
  // a move can complete a step and open the next one, so the ones left are tried again until none moves
  let left = rest
  for (let moved = true; moved && left.length > 0; ) {
    moved = false
    const next: GivenApproval[] = []
    for (const a of left) {
      const progress = approvalProgress(steps, taken)
      const to = progress.steps.find((s) => (single || s.state === 'open') && free(a, s.step) && may(a, s.step))
      if (to) {
        keep(a, to.step)
        moved = true
      } else next.push(a)
    }
    left = next
  }
  return { kept, dropped: left.map((a) => a.id) }
}
