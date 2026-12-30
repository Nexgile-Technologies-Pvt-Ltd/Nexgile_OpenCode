/**
 * How bad a finding is (EVA-2, docs/agents/judges.md): the words, and what a judge says with them. A missing greeting and a leaked account number are both a mark that is not good. A judge
 * says up to which result it is critical, high, medium or low.
 *
 * It needs nothing else of the format, so the pages of Studio and of the Console work with it too.
 */
import type { JudgeSeverity } from '../schema/index.ts'

/** How bad a mark is that is not good, the worst first. The words are stored in reports and scores, so they never change. */
export const SEVERITIES = ['critical', 'high', 'medium', 'low'] as const
export type Severity = (typeof SEVERITIES)[number]

/** Null: the result is good, there is none, or nobody said how bad one is. */
export function severityOf(severity: JudgeSeverity | undefined, result: number | null, goodFrom: number): Severity | null {
  if (!severity || result === null || result >= goodFrom) return null
  // whatever nobody named is a small thing, and never none: it is not good
  return SEVERITIES.find((word) => severity[word] !== undefined && result <= severity[word]) ?? 'low'
}

/** 0 for critical, so the worst comes first. What has no severity comes after all that have one. */
export const rankOf = (severity: Severity | null | undefined): number => (severity ? SEVERITIES.indexOf(severity) : SEVERITIES.length)

/** The worst of them. Null: none has one. */
export const worstOf = (all: ReadonlyArray<Severity | null | undefined>): Severity | null => all.reduce<Severity | null>((worst, one) => (rankOf(one) < rankOf(worst) ? one! : worst), null)

export interface SeverityScale {
  least: number
  goodFrom: number
}
/** Every result that is not good. */
const badResults = ({ least, goodFrom }: SeverityScale): number[] => Array.from({ length: Math.max(0, goodFrom - least) }, (_, index) => least + index)

/** The results for which `mine` says that they are less bad than `theirs` does. Nothing said is the least of all. */
export const looserAt = (mine: JudgeSeverity | undefined, theirs: JudgeSeverity | undefined, scale: SeverityScale): number[] =>
  badResults(scale).filter((result) => rankOf(severityOf(mine, result, scale.goodFrom)) > rankOf(severityOf(theirs, result, scale.goodFrom)))

export interface SaysHowBad {
  severity: JudgeSeverity | undefined
  goodFrom: number
}
/**
 * The results for which a project is looser than its organisation (EVA-2). A project may say from which result on an answer is good, and so what is a small thing for others is good there.
 * What the organisation calls critical or high is never good.
 */
export function looserThan(project: SaysHowBad, organization: SaysHowBad, least: number): number[] {
  const calledGood = badResults({ least, goodFrom: organization.goodFrom }).filter((result) => result >= project.goodFrom && rankOf(severityOf(organization.severity, result, organization.goodFrom)) <= rankOf('high'))
  const shared = badResults({ least, goodFrom: project.goodFrom }).filter((result) => rankOf(severityOf(project.severity, result, project.goodFrom)) > rankOf(severityOf(organization.severity, result, organization.goodFrom)))
  return [...shared, ...calledGood]
}

/** `[{ severity: 'critical', from: 1, to: 2 }, …]`: which results are how bad, the worst first. */
export function rangesOf(severity: JudgeSeverity | undefined, scale: SeverityScale): Array<{ severity: Severity; from: number; to: number }> {
  const ranges: Array<{ severity: Severity; from: number; to: number }> = []
  for (const result of badResults(scale)) {
    const word = severityOf(severity, result, scale.goodFrom)
    if (word === null) continue
    const last = ranges.at(-1)
    if (last?.severity === word) last.to = result
    else ranges.push({ severity: word, from: result, to: result })
  }
  return ranges
}

/** What of a severity can never be given: a result that is good, or one under the scale. */
export const uselessIn = (severity: JudgeSeverity, { least, goodFrom }: SeverityScale): Severity[] => SEVERITIES.filter((word) => severity[word] !== undefined && (severity[word] >= goodFrom || severity[word] < least))

// --- For a person who fills it in ---------------------------------------------------------------------------------------------------------------

/** Those that have a field. `low` has none: it is what is left. */
export const NAMED = ['critical', 'high', 'medium'] as const satisfies readonly Severity[]

/** A finding has one result alone: no, or a program that found something. */
export const isSingle = ({ least, goodFrom }: SeverityScale): boolean => goodFrom - least <= 1

/** As it stands in a file: whatever nobody named is low, and the file says so too. Nothing that a judge of this scale can never give. */
export function severityFrom(fields: Partial<Record<Severity, number>>, { least, goodFrom }: SeverityScale): JudgeSeverity {
  const named = Object.fromEntries(NAMED.flatMap((word) => (fields[word] === undefined ? [] : [[word, fields[word]]]))) as JudgeSeverity
  const worst = Math.max(least - 1, ...Object.values(named))
  return worst < goodFrom - 1 ? { ...named, low: goodFrom - 1 } : named
}

/** The same for a judge that counts otherwise now, or is good from another result on. */
export function severityWithin(severity: JudgeSeverity, scale: SeverityScale): JudgeSeverity {
  const useless = uselessIn(severity, scale)
  return severityFrom(Object.fromEntries(Object.entries(severity).filter(([word]) => !useless.includes(word as Severity))), scale)
}

/** What a person gets who changes one field. A word after it that would say nothing any more goes, unless it is typed: then the problem stands there until the number is whole. */
export function severityWith(value: JudgeSeverity | undefined, word: Severity, upTo: number | undefined, scale: SeverityScale, { isTyped = false } = {}): JudgeSeverity {
  const next: Partial<Record<Severity, number | undefined>> = { ...value, [word]: upTo }
  if (upTo !== undefined && !isTyped) for (const later of NAMED.slice(NAMED.indexOf(word as (typeof NAMED)[number]) + 1)) if (next[later] !== undefined && next[later] <= upTo) next[later] = undefined
  return severityFrom(Object.fromEntries(Object.entries(next).filter(([, result]) => result !== undefined)), scale)
}

/** The first word that goes no further than one that is worse, and so says nothing. Null: each goes further. */
export function notFurther(severity: JudgeSeverity): Severity | null {
  const said = SEVERITIES.filter((word) => severity[word] !== undefined)
  return said.find((word, index) => index > 0 && severity[word]! <= severity[said[index - 1]!]!) ?? null
}

/** Two that say the same of every result, also when one of them names `low` and the other leaves it out. */
export function saysTheSame(a: JudgeSeverity | null | undefined, b: JudgeSeverity | null | undefined, scale: SeverityScale): boolean {
  const said = (one: JudgeSeverity | null | undefined): string => JSON.stringify(one ? rangesOf(one, scale) : null)
  return said(a) === said(b)
}

/** The worse one of the two for each result: what counts where the package and a setting both say something. Undefined: neither says anything. */
export function worseOf(a: JudgeSeverity | null | undefined, b: JudgeSeverity | null | undefined, scale: SeverityScale): JudgeSeverity | undefined {
  if (!a || !b) return a ?? b ?? undefined
  const fields: Partial<Record<Severity, number>> = {}
  for (const result of badResults(scale)) {
    const word = worstOf([severityOf(a, result, scale.goodFrom), severityOf(b, result, scale.goodFrom)])
    if (word !== null) fields[word] = result
  }
  return severityFrom(fields, scale)
}
