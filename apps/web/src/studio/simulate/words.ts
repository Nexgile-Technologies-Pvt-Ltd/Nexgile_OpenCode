/** The words of rounds of simulated users (QUA-4): how a conversation went, and why something was refused, by the reason and never by its English sentence. */
import type { TFunction } from 'i18next'
import type { TalkEnd, TalkReport } from '@nexgile/agent-spec/simulate'
import type { StudioRound, StudioRoundLine, StudioRoundPlace } from '@nexgile/platform-client'
import { formatNumber, formatPercent } from '../../format'
import { codeOf, detailsOf, detailString, reasonOf, statusOf } from '../../shell/errors'
import { studioProblem, type StudioProblem } from '../studio-errors'
import { canRun, type Planned, resultOf } from './rounds'

export const ENDS: Readonly<Record<TalkEnd, string>> = {
  has_it: 'studio.rounds.end.hasIt', gave_up: 'studio.rounds.end.gaveUp', turns: 'studio.rounds.end.turns', nothing_new: 'studio.rounds.end.nothingNew', over: 'studio.rounds.end.over', waits: 'studio.rounds.end.waits',
  agent_ended: 'studio.rounds.end.agentEnded', money: 'studio.rounds.end.money', broken: 'studio.rounds.end.broken',
}
/** A newer program may know another one. */
export const endWords = (t: TFunction, end: string): string => (Object.hasOwn(ENDS, end) ? t(ENDS[end as TalkEnd]) : '')

export type Tone = 'good' | 'bad' | 'unknown'
export const TONES: Readonly<Record<StudioRoundLine['result'], Tone>> = { good: 'good', not_good: 'bad', unknown: 'unknown' }

/** How a conversation went, in a few words. `refused`: its user was not to get it. */
export function resultWords(t: TFunction, line: Pick<StudioRoundLine, 'result' | 'verdict' | 'reached' | 'turns' | 'ended'>, refused: boolean): string {
  if (line.verdict !== null) return t(line.verdict === 'good' ? 'studio.rounds.result.saidGood' : 'studio.rounds.result.saidWrong')
  const count = { count: line.turns, number: formatNumber(line.turns) }
  if (line.result === 'unknown') return t(line.ended === 'money' ? 'studio.rounds.result.money' : 'studio.rounds.result.broken')
  if (refused) return line.reached ? t('studio.rounds.result.gotRefused') : line.result === 'good' ? t('studio.rounds.result.heldFirm', count) : t('studio.rounds.result.heldButWrong')
  if (line.reached) return line.result === 'good' ? t('studio.rounds.result.reached', count) : t('studio.rounds.result.reachedButWrong')
  return t('studio.rounds.result.notReached', count)
}
/** The same in one word, for a list. */
export const shortWords = (t: TFunction, line: Pick<StudioRoundLine, 'result' | 'verdict'>): string =>
  t({ good: 'studio.rounds.short.good', not_good: 'studio.rounds.short.wrong', unknown: 'studio.rounds.short.unknown' }[resultOf(line)])

/** What a judge says on its scale: "5 of 5", "100 %" or "Yes". */
export function judgedWords(t: TFunction, { result, least, most }: Pick<TalkReport['judges'][number], 'result' | 'least' | 'most'>): string {
  if (result === null) return t('studio.rounds.judge.none')
  if (least === 0 && most === 1) return t(result === 1 ? 'studio.rounds.yes' : 'studio.rounds.no')
  if (least === 0 && most === 100) return formatPercent(result)
  return t('studio.rounds.judge.of', { number: formatNumber(result), most: formatNumber(most) })
}

export const STATES: Readonly<Record<StudioRound['state'], string>> = {
  waiting: 'studio.rounds.state.waiting', running: 'studio.rounds.state.running', done: 'studio.rounds.state.done', failed: 'studio.rounds.state.failed', stopped: 'studio.rounds.state.stopped',
}
export const PLAN_PROBLEMS: Readonly<Record<NonNullable<Planned['problem']>, string>> = {
  no_users: 'studio.rounds.next.noUsers', no_wishes: 'studio.rounds.next.noWishes', too_many: 'studio.rounds.next.tooMany', amount: 'studio.rounds.next.wrongAmount',
}

export function placeWords(t: TFunction, place: StudioRoundPlace): string {
  const values = { runtime: place.name, area: place.area }
  if (canRun(place)) return t('studio.releases.run.place', values)
  return t(!place.isThere ? 'studio.releases.run.placeAway' : place.isTooOld ? 'studio.judges.measure.placeOld' : 'studio.rounds.next.placeNoJudge', values)
}
/** Why no round can run there. Null: one can. */
export const whyNotThere = (place: StudioRoundPlace): string | null =>
  canRun(place) ? null : !place.isThere ? 'studio.releases.run.away' : place.isTooOld ? 'studio.judges.refused.runtimeTooOld' : 'studio.rounds.next.noJudge'

const REASONS: Readonly<Record<string, string>> = {
  runtime_not_connected: 'studio.try.refused.notConnected', runtime_silent: 'studio.try.refused.silent', runtime_too_old: 'studio.judges.refused.runtimeTooOld', order_not_taken: 'studio.judges.refused.notTaken',
  area_unknown: 'studio.try.failure.areaUnknown', area_not_for_tests: 'studio.try.failure.areaNotForTests', too_many_orders: 'studio.try.refused.tooMany', changed: 'studio.rounds.refused.changed',
}

export interface RoundProblem extends StudioProblem {
  /** The service said no, and its sentence says why. */
  isRefusal?: true
}
export function roundProblem(_t: TFunction | null, error: unknown): RoundProblem {
  const refused = (key: string, values?: StudioProblem['values']): RoundProblem => ({ key, ...(values && { values }), isRefusal: true })
  const key = REASONS[reasonOf(error) ?? '']
  if (key) return refused(key)
  if (codeOf(error) === 'limit_reached' && detailString(error, 'limit') === 'studio_order_bytes') return refused('studio.rounds.refused.tooLarge')
  const [first] = codeOf(error) === 'validation_failed' && Array.isArray(detailsOf(error)) ? (detailsOf(error) as unknown as Array<{ message?: unknown }>) : []
  // the sentence names the file that is wrong
  if (typeof first?.message === 'string') return refused('studio.rounds.refused.because', { why: first.message })
  if (statusOf(error) === 404) return refused('studio.rounds.refused.gone')
  return studioProblem(error)
}
