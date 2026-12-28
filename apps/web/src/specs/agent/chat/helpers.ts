/**
 * LIV-4: the helpers of an answer as its cards show them, without React: their words for each state, how long each and all of
 * them took, and when their cards become one line.
 *
 * - The helpers come with the answer and, while it is written, one by one with its stream (`withHelper`): each event has the
 *   helper as it is now, so the last one counts.
 * - A copy of a chat (AGT-6) has only that there were helpers and how they ended: such a helper is "Helper 1".
 */
import type { AgentChatHelper, AgentChatHelperWithResult, AgentChatMessage, AgentChatStep } from '@nexgile/platform-client'
import { durationWords, elapsedSeconds } from '../model'
import type { AnswerSteps } from './progress'

type Words = (key: string, values?: Record<string, unknown>) => string

/** A helper of an answer, or of the copy of one. */
export type ShownHelper = Pick<AgentChatHelper, 'id' | 'state' | 'startedAt' | 'endedAt'> & Partial<Pick<AgentChatHelper, 'title' | 'reason' | 'stoppedBy' | 'hasResult'>>

/** What a helper told the agent, as far as this page read it. */
export type HelperResult = { status: 'reading' } | { status: 'failed' } | { status: 'ready'; told: Pick<AgentChatHelperWithResult, 'result' | 'citations'> }

/** What is known here of one helper beside the answer: its result, and the stop that somebody pressed. */
export interface HelperNote {
  result?: HelperResult
  /** The platform was asked to stop it; or could not. */
  stop?: 'asked' | 'failed'
}

/** The key of a helper among those of all answers of a chat. */
export const helperKey = (messageId: string, helperId: string): string => `${messageId}/${helperId}`

/** Its place among the answer's helpers: 1 for `h1`. */
export const helperNumber = (id: string): number => Number(id.slice(1))

/** What it looks into, in the agent's words; in a copy, which one it is. */
export const helperTitle = (helper: Pick<ShownHelper, 'id' | 'title'>, t: Words): string => helper.title ?? t('specs.agent.chat.helpers.numbered', { n: helperNumber(helper.id) })

export const isHelperOver = (helper: Pick<ShownHelper, 'state'>): boolean => helper.state !== 'waiting' && helper.state !== 'running'
/** Every helper has ended: the cards are one line now. */
export const helpersOver = (helpers: readonly Pick<ShownHelper, 'state'>[]): boolean => helpers.every(isHelperOver)

/** The answer with the helper as it is now. */
export function withHelper(message: AgentChatMessage, helper: AgentChatHelper): AgentChatMessage {
  const others = (message.helpers ?? []).filter((h) => h.id !== helper.id)
  return { ...message, helpers: [...others, helper].sort((a, b) => helperNumber(a.id) - helperNumber(b.id)) }
}

// ── the words ──────────────────────────────────────────────────────────────

const seconds = (from: string, to: string | null, now: number): number => elapsedSeconds({ createdAt: from, startedAt: null, finishedAt: to }, now)

/** How long it works, or worked; null when it never began. */
export const helperTime = (helper: Pick<ShownHelper, 'startedAt' | 'endedAt'>, now: number, t: Words): string | null => (helper.startedAt === null ? null : durationWords(seconds(helper.startedAt, helper.endedAt, now), t))

/** "running, 45 s", "done, 2 min 10 s", "waits". */
export function helperStateWords(helper: ShownHelper, now: number, t: Words): string {
  const state = t(`specs.agent.chat.helpers.state.${helper.state}`)
  const time = helperTime(helper, now, t)
  return time === null ? state : t('specs.agent.chat.helpers.stateAndTime', { state, time })
}

/** The steps that the helper took. */
export const stepsOfHelper = (steps: AnswerSteps, id: string): AgentChatStep[] => steps.items.filter((s) => s.helper === id)

/**
 * The line under its title: the step it is at, why it waits, and of one that did not simply finish, why. Null for one that is
 * done, and in a copy, which does not say why.
 */
export function helperLine(helper: ShownHelper, steps: AnswerSteps, t: Words): string | null {
  if (helper.state === 'waiting') return t('specs.agent.chat.helpers.line.waiting')
  if (helper.state === 'running') {
    const own = stepsOfHelper(steps, helper.id)
    return (own.findLast((s) => s.state === 'running') ?? own.at(-1))?.name ?? t('specs.agent.chat.helpers.line.begins')
  }
  const { reason, state } = helper
  if (!reason) return null
  if (state === 'done') return reason === 'cost' || reason === 'time' ? t(`specs.agent.chat.helpers.line.done_${reason}`) : null
  if (reason === 'person') return helper.stoppedBy?.name ? t('specs.agent.chat.helpers.line.stoppedBy', { name: helper.stoppedBy.name }) : t('specs.agent.chat.helpers.line.person')
  return t(`specs.agent.chat.helpers.line.${reason}`)
}

/** The one line of helpers that have all ended: "3 helpers", "3 helpers, 1 failed, 1 stopped". */
export function helpersLine(helpers: readonly Pick<ShownHelper, 'state'>[], t: Words): string {
  const of = (state: ShownHelper['state']) => helpers.filter((h) => h.state === state).length
  const parts = [t('specs.agent.chat.helpers.count', { count: helpers.length })]
  if (of('failed') > 0) parts.push(t('specs.agent.chat.helpers.failed', { count: of('failed') }))
  if (of('stopped') > 0) parts.push(t('specs.agent.chat.helpers.stopped', { count: of('stopped') }))
  return parts.join(', ')
}

/** From when the first of them began until the last one ended; null when none ever began. */
export function helpersTime(helpers: readonly Pick<ShownHelper, 'startedAt' | 'endedAt'>[], now: number, t: Words): string | null {
  const begun = helpers.flatMap((h) => (h.startedAt === null ? [] : [h.startedAt]))
  if (begun.length === 0) return null
  const ended = helpers.flatMap((h) => (h.endedAt === null ? [] : [h.endedAt]))
  const first = begun.reduce((a, b) => (Date.parse(b) < Date.parse(a) ? b : a))
  const last = ended.length < helpers.length ? null : ended.reduce((a, b) => (Date.parse(b) > Date.parse(a) ? b : a))
  return durationWords(seconds(first, last, now), t)
}
