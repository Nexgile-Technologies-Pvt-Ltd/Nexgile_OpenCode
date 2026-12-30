/**
 * TIM-1: what a chat says of an answer that takes longer than one turn, a request to write (`AgentChatMessage.work`): for how many minutes it writes, how
 * far each of its pages is, and, when it ended before all was there, why, what is missing and what helps.
 */
import type { AgentChatMessage, AgentChatTodo, AgentChatWork, AgentWorkEnd, AgentWrittenPage } from '@nexgile/platform-client'
import { saysItWrites } from '@nexgile/spec-model/writing-request'
import { dateTimeFormat, formatList } from '../../../format'
import { costWords, elapsedSeconds } from '../model'

type Words = (key: string, values?: Record<string, unknown>) => string
/** Finished pages above this many are one line, so that the page being written stays in sight. */
export const PAGES_SHOWN = 3
/** Titles named of what is missing; the rest is counted. */
export const MISSING_NAMED = 5

/** The work of an answer that goes on. */
export const workNow = (message: Pick<AgentChatMessage, 'status' | 'work'>): AgentChatWork | null => (message.status === 'streaming' && message.work && !message.work.endedWhy ? message.work : null)

/** Why the work of a finished answer ended before all was there. Null: all is there, the person was asked something, or it was a plain answer. */
export function endedEarly(message: Pick<AgentChatMessage, 'status' | 'work'>): Exclude<AgentWorkEnd, 'done'> | null {
  const why = message.status === 'streaming' ? undefined : message.work?.endedWhy
  return why === undefined || why === 'done' ? null : why
}

const minutesOf = (work: AgentChatWork, now: number): number => Math.floor(elapsedSeconds({ createdAt: work.startedAt, startedAt: null, finishedAt: null }, now) / 60)

/** "Writes for 11 minutes"; an answer that wrote nothing yet, such as a review that reads, "Works for 11 minutes". */
export function sinceWords(message: Pick<AgentChatMessage, 'proposals'>, work: AgentChatWork, now: number, t: Words): string {
  const count = minutesOf(work, now)
  const does = work.pages.length > 0 || message.proposals.length > 0 ? 'writes' : 'works'
  return count === 0 ? t(`specs.agent.chat.work.${does}Soon`) : t(`specs.agent.chat.work.${does}`, { count })
}

/** "9 of 14 requirements", "14 requirements"; null when nobody knows yet of what. */
export function howFar({ unit, written, planned }: Pick<AgentWrittenPage, 'unit' | 'written' | 'planned'>, t: Words): string | null {
  if (planned === 0) return null
  return written >= planned ? t(`specs.agent.chat.work.${unit}`, { count: written }) : t(`specs.agent.chat.work.${unit}Of`, { written, planned })
}

/** The line of the agent's list that says it writes, when it writes one page: how far that page is stands behind it. */
export function lineWithCount(todo: AgentChatTodo | null | undefined, pages: readonly AgentWrittenPage[]): { id: string; written: number; planned: number } | null {
  const [page] = pages
  const doing = todo?.lines.find((l) => l.state === 'doing')
  if (!page || pages.length > 1 || page.planned === 0 || page.written >= page.planned || !doing || !saysItWrites(doing.words)) return null
  return { id: doing.id, written: page.written, planned: page.planned }
}

/** The pages with a line of their own, and how many finished ones stand together in one. */
export function pagesShown(pages: readonly AgentWrittenPage[]): { finished: number; shown: readonly AgentWrittenPage[]; more: number } {
  if (pages.length <= PAGES_SHOWN) return { finished: 0, shown: pages, more: 0 }
  const open = pages.filter((p) => p.written < p.planned || p.planned === 0)
  return { finished: pages.length - open.length, shown: open.slice(0, PAGES_SHOWN), more: Math.max(0, open.length - PAGES_SHOWN) }
}

/** What an answer that ended early wrote of its pages, and what is missing: a sentence for each page. */
export function pagesAtEnd(work: AgentChatWork, t: Words, locale: string): string[] {
  const words = work.pages.flatMap((p) => {
    const far = howFar(p, t)
    if (far === null) return []
    const written = t('specs.agent.chat.work.isWritten', { title: p.title, far })
    if (p.left.length === 0) return [written]
    const named = p.left.slice(0, MISSING_NAMED)
    const more = p.left.length - named.length
    const missing = formatList([...named, ...(more > 0 ? [t('specs.agent.chat.work.missingMore', { count: more })] : [])], { locale })
    return [`${written} ${t('specs.agent.chat.work.missing', { missing })}`]
  })
  if (words.length <= PAGES_SHOWN) return words
  // the ones with something missing are what the person has to know
  const { finished } = pagesShown(work.pages)
  const open = work.pages.flatMap((p, i) => (p.left.length > 0 ? [words[i]] : [])).filter((w): w is string => w !== undefined)
  return [...open.slice(0, PAGES_SHOWN), ...(finished > 0 ? [t('specs.agent.chat.work.finishedPages', { count: finished })] : [])]
}

/** Whether an answer that ended early left nothing behind that anybody can use. */
export const isNothingWritten = (message: Pick<AgentChatMessage, 'work' | 'proposals' | 'changes'>): boolean =>
  !!message.work && message.proposals.length === 0 && !message.changes?.length && !message.work.pages.some((p) => p.written > 0)

/** The sentence that says why it ended. `organisation`: whose agents they are. */
export function endWords(why: Exclude<AgentWorkEnd, 'done'>, work: AgentChatWork, { organisation }: { organisation: string | null }, t: Words, locale: string): string {
  if (why === 'cost') return work.maxCostUsd === null ? t('specs.agent.chat.work.end.costHidden') : t('specs.agent.chat.work.end.cost', { cost: costWords(work.maxCostUsd, locale) })
  if (why === 'day' && organisation !== null) return t('specs.agent.chat.work.end.dayOf', { organisation })
  return t(`specs.agent.chat.work.end.${why}`)
}

/** What an answer that ended early needs from the person: allow more money (`allow`), say something else (`tell`), or only a press. */
export const helpsOn = (why: Exclude<AgentWorkEnd, 'done'>): 'go_on' | 'tell' | 'none' => (why === 'stuck' ? 'tell' : why === 'rights' ? 'none' : 'go_on')
/** Whether it ended because of money that somebody of the organisation can allow. */
export const isMoney = (why: AgentWorkEnd): boolean => why === 'cost' || why === 'day'

/** "The AI model or the workspace does not answer. The agent tries again at 14:32." */
export const waitWords = (until: string, t: Words, locale: string): string => t('specs.agent.chat.work.waits', { time: dateTimeFormat(locale, { timeStyle: 'short' }).format(new Date(until)) })

/** On the page that the agent writes: "The agent writes here, 9 of 14 requirements". */
export function hereWords(page: AgentWrittenPage, t: Words): string {
  const far = howFar(page, t)
  return far === null ? t('specs.agent.chat.work.here') : t('specs.agent.chat.work.hereFar', { far })
}

/** The page of the running answer that is this document; null when the agent writes elsewhere. */
export function pageWrittenHere(messages: readonly AgentChatMessage[], documentId: string): AgentWrittenPage | null {
  const running = messages.findLast((m) => m.status === 'streaming')
  return (running && workNow(running)?.pages.find((p) => p.documentId === documentId)) ?? null
}

/** What a screen reader is told of the work now and once in each minute after that. */
export function minuteWords(message: AgentChatMessage, work: AgentChatWork, now: number, t: Words, locale: string): string {
  const page = work.pages.findLast((p) => p.written < p.planned) ?? work.pages.at(-1)
  const far = page ? howFar(page, t) : null
  const doing = message.todo?.lines.find((l) => l.state === 'doing')?.words
  return [`${sinceWords(message, work, now, t)}.`, ...(work.waitsUntil ? [waitWords(work.waitsUntil, t, locale)] : []), ...(page && far ? [`${page.title}: ${far}.`] : doing ? [`${doing}.`] : [])].join(' ')
}
