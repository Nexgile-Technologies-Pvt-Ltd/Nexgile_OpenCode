/** The page Account > Usage (CTL-12, docs/cloud/budgets.md): which time it shows, and the words of its lines. Without React. */
import type { BudgetPeriod, OwnUse, OwnUsePlace } from '@nexgile/platform-client'
import { WORK_KEYS, type Say } from '../../budgets/model'
import { formatDay, formatLongDay, formatMonth } from '../../format'
import { chatPath } from '../../home/waiting-words'
import { workspacePath } from '../../cloud/agents/agents-model'

/** The periods in the order of the choice. */
export const PERIODS: readonly BudgetPeriod[] = ['day', 'week', 'month']
export const NOW_KEYS: Readonly<Record<BudgetPeriod, string>> = { day: 'web.account.usage.today', week: 'web.account.usage.week', month: 'web.account.usage.month' }

/** What the page shows, as its address says it. */
export interface Asked {
  space: string | null
  period: BudgetPeriod
  /** A day in the time shown; null: now. */
  at: string | null
}

export function askedOf(search: string): Asked {
  const query = new URLSearchParams(search)
  const period = query.get('period')
  const at = query.get('at') ?? ''
  return {
    space: query.get('space'),
    period: PERIODS.find((p) => p === period) ?? 'month',
    at: /^\d{4}-\d{2}-\d{2}$/.test(at) && !Number.isNaN(Date.parse(at)) ? at : null,
  }
}

/** The address of a choice; what is as at the start is not named. */
export function usagePath({ space, period, at }: Asked): string {
  const query = new URLSearchParams({ ...(space ? { space } : {}), ...(period !== 'month' ? { period } : {}), ...(at ? { at } : {}) }).toString()
  return `/account/usage${query ? `?${query}` : ''}`
}

const DAY_MS = 86_400_000
const plusDays = (day: string, n: number): string => new Date(Date.parse(day) + n * DAY_MS).toISOString().slice(0, 10)

/** A day in the time before the one shown, or null where the platform keeps nothing any more. */
export function before(use: Pick<OwnUse, 'from'>, now: number, keptDays: number): string | null {
  const day = plusDays(use.from, -1)
  return Date.parse(day) < now - keptDays * DAY_MS ? null : day
}

/** A day in the time after it, or null for the one that goes on now. */
export const after = (use: Pick<OwnUse, 'to' | 'endsAt'>, now: number): string | null => (Date.parse(use.endsAt) > now ? null : plusDays(use.to, 1))

/** "December 2026", "28 Dec 2026 – 3 Jan 2027", "30 December". */
export function spanWords(use: Pick<OwnUse, 'period' | 'from' | 'to'>, today: string, locale: string, say: Say): string {
  if (use.period === 'month') return formatMonth(use.from.slice(0, 7), { locale })
  if (use.period === 'day') return formatLongDay(use.from, today, { locale })
  return say('web.account.usage.span', { from: formatDay(use.from, { locale }), to: formatDay(use.to, { locale }) })
}

/** "3 h 05 min", "12 min", "under a minute"; null: nobody worked, or nobody said for how long. */
export function timeWords(seconds: number, say: Say): string | null {
  if (seconds <= 0) return null
  const minutes = Math.round(seconds / 60)
  if (minutes < 1) return say('web.account.usage.time.short')
  if (minutes < 60) return say('web.account.usage.time.minutes', { m: minutes })
  return say('web.account.usage.time.hours', { h: Math.floor(minutes / 60), m: String(minutes % 60).padStart(2, '0') })
}

/** What a line is called when nobody gave it a name. */
export function placeName(place: Pick<OwnUsePlace, 'kind' | 'work' | 'title' | 'coordinatorOf'>, say: Say): string {
  if (place.coordinatorOf) return say('web.account.usage.coordinator', { workstream: place.coordinatorOf })
  if (place.kind !== 'work') return place.title ?? say(place.kind === 'thread' ? 'web.account.usage.unnamed.thread' : 'web.account.usage.unnamed.chat')
  return say(place.work === 'chat' ? 'web.account.usage.quickChats' : WORK_KEYS[place.work])
}

/** What kind of work it was: "Thread", "Chat", "Automations"; null for a line that is named after it. */
export function placeKind(place: Pick<OwnUsePlace, 'kind' | 'work'>, say: Say): string | null {
  if (place.kind === 'work') return null
  if (place.work !== 'chat' && place.work !== 'thread') return say(WORK_KEYS[place.work])
  return say(place.kind === 'thread' ? 'web.account.usage.kind.thread' : 'web.account.usage.kind.chat')
}

/** Where the chat or the thread opens; null where the person cannot open it (any more). */
export function placeHref(place: Pick<OwnUsePlace, 'workspace' | 'opens' | 'coordinatorOf'>, orgSlug: string): string | null {
  if (!place.workspace || !place.opens) return null
  const { sessionId, threadId, runnerProjectId } = place.opens
  // a coordinator is met in the chat of its workstream; a thread opens beside that chat, and one whose workstream nobody named, as its own chat
  return chatPath(orgSlug, { workspaceId: place.workspace.id, runnerProjectId, threadId, sessionId: (threadId && runnerProjectId) || place.coordinatorOf ? null : sessionId })
}

/** A workspace without a name for the person: it is gone, or somebody else's, where they wrote in a chat that was shared with them. */
export const namelessWorkspace = (workspace: { isGone: boolean }, say: Say): string => say(workspace.isGone ? 'web.account.usage.goneWorkspace' : 'web.account.usage.othersWorkspace')

export const workspaceHref = (workspace: OwnUse['workspaces'][number], orgSlug: string): string | null =>
  workspace.id === null || workspace.isGone || workspace.name === null ? null : workspacePath(orgSlug, workspace.id)
