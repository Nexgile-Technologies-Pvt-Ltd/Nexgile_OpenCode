/**
 * RPL-3: what the page of the transition steps works out for itself (docs/specs/transition.md): how each feature and kind
 * of record stands in each step, which cells have a problem, and the sentences for what the API refuses. No React.
 */
import { TRANSITION_LIMITS, type Transition, type TransitionFeature, type TransitionOwner, type TransitionRecord, type TransitionShare, type TransitionStep, type TransitionUse } from '@nexgile/platform-client'
import { currentStep, featureThrough, recordThrough, transitionFindings, type Standing, type TransitionFeatureRule, type TransitionFinding, type TransitionRecordRule, type TransitionStepLike } from '@nexgile/spec-model/transition'
import { codeOf, detailsOf, invalidFields, reasonOf } from '../../../shell/errors'
import { specsProblem } from '../../specs-errors'
import type { ParityProblem } from '../model'

export const USE_KEYS = {
  old: 'specs.transition.use.old',
  new: 'specs.transition.use.new',
  both: 'specs.transition.use.both',
  off: 'specs.transition.use.off',
} as const satisfies Record<TransitionUse, string>
export const OWNER_KEYS = {
  old: 'specs.transition.owner.old',
  new: 'specs.transition.owner.new',
  both: 'specs.transition.owner.both',
} as const satisfies Record<TransitionOwner, string>
/** What the system that is not the owner has, by the owner: the cell names the other system. */
export const SHARE_KEYS = {
  old: { none: 'specs.transition.share.oldNone', reads: 'specs.transition.share.oldReads', copies: 'specs.transition.share.oldCopies', copies_back: 'specs.transition.share.oldCopiesBack', both_ways: 'specs.transition.share.bothWays' },
  new: { none: 'specs.transition.share.newNone', reads: 'specs.transition.share.newReads', copies: 'specs.transition.share.newCopies', copies_back: 'specs.transition.share.newCopiesBack', both_ways: 'specs.transition.share.bothWays' },
} as const satisfies Record<'old' | 'new', Record<TransitionShare, string>>

export interface Cell<R> {
  step: string
  rule: Standing<R>
  /** What does not fit in this step for this row, once more in each step in which it still holds. */
  problems: readonly TransitionFinding[]
}
export interface TransitionTable {
  features: ReadonlyArray<{ feature: TransitionFeature; cells: ReadonlyArray<Cell<TransitionFeatureRule>> }>
  records: ReadonlyArray<{ record: TransitionRecord; cells: ReadonlyArray<Cell<TransitionRecordRule>> }>
  findings: readonly TransitionFinding[]
  /** The step in which things stand now; null before the first. */
  today: string | null
}

export const asSteps = (steps: readonly TransitionStep[]): TransitionStepLike[] =>
  steps.map((s) => ({ ...s, features: new Map(s.features.map((f) => [f.itemId, { use: f.use, groups: f.groups }])), records: new Map(s.records.map((r) => [r.recordId, { owner: r.owner, share: r.share, delay: r.delay, conflict: r.conflict }])) }))

export function tableOf(t: Transition): TransitionTable {
  const steps = asSteps(t.steps)
  const findings = transitionFindings(steps, t.records, new Set(t.features.map((f) => f.itemId)))
  const inCell = (step: string, record: string) => findings.filter((f) => f.step === step && 'record' in f && f.record === record)
  const ofFeature = (step: string, feature: string) => findings.filter((f) => f.kind === 'no_copy_back' && f.step === step && f.feature === feature)
  return {
    features: t.features.map((feature) => ({ feature, cells: featureThrough(steps, feature.itemId).map((rule, n) => ({ step: steps[n]!.id, rule, problems: ofFeature(steps[n]!.id, feature.itemId) })) })),
    records: t.records.map((record) => ({ record, cells: recordThrough(steps, record.id).map((rule, n) => ({ step: steps[n]!.id, rule, problems: inCell(steps[n]!.id, record.id) })) })),
    findings,
    today: currentStep(steps)?.id ?? null,
  }
}

/** The feature with everything below it, in the order of the table. */
export function withBelow(features: readonly TransitionFeature[], itemId: string): TransitionFeature[] {
  const start = features.findIndex((f) => f.itemId === itemId)
  if (start < 0) return []
  const end = features.findIndex((f, n) => n > start && f.depth <= features[start]!.depth)
  return features.slice(start, end < 0 ? undefined : end)
}

/** The place after which a step stands: '' is the first place. */
export const placeOf = (steps: readonly Pick<TransitionStep, 'id'>[], id: string): string => steps[steps.findIndex((s) => s.id === id) - 1]?.id ?? ''

/** A sentence of the list of problems: its key and the ids whose names it needs. */
export function findingKey(f: TransitionFinding): string {
  switch (f.kind) {
    case 'two_owners':
      return 'specs.transition.problem.twoOwners'
    case 'no_copy_back':
      return f.system === 'new' ? 'specs.transition.problem.noCopyBackNew' : 'specs.transition.problem.noCopyBackOld'
    case 'copy_unclear':
      return f.missing.length > 1 ? 'specs.transition.problem.copyUnclear' : f.missing[0] === 'delay' ? 'specs.transition.problem.copyDelay' : 'specs.transition.problem.copyConflict'
    case 'no_way_back':
      return 'specs.transition.problem.noWayBack'
    case 'out_of_order':
      return 'specs.transition.problem.outOfOrder'
  }
}

/** How many later steps a new planned day would move, and by how many days, when the API asks. */
export function laterSteps(error: unknown): { steps: number; days: number } | null {
  if (reasonOf(error) !== 'transition_later_steps') return null
  const d = detailsOf(error) as { steps?: unknown; days?: unknown } | null
  return typeof d?.steps === 'number' && typeof d.days === 'number' ? { steps: d.steps, days: d.days } : null
}

export function transitionProblem(error: unknown): ParityProblem {
  const reason = reasonOf(error)
  if (reason === 'transition_no_copies') return { key: 'specs.transition.errors.noCopies' }
  if (reason === 'transition_record_exists') return { key: 'specs.transition.errors.recordExists' }
  const code = codeOf(error)
  if (code === 'version_conflict') return { key: 'specs.transition.errors.changed', stale: true }
  if (code === 'limit_reached') {
    const limit = (detailsOf(error) as { limit?: unknown } | null)?.limit
    if (limit === 'transition_steps') return { key: 'specs.transition.errors.tooManySteps', values: { max: TRANSITION_LIMITS.steps } }
    if (limit === 'transition_records') return { key: 'specs.transition.errors.tooManyRecords', values: { max: TRANSITION_LIMITS.records } }
  }
  if (invalidFields(error).includes('doneOn')) return { key: 'specs.transition.errors.notYet' }
  if (code === 'not_found') return { key: 'specs.transition.errors.gone', stale: true }
  return specsProblem(error)
}
