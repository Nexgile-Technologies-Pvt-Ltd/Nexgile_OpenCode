/** The words of the page that proposes a model (BLD-2): what the work asks for, what must be so, and why something was refused, by the reason and never by its English sentence. */
import type { TFunction } from 'i18next'
import type { Condition, LevelReason, PickedAs, TaskLevel } from '@nexgile/agent-spec/pick-model'
import type { StudioModelChoice, StudioPickedModel } from '@nexgile/platform-client'
import { formatDollars, formatLanguageName, formatList, formatNumber, startSentence } from '../../format'
import { codeOf, reasonOf, statusOf } from '../../shell/errors'
import { lockedOf, studioProblem, type StudioProblem } from '../studio-errors'

type Needs = StudioModelChoice['needs']

export const LEVELS: Readonly<Record<TaskLevel, string>> = { easy: 'studio.pick.level.easy', middle: 'studio.pick.level.middle', hard: 'studio.pick.level.hard' }
/** The same in a sentence. */
export const LEVEL_NAMES: Readonly<Record<TaskLevel, string>> = { easy: 'studio.pick.levelName.easy', middle: 'studio.pick.levelName.middle', hard: 'studio.pick.levelName.hard' }
/** Why the first one is proposed. Tests that ran and were right with none of the models decide nothing, and "no test has run" would not be true. */
export function whyOf({ by, picked }: Pick<StudioModelChoice, 'by' | 'picked'>): string | null {
  const tried = picked.flatMap(({ result }) => (result ? [result] : []))
  if (by === 'level' && tried.length > 0 && tried.every(({ right }) => right === 0)) return 'studio.pick.why.noneRight'
  return by && WHY[by]
}
const WHY: Readonly<Record<NonNullable<StudioModelChoice['by']>, string>> = { tests: 'studio.pick.why.tests', level: 'studio.pick.why.level', order: 'studio.pick.why.order' }
export const AS: Readonly<Record<PickedAs, string>> = { proposal: 'studio.pick.as.proposal', cheaper: 'studio.pick.as.cheaper', stronger: 'studio.pick.as.stronger', other: 'studio.pick.as.other' }

const REASONS: Readonly<Record<LevelReason, string>> = {
  tools: 'studio.pick.reason.tools', many_tools: 'studio.pick.reason.manyTools', changes: 'studio.pick.reason.changes', looks_up: 'studio.pick.reason.looksUp', team: 'studio.pick.reason.team', code: 'studio.pick.reason.code',
  files: 'studio.pick.reason.files', pictures: 'studio.pick.reason.pictures', long: 'studio.pick.reason.long', form: 'studio.pick.reason.form', talks: 'studio.pick.reason.talks', steps: 'studio.pick.reason.steps',
  long_instructions: 'studio.pick.reason.longInstructions', language: 'studio.pick.reason.language', writes_text: 'studio.pick.reason.writesText', sorts: 'studio.pick.reason.sorts',
  no_instructions: 'studio.pick.reason.noInstructions', nothing_special: 'studio.pick.reason.nothing',
}
const isReason = (word: string): word is LevelReason => Object.hasOwn(REASONS, word)

/** "3 tools, looks things up, and must begin within 2 s". A reason that this page does not know yet is left out. */
export function reasonWords(t: TFunction, { level: { reasons }, needs }: Pick<StudioModelChoice, 'level' | 'needs'>): string {
  const known = reasons.filter(({ reason }) => isReason(reason)).map(({ reason, count }) => t(REASONS[reason as LevelReason], {
    count, number: formatNumber(count), seconds: formatNumber(Math.round(count / 100) / 10), language: needs.language ? formatLanguageName(needs.language) : '',
  }))
  return known.length === 0 ? '' : `${startSentence(formatList(known))}.`
}

const CONDITIONS: Readonly<Record<Condition, { must: string; whether: string }>> = {
  writes: { must: 'studio.pick.must.writes', whether: 'studio.pick.whether.writes' }, allowed: { must: 'studio.pick.must.allowed', whether: 'studio.pick.whether.allowed' },
  labels: { must: 'studio.pick.must.labels', whether: 'studio.pick.whether.labels' }, tools: { must: 'studio.pick.must.tools', whether: 'studio.pick.whether.tools' },
  pictures: { must: 'studio.pick.must.pictures', whether: 'studio.pick.whether.pictures' }, reads: { must: 'studio.pick.must.reads', whether: 'studio.pick.whether.reads' },
  answers: { must: 'studio.pick.must.answers', whether: 'studio.pick.whether.answers' }, still_there: { must: 'studio.pick.must.stillThere', whether: 'studio.pick.whether.stillThere' },
}
const isCondition = (word: string): word is Condition => Object.hasOwn(CONDITIONS, word)

/** "Reads 40,000 tokens at once" */
export function mustWords(t: TFunction, condition: string, needs: Needs): string {
  if (!isCondition(condition)) return condition
  const number = condition === 'reads' ? needs.readsTokens : needs.answerTokens
  return t(CONDITIONS[condition].must, { labels: formatList(needs.labels), number: formatNumber(number) })
}
/** "it can call tools": what nobody has said of a model. */
export const unsaidWords = (t: TFunction, unsaid: readonly string[]): string => formatList(unsaid.filter(isCondition).map((one) => t(CONDITIONS[one].whether)))

/** "$4.10", with where the number comes from. */
export function costWords(t: TFunction, { costOf1000, priceFrom }: Pick<StudioPickedModel, 'costOf1000' | 'priceFrom'>): { cost: string; from: string | null } {
  if (!costOf1000) return { cost: t('studio.pick.notKnown'), from: null }
  return { cost: formatDollars(costOf1000.usd), from: t(costOf1000.from === 'tests' ? 'studio.pick.cost.tests' : priceFrom === 'list' ? 'studio.pick.cost.list' : 'studio.pick.cost.price') }
}

const REFUSED: Readonly<Record<string, string>> = {
  runtime_not_connected: 'studio.try.refused.notConnected', runtime_silent: 'studio.try.refused.silent', runtime_too_old: 'studio.pick.refused.tooOld', order_not_taken: 'studio.pick.refused.notTaken',
  area_unknown: 'studio.try.failure.areaUnknown', area_not_for_tests: 'studio.try.failure.areaNotForTests', too_many_orders: 'studio.try.refused.tooMany', other_unit: 'studio.unit.refused.otherUnit',
  newer_version: 'studio.pick.refused.newerVersion', unreadable: 'studio.pick.refused.unreadable', no_model: 'studio.pick.refused.noModel', does_not_fit: 'studio.pick.refused.doesNotFit',
  asking: 'studio.pick.refused.asking', trying: 'studio.pick.refused.trying', no_tests: 'studio.pick.tests.none', too_long: 'studio.pick.refused.tooLong',
}
export interface PickProblem extends StudioProblem {
  /** The service said no, and its sentence says why. */
  isRefusal?: true
}
export function pickProblem(_t: TFunction | null, error: unknown): PickProblem {
  const refused = (key: string): PickProblem => ({ key, isRefusal: true })
  const key = REFUSED[reasonOf(error) ?? '']
  if (key) return refused(key)
  if (lockedOf(error)) return { ...studioProblem(error), isRefusal: true }
  if (codeOf(error) === 'validation_failed') return refused('studio.pick.refused.fields')
  if (statusOf(error) === 404) return refused('studio.pick.refused.gone')
  return studioProblem(error)
}
