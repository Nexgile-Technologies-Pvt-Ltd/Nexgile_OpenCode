/** How bad a result is (EVA-2), as fields that a person fills in: up to which result it is critical, high or medium. All others that are not good are low. */
import type { TFunction } from 'i18next'
import { rangesOf, uselessIn, type SeverityScale } from '@nexgile/agent-spec/judges'
import { JudgeSeveritySchema, type JudgeSeverity, type Severity } from '@nexgile/agent-spec/schema'
import type { StudioJudgeCounts, StudioJudgeSeverity } from '@nexgile/platform-client'
import { severityWord } from './Severity'
import { resultWords } from './words'

/** `low` has no field: it is what is left. */
export const NAMED = ['critical', 'high', 'medium'] as const satisfies readonly Severity[]
type Scale = Pick<StudioJudgeCounts, 'kind' | 'least' | 'goodFrom'>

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

/** Two that say the same of every result, also when one of them names `low` and the other leaves it out. */
export const saysTheSame = (a: StudioJudgeSeverity | null | undefined, b: StudioJudgeSeverity | null | undefined, scale: SeverityScale): boolean => {
  const said = (one: StudioJudgeSeverity | null | undefined) => JSON.stringify(one ? rangesOf(one as JudgeSeverity, scale) : null)
  return said(a) === said(b)
}

/** What is wrong with it in the words of the page. Null: nothing. */
export function severityProblem(t: TFunction, severity: JudgeSeverity, scale: Scale): string | null {
  const useless = uselessIn(severity, scale)[0]
  if (useless) return t('studio.judges.severity.useless', { severity: severityWord(t, useless), from: resultWords(t, scale, scale.least), to: resultWords(t, scale, scale.goodFrom - 1) })
  const issue = JudgeSeveritySchema.safeParse(severity).error?.issues[0]
  if (!issue) return null
  const word = issue.path[0] as Severity | undefined
  return word === undefined ? issue.message : t('studio.judges.severity.further', { severity: severityWord(t, word) })
}

/** "1 or 2", "1 to 3", "No". */
export function markWords(t: TFunction, scale: Pick<StudioJudgeCounts, 'kind'>, { from, to }: { from: number; to: number }): string {
  if (from === to) return resultWords(t, scale, from)
  return t(to === from + 1 ? 'studio.judges.severity.or' : 'studio.judges.severity.to', { from: resultWords(t, scale, from), to: resultWords(t, scale, to) })
}

/** "1 or 2 is critical, 3 is medium." */
export const severityWords = (t: TFunction, severity: StudioJudgeSeverity, scale: Scale): string[] =>
  rangesOf(severity as JudgeSeverity, scale).map((range) => t('studio.judges.severity.is', { mark: markWords(t, scale, range), severity: severityWord(t, range.severity) }))
