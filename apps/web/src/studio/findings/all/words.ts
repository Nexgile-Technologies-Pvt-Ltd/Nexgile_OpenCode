/** The words of the page of all agents, of the report and of who hears of findings (EVA-8, docs/agents/improve.md). Without React. */
import type { TFunction } from 'i18next'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioAgentOfFindings, StudioChatNews, StudioChatProblem, StudioFindingChat, StudioFindingChatKind, StudioFindingNews, StudioFindingsOnly, StudioFindingsPlace, StudioFindingsTold, StudioLooksSet, StudioToldSet } from '@nexgile/platform-client'
import { activeLanguage, dateTimeFormat, formatRelative, numberFormat, relativeTimeFormat } from '../../../format'

const DAY = 86_400_000
const HOUR = 3_600_000
/** For so long "an hour ago" says more than the time of day. */
const JUST_NOW = 3 * HOUR
/** Two days of a calendar are 23 or 25 hours apart where the clocks change. */
const dayOf = (at: Date): number => Date.UTC(at.getFullYear(), at.getMonth(), at.getDate()) / DAY

/** "an hour ago", "today 08:00", "14:00", "tomorrow 08:00" or "8 Jan, 08:00": as somebody would say it. */
export function whenWords(t: TFunction, at: string, now: number): string {
  const time = new Date(at)
  const away = time.getTime() - now
  if (away <= 0 && away > -JUST_NOW) return formatRelative(at, now)
  const language = activeLanguage()
  const days = dayOf(time) - dayOf(new Date(now))
  const clock = dateTimeFormat(language, { timeStyle: 'short' }).format(time)
  if (days === 0 && away > 0) return clock
  if (Math.abs(days) <= 1) return t('studio.findings.all.dayAndTime', { day: relativeTimeFormat(language).format(days, 'day'), time: clock })
  const isThisYear = time.getFullYear() === new Date(now).getFullYear()
  return dateTimeFormat(language, { day: 'numeric', month: 'short', ...(!isThisYear && { year: 'numeric' }), hour: 'numeric', minute: '2-digit' }).format(time)
}

export const nameOfAgent = (t: TFunction, { title, agent }: Pick<StudioAgentOfFindings, 'title' | 'agent'>): string => (title ?? agent) ? written((title ?? agent)!) : t('studio.findings.noAgent')
export const keyOfAgent = ({ project, agent }: Pick<StudioAgentOfFindings, 'project' | 'agent'>): string => `${project.id}/${agent ?? ''}`

export const ONLY_WORDS: Readonly<Record<StudioFindingsOnly, string>> = {
  open: 'studio.findings.all.only.open', critical: 'studio.findings.all.only.critical', proposals: 'studio.findings.all.only.proposals', back: 'studio.findings.all.only.back', mine: 'studio.findings.all.only.mine',
  late: 'studio.findings.all.only.late',
}

// ── the marks of judges ──────────────────────────────────────────────────────

export type Trend = 'falls' | 'rises' | 'stays'
export interface TrendOf {
  trend: Trend
  /** The mean at the beginning and at the end. */
  from: number
  to: number
}
/** A smaller difference is chance. */
const MOVED = 0.2
/** The first and the last third of the days that have marks, each run counted once: one bad day at the end is no trend, and a day with one run counts less than one with a hundred. */
export function trendOf(marks: NonNullable<StudioAgentOfFindings['marks']>): TrendOf | null {
  if (marks.length === 0) return null
  const some = Math.max(1, Math.floor(marks.length / 3))
  const mean = (days: typeof marks): number => days.reduce((sum, { mean: one, judged }) => sum + one * judged, 0) / days.reduce((sum, { judged }) => sum + judged, 0)
  const [from, to] = [mean(marks.slice(0, some)), mean(marks.slice(-some))]
  const moved = Math.round((to - from) * 100) / 100
  return { from, to, trend: marks.length === 1 ? 'stays' : moved <= -MOVED ? 'falls' : moved >= MOVED ? 'rises' : 'stays' }
}
export const markNumber = (mean: number): string => numberFormat(activeLanguage(), { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(mean)
const TREND_WORDS: Readonly<Record<Trend, string>> = { falls: 'studio.findings.all.trend.falls', rises: 'studio.findings.all.trend.rises', stays: 'studio.findings.all.trend.stays' }
export const trendWords = (t: TFunction, { trend, from, to }: TrendOf, days: number): string => t(TREND_WORDS[trend], { from: markNumber(from), to: markNumber(to), days })

// ── the look at the work of an agent ─────────────────────────────────────────

/** When its work is looked at next, over all places. Null: never by itself. */
export type Next = { what: 'now' } | { what: 'at'; at: string } | { what: 'low' } | null
export function nextOf(places: readonly StudioFindingsPlace[], now: number): Next {
  const on = places.flatMap(({ look }) => (look?.isOn ? [look] : []))
  if (on.length === 0) return null
  const next = on.flatMap(({ nextAt }) => nextAt ?? []).sort()[0]
  if (on.some(({ isLooking }) => isLooking) || (next !== undefined && Date.parse(next) <= now)) return { what: 'now' }
  return next === undefined ? { what: 'low' } : { what: 'at', at: next }
}

// ── the report ───────────────────────────────────────────────────────────────

/** "3 days", "5 hours": how long it took, as somebody would say it. */
export function daysWords(days: number): string {
  const isShort = days < 1
  const many = isShort ? Math.max(1, Math.round(days * 24)) : days < 10 ? Math.round(days * 10) / 10 : Math.round(days)
  return numberFormat(activeLanguage(), { style: 'unit', unit: isShort ? 'hour' : 'day', unitDisplay: 'long', maximumFractionDigits: 1 }).format(many)
}

// ── who hears of findings ────────────────────────────────────────────────────

export const NEWS_WORDS: Readonly<Record<StudioFindingNews, { what: string; about: string }>> = {
  critical: { what: 'studio.findings.told.critical', about: 'studio.findings.told.criticalAbout' }, digest: { what: 'studio.findings.told.digest', about: 'studio.findings.told.digestAbout' },
  back: { what: 'studio.findings.told.back', about: 'studio.findings.told.backAbout' }, given: { what: 'studio.findings.told.given', about: 'studio.findings.told.givenAbout' },
}
export const CHAT_KINDS: Readonly<Record<StudioFindingChatKind, string>> = { teams: 'studio.findings.chat.teams', slack: 'studio.findings.chat.slack', webhook: 'studio.findings.chat.webhook' }
export const CHAT_PROBLEMS: Readonly<Record<StudioChatProblem, string>> = {
  not_allowed: 'studio.findings.chat.problem.notAllowed', not_reached: 'studio.findings.chat.problem.notReached', refused: 'studio.findings.chat.problem.refused', moved: 'studio.findings.chat.problem.moved',
  gone: 'studio.findings.chat.problem.gone', failed: 'studio.findings.chat.problem.failed',
}
/** `Teams “Agents”` */
export const chatName = (t: TFunction, { kind, name }: Pick<StudioFindingChat, 'kind' | 'name'>): string => t('studio.findings.chat.named', { kind: t(CHAT_KINDS[kind]), name: written(name) })
/** "08:00", as the person writes the time. */
export const hourWords = (hour: number): string => dateTimeFormat(activeLanguage(), { timeStyle: 'short', timeZone: 'UTC' }).format(Date.UTC(2026, 0, 1, hour))
export const digestWhen = (t: TFunction, { every, atHour }: Pick<StudioToldSet['digest'], 'every' | 'atHour'>): string =>
  t(every === 'day' ? 'studio.findings.told.everyDay' : 'studio.findings.told.everyWeek', { time: hourWords(atHour) })

export interface Told {
  news: StudioFindingNews
  inApp: boolean
  email: boolean
  /** The organisation has fixed one of the two. */
  isFixed: boolean
  chats: StudioFindingChat[]
}
/** What really arrives, whatever the person chose: what is fixed is added, and each chat that hears of it. */
export function toldOf({ mine, fixed, chats }: Pick<StudioFindingsTold, 'mine' | 'fixed' | 'chats'>, news: StudioFindingNews): Told {
  const [own, all] = [mine[news], fixed[news]]
  return { news, inApp: own.inApp || all.inApp, email: own.email || all.email, isFixed: all.inApp || all.email, chats: news === 'given' ? [] : chats.filter(({ isOn, tells }) => isOn && tells.includes(news as StudioChatNews)) }
}
/** "Notice, email, Teams “Agents”" */
export function waysWords(t: TFunction, { inApp, email, chats }: Told): string {
  const own = inApp && email ? 'studio.findings.told.noticeAndEmail' : inApp ? 'studio.findings.told.notice' : email ? 'studio.findings.told.email' : null
  const ways = [...(own ? [t(own)] : []), ...chats.map((chat) => chatName(t, chat))]
  return ways.length === 0 ? t('studio.findings.told.notAtAll') : ways.join(', ')
}

/** Why the look could not be turned on for an agent. */
export const LEFT_WORDS: Readonly<Record<StudioLooksSet['left'][number]['why'], string>> = {
  not_allowed: 'studio.findings.many.why.notAllowed', no_right: 'studio.findings.many.why.noRight', no_package: 'studio.findings.many.why.noPackage', no_agent: 'studio.findings.many.why.noAgent',
}
