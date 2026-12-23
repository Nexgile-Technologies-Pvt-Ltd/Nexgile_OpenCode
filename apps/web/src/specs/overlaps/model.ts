/** What the page says of open specs that change the same (IMP-6): which words, which first, and what a failed agreement means. */
import type { SpecOverlap } from '@nexgile/platform-client'
import { codeOf, reasonOf } from '../../shell/errors'
import { specsProblem, type SpecsProblem } from '../specs-errors'

type Verdict = SpecOverlap['rules'][number]['verdict']

export const VERDICT_KEYS: Readonly<Record<Verdict, string>> = {
  contradict: 'specs.overlaps.verdict.contradict',
  differ: 'specs.overlaps.verdict.differ',
  agree: 'specs.overlaps.verdict.agree',
}

export const PHASE_KEYS = {
  requirements: 'specs.overlaps.phase.requirements',
  bugfix: 'specs.overlaps.phase.bugfix',
  design: 'specs.overlaps.phase.design',
  tasks: 'specs.overlaps.phase.tasks',
  approved: 'specs.overlaps.phase.approved',
  quick: 'specs.overlaps.phase.quick',
} as const

export const phaseKeyOf = (phase: NonNullable<SpecOverlap['other']>['phase']): string => PHASE_KEYS[phase]

/** Agreed on, and no wording changed since. */
export const isAgreed = (overlap: Pick<SpecOverlap, 'agreement'>): boolean => overlap.agreement?.current === true

/** What the badge of a pair says: the worst of its rules, or that only a feature or file is shared. */
export const badgeKeyOf = (overlap: Pick<SpecOverlap, 'level' | 'rules'>): string => (overlap.level === 'conflict' && overlap.rules[0] ? VERDICT_KEYS[overlap.rules[0].verdict] : 'specs.overlaps.area')

/** The conflicts nobody agreed on, which the Approve dialog names. */
export const openConflicts = (items: readonly SpecOverlap[]): SpecOverlap[] => items.filter(o => o.level === 'conflict' && !isAgreed(o))

export interface OverlapProblem extends SpecsProblem {
  /** The wording changed while the dialog was open: what is shared is read again. */
  stale?: boolean
}

export function overlapProblem(error: unknown): OverlapProblem {
  if (codeOf(error) === 'conflict' && reasonOf(error) === 'wording_changed') return { key: 'specs.overlaps.agree.wordingChanged', stale: true }
  return specsProblem(error)
}
