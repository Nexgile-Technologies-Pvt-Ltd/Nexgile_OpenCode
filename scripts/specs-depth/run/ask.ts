/**
 * One question to the agent, as **Ask the agent** sends it, until its answer is over (MSR-2): what became of it, what it
 * cost, and what the agent did for it. Every question of a run is kept in `part.requests`, also one that ended with nothing.
 */
import type { AgentChatMessage, AgentChatErrorCode, SendAgentChatMessageBody } from '@nexgile/platform-client'
import { answerProblemKey, isEmptyAnswer } from '../../../apps/web/src/specs/agent/chat/model.ts'
import { canGoOn, goOnRequest } from '../../../apps/web/src/specs/agent/chat/progress.ts'
import { answerCard, cardKey, type CardAnswer } from './answers.ts'
import { untilLookedAt } from './looks.ts'
import type { RunRequest } from './state.ts'
import { all } from '../all-pages.ts'
import { Failed, goOn, maybeOfProvider, modelProblem, RUN_BUDGET, Stopped, wordsOf, type World } from './world.ts'

const POLL_MS = 3_000
/** An answer ends after 15 minutes at the latest, and one that writes over several parts (TIM-1) after an hour. One that is still not over then never ends. */
const ANSWER_MINUTES = 25
const WORK_MINUTES = 80
/** The same card for the third time: answering it changes nothing. */
const SAME_CARD_MAX = 2

/** A limit ended it, and not a mistake. */
const LIMITS: ReadonlySet<AgentChatErrorCode> = new Set(['cost_limit', 'timeout', 'limit_reached', 'running_limit', 'runner_time_limit', 'plan_limit', 'context_full'])

export function endedAs(answer: AgentChatMessage): RunRequest['ended'] {
  if (answer.status === 'canceled') return 'stopped'
  if (answer.status !== 'done') return answer.errorCode && LIMITS.has(answer.errorCode) ? 'stopped' : 'failed'
  if (answer.proposals.length > 0 || (answer.changes?.length ?? 0) > 0 || answer.keptFiles) return 'written'
  return answer.nothingWritten || isEmptyAnswer(answer) ? 'nothing' : 'answered'
}

/** Why an answer over several parts ended before all was written that it had planned: `time`, `cost`, `stuck`; null when nothing is left. */
const endedEarly = (answer: AgentChatMessage): string | null => {
  const why = answer.work?.endedWhy
  return why === undefined || why === 'done' || why === 'stopped' ? null : why
}

/** What **Go on** sends under an answer that broke off, or that ended before all was written; null when there is nothing to go on with. */
export const goOnBody = (answer: AgentChatMessage): SendAgentChatMessageBody | null =>
  endedEarly(answer) !== null || canGoOn([answer], answer.id) ? { text: goOnRequest(answer.todo, (key, values) => wordsOf(key, values as Record<string, string | number>)), task: 'go_on' } : null

const secondsOf = (m: Pick<AgentChatMessage, 'createdAt' | 'finishedAt'>, now: number): number => Math.max(0, Math.round(((m.finishedAt ? Date.parse(m.finishedAt) : now) - Date.parse(m.createdAt)) / 1_000))

const chatOf = (w: World, chatId: string) => w.api.call('specs.agentChats.get', { params: { orgId: w.orgId, chatId } })
export const newChat = async (w: World, projectId: string): Promise<string> => (await w.api.call('specs.agentChats.create', { params: { orgId: w.orgId, projectId }, body: {} })).chat.id

/** Waits until the newest answer of the chat is over, and keeps it. When the money is gone or a person stops, the answer is ended first. */
export async function untilOver(w: World, chatId: string, messageId: string, what: string): Promise<AgentChatMessage> {
  const started = w.now()
  let stop: unknown = null
  for (;;) {
    const answer = (await chatOf(w, chatId)).messages.find((m) => m.id === messageId)
    if (!answer) throw new Failed('The conversation is gone')
    if (answer.status !== 'streaming' && answer.status !== 'queued') {
      await keep(w, chatId, answer, what)
      if (stop) throw stop
      return untilLookedAt(w, chatId, answer)
    }
    try {
      if (!stop) {
        goOn(w)
        const most = answer.work ? WORK_MINUTES : ANSWER_MINUTES
        if (w.now() - started > most * 60_000) throw new Failed(`The answer did not end within ${most} minutes`)
      }
    } catch (error) {
      stop = error
      await w.api.call('specs.agentChats.cancel', { params: { orgId: w.orgId, chatId } })
    }
    await w.sleep(POLL_MS)
  }
}

async function keep(w: World, chatId: string, answer: AgentChatMessage, what: string): Promise<void> {
  if (w.part.requests.some((r) => r.id === answer.id)) return
  const ended = endedAs(answer)
  const isBad = ended === 'stopped' || ended === 'failed'
  const key = answerProblemKey(answer)
  // the reason of the provider stands on the AI settings, and is told a moment after the answer ended
  const model = isBad && (maybeOfProvider(answer.errorCode) || answer.errorCode === null) ? await modelProblem(w, Date.parse(answer.createdAt)) : null
  const why = [key ? wordsOf(key) : ended === 'nothing' ? wordsOf('specs.agent.chat.noAnswer') : null, model?.what, !isBad && endedEarly(answer) ? `It ended before all was written: ${endedEarly(answer)}` : null].filter(Boolean).join(' ') || null
  const steps = answer.stepCount
    ? await all((cursor) => w.api.call('specs.agentChats.steps', { params: { orgId: w.orgId, chatId, messageId: answer.id }, query: cursor ? { cursor } : {} } as never) as Promise<{ items: Array<{ name: string; kind: string; state: string }>; nextCursor: string | null }>)
    : []
  const request: RunRequest = {
    id: answer.id,
    what,
    ended: model?.code === RUN_BUDGET ? 'stopped' : ended,
    why,
    code: isBad ? (model?.code ?? answer.errorCode ?? 'canceled') : endedEarly(answer),
    seconds: secondsOf(answer, w.now()),
    usd: answer.costUsd ?? 0,
    steps: steps.map(({ name, kind, state }) => ({ name, kind, state })),
  }
  w.part.requests.push(request)
  w.save()
  w.say(`${what.split('\n')[0]!.slice(0, 90)}: ${request.ended}${why ? ` (${why})` : ''}, ${(request.seconds / 60).toFixed(1)} min, $${request.usd.toFixed(2)}`)
}

export async function ask(w: World, chatId: string, body: SendAgentChatMessageBody, what: string): Promise<AgentChatMessage> {
  goOn(w)
  const sent = await w.api.call('specs.agentChats.send', { params: { orgId: w.orgId, chatId }, body })
  return untilOver(w, chatId, sent.messageId, what)
}

/** Answers the card at the end of an answer. What it took from a picture or from notes (DPH-8) stays as it is. */
export async function answerQuestions(w: World, chatId: string, answer: AgentChatMessage, card: CardAnswer = answerCard(answer.questions ?? [])): Promise<AgentChatMessage> {
  const lines = answer.taken?.flatMap((l) => l.lines) ?? []
  const key = answer.questions ? cardKey(answer.questions) : `taken: ${lines.map((l) => l.name || l.says).join(' | ')}`.slice(0, 500)
  const times = (w.part.cards[key] ?? 0) + 1
  if (times > SAME_CARD_MAX) throw new Failed(`The agent asked the same for the third time: "${answer.questions?.[0]?.text ?? key}"`)
  w.part.cards[key] = times
  card.said.forEach((s, i) => {
    if (!s.isWork) w.part.questions.push({ id: `${answer.id}:${i + 1}`, page: null, text: `${s.question} (told: ${s.answer})` })
  })
  w.save()
  for (const s of card.said) w.say(`? ${s.question} -> ${s.answer}`)
  return ask(w, chatId, { answers: { messageId: answer.id, skipped: false, answers: card.answers, ...(lines.length > 0 ? { taken: { struck: [], added: [] } } : {}) } } as SendAgentChatMessageBody, [...(lines.length > 0 ? [`${lines.length} lines were taken, all are right`] : []), `Answers: ${card.said.map((s) => s.answer).join('; ')}`].join('. '))
}

/** The newest answer of a chat that somebody left in the middle, once it is over; null for a chat without one. */
export async function lastAnswer(w: World, chatId: string, what: string): Promise<AgentChatMessage | null> {
  const last = (await chatOf(w, chatId)).messages.findLast((m) => m.role === 'agent' && !m.summary)
  if (!last) return null
  if (last.status === 'streaming') return untilOver(w, chatId, last.id, what)
  await keep(w, chatId, last, what)
  return untilLookedAt(w, chatId, last)
}

/** An answer that a limit or a mistake ended is asked again so many times before the part gives up. */
export const TRIES = 3

/** Whether the same can be asked again after this end, or the sentence that ends the part. */
export function orGiveUp(w: World, answer: AgentChatMessage, tries: number): void {
  const ended = endedAs(answer)
  if (ended !== 'failed' && ended !== 'stopped') return
  goOn(w)
  if (tries < TRIES) return
  const why = w.part.requests.find((r) => r.id === answer.id)?.why ?? wordsOf('specs.agent.errors.turnFailed')
  throw ended === 'stopped' ? new Stopped(why) : new Failed(why)
}
