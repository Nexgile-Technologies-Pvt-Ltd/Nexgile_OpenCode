/**
 * AUT-8 (#2355): a workstream that lives in a channel of a chat program. The platform knows the channel and who may speak there; the workspace
 * knows the workstream. docs/cloud/workstreams-in-chat.md says how it works. Here is what both sides share:
 *
 * - `WorkstreamCall`: what the platform's `cowork-doors` service asks of a workstream (`threads:outsideWorkstream`): which there are, where it lives now,
 *   words of a person for its coordinator or one of its threads, a press on a card, a pause. The platform has checked that
 *   the person may do so in the app. Each call has a `key`, so that whoever did not hear the answer asks once more, and nothing happens twice;
 * - `WorkstreamNews`: what the workspace tells of a workstream that lives somewhere (the event `workstream.news`): how it stands, what a thread of it
 *   came to, what the coordinator answered to words from a channel, and the cards on which it waits. A workstream that lives nowhere tells nothing.
 *
 * What somebody wrote in the app stays there: only answers to words from a channel go back to it, and each to the conversation it came from.
 *
 * Pure and browser-safe.
 */
import { z } from 'zod'
import { redactSecretsInText } from '../utils/redaction.ts'
import { type CardDecision, CARD_THREADS_MAX, planThreadsNow, suggestionsStatus } from './cards.ts'
import { asksTheMap, countedValues, type GoalFile } from './goals.ts'
import { OUTSIDE_DOOR_PATTERN, outsideText, OUTSIDE_MESSAGE_MAX, threadNow, type OutsideThreadChange } from './outside.ts'
import type { OutsideAsk } from './outside-asks.ts'
import type { ProjectChatEntry, ThreadRecord } from './types.ts'

/** Channels in which one workstream lives. */
export const WORKSTREAM_HOMES_MAX = 10
/** Characters of an answer of the coordinator, and of a report of its round, that go into a chat. */
export const WORKSTREAM_SAID_MAX = 5_000
export const WORKSTREAM_REPORT_MAX = 1_500
/** Of what a thread reports. A chat shows less of it, and the thread itself has all. */
const THREAD_REPORT_MAX = 3_000
/** Values of a goal that go with it: a number a day for a quarter. */
const VALUES_MAX = 100

const id = z.string().min(1).max(200)
const person = z.object({ id, name: z.string().max(500) })

/** A channel in which it lives, as the workspace knows it. */
export const workstreamHomeSchema = z.object({
  id,
  /** As people read it: "# build in Slack", or "a private channel of Slack". */
  room: z.string().min(1).max(500),
  /** What was reported there last. */
  report: z.object({ id, at: z.string().max(40), text: z.string().max(10_000) }).optional(),
})
export type WorkstreamHome = z.infer<typeof workstreamHomeSchema>

const files = z.array(z.object({ name: z.string().max(500), mediaType: z.string().max(200), data: z.string().min(1) })).max(20).optional()
const said = { projectId: id, key: id, person, door: z.string().regex(OUTSIDE_DOOR_PATTERN) }

export const workstreamCallSchema = z.discriminatedUnion('do', [
  z.object({ do: z.literal('list') }),
  /** Where it lives from now on: all of its channels, or none. */
  z.object({ do: z.literal('lives'), projectId: id, homes: z.array(workstreamHomeSchema).max(WORKSTREAM_HOMES_MAX) }),
  /** Words for the coordinator. `conversation`: where the answer goes; `room`: as in `WorkstreamHome`; `before`: what stood there before, and asks for nothing. */
  z.object({ do: z.literal('say'), ...said, home: id, conversation: id, room: z.string().min(1).max(500), text: z.string().max(OUTSIDE_MESSAGE_MAX), before: z.string().max(OUTSIDE_MESSAGE_MAX).optional(), files }),
  /** Words for one of its threads. */
  z.object({ do: z.literal('tell'), ...said, threadId: id, room: z.string().min(1).max(500), text: z.string().max(OUTSIDE_MESSAGE_MAX), files }),
  /** What a thread asks to approve now. The answer goes with `threads:answerOutsideAsk`. */
  z.object({ do: z.literal('asks'), projectId: id, threadId: id }),
  /** A press on a card: start all of it, choose one of its options, or put it away. */
  z.object({ do: z.literal('card'), ...said, cardId: id, press: z.enum(['start', 'dismiss', 'choose']), option: z.number().int().min(0).max(20).optional() }),
  z.object({ do: z.literal('pause'), ...said, on: z.boolean() }),
])
export type WorkstreamCall = z.infer<typeof workstreamCallSchema>

export const WORKSTREAM_REFUSALS = ['invalid_input', 'feature_disabled', 'workstream_gone', 'paused', 'archived', 'message_rules', 'thread_gone', 'takes_no_words', 'over'] as const
export type WorkstreamRefusal = (typeof WORKSTREAM_REFUSALS)[number]

export type WorkstreamAnswer =
  | { ok: true; do: 'list'; workstreams: WorkstreamListed[] }
  | { ok: true; do: 'lives'; now: WorkstreamNow }
  | { ok: true; do: 'say' | 'tell' | 'card' | 'pause'; again?: true }
  | { ok: true; do: 'asks'; asks: OutsideAsk[] }
  | { ok: false; code: WorkstreamRefusal; message: string }

export interface WorkstreamListed {
  projectId: string
  slug: string
  name: string
  /** What its goal is called. */
  goal?: string
}

/** The request, or what is wrong with it. */
export function readWorkstreamCall(raw: unknown): { call: WorkstreamCall } | { problem: string } {
  const { success, data, error } = workstreamCallSchema.safeParse(raw)
  if (success) return { call: data }
  const [issue] = error.issues
  return { problem: `${issue?.path.join('.') || 'The request'}: ${issue?.message ?? 'cannot be read'}` }
}

// ─── What it tells ──────────────────────────────────────────────────────────

/** How a workstream stands, for its summary. */
export interface WorkstreamNow {
  projectId: string
  slug: string
  name: string
  isPaused: boolean
  isArchived: boolean
  goal: WorkstreamGoalNow | null
  /** What all of it cost since it was made, in USD. */
  spentUsd: number
  /** Its channels, and the last report that the workspace knows of each. */
  homes: Array<{ id: string; report?: string }>
}
export interface WorkstreamGoalNow {
  id: string
  title: string
  state: 'active' | 'paused' | 'over'
  way: 'under' | 'over'
  target: number
  unit: string
  /** Those that count, the oldest first. */
  values: Array<{ at: string; value: number }>
  /** What the coordinator reported of the last round. */
  report?: { at: string; text: string }
}

/** How one of its threads stands. `since`: when it came to that. `worksFor`: the person. */
export type WorkstreamThreadNow = Omit<OutsideThreadChange, 'projectId' | 'projectSlug' | 'plan' | 'incident' | 'measured' | 'outsideId'> & { title: string; startedAt: string; since: string; worksFor?: string }

export const WORKSTREAM_CARDS = ['threads', 'choice', 'app'] as const
export interface WorkstreamCard {
  id: string
  /** `threads`: it suggests threads that wait for a yes; `choice`: a question with options; `app`: it is answered in the app only. */
  what: (typeof WORKSTREAM_CARDS)[number]
  text: string
  options: string[]
  /** The option that it recommends. */
  recommended?: number
  /** What a person did with it. Absent: it waits. */
  done?: 'started' | 'dismissed' | { chose: string }
}
/** Why no answer comes to what somebody wrote. `nothing`: it was read, and there is nothing to say. */
export const WORKSTREAM_SILENT = ['failed', 'stopped', 'budget', 'nothing'] as const
/** What happened to its goal, where a channel hears of it. What a person did there in the app is no news for it. */
export const WORKSTREAM_GOAL_NEWS = ['reached', 'no_change', 'until', 'money', 'not_measured', 'paused'] as const

export type WorkstreamNews =
  | { kind: 'now'; now: WorkstreamNow }
  | { kind: 'thread'; thread: WorkstreamThreadNow }
  | { kind: 'said'; id: string; conversation: string; text: string; isCut?: true }
  | { kind: 'silent'; id: string; conversation: string; why: (typeof WORKSTREAM_SILENT)[number]; until?: string }
  /** `conversation`: it answers what somebody wrote there. Without one it came of the work itself. */
  | { kind: 'card'; card: WorkstreamCard; conversation?: string }
  | { kind: 'goal'; id: string; what: (typeof WORKSTREAM_GOAL_NEWS)[number]; title: string; value?: string; target?: string; why?: string }

const words = (text: string, max: number): string => outsideText(text, max).toWellFormed()

export function goalNow({ goal, values, rounds }: GoalFile): WorkstreamGoalNow {
  // what a number of the company map says is only for people who may ask for it, and a channel has others (#2470)
  const ofMap = new Set(values.flatMap(({ id, meanings }) => (meanings ? [id] : [])))
  const isOpen = (id?: string) => !asksTheMap(goal) && !(id && ofMap.has(id))
  const reported = [...rounds].reverse().find((round) => round.report && isOpen(round.value))
  return {
    id: goal.id,
    title: words(goal.title, 300),
    state: goal.state,
    way: goal.way,
    target: goal.target,
    unit: goal.unit,
    values: countedValues(values.filter(({ id }) => isOpen(id))).slice(-VALUES_MAX).map(({ at, value }) => ({ at, value })),
    ...(reported?.report ? { report: { at: reported.at, text: words(reported.report, WORKSTREAM_REPORT_MAX) } } : {}),
  }
}

/** Since when it stands as it does: its report, its question or its stop. */
function sinceOf(thread: ThreadRecord, state: WorkstreamThreadNow['state']): string {
  if (state === 'stopped' && thread.stopped) return thread.stopped.at
  if (state === 'needs_you' && thread.asks?.[0]) return thread.asks[0].at
  return thread.lastReport?.at ?? thread.lastActivityAt ?? thread.createdAt
}

/** Null: a channel hears nothing of it. One that came from outside has a conversation of its own, and of several attempts only the one that somebody kept counts. */
export function workstreamThreadNow(project: { id: string; slug: string }, thread: ThreadRecord, at: Date): WorkstreamThreadNow | null {
  if (thread.outside || thread.workItem || thread.cloudTask || (thread.attempt && !thread.attempt.keptAt)) return null
  const { projectId: _id, projectSlug: _slug, plan: _plan, incident: _incident, measured: _measured, ...now } = threadNow(project, thread, at)
  const worksFor = thread.from?.find((from) => from.startsWith('person:'))?.slice('person:'.length)
  return { ...now, ...(now.report ? { report: words(now.report, THREAD_REPORT_MAX) } : {}), title: words(thread.title, 200), startedAt: thread.createdAt, since: sinceOf(thread, now.state), ...(worksFor ? { worksFor } : {}) }
}
/** Two with the same key say the same, but for the cost. */
export const workstreamThreadKey = ({ state, question, report, stopReason, pr, landed, branch, title }: WorkstreamThreadNow): string => JSON.stringify([state, question, report, stopReason, pr, landed, branch, title])

/** A card of the project chat, as a channel shows it; null: it is no card on which anything waits. */
export function workstreamCard(entry: ProjectChatEntry, decisions: readonly CardDecision[]): WorkstreamCard | null {
  const rows = (threads: ReadonlyArray<{ title: string }>): string[] => threads.slice(0, CARD_THREADS_MAX).map(({ title }) => words(title, 200))
  const is = (action: CardDecision['action']): boolean => decisions.some((one) => one.action === action)
  const card = (what: WorkstreamCard['what'], text: string, options: string[], done?: WorkstreamCard['done']): WorkstreamCard => ({ id: entry.id, what, text: words(text, 1_500), options, ...(done ? { done } : is('dismiss') ? { done: 'dismissed' } : {}) })
  switch (entry.kind) {
    case 'suggested_threads':
      return card('threads', '', rows(entry.threads), suggestionsStatus(entry, decisions).left.length === 0 && !is('dismiss') ? 'started' : undefined)
    case 'plan_card':
      return card('threads', entry.summary, rows(planThreadsNow(entry, decisions)), is('start_plan') ? 'started' : undefined)
    case 'decision_card': {
      const chosen = decisions.find((one) => one.action === 'choose')?.option
      const { recommended } = entry
      return {
        ...card('choice', [entry.question, entry.context].filter(Boolean).join('\n\n'), entry.options.map(({ label }) => words(label, 200)), chosen === undefined ? undefined : { chose: words(entry.options[chosen]?.label ?? '', 200) || String(chosen + 1) }),
        ...(recommended < entry.options.length ? { recommended } : {}),
      }
    }
    case 'attempts_card':
      return card('app', `It suggests ${entry.attempts.length} attempts at one task: ${entry.title}`, [], is('start_attempts') ? 'started' : undefined)
    case 'instructions_card':
      return card('app', `It suggests new instructions for the workstream: ${entry.why}`, [], is('save') ? 'started' : undefined)
    case 'folder_removal_card':
      return card('app', 'It asks whether a folder of the workstream is to be removed.', [], is('remove') ? 'started' : undefined)
    case 'setup_card':
      return card('app', 'It suggests how to set up the workstream.', [], is('update_setup') ? 'started' : undefined)
    default:
      return null
  }
}

/** What the coordinator wrote, as it leaves the workspace. */
export function saidOutside(text: string): { text: string; isCut?: true } {
  const whole = redactSecretsInText(text.trim()).toWellFormed()
  return whole.length <= WORKSTREAM_SAID_MAX ? { text: whole } : { text: words(whole, WORKSTREAM_SAID_MAX), isCut: true }
}

const bytes = (value: unknown): number => new TextEncoder().encode(JSON.stringify(value)).length
/** The news within `max` bytes of JSON: its longest words are cut first. */
export function newsWithin(news: WorkstreamNews, max: number): WorkstreamNews {
  let out = news
  for (const share of [1, 0.7, 0.5, 0.35, 0.2, 0.1]) {
    const cut = (text: string): string => words(text, Math.max(40, Math.floor(text.length * share)))
    if (share < 1) {
      out = news.kind === 'said' ? { ...news, text: cut(news.text), isCut: true }
        : news.kind === 'card' ? { ...news, card: { ...news.card, text: cut(news.card.text), options: news.card.options.map(cut) } }
        : news.kind === 'now' && news.now.goal ? { ...news, now: { ...news.now, goal: { ...news.now.goal, values: news.now.goal.values.slice(-Math.floor(VALUES_MAX * share)), ...(news.now.goal.report ? { report: { ...news.now.goal.report, text: cut(news.now.goal.report.text) } } : {}) } } }
        : news.kind === 'thread' ? { ...news, thread: { ...news.thread, ...(news.thread.report ? { report: cut(news.thread.report) } : {}), ...(news.thread.question ? { question: { ...news.thread.question, text: cut(news.thread.question.text) } } : {}) } }
        : news
    }
    if (bytes(out) <= max) return out
  }
  return out
}

