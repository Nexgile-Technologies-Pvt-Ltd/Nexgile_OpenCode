/** The words of a try, without React (STU-10). */
import type { TFunction } from 'i18next'
import type { TryAsk, TryStep, TryTool, TryValue } from '@nexgile/agent-spec/studio-link'
import { STUDIO_TRY_LIMITS, type StudioTry, type StudioTryLook, type StudioTryState } from '@nexgile/platform-client'
import { activeLanguage, formatBytes, formatDateTime, formatNumber, numberFormat } from '../../format'
import { codeOf, detailsOf, detailString, reasonOf, statusOf } from '../../shell/errors'
import { studioProblem, type StudioProblem } from '../studio-errors'
import { timeWords } from '../release/words'
import { decisionWords, valueWords, type Field, type Fields } from '../tests/values'
import { problemWords } from '../given/words'
import type { Wrong } from './input'
import type { NotReady } from './start'
import type { StepName } from './steps'
import { shortText } from '../../short-text'

export const TRY_STATES: Readonly<Record<StudioTryState, string>> = {
  waiting: 'studio.try.state.waiting', running: 'studio.try.state.running', done: 'studio.try.state.done', failed: 'studio.try.state.failed', overdue: 'studio.try.state.overdue',
  canceled: 'studio.try.state.canceled', stopped: 'studio.try.state.stopped', not_run: 'studio.try.state.notRun',
}
export const STEP_STATES: Readonly<Record<TryStep['state'], string>> = {
  running: 'studio.try.step.running', waiting: 'studio.try.step.waiting', done: 'studio.try.step.done', failed: 'studio.try.step.failed', skipped: 'studio.try.step.skipped',
  canceled: 'studio.try.step.canceled', taken_over: 'studio.try.step.takenOver', pinned: 'studio.try.step.pinned',
}
export const TOOL_STATES: Readonly<Record<TryTool['state'], string>> = {
  asked: 'studio.try.tool.asked', done: 'studio.try.tool.done', refused: 'studio.try.tool.refused', failed: 'studio.try.tool.failed', unknown: 'studio.try.tool.unknown',
}
export const ASK_STATES: Readonly<Record<TryAsk['state'], string>> = {
  open: 'studio.try.ask.state.open', given: 'studio.try.ask.state.given', refused: 'studio.try.ask.state.refused', answered: 'studio.try.ask.state.answered', over: 'studio.try.ask.state.over', withdrawn: 'studio.try.ask.state.withdrawn',
}
/** Why an agent could not keep something. A Runtime that is newer than Studio may say something else. */
const MEMORY_WHY: Readonly<Record<string, string>> = {
  not_there: 'studio.try.step.memory.why.not_there', full: 'studio.try.step.memory.why.full', hidden: 'studio.try.step.memory.why.hidden', marked: 'studio.try.step.memory.why.marked',
  of_a_person: 'studio.try.step.memory.why.of_a_person', changed: 'studio.try.step.memory.why.changed', objected: 'studio.try.step.memory.why.objected',
}
export const memoryWhy = (t: TFunction, code: string): string => (Object.hasOwn(MEMORY_WHY, code) ? t(MEMORY_WHY[code]!) : t('studio.try.step.memory.why.other', { code }))
/** Why a fact that a model has found in the case would not wait for a person, or why it was not asked for any. */
const PROPOSED_WHY: Readonly<Record<string, string>> = {
  ...MEMORY_WHY,
  no_sentence: 'studio.try.step.proposed.why.no_sentence', other_number: 'studio.try.step.proposed.why.other_number', other_kind: 'studio.try.step.proposed.why.other_kind', no_text: 'studio.try.step.proposed.why.no_text',
  over: 'studio.try.step.proposed.why.over', harmful: 'studio.try.step.proposed.why.harmful', no_subject: 'studio.try.step.proposed.why.no_subject', answer_cut: 'studio.try.step.proposed.why.answer_cut', answer_invalid: 'studio.try.step.proposed.why.answer_invalid',
}
export const proposedWhy = (t: TFunction, code: string): string => (Object.hasOwn(PROPOSED_WHY, code) ? t(PROPOSED_WHY[code]!) : t('studio.try.step.memory.why.other', { code }))
/** What stands in the way of a Runtime, and what to do about it. */
export const NOT_READY: Readonly<Record<NotReady, string>> = {
  waiting: 'studio.try.where.notReady.waiting', silent: 'studio.try.where.notReady.silent', taken_back: 'studio.try.where.notReady.takenBack',
  takes_no_tries: 'studio.try.where.notReady.takesNoTries', no_test_area: 'studio.try.where.notReady.noTestArea', ours_is_away: 'studio.try.where.notReady.oursIsAway',
  other_unit: 'studio.try.where.notReady.otherUnit',
}

/** "Look up the invoice (2.1)": the second round, and there the first item. */
export function stepTitle(t: TFunction, { title, places, again }: StepName): string {
  const at = places.length === 0 ? title : t('studio.try.step.place', { title, place: places.join('.') })
  return again === 0 ? at : t('studio.try.step.again', { title: at, time: again + 1 })
}

const HOUR = 3_600_000
/** "2.5 s", "12 min", and "3.4 h" for a try that waited for a person. */
export const tookWords = (t: TFunction, ms: number): string => (ms < 2 * HOUR ? timeWords(t, ms) : t('studio.try.step.hours', { number: formatNumber(Math.round(ms / (HOUR / 10)) / 10) }))

/** What often takes a part of a second, such as a program or a request to a system: in seconds that would be none. */
export const ranWords = (t: TFunction, ms: number): string => (ms < 1000 ? numberFormat(activeLanguage(), { style: 'unit', unit: 'millisecond' }).format(Math.round(ms)) : tookWords(t, ms))

/** Why nothing came of a try. `message` is the sentence of the Runtime, which knows what does not fit. */
const FAILURES: Readonly<Record<string, string>> = {
  not_allowed: 'studio.try.failure.notAllowed', area_unknown: 'studio.try.failure.areaUnknown', area_not_for_tests: 'studio.try.failure.areaNotForTests',
  not_understood: 'studio.try.failure.tooOld', not_supported: 'studio.try.failure.tooOld', package_refused: 'studio.try.failure.package', input_refused: 'studio.try.failure.input',
  stopped: 'studio.try.failure.stopped', not_taken: 'studio.try.failure.notTaken', lost: 'studio.try.failure.lost', key_taken_back: 'studio.try.failure.keyTakenBack',
}
export const failureWords = (t: TFunction, { reason }: NonNullable<StudioTryLook['failure']>): string => t(Object.hasOwn(FAILURES, reason) ? FAILURES[reason]! : 'studio.try.failure.other')

/** Why the service refused something about a try. */
const REASONS: Readonly<Record<string, string>> = {
  runtime_not_connected: 'studio.try.refused.notConnected', runtime_silent: 'studio.try.refused.silent', runtime_too_old: 'studio.try.failure.tooOld', order_not_taken: 'studio.try.failure.notAllowed',
  area_unknown: 'studio.try.failure.areaUnknown', area_not_for_tests: 'studio.try.failure.areaNotForTests', too_many_orders: 'studio.try.refused.tooMany', model_unknown: 'studio.try.refused.modelUnknown',
  try_not_over: 'studio.try.refused.notOver', no_query: 'studio.try.right.refused.noQuery', nothing_to_go_on_from: 'studio.try.refused.nothingBefore', other_place: 'studio.try.refused.otherPlace', other_start: 'studio.try.refused.otherStart',
  try_not_running: 'studio.try.refused.notRunning', try_over: 'studio.try.refused.over', files_not_taken: 'studio.files.wrong.notTaken', file_gone: 'studio.files.wrong.goneHere',
  chat_not_taken: 'studio.try.refused.noChat', chat_went_on: 'studio.try.refused.chatWentOn', chat_busy: 'studio.try.refused.chatBusy', other_models: 'studio.try.refused.otherModels',
  pin_gone: 'studio.try.pins.refused.gone', pin_twice: 'studio.try.pins.refused.twice', pin_elsewhere: 'studio.try.pins.refused.elsewhere', pin_too_large: 'studio.try.pins.refused.tooLarge', nothing_to_pin: 'studio.try.pins.refused.nothing', not_pinnable: 'studio.try.pins.refused.notPinnable',
}
const LIMITS: Readonly<Record<string, string>> = {
  studio_order_bytes: 'studio.try.refused.tooLarge', studio_try_answers: 'studio.try.refused.mostAnswers', studio_try_answer_bytes: 'studio.try.refused.answerTooLarge',
  studio_try_pins: 'studio.try.pins.refused.most', studio_try_pins_bytes: 'studio.try.pins.refused.mostBytes', studio_try_pin_bytes: 'studio.try.pins.refused.tooLarge',
  studio_chat_messages: 'studio.try.refused.mostMessages', studio_test_runtime_open: 'studio.try.refused.oursOpen', studio_test_runtime_day: 'studio.try.refused.oursDay',
}

export function tryProblem(t: TFunction, error: unknown): StudioProblem | { text: string } {
  const key = REASONS[reasonOf(error) ?? ''] ?? (codeOf(error) === 'limit_reached' ? LIMITS[detailString(error, 'limit') ?? ''] : undefined)
  if (key) return { text: t(key, { max: String(detailsOf(error).max ?? '') }) }
  if (codeOf(error) === 'payload_too_large' || statusOf(error) === 413) return { text: t('studio.try.refused.tooLarge') }
  return studioProblem(error)
}

const WRONG: Readonly<Record<Extract<Wrong, { why: string }>['why'], string>> = {
  missing: 'studio.try.input.missing', kind: 'studio.try.input.kind', not_json: 'studio.try.input.notJson', no_group: 'studio.try.input.noGroup',
}
/** `type` is that of the field, for an example of what fits. */
export function wrongWords(t: TFunction, wrong: Wrong, type?: string): string {
  if ('text' in wrong) return wrong.text
  if ('file' in wrong) return problemWords(t, wrong.file)
  if (wrong.why === 'kind' && (type === 'integer' || type === 'decimal')) return t(type === 'integer' ? 'studio.tests.wrong.integer' : 'studio.tests.wrong.decimal')
  return t(WRONG[wrong.why])
}

const LONGEST_LINE = 160
const shorten = (text: string): string => shortText(text, LONGEST_LINE)
const isGroup = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value)

/** One for each item, and nothing in any of them: what a step for each of the papers leaves, when it only puts them away. */
const isHollow = (value: unknown): boolean => Array.isArray(value) ? value.length > 0 && value.every(isHollow) : isGroup(value) && Object.keys(value).length === 0

/** A value in one line: "Status: paid, Total: 1,500.00". Empty for a group without a field, such as what a wait gives. */
export function lineOf(t: TFunction, value: TryValue, fields: readonly Field[]): string {
  if ('cut' in value) return t('studio.try.value.large', { size: formatBytes(value.bytes) })
  if (isHollow(value.value)) return ''
  if (!isGroup(value.value)) return shorten(valueWords(t, value.value, undefined))
  return shorten(decisionWords(t, value.value, fields))
}

/** The day after which nothing of a try is there any more. */
export const goneOn = ({ startedAt }: Pick<StudioTry, 'startedAt'>): string => formatDateTime(Date.parse(startedAt) + STUDIO_TRY_LIMITS.days * 86_400_000)

/** "3 calls, 1,204 tokens read, 310 written" */
export function modelWords(t: TFunction, models: TryStep['models']): string {
  const [read, written] = [models.reduce((sum, one) => sum + one.inputTokens, 0), models.reduce((sum, one) => sum + one.outputTokens, 0)]
  return t('studio.try.step.models', { count: models.length, read: formatNumber(read), written: formatNumber(written) })
}
