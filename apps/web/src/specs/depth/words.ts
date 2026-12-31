/** What the numbers and the states of the cases say (DPH-6), the same in the bar, in the panel and before an approval. */
import type { TFunction } from 'i18next'
import { CircleCheck, CircleDashed, CircleHelp, CircleMinus, ListChecks, type LucideIcon } from 'lucide-react'
import type { ProjectDepth } from '@nexgile/platform-client'
import { depthState, type PageDepth } from '@nexgile/spec-model/page-depth'
import { formatList, formatNumber } from '../../format'
import type { PageBarMark } from '../components/PageBar'
import { countsWords, criteriaWords, requirementsWords } from '../features/in-depth/words'
import { requirementNumber, shortAnchor, type CaseCount, type CaseStateName, type PageCase, type RequirementCases } from './model'

export const CASE_LOOK: Readonly<Record<CaseStateName, { words: string; Icon: LucideIcon }>> = {
  answered: { words: 'specs.depth.state.answered', Icon: CircleCheck },
  missing: { words: 'specs.depth.state.missing', Icon: CircleHelp },
  question: { words: 'specs.depth.state.question', Icon: CircleHelp },
  not_needed: { words: 'specs.depth.state.notNeeded', Icon: CircleMinus },
  unchecked: { words: 'specs.depth.state.unchecked', Icon: CircleDashed },
}

const counted = (key: string) => (count: number, t: TFunction): string => t(key, { count, number: formatNumber(count) })
export const openWords = counted('specs.depth.withoutAnswer')
const COUNTED = [['answered', counted('specs.depth.count.answered')], ['open', counted('specs.depth.count.open')], ['notNeeded', counted('specs.depth.count.notNeeded')], ['unchecked', counted('specs.depth.count.unchecked')]] as const
/** `10 answered, 2 open, 1 not needed`: what there is none of is not said. */
export const countWords = (count: CaseCount, t: TFunction): string => COUNTED.flatMap(([id, words]) => (count[id] > 0 ? [words(count[id], t)] : [])).join(', ')

/** `PAY-003`, or `Requirement 3` for one that has only a number. */
export function requirementName(anchor: string, t: TFunction): string {
  const number = requirementNumber(anchor)
  return /^\d/.test(number) ? t('specs.depth.requirement', { number }) : number
}

/** All pages of a project in one line: `163 requirements, 1,204 criteria, 42 cases without an answer`. */
export function projectDepthWords(depth: ProjectDepth, t: TFunction): string {
  // the requirements of a change are written elsewhere, so this does not say that there are none
  if (depth.features === 0) return t('specs.project.depth.noFeature')
  const state = depthState(depth)
  if (state === 'empty') return t('specs.project.depth.none')
  return `${countsWords(depth, t)}, ${state === 'open' ? openWords(depth.open, t) : state === 'unchecked' ? t('specs.depth.notChecked') : t('specs.project.depth.complete')}`
}

/** What stands behind the name of a case: the numbers are drawn as links, these are the words for the others. */
export function caseNote(one: PageCase, t: TFunction): string | null {
  // without words it is a guest who looks: what was asked stays with the members, and an agent asks nobody
  if (one.state === 'question') return one.reason ?? t(one.source === 'person' ? 'specs.depth.note.asked' : 'specs.depth.note.missing')
  // a guest is told that it is not needed, and not what members said about it
  if (one.state === 'not_needed' && one.reason === null) return t(CASE_LOOK.not_needed.words)
  // the name stands in a sentence of its own, so the reason needs no full stop of its own before it
  if (one.state === 'not_needed') return one.byName ? t('specs.depth.note.notNeededBy', { reason: one.reason!.replace(/[.。]$/, ''), name: one.byName }) : t('specs.depth.note.notNeeded', { reason: one.reason })
  if (one.state === 'missing') return t('specs.depth.note.missing')
  return null
}

/** The whole of a case in one sentence, for who hears its name: `Normal way, answered by 003.1 and 003.2`. */
export function caseWords(one: PageCase, t: TFunction): string {
  const state = one.state === 'answered' ? t('specs.depth.answeredBy', { criteria: formatList(one.criteria.map(shortAnchor)) }) : t(CASE_LOOK[one.state].words)
  return t('specs.depth.caseIs', { name: one.name, state })
}

/** `PAY-003 Try the payment again`, on one line and short, as it stands in a question to the agent and in a comment. */
export const inOneLine = ({ anchor, title }: Pick<RequirementCases, 'anchor' | 'title'>): string => `${anchor.replace(/~\d+$/, '')} ${title.replace(/\s+/g, ' ').trim().slice(0, 120)}`.trim()

/**
 * The two marks in the bar of a page: how much there is, and what has no answer. Grey while nobody looked at a case, and without a word that
 * something is wrong: a page that somebody just began is not.
 */
export function depthMarks(depth: PageDepth, cases: number, t: TFunction, show: (what: 'here' | 'open') => void): PageBarMark[] {
  const state = depthState(depth)
  const isKnown = depth.unchecked < depth.requirements * cases
  const hint = t('specs.depth.hint')
  const all: PageBarMark = {
    id: 'depth-counts',
    label: countsWords(depth, t),
    short: depth.criteria > 0 ? criteriaWords(depth.criteria, t) : depth.requirements > 0 ? requirementsWords(depth.requirements, t) : countsWords(depth, t),
    tone: state === 'complete' ? 'good' : isKnown && depth.requirements > 0 ? 'accent' : 'neutral',
    icon: ListChecks,
    hint,
    onSelect: () => show('here'),
    data: { 'data-depth-mark': 'counts' },
  }
  if (cases === 0 || (state !== 'open' && state !== 'unchecked')) return [all]
  return [
    all,
    state === 'open'
      ? { id: 'depth-open', label: openWords(depth.open, t), short: t('specs.depth.count.open', { count: depth.open, number: formatNumber(depth.open) }), tone: 'wait', hint, onSelect: () => show('open'), data: { 'data-depth-mark': 'open' } }
      : { id: 'depth-open', label: t('specs.depth.notChecked'), short: t('specs.depth.notCheckedShort'), tone: 'neutral', hint, onSelect: () => show('here'), data: { 'data-depth-mark': 'unchecked' } },
  ]
}
