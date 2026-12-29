/** OLD-4: the words and numbers of the differences between the code and the old handbooks, by kind. Apart from React and requests. */
import {
  OLD_SPEC_DIFFERENCE_LIMITS,
  type OldSpecDecision,
  type OldSpecDecisionRefusal,
  type OldSpecDifference,
  type OldSpecDifferenceKind,
  type OldSpecDifferenceState,
  type OldSpecKindCounts,
  type OldSpecPassageFile,
} from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { detailStrings, reasonOf } from '../../shell/errors'
import { oldSpecsProblem, type OldSpecsProblem } from './model'

export type Translate = (key: string, values?: Record<string, string | number>) => string

/** In the panel, where there is room for the whole of it. */
export const KIND_KEYS = {
  value: 'specs.oldSpecs.difference.kind.value',
  condition: 'specs.oldSpecs.difference.kind.condition',
  period: 'specs.oldSpecs.difference.kind.period',
  only_code: 'specs.oldSpecs.difference.kind.onlyCode',
  only_handbook: 'specs.oldSpecs.difference.kind.onlyHandbook',
} as const satisfies Record<OldSpecDifferenceKind, string>

/** What a handbook says, as running text: a file of pages breaks its lines in the middle of a sentence. */
export const quoteWords = (quote: string): string => quote.replace(/(?<!\n[ \t]*)[ \t]*\n(?![ \t]*\n)[ \t]*/g, ' ')

/** Beside a text. */
export const KIND_CHIP_KEYS = {
  value: 'specs.oldSpecs.difference.chip.value',
  condition: 'specs.oldSpecs.difference.chip.condition',
  period: 'specs.oldSpecs.difference.chip.period',
  only_code: 'specs.oldSpecs.difference.chip.onlyCode',
  only_handbook: 'specs.oldSpecs.difference.chip.onlyHandbook',
  same: 'specs.oldSpecs.difference.chip.same',
} as const satisfies Record<OldSpecDifferenceKind | 'same', string>

export const DIFFERENCE_STATE_KEYS = {
  open: 'specs.oldSpecs.difference.state.open',
  asked: 'specs.oldSpecs.difference.state.asked',
  decided: 'specs.oldSpecs.difference.state.decided',
} as const satisfies Record<OldSpecDifferenceState, string>

type Counts = Readonly<Record<OldSpecDifferenceState, number>>

/** Of one kind, or of all of them. */
export const countsOf = (kinds: OldSpecKindCounts | readonly never[], kind: OldSpecDifferenceKind | null): Counts =>
  kinds.filter((k) => kind === null || k.kind === kind).reduce((sum, k) => ({ open: sum.open + k.open, asked: sum.asked + k.asked, decided: sum.decided + k.decided }), { open: 0, asked: 0, decided: 0 })

/** The bars, the longest first; those of the same length keep their order. `part`: how long one is beside the longest, 0 to 1. */
export function barsOf(kinds: OldSpecKindCounts | readonly never[]): Array<{ kind: OldSpecDifferenceKind; open: number; part: number }> {
  const most = Math.max(1, ...kinds.map((k) => k.open))
  return [...kinds].sort((a, b) => b.open - a.open).map((k) => ({ kind: k.kind, open: k.open, part: k.open / most }))
}

/** Where an old file says it: "Chapter 7 › Reminders, page 41, from 2009". */
export function placeOf(file: Pick<OldSpecPassageFile, 'headingPath' | 'page' | 'year'>, t: Translate): string {
  const parts = [
    file.headingPath.join(' › '),
    file.page === null ? '' : t('specs.oldSpecs.difference.page', { page: formatNumber(file.page) }),
    // a year is no number that is counted: never "2,009"
    file.year === null ? '' : t('specs.oldSpecs.difference.fromYear', { year: String(file.year) }),
  ]
  return parts.filter((p) => p !== '').join(', ')
}

const TITLE_CHARS = 120
/** By what a difference is called where only one line is left for it: its question, or the words of a side. */
export function nameOfDifference(d: Pick<OldSpecDifference, 'title' | 'today' | 'handbook' | 'kind'>, t: Translate): string {
  const text = d.title ?? d.handbook?.quote ?? d.today.text ?? t(KIND_KEYS[d.kind])
  const signs = Array.from(text.replace(/\s+/g, ' ').trim())
  return signs.length > TITLE_CHARS ? `${signs.slice(0, TITLE_CHARS - 1).join('')}…` : signs.join('')
}

/**
 * Where those of a list stand whose name another one has too: two places of a handbook can answer the same question. The place in
 * the old file, or else the rule or the document of today.
 */
export function placesOfTwins(list: ReadonlyArray<Pick<OldSpecDifference, 'id' | 'title' | 'today' | 'handbook' | 'kind'>>, t: Translate): Map<string, string> {
  const twins = [...Map.groupBy(list, (d) => nameOfDifference(d, t)).values()].filter((same) => same.length > 1).flat()
  return new Map(
    twins.flatMap((d) => {
      const file = d.handbook?.files[0]
      const today = [d.today.document?.title, d.today.heading].filter(Boolean).join(', ')
      const place = [file && [file.name, placeOf(file, t)].filter(Boolean).join(', '), today].filter(Boolean).join(' · ')
      return place === '' ? [] : [[d.id, place] as const]
    }),
  )
}

/** Nobody can say who is right without the words of both sides, or while one of them is another one by now. */
export const mayChoose = (d: Pick<OldSpecDifference, 'handbook' | 'today'>): boolean => d.handbook?.hidden !== true && !d.today.changed

/** What an expert said of the rule. */
export const ANSWER_KEYS = {
  confirmed: 'specs.oldSpecs.difference.answer.confirmed',
  corrected: 'specs.oldSpecs.difference.answer.corrected',
  rejected: 'specs.oldSpecs.difference.answer.rejected',
  unknown: 'specs.oldSpecs.difference.answer.unknown',
} as const satisfies Record<NonNullable<OldSpecDecision['answer']>, string>

/** The number of a bug's page: `BUG-3` is 3. */
export const bugNumber = (key: string): number => Number(key.slice(key.lastIndexOf('-') + 1))

export type DifferencesProblem = OldSpecsProblem & { /** Of which differences it is said. */ differences?: string[] }

const REFUSALS = {
  difference_gone: { key: 'specs.oldSpecs.difference.refused.gone', stale: true },
  difference_hidden: { key: 'specs.oldSpecs.difference.refused.hidden' },
  rule_changed: { key: 'specs.oldSpecs.difference.refused.changed', stale: true },
  statements_differ: { key: 'specs.oldSpecs.difference.refused.twoWords' },
  expert_reads_not: { key: 'specs.oldSpecs.difference.refused.expertReadsNot' },
  rule_answered: { key: 'specs.oldSpecs.difference.refused.answered' },
} as const satisfies Record<OldSpecDecisionRefusal, OldSpecsProblem>

export function differencesProblem(error: unknown): DifferencesProblem {
  const reason = reasonOf(error)
  if (reason === 'alike_changed') return { key: 'specs.openPoints.errors.alikeChanged', stale: true }
  if (reason === undefined || !Object.hasOwn(REFUSALS, reason)) return oldSpecsProblem(error)
  const differences = detailStrings(error, 'differences')
  return { ...REFUSALS[reason as OldSpecDecisionRefusal], ...(differences.length > 0 ? { differences } : {}) }
}

export type ReasonFault = 'missing' | 'too_long'
/** The server's rule: at least a letter or a number, and not too long. */
export const reasonFault = (typed: string): ReasonFault | null => (!/[\p{L}\p{N}]/u.test(typed) ? 'missing' : typed.trim().length > OLD_SPEC_DIFFERENCE_LIMITS.reasonChars ? 'too_long' : null)
