/** The words of what goes wrong and of the changes for it (QUA-5): sentences for what the Runtime says in codes, and why something was refused, by the reason and never by its English sentence. */
import type { TFunction } from 'i18next'
import { startOf } from '@nexgile/agent-spec/cut'
import type { LEFT_OUT, ProposedEdit, StepLimit } from '@nexgile/agent-spec/improve'
import { judgeOf } from '@nexgile/agent-spec/judges'
import { type PackageJudge, rangeOfScale, type SearchWay } from '@nexgile/agent-spec/schema'
import type { StudioImproveChange, StudioImproveDecision, StudioImprovePlace, StudioMissingKind, StudioWrongCause, StudioWrongGroup, StudioWrongLook } from '@nexgile/platform-client'
import { formatDateTime, formatList, formatNumber, formatPercent } from '../../format'
import { codeOf, reasonOf, statusOf } from '../../shell/errors'
import { branchProblem } from '../branches/words'
import { nameOr } from '../release/words'
import { lockedOf, studioProblem, type StudioProblem } from '../studio-errors'
import type { Came } from './improve'

/** What most likely has to change, in a few words beside the group, and as a sentence. `null`: nothing to say about it. */
export const CAUSES: Readonly<Record<StudioWrongCause, { short: string | null; long: string }>> = {
  instructions: { short: null, long: 'studio.improve.cause.instructions' }, example: { short: null, long: 'studio.improve.cause.example' }, limit: { short: 'studio.improve.short.limit', long: 'studio.improve.cause.limit' },
  document: { short: 'studio.improve.short.document', long: 'studio.improve.cause.document' }, rule: { short: 'studio.improve.short.rule', long: 'studio.improve.cause.rule' },
  system: { short: 'studio.improve.short.system', long: 'studio.improve.cause.system' }, other: { short: null, long: 'studio.improve.cause.other' },
}

const FROM: Readonly<Record<keyof StudioWrongGroup['from'], string>> = {
  low_score: 'studio.improve.from.lowScore', mark: 'studio.improve.from.mark', repair: 'studio.improve.from.repair', said_no: 'studio.improve.from.saidNo', test: 'studio.improve.from.test',
  error: 'studio.improve.from.error', asked_again: 'studio.improve.from.askedAgain', handed_over: 'studio.improve.from.handedOver',
}
/** "38 low scores and 3 failed tests". Empty: nothing went wrong. */
export const fromWords = (t: TFunction, counts: StudioWrongGroup['from']): string =>
  formatList((Object.keys(FROM) as Array<keyof typeof FROM>).flatMap((one) => (counts[one] > 0 ? [t(FROM[one], { count: counts[one], number: formatNumber(counts[one]) })] : [])))

/** "14 cases · since release 1.8.0" */
export function groupWords(t: TFunction, { cases, cause }: { cases: number; cause: StudioWrongCause }, now: StudioWrongGroup | null): string {
  const { short } = CAUSES[cause]
  return [
    t('studio.improve.cases', { count: cases, number: formatNumber(cases) }), ...(now?.since?.isNew ? [t('studio.improve.since', { version: now.since.version })] : []), ...(short ? [t(short)] : []),
  ].join(' · ')
}

export const CAME: Readonly<Record<Came, string>> = {
  working: 'studio.improve.came.working', proposed: 'studio.improve.came.proposed', same: 'studio.improve.came.same', worse: 'studio.improve.came.worse', missing: 'studio.improve.came.missing', nothing: 'studio.improve.came.nothing', unfinished: 'studio.improve.came.unfinished', taken: 'studio.improve.came.taken', refused: 'studio.improve.came.refused',
}

/** How the look ended, when it is not complete. */
export function lookEnd(t: TFunction, { report, usd }: StudioWrongLook, dollars: (usd: string) => string): string | null {
  if (!report || report.end === 'all') return null
  return t(report.end === 'money' ? 'studio.improve.look.money' : 'studio.improve.look.noModel', { count: report.waiting, number: formatNumber(report.waiting), usd: dollars(usd) })
}

export const VERDICTS: Readonly<Record<NonNullable<StudioImproveChange['verdict']>, string>> = {
  better: 'studio.improve.verdict.better', worse: 'studio.improve.verdict.worse', same: 'studio.improve.verdict.same', unknown: 'studio.improve.verdict.unknown', missing: 'studio.improve.verdict.missing',
}
/** Why there is no proposal, or why it is not complete. */
export const ENDS: Readonly<Record<Exclude<NonNullable<StudioImproveChange['ended']>, 'all'>, string>> = {
  money: 'studio.improve.end.money', no_way: 'studio.improve.end.noWay', no_model: 'studio.improve.end.noModel', no_cases: 'studio.improve.end.noCases',
}
export const LEFT: Readonly<Record<(typeof LEFT_OUT)[number], string>> = {
  refused_before: 'studio.improve.left.refusedBefore', from_a_case: 'studio.improve.left.fromACase', does_not_fit: 'studio.improve.left.doesNotFit', package: 'studio.improve.left.package', twice: 'studio.improve.left.twice',
}
export const MISSING: Readonly<Record<StudioMissingKind, string>> = { document: 'studio.improve.missing.document', rule: 'studio.improve.missing.rule', system: 'studio.improve.missing.system', tool: 'studio.improve.missing.tool' }

const LIMITS: Readonly<Record<StepLimit, string>> = { max_model_calls: 'studio.improve.limit.modelCalls', max_tool_calls: 'studio.improve.limit.toolCalls', max_answer_tokens: 'studio.improve.limit.answerTokens' }
export const limitWords = (t: TFunction, limit: StepLimit): string => t(LIMITS[limit])
/** The part of a package, as its file calls it. */
export type TitleOf = (kind: 'agent' | 'object' | 'rule' | 'read' | 'action', id: string) => string
/** `read:find-rules` */
export function titleOfTool(titleOf: TitleOf, tool: string): string {
  const [kind, id] = tool.split(':') as ['read' | 'action' | 'rule', string]
  return titleOf(kind, id)
}
const WAYS: Readonly<Record<SearchWay, string>> = { words: 'studio.documents.how.words', meaning: 'studio.documents.how.meaning', both: 'studio.documents.how.both' }
/** What an edit does, as a sentence. `titleOf`: the agent, object, rule or tool as its file calls it. */
export function editWords(t: TFunction, edit: ProposedEdit, titleOf: TitleOf): string {
  const agent = titleOf('agent', edit.agent)
  switch (edit.do) {
    case 'say': return t(edit.insteadOf === undefined ? 'studio.improve.edit.say' : 'studio.improve.edit.instead', { agent, text: edit.text })
    case 'example': return t('studio.improve.edit.example', { agent, asked: edit.asked, answer: edit.answer })
    case 'know': {
      const [kind, id] = edit.what.split(':') as ['object' | 'rule', string]
      return t(kind === 'rule' ? 'studio.improve.edit.knowRule' : 'studio.improve.edit.knowObject', { agent, what: titleOf(kind, id) })
    }
    case 'limit': return t('studio.improve.edit.limit', { agent, limit: limitWords(t, edit.limit), to: formatNumber(edit.to) })
    case 'describe': return t('studio.improve.edit.describe', { tool: titleOfTool(titleOf, edit.tool), text: edit.text })
    case 'search': {
      const tool = titleOfTool(titleOf, edit.tool)
      const by = edit.by && t(WAYS[edit.by])
      if (edit.limit === undefined) return t('studio.improve.edit.searchBy', { tool, by })
      const more = { tool, count: edit.limit, number: formatNumber(edit.limit) }
      return by ? t('studio.improve.edit.searchByAndMore', { ...more, by }) : t('studio.improve.edit.searchMore', more)
    }
  }
}

export function placeWords(t: TFunction, { name, area, isThere, hasPackage }: StudioImprovePlace): string {
  return t(!isThere ? 'studio.improve.place.away' : hasPackage ? 'studio.improve.place.here' : 'studio.improve.place.noPackage', { runtime: name, area })
}

const REASONS: Readonly<Record<string, string>> = {
  runtime_not_connected: 'studio.try.refused.notConnected', runtime_silent: 'studio.try.refused.silent', runtime_too_old: 'studio.judges.refused.runtimeTooOld', order_not_taken: 'studio.judges.refused.notTaken',
  area_unknown: 'studio.try.failure.areaUnknown', area_not_for_tests: 'studio.try.failure.areaNotForTests', too_many_orders: 'studio.try.refused.tooMany',
  not_allowed: 'studio.improve.refused.notAllowed', no_package: 'studio.improve.refused.noPackage', under_way: 'studio.improve.refused.underWay', nothing_proposed: 'studio.improve.refused.nothingProposed',
  refused: 'studio.improve.refused.refused', taken: 'studio.improve.refused.taken', missing: 'studio.improve.refused.missing', changed: 'studio.improve.refused.changed', outdated: 'studio.improve.refused.outdated',
}
export interface ImproveProblem extends StudioProblem {
  /** The service said no, and its sentence says why. */
  isRefusal?: true
}
export function improveProblem(_t: TFunction | null, error: unknown): ImproveProblem {
  const refused = (key: string): ImproveProblem => ({ key, isRefusal: true })
  const key = REASONS[reasonOf(error) ?? '']
  if (key) return refused(key)
  if (lockedOf(error)) return { ...studioProblem(error), isRefusal: true }
  if (codeOf(error) === 'validation_failed') return refused('studio.improve.refused.fields')
  if (statusOf(error) === 404) return refused('studio.improve.refused.gone')
  return studioProblem(error)
}

/** The same for a change that goes into another branch: the name of a new one can be taken, and it is that branch which somebody has changed. */
export function takeProblem(t: TFunction | null, error: unknown): ImproveProblem {
  const reason = reasonOf(error)
  if (reason === 'name_taken' || reason === 'name_meets') return { ...branchProblem(error), isRefusal: true }
  return reason === 'changed' ? { key: 'studio.improve.into.changed', isRefusal: true } : reason === 'outdated' ? { key: 'studio.improve.into.outdated', isRefusal: true } : improveProblem(t, error)
}

/** What became of a change that somebody took over, as sentences. */
export function tookWords(t: TFunction, { by, at, version, branch }: Pick<StudioImproveDecision, 'by' | 'at' | 'version' | 'branch'>): string {
  const said = { name: nameOr(t, by), time: formatDateTime(at), version: formatNumber(version!) }
  if (branch === null) return t('studio.improve.took', said)
  const first = t('studio.improve.tookInto', { ...said, branch: branch.name })
  if (branch.arrivedIn !== null) return `${first} ${t('studio.improve.into.arrived', { version: formatNumber(branch.arrivedIn) })}`
  return `${first} ${t(branch.id === null ? 'studio.improve.into.gone' : 'studio.improve.into.waits')}`
}

/** The judge that the Runtime calls by its title, cut as the Runtime cuts it. */
export const judgeCalled = (judges: Readonly<Record<string, PackageJudge>>, title: string): PackageJudge | undefined => Object.values(judges).find((one) => startOf(one.title, 200) === title)

/** What a judge said, told from 0 to 100, in its own steps: "4.1 of 5". In percent when it has none, or when the project does not have this judge any more. */
export function scoreWords(t: TFunction, judge: PackageJudge | undefined, value: number): string {
  const known = judge ? judgeOf(judge) : null
  if (known?.kind !== 'model' || typeof known.scale === 'string') return formatPercent(value)
  const { least, most } = rangeOfScale(known.scale)
  return t('studio.improve.goodOf', { good: formatNumber(Math.round((least + (value / 100) * (most - least)) * 10) / 10), all: formatNumber(most) })
}
