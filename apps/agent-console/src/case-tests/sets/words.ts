/** What the pages say about a set of tests out of many runs (docs/agents/case-tests.md#many-at-once). */
import type { Answer, ApiError } from '../../api/client.ts'
import type { TextKey, Texts } from '../../i18n/index.ts'
import { tagOf } from '../../runs/lengths.ts'
import { visible } from '../../ui/outside.ts'
import { refusalOf, waitsText } from '../words.ts'

export type Look = Answer<'case_sets.look'>
export type SetPageOf = Answer<'case_sets.get'>
export type CaseSet = SetPageOf['set']
export type Covers = NonNullable<SetPageOf['covers']>
export type RunInSet = Answer<'case_sets.runs'>['runs'][number]
export type OpenInSet = Answer<'case_sets.open'>
export type SetState = CaseSet['state']
export const SET_STATES = ['making', 'draft', 'asked', 'agreed', 'sent'] as const satisfies readonly SetState[]

type Reasons = Look['leftOut']
export type LeftOut = keyof Reasons
export const LEFT_OUT = ['at_work', 'deleted', 'test', 'outside', 'conversation', 'asked', 'canceled', 'held', 'has_test', 'other_package', 'classed', 'others_data', 'no_release'] as const satisfies readonly LeftOut[]
/** Why no test can be made of some runs, the most frequent reason first. */
export const leftOutOf = (leftOut: Reasons): Array<{ why: LeftOut; count: number }> => LEFT_OUT.flatMap((why) => (leftOut[why] ? [{ why, count: leftOut[why] }] : [])).toSorted((a, b) => b.count - a.count)

/** Why one of the drawn runs is no test after all. */
const WHY_NOT: Readonly<Record<string, TextKey>> = {
  by_person: 'caseSets.why.by_person', deleted: 'caseSets.why.deleted', held: 'caseSets.why.held', has_test: 'caseSets.why.has_test', broken: 'caseSets.why.broken', no_room: 'caseSets.why.no_room', too_large: 'caseSets.why.too_large',
  not_looked_at: 'caseSets.why.not_looked_at', still_there: 'caseSets.why.still_there', no_test: 'caseSets.why.no_test',
}
export const whyNotText = ({ t }: Pick<Texts, 't'>, why: string): string => (Object.hasOwn(WHY_NOT, why) ? t(WHY_NOT[why]!) : (refusalOf({ t }, { reason: why, say: null, message: '' })?.text ?? visible(why)))

/** Why nobody works on it now, or why Studio does not have it yet. Null: nothing holds it up. */
const PROBLEMS: Readonly<Record<string, TextKey>> = { away: 'caseSets.problem.away', broken: 'caseSets.problem.broken', nothing_left: 'caseSets.error.nothing_left' }
export const problemText = (texts: Pick<Texts, 't'>, { state, problem }: Pick<CaseSet, 'state' | 'problem'>): string | null =>
  problem === null ? null : Object.hasOwn(PROBLEMS, problem) && (problem !== 'away' || state === 'making') ? texts.t(PROBLEMS[problem]!) : waitsText(texts, problem)

/** `20 of 60 runs read`, `Waits for a second look`: how far a set is, in a few words. */
export function stateText({ t, language }: Texts, { state, read, runs, counts, there }: Pick<CaseSet, 'state' | 'read' | 'runs' | 'counts' | 'there'>): string {
  const number = (of: number): string => of.toLocaleString(tagOf(language))
  if (state === 'making') return t('caseSets.state.making', { count: runs, read: number(read), all: number(runs) })
  return state === 'agreed' && there > 0 ? t('caseSets.state.agreed', { count: counts.made, there: number(there), all: number(counts.made) }) : t(`caseTests.state.${state}`)
}

export interface PartOfCover { what: keyof Covers; all: number; touched: number; left: string[] }
/** What there is of the package that a test can touch. A package without rules has nothing to say about them. */
export const partsOf = (covers: Covers): PartOfCover[] => (['rules', 'tools', 'results'] as const).flatMap((what) => (covers[what].all === 0 ? [] : [{ what, all: covers[what].all, touched: covers[what].touched, left: covers[what].left.map(({ title }) => title) }]))

/** Why the Runtime did not do it, in words of these pages. */
const REFUSED: Readonly<Record<string, TextKey>> = {
  nothing: 'caseSets.error.nothing', taken: 'caseSets.error.taken', off: 'caseTests.error.off', changed: 'caseSets.error.changed', own: 'caseTests.error.own', nothing_there: 'caseSets.error.nothing_there', nothing_left: 'caseSets.error.nothing_left',
  look_first: 'caseSets.error.look_first', not_looked_at: 'caseTests.error.not_looked_at', not_there: 'caseSets.error.not_there', no_round: 'caseSets.error.no_round',
}
export const refusedKey = ({ reason }: Pick<ApiError, 'reason'>): TextKey | null => (reason !== null && Object.hasOwn(REFUSED, reason) ? REFUSED[reason]! : null)
