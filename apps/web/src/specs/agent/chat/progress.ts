/**
 * LIV-2: what an answer of Ask the agent does while it is written, without React: its steps as far as this page read them,
 * the line that sums them up ("Read 6 documents, searched the code 3 times"), its to-do list as the card shows it, and where a
 * step leads.
 *
 * - The names of the steps come from the platform, made for this reader (LIV-1). Nothing here changes them.
 * - `AnswerSteps` holds the steps in their order. They come one by one with the stream, or in pages (`readSteps`), and both may
 *   run at once: a step that ended is not taken back by a page that was read before.
 */
import { AGENT_CHAT_STEP_LIMITS, feedbackKey, themeKey, type AgentChatMessage, type AgentChatStep, type AgentChatStepTarget, type AgentChatTodo, type AgentChatTodoLine } from '@nexgile/platform-client'
import { isSafeHref } from '@nexgile/spec-editor/links'
import { formatList, startSentence } from '../../../format'
import { feedbackItemPath, knowledgeFilePath, ownDocPath, skillPath, specPartPath, testCasePath, themePath, workItemPath } from '../../paths'
import { durationWords, elapsedSeconds } from '../model'
import type { ChatPlace } from './answer'

type Words = (key: string, values?: Record<string, unknown>) => string

/** The steps of an answer as far as this page has them. */
export interface AnswerSteps {
  items: readonly AgentChatStep[]
  /** They are being read, or could not be. */
  reading: boolean
  failed: boolean
}

export const NO_STEPS: AnswerSteps = { items: [], reading: false, failed: false }

const newer = (known: AgentChatStep | undefined, step: AgentChatStep) => !known || known.state === 'running' || step.state !== 'running'

function merged(items: readonly AgentChatStep[], steps: readonly AgentChatStep[]): AgentChatStep[] {
  const by = new Map(items.map((s) => [s.position, s]))
  for (const step of steps) if (newer(by.get(step.position), step)) by.set(step.position, step)
  return [...by.values()].sort((a, b) => a.position - b.position)
}

/** A step came with the stream. */
export function withStep(steps: AnswerSteps, step: AgentChatStep): AnswerSteps {
  return { ...steps, items: merged(steps.items, [step]) }
}

/** A page of the steps was read; `last`: there is no other. */
export function withStepsRead(steps: AnswerSteps, page: readonly AgentChatStep[], last: boolean): AnswerSteps {
  return { items: merged(steps.items, page), reading: !last, failed: false }
}

/** The answer ended: a step that still went on ended with it, and the platform knows how, so it is read again. */
export function asWritten(steps: AnswerSteps): AnswerSteps {
  return steps.items.some((s) => s.state === 'running') ? { ...steps, items: steps.items.filter((s) => s.state !== 'running') } : steps
}

/** Whether steps of the answer are missing here that the platform has. */
export function stepsMissing(message: Pick<AgentChatMessage, 'stepCount'>, steps: AnswerSteps): boolean {
  return steps.items.length < Math.min(message.stepCount ?? 0, AGENT_CHAT_STEP_LIMITS.steps)
}

/** The step that goes on, else the one that ended last: what the agent is at. What its helpers are at stands on their cards. */
export function presentStep(steps: AnswerSteps): AgentChatStep | null {
  const own = steps.items.filter((s) => !s.helper)
  return own.findLast((s) => s.state === 'running') ?? own.at(-1) ?? null
}

// ── the line that sums up ──────────────────────────────────────────────────

/** What was read, each thing once; in the order the line names them. */
const THINGS: ReadonlyArray<{ kind: AgentChatStepTarget['kind']; key: string }> = [
  { kind: 'document', key: 'documents' },
  { kind: 'workItem', key: 'workItems' },
  { kind: 'knowledgeFile', key: 'knowledgeFiles' },
  { kind: 'feedbackItem', key: 'feedbackItems' },
  { kind: 'testCase', key: 'testCases' },
  { kind: 'code', key: 'codeFiles' },
]
/** What the line names one by one; the rest is counted. */
const PARTS_NAMED = 3

const targetKey = (t: AgentChatStepTarget) => ('id' in t ? t.id : t.kind === 'code' ? `${t.repository}/${t.path}` : t.repository)

/**
 * What the finished steps come to, in one line, its first letter a capital; empty while none is done. A step that did not work
 * is counted apart. `count`: every step of the answer, of which only the first ones are kept.
 */
export function sumLine(steps: readonly AgentChatStep[], count: number, t: Words, locale: string): string {
  const key = (name: string) => `specs.agent.chat.progress.sum.${name}`
  const done = steps.filter((s) => s.state === 'done')
  const read = new Map<string, Set<string>>()
  let code = 0
  let searches = 0
  let writes = 0
  let asked = 0
  let others = 0
  for (const s of done) {
    const thing = (s.kind === 'read' || s.kind === 'code') && s.target ? THINGS.find((x) => x.kind === s.target?.kind) : undefined
    if (thing && s.target) read.set(thing.key, (read.get(thing.key) ?? new Set()).add(targetKey(s.target)))
    else if (s.kind === 'code') code++
    else if (s.kind === 'search') searches++
    else if (s.kind === 'write') writes++
    else if (s.kind === 'ask') asked++
    else others++
  }
  const things = THINGS.flatMap((x) => (read.has(x.key) ? [t(key(x.key), { count: read.get(x.key)!.size })] : []))
  const parts = [
    ...(things.length > 0 ? [t(key('read'), { things: formatList(things, { locale }) })] : []),
    ...(code > 0 ? [t(key('code'), { count: code })] : []),
    ...(searches > 0 ? [t(key('searches'), { count: searches })] : []),
    ...(writes > 0 ? [t(key('writes'), { count: writes })] : []),
    ...(asked > 0 ? [t(key('asked'))] : []),
  ]
  // what has no words of its own is counted, together with what the line has no room for
  const named = parts.length > PARTS_NAMED ? parts.slice(0, PARTS_NAMED) : parts
  const left = [code, searches, writes, asked].filter((n) => n > 0).slice(PARTS_NAMED - (things.length > 0 ? 1 : 0))
  others += left.reduce((sum, n) => sum + n, 0) + Math.max(0, count - steps.length)
  if (others > 0) named.push(t(key(named.length > 0 ? 'others' : 'steps'), { count: others }))
  const failed = steps.filter((s) => s.state === 'failed').length
  if (failed > 0) named.push(t(key('failed'), { count: failed }))
  const line = named.join(', ')
  return startSentence(line, locale)
}

/**
 * The line of a finished answer: "7 steps", "7 steps, 2 did not work", "7 steps, none of them worked". Whether they worked stands
 * here, because the steps themselves are read only when somebody opens the line. `items`: the steps that are here already.
 */
export function countLine(message: Pick<AgentChatMessage, 'stepCount' | 'failedSteps'>, items: readonly AgentChatStep[], t: Words): string {
  const count = message.stepCount ?? 0
  const failed = Math.max(message.failedSteps ?? 0, items.filter((s) => s.state === 'failed').length)
  if (failed === 0) return t('specs.agent.chat.progress.sum.steps', { count })
  if (failed >= count) return t('specs.agent.chat.progress.sum.noneWorked', { count })
  return t('specs.agent.chat.progress.sum.someFailed', { steps: t('specs.agent.chat.progress.sum.steps', { count }), count: failed })
}

/** When the work on an answer began: with the question, or when its workspace was free (TIM-4). */
export function begunAt(message: Pick<AgentChatMessage, 'createdAt' | 'codeRead'>): string {
  const wait = message.codeRead?.wait
  return wait?.for === 'line' && wait.state === 'over' ? wait.at : message.createdAt
}

/** How long the answer took, or takes so far: "2 min 10 s". Its time in line for a workspace is not work. */
export function answerTime(message: Pick<AgentChatMessage, 'createdAt' | 'finishedAt' | 'codeRead'>, now: number, t: Words): string {
  return durationWords(answerSeconds(message, now), t)
}
export function answerSeconds(message: Pick<AgentChatMessage, 'createdAt' | 'finishedAt' | 'codeRead'>, now: number): number {
  return elapsedSeconds({ createdAt: begunAt(message), startedAt: null, finishedAt: message.finishedAt }, now)
}

/** When a step started, counted from the start of the answer: "0:07", "12:40", "1:02:03". */
export function stepTime(message: Pick<AgentChatMessage, 'createdAt' | 'codeRead'>, step: Pick<AgentChatStep, 'startedAt'>): string {
  const s = stepSeconds(message, step)
  const two = (n: number) => String(n).padStart(2, '0')
  const minutes = Math.floor(s / 60)
  return minutes < 60 ? `${minutes}:${two(s % 60)}` : `${Math.floor(minutes / 60)}:${two(minutes % 60)}:${two(s % 60)}`
}
export function stepSeconds(message: Pick<AgentChatMessage, 'createdAt' | 'codeRead'>, step: Pick<AgentChatStep, 'startedAt'>): number {
  return elapsedSeconds({ createdAt: begunAt(message), startedAt: null, finishedAt: step.startedAt }, 0)
}

// ── the to-do list ─────────────────────────────────────────────────────────

/** A list longer than this shows its finished lines as one. */
export const TODO_LINES_SHOWN = 7

/** How many lines are done, of how many: a line that the agent took off its list counts in neither. */
export function todoCount(todo: AgentChatTodo): { done: number; total: number } {
  const lines = todo.lines.filter((l) => l.state !== 'left_out')
  return { done: lines.filter((l) => l.state === 'done').length, total: lines.length + todo.more }
}

/** The lines that are folded into one, and those that show. A list of at most seven lines folds none. */
export function todoFolded(todo: AgentChatTodo): { folded: AgentChatTodoLine[]; shown: AgentChatTodoLine[] } {
  if (todo.lines.length + todo.more <= TODO_LINES_SHOWN) return { folded: [], shown: todo.lines }
  const over = (l: AgentChatTodoLine) => l.state === 'done' || l.state === 'left_out'
  const folded = todo.lines.filter(over)
  // one line alone is no shorter folded
  return folded.length < 2 ? { folded: [], shown: todo.lines } : { folded, shown: todo.lines.filter((l) => !over(l)) }
}

/** What **Go on from here** asks: with the lines that are still open, so that also an agent that starts anew knows them. */
export function goOnRequest(todo: AgentChatTodo | null | undefined, t: Words): string {
  const open = (todo?.lines ?? []).filter((l) => l.state === 'open' || l.state === 'doing')
  const go = t('specs.agent.chat.progress.goOnRequest')
  return open.length === 0 ? go : `${go}\n\n${t('specs.agent.chat.progress.goOnOpen')}\n${open.map((l) => `- ${l.words}`).join('\n')}`
}

/** Whether the chat's last answer broke off, so that the agent can go on where it stopped. */
export function canGoOn(messages: readonly AgentChatMessage[], answerId: string): boolean {
  const answer = messages.at(-1)
  if (!answer || answer.id !== answerId || answer.role !== 'agent' || (answer.status !== 'failed' && answer.status !== 'canceled')) return false
  // switched off: nothing to go on with until it is on again
  return answer.errorCode !== 'feature_disabled' && ((answer.stepCount ?? 0) > 0 || !!answer.todo)
}

// ── where a step leads ─────────────────────────────────────────────────────

/** The page of what a step was about: of the app, or (`outside`) of a Git host; null when it has none. */
export function stepHref(target: AgentChatStepTarget | null, place: ChatPlace | null): { href: string; outside: boolean } | null {
  if (!target) return null
  if (target.kind === 'code' || target.kind === 'repository') {
    if (!target.url || !/^https?:\/\//i.test(target.url) || !isSafeHref(target.url)) return null
    return { href: target.url, outside: true }
  }
  if (!place) return null
  const inApp = (href: string | null) => (href ? { href, outside: false } : null)
  const { orgSlug, projectKey } = place
  switch (target.kind) {
    case 'document':
      if (target.specSlug) return inApp(specPartPath(orgSlug, target.projectKey, target.specSlug, { kind: target.documentKind, documentId: target.id }))
      return inApp(target.documentName ? ownDocPath(orgSlug, target.projectKey, { kind: target.documentKind, name: target.documentName }) : null)
    case 'workItem':
      return inApp(workItemPath(orgSlug, projectKey, target.key))
    case 'feedbackItem':
      return inApp(feedbackItemPath(orgSlug, projectKey, feedbackKey(target.number)))
    case 'theme':
      return inApp(themePath(orgSlug, projectKey, themeKey(target.number)))
    case 'knowledgeFile':
      return inApp(knowledgeFilePath(orgSlug, projectKey, target.id))
    case 'skill':
      return inApp(skillPath(orgSlug, projectKey, target.name))
    case 'testCase': {
      const number = /^TC-([1-9][0-9]{0,8})$/.exec(target.key)?.[1]
      return inApp(number ? testCasePath(orgSlug, projectKey, Number(number)) : null)
    }
  }
}
