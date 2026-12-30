/** How bad a result is (EVA-2), in the words of the page. What is done with it stands in `@nexgile/agent-spec/severity`, for the Console too. */
import type { TFunction } from 'i18next'
import { rangesOf, uselessIn } from '@nexgile/agent-spec/severity'
import { type JudgeSeverity, JudgeSeveritySchema, type Severity } from '@nexgile/agent-spec/schema'
import type { StudioJudgeCounts, StudioJudgeSeverity } from '@nexgile/platform-client'
import { severityWord } from './Severity'
import { resultWords } from './words'

export { isSingle, NAMED, saysTheSame, severityFrom, severityWith, severityWithin } from '@nexgile/agent-spec/severity'
type Scale = Pick<StudioJudgeCounts, 'kind' | 'least' | 'goodFrom'>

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
