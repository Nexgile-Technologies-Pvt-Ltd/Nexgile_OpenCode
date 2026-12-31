/** The words of the judges (QUA-1): how one counts, what it says, how often it agrees with people, and why something was refused, by the reason and never by its English sentence. */
import type { TFunction } from 'i18next'
import { ENOUGH_MARKS, LOOKS_AT, PAGES, percentOf } from '@nexgile/agent-spec/judges'
import type { JudgeScale, JudgeValue } from '@nexgile/agent-spec/schema'
import type { StudioJudgeAgreement, StudioJudgeCounts, StudioProjectJudge } from '@nexgile/platform-client'
import { formatList, formatNumber, formatPercent } from '../../format'
import { codeOf, detailNumber, detailsOf, detailString, reasonOf, statusOf } from '../../shell/errors'
import { studioProblem, type StudioProblem } from '../studio-errors'

/** One result on the scale of the judge: "Yes", "85 %" or "3". */
export function resultWords(t: TFunction, { kind }: Pick<StudioJudgeCounts, 'kind'>, result: number): string {
  if (kind === 'yes_no' || kind === 'program') return t(result === 1 ? 'studio.judges.result.yes' : 'studio.judges.result.no')
  return kind === 'percent' ? formatPercent(result) : formatNumber(result)
}

/** From which result on an answer is good: "At least 3 of 4". */
export function goodFromWords(t: TFunction, { kind, most, goodFrom }: StudioJudgeCounts): string {
  if (kind === 'yes_no' || kind === 'program') return t('studio.judges.goodFrom.yes')
  if (kind === 'percent') return t('studio.judges.goodFrom.percent', { percent: formatPercent(goodFrom) })
  return t('studio.judges.goodFrom.of', { number: formatNumber(goodFrom), most: formatNumber(most) })
}

/** Which tests of the project it judges. */
export function testsWords(t: TFunction, { isOn, tests }: Pick<StudioProjectJudge, 'isOn' | 'tests'>): string {
  const count = { count: tests, number: formatNumber(tests) }
  if (!isOn) return tests > 0 ? t('studio.judges.inProject.off', count) : t('studio.judges.inProject.offNone')
  return [t('studio.judges.inProject.on'), ...(tests > 0 ? [t('studio.judges.has.tests', count)] : [])].join(' ')
}

/** In how many percent it finds what the people find, or why nobody can say it. Fewer than 20 answers say little. */
export function agreementWords(t: TFunction, { kind }: Pick<StudioJudgeCounts, 'kind'>, agreement: Pick<StudioJudgeAgreement, 'compared' | 'agreed'> | null): string {
  if (kind === 'program') return t('studio.judges.agrees.program')
  if (agreement === null) return t('studio.judges.agrees.never')
  if (agreement.compared < ENOUGH_MARKS) return t('studio.judges.agrees.tooFew', { compared: formatNumber(agreement.compared), enough: formatNumber(ENOUGH_MARKS) })
  return formatPercent(percentOf(agreement)!)
}

/** The same for the list, as the two numbers: "57 of 60". A program finds the same every time. */
export function agreesWords(t: TFunction, counts: Pick<StudioJudgeCounts, 'kind'>, agreement: Pick<StudioJudgeAgreement, 'compared' | 'agreed'> | null): string {
  if (counts.kind === 'program' || agreement === null || agreement.compared < ENOUGH_MARKS) return agreementWords(t, counts, agreement)
  return t('studio.judges.agrees.of', { agreed: formatNumber(agreement.agreed), compared: formatNumber(agreement.compared) })
}

/** What it looks at, in a few words. One that comes with the program says it itself. */
export function looksWords(t: TFunction, looks: readonly string[], ready?: string): string {
  if (ready !== undefined && Object.hasOwn(PAGES, ready)) return PAGES[ready as keyof typeof PAGES].looksAt
  // a newer service may know more than this page
  return formatList(LOOKS_AT.filter((one) => looks.includes(one)).map((one) => t(`studio.judges.looksAt.${one}`)))
}

/** An own value of a program (EVA-5): "0.01", "yes", "poison and toxic". */
export const valueWords = (t: TFunction, value: JudgeValue): string => (typeof value === 'boolean' ? t(value ? 'studio.changes.value.yes' : 'studio.changes.value.no') : Array.isArray(value) ? formatList(value) : String(value))

export const kindOfScale = (scale: JudgeScale): 'yes_no' | 'percent' | 'points' | 'levels' => (typeof scale === 'string' ? scale : 'points' in scale ? 'points' : 'levels')

const REASONS: Readonly<Record<string, string>> = {
  name_taken: 'studio.judges.refused.nameTaken', newer_version: 'studio.judges.refused.newerVersion', newer_judge: 'studio.judges.refused.newerJudge', changed_here: 'studio.judges.refused.changedHere',
  broken_judge: 'studio.judges.refused.broken', newer_mark: 'studio.judges.refused.newerMark', measuring: 'studio.judges.refused.measuring', nothing_marked: 'studio.judges.refused.nothingMarked',
  model_unknown: 'studio.judges.refused.modelUnknown', runtime_too_old: 'studio.judges.refused.runtimeTooOld', runtime_silent: 'studio.judges.refused.runtimeSilent', runtime_not_connected: 'studio.judges.refused.runtimeSilent',
  order_not_taken: 'studio.judges.refused.notTaken', area_unknown: 'studio.judges.refused.areaUnknown', area_not_for_tests: 'studio.judges.refused.areaUnknown', program: 'studio.judges.refused.program', too_long: 'studio.judges.refused.tooLong',
  not_open: 'studio.judges.refused.notOpen', is_program: 'studio.judges.refused.isProgram', older_copy: 'studio.judges.refused.olderCopy', own_work: 'studio.judges.program.approve.ownWork', decided: 'studio.judges.refused.decided',
  no_runs: 'studio.judges.refused.noRuns', nothing_there: 'studio.judges.refused.nothingThere',
  secret: 'studio.judges.refused.secret', newer_severity: 'studio.judges.refused.newerSeverity', looser_than_organisation: 'studio.judges.refused.looser', needs_rules_role: 'studio.judges.refused.needsRulesRole',
}
const LIMITS: Readonly<Record<string, string>> = {
  studio_judges: 'studio.judges.refused.tooMany', studio_judge_versions: 'studio.judges.refused.tooManyVersions', studio_judge_answers: 'studio.judges.refused.tooManyAnswers',
  studio_judge_answer_bytes: 'studio.judges.refused.answersTooLarge', studio_package_judges: 'studio.judges.refused.tooManyInProject',
}

export interface JudgesProblem extends StudioProblem {
  /** The service said no, and its sentence says why. Otherwise it is something that can happen everywhere. */
  isRefusal?: true
}

export function judgesProblem(_t: TFunction | null, error: unknown): JudgesProblem {
  const code = codeOf(error)
  const refused = (key: string, values?: StudioProblem['values']): JudgesProblem => ({ key, ...(values && { values }), isRefusal: true })
  const reason = REASONS[reasonOf(error) ?? '']
  if (reason) return refused(reason, { name: detailString(error, 'name') ?? '', role: detailString(error, 'role') ?? '', of: detailString(error, 'of') ?? '' })
  const limit = code === 'limit_reached' ? LIMITS[detailString(error, 'limit') ?? ''] : undefined
  if (limit) return refused(limit, { max: formatNumber(detailNumber(error, 'max') ?? 0) })
  if (code === 'validation_failed') return refused('studio.judges.refused.fields')
  if (code === 'not_found' || statusOf(error) === 404) return refused('studio.judges.refused.gone')
  return studioProblem(error)
}

/** The same on the page of a program (EVA-5): what is wrong with its files stands there, below the code. */
export const programProblem = (t: TFunction | null, error: unknown): JudgesProblem => (reasonOf(error) === 'broken_judge' ? { key: 'studio.judges.refused.brokenProgram', isRefusal: true } : judgesProblem(t, error))

/** What the format does not take, by the way to it in the file: "question", "scale.points.2". */
export function wrongFields(error: unknown): Map<string, string> {
  const details = codeOf(error) === 'validation_failed' ? detailsOf(error) : undefined
  const wrong = new Map<string, string>()
  if (Array.isArray(details)) {
    for (const one of details as Array<{ path?: unknown; message?: unknown }>) if (typeof one?.path === 'string' && typeof one.message === 'string' && one.path.startsWith('file')) wrong.set(one.path.slice(5), one.message)
  }
  return wrong
}
