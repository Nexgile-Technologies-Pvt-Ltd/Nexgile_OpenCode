/**
 * The usage page's rules (WEB-18 step 2), apart from React so they can be tested alone: the words of each meter and
 * plan limit, the daily view's range (UTC days, as PLT-11 counts them; the last 30 by default, at most 400) and its
 * rows and chart, and the CSV export's file name.
 */
import { USAGE_RANGE_MAX_DAYS, type FlagKey, type UsageDaily } from '@nexgile/platform-client'
import { shownLocale } from '@nexgile/shared/i18n/shown-locale'
import type { z } from 'zod'

const DAY_MS = 86_400_000
const GIB = 1024 ** 3

export const METER_KEYS: Readonly<Record<string, string>> = {
  'runner.seconds': 'web.settings.usage.meter.runnerSeconds',
  'ai.tokens.input': 'web.settings.usage.meter.aiTokensInput',
  'ai.tokens.output': 'web.settings.usage.meter.aiTokensOutput',
  'ai.tokens.cache_read': 'web.settings.usage.meter.aiTokensCacheRead',
  'ai.tokens.cache_creation': 'web.settings.usage.meter.aiTokensCacheCreation',
  'ai.cost_estimate_microusd': 'web.settings.usage.meter.aiCost',
  'specs.agent_jobs': 'web.settings.usage.meter.specsAgentJobs',
  'specs.agent_chat_turns': 'web.settings.usage.meter.specsAgentChatTurns',
  'studio.assistant_answers': 'web.settings.usage.meter.studioAssistantAnswers',
  'storage.bytes': 'web.settings.usage.meter.storageBytes',
  members: 'web.settings.usage.meter.members',
}

/**
 * What a meter's row says under its name, or null: with a limit on the AI cost, that use of the organisation's own keys
 * does not count towards it (without it a row can read "$1.01 of $1.00: 0%"); with one on the agent's jobs, that the limit
 * and the percentage are of one day, beside what was used in the whole period ("101 of 60: 81%").
 */
export function meterNoteKey(m: { meter: string; limit: number | null }): string | null {
  if (m.limit === null) return null
  if (m.meter === 'ai.cost_estimate_microusd') return 'web.settings.usage.meter.aiCostOfLimit'
  return m.meter === 'specs.agent_jobs' ? 'web.settings.usage.meter.specsAgentJobsOfLimit' : null
}

export const LIMIT_KEYS: Readonly<Record<string, string>> = {
  'members.max': 'web.settings.usage.limit.members',
  'guests.max': 'web.settings.usage.limit.guests',
  'workspaces.max': 'web.settings.usage.limit.workspaces',
  'runners.running.max': 'web.settings.usage.limit.runnersRunning',
  'runner.seconds.monthly': 'web.settings.usage.limit.runnerSeconds',
  'runner.resource_classes': 'web.settings.usage.limit.resourceClasses',
  'ai.cost_estimate_microusd.monthly': 'web.settings.usage.limit.aiCost',
  'specs.agent_jobs.daily': 'web.settings.usage.limit.specsAgentJobs',
  'storage.bytes.max': 'web.settings.usage.limit.storage',
  'api_tokens.service.max': 'web.settings.usage.limit.serviceTokens',
  'code_index.repositories.max': 'web.settings.usage.limit.codeIndexes',
  'quota.grace_percent': 'web.settings.usage.limit.grace',
}

/**
 * The limit and the meter that count a team. A personal space has one member, its owner, and never another
 * (ADR 0014): there they say nothing, and "Members 50" reads as if people could be added.
 */
const TEAM_ONLY: ReadonlySet<string> = new Set(['members.max', 'members', 'guests.max'])

/** Whether a page of this kind of space lists the limit or the meter `key`: a personal space's leaves out a team's. */
export function shownInSpace(key: string, personal: boolean): boolean {
  return !(personal && TEAM_ONLY.has(key))
}

/** The limits of a part that is off until somebody turns it on, and its switch: where it is off, the plan says nothing of it. */
export const SWITCH_OF_LIMIT: Readonly<Record<string, FlagKey>> = { 'code_index.repositories.max': 'cloud.platform_code_index' }

/** The groupings the daily view offers (PLT-11's `groupBy`); `''` is the day's total. */
export const DAILY_GROUPS = ['', 'workspace', 'user', 'project', 'resourceClass', 'model'] as const
export type DailyGroup = (typeof DAILY_GROUPS)[number]

const AI_GROUPS = ['workspace', 'user', 'model'] as const satisfies readonly DailyGroup[]
const SPECS_GROUPS = ['user', 'project'] as const satisfies readonly DailyGroup[]

/**
 * What each meter is recorded by (platform-api's `METERS[…].rollups`), so what its days can be split by. Another split
 * would hold one row a day that says "Not recorded", or that the members are "Nobody by name".
 */
const METER_GROUPS: Readonly<Record<string, readonly DailyGroup[]>> = {
  'runner.seconds': ['workspace', 'resourceClass'],
  'ai.tokens.input': AI_GROUPS,
  'ai.tokens.output': AI_GROUPS,
  'ai.tokens.cache_read': AI_GROUPS,
  'ai.tokens.cache_creation': AI_GROUPS,
  'ai.cost_estimate_microusd': AI_GROUPS,
  'specs.agent_jobs': SPECS_GROUPS,
  'specs.agent_chat_turns': SPECS_GROUPS,
  // Its projects are the Studio's, which this page does not know by name
  'studio.assistant_answers': ['user'],
}

/** The groupings offered for a meter on a page of this kind of space: a personal space has one member, so none by member. */
export function dailyGroupsOf(meter: string, personal: boolean): readonly DailyGroup[] {
  return ['', ...(METER_GROUPS[meter] ?? []).filter(group => !(personal && group === 'user'))]
}

export const DAILY_GROUP_KEYS: Readonly<Record<DailyGroup, string>> = {
  '': 'web.settings.usage.daily.groupNone',
  workspace: 'web.settings.usage.daily.groupWorkspace',
  user: 'web.settings.usage.daily.groupUser',
  project: 'web.settings.usage.daily.groupProject',
  resourceClass: 'web.settings.usage.daily.groupResourceClass',
  model: 'web.settings.usage.daily.groupModel',
}

/** What the rest of a split says (`REST_KEY`). A meter that is never recorded with a person is not split by member (`METER_GROUPS`). */
export function restKeyOf(group: DailyGroup): string {
  return group === 'user' ? 'web.settings.usage.daily.noMember' : 'web.settings.usage.daily.notRecorded'
}

/** A UTC day as `YYYY-MM-DD`. */
export function utcDay(at: Date | number): string {
  return new Date(at).toISOString().slice(0, 10)
}

function dayMs(day: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null
  const at = Date.parse(`${day}T00:00:00Z`)
  return Number.isFinite(at) && utcDay(at) === day ? at : null
}

/** The last 30 UTC days up to today. */
export function defaultDailyRange(now: number): { from: string; to: string } {
  return { from: utcDay(now - 29 * DAY_MS), to: utcDay(now) }
}

/** What the range fields say before anything is sent (en.json keys), or null. */
export function dailyRangeProblem(range: { from: string; to: string }): string | null {
  const from = dayMs(range.from)
  const to = dayMs(range.to)
  if (from === null || to === null) return 'web.settings.usage.daily.dateInvalid'
  if (to < from) return 'web.settings.usage.daily.rangeOrder'
  if ((to - from) / DAY_MS + 1 > USAGE_RANGE_MAX_DAYS) return 'web.settings.usage.daily.rangeTooLong'
  return null
}

/** Every day of the range, oldest first. */
export function daysOf(range: { from: string; to: string }): string[] {
  const from = dayMs(range.from)
  const to = dayMs(range.to)
  if (from === null || to === null || to < from) return []
  const days: string[] = []
  for (let at = from; at <= to && days.length <= USAGE_RANGE_MAX_DAYS; at += DAY_MS) days.push(utcDay(at))
  return days
}

export interface DailyRow {
  day: string
  /** `total`, or the grouping's value (a workspace id, a model, …). */
  key: string
  quantity: number
}

/** Rows newest day first, then the largest quantity; days and groups with nothing are left out. */
export function dailyRows(answer: z.infer<typeof UsageDaily>): DailyRow[] {
  const rows: DailyRow[] = []
  for (const series of answer.series) for (const point of series.points) if (point.quantity > 0) rows.push({ day: point.day, key: series.key, quantity: point.quantity })
  return rows.sort((a, b) => b.day.localeCompare(a.day, shownLocale()) || b.quantity - a.quantity || a.key.localeCompare(b.key, shownLocale()))
}

/** The key of what the split does not name: a turn that nobody's message started has no member, for example. */
export const REST_KEY = ''

const GONE_KEYS: Partial<Record<DailyGroup, string>> = { workspace: 'web.settings.usage.daily.deletedWorkspace', user: 'web.settings.usage.daily.formerMember', project: 'web.settings.usage.daily.deletedProject' }

/**
 * What a row of a split is called. `names` are those of what is there now, null while they are not known: a workspace or
 * project that was deleted and a member who left are said to be that, with the end of their id to tell two apart.
 */
export function groupKeyWords(group: DailyGroup, key: string, names: ReadonlyMap<string, string> | null): { text: string } | { key: string; values?: { id: string } } {
  if (key === 'total') return { key: 'web.settings.usage.daily.total' }
  if (key === REST_KEY) return { key: restKeyOf(group) }
  const name = names?.get(key)
  const gone = GONE_KEYS[group]
  return name !== undefined ? { text: name } : names && gone ? { key: gone, values: { id: key.slice(-6) } } : { text: key }
}

/** The split with a series for what is in the day's total and in no group, so the rows add up to what was used. */
export function withRest(split: z.infer<typeof UsageDaily>, total: z.infer<typeof UsageDaily>): z.infer<typeof UsageDaily> {
  const named = new Map<string, number>()
  for (const series of split.series) for (const point of series.points) named.set(point.day, (named.get(point.day) ?? 0) + point.quantity)
  const points = total.series.flatMap(series => series.points).map(point => ({ day: point.day, quantity: point.quantity - (named.get(point.day) ?? 0) })).filter(point => point.quantity > 0)
  return points.length === 0 ? split : { series: [...split.series, { key: REST_KEY, points }] }
}

/** The day's total over every group, for each day of the range (0 where nothing was recorded). */
export function dailyTotals(answer: z.infer<typeof UsageDaily>, range: { from: string; to: string }): Array<{ day: string; quantity: number }> {
  const sums = new Map<string, number>()
  for (const series of answer.series) for (const point of series.points) sums.set(point.day, (sums.get(point.day) ?? 0) + point.quantity)
  return daysOf(range).map(day => ({ day, quantity: sums.get(day) ?? 0 }))
}

/** A chart's number for a meter: hours, US dollars or GB, so its axis reads in the unit the table uses. */
export function chartValue(meter: string, quantity: number): number {
  switch (meter) {
    case 'runner.seconds':
      return Math.round((quantity / 3600) * 100) / 100
    case 'ai.cost_estimate_microusd':
      return Math.round(quantity / 10_000) / 100
    case 'storage.bytes':
      return Math.round((quantity / GIB) * 1000) / 1000
    default:
      return quantity
  }
}

/** The words of the chart's axis unit for a meter. */
export const CHART_UNIT_KEYS: Readonly<Record<string, string>> = {
  'runner.seconds': 'web.settings.usage.daily.unitHours',
  'ai.cost_estimate_microusd': 'web.settings.usage.daily.unitUsd',
  'storage.bytes': 'web.settings.usage.daily.unitGb',
}

/** At most this many rows of the daily table are drawn; the CSV export has them all. */
export const DAILY_ROWS_SHOWN = 500

/** The CSV export's file name: `usage-<org>-<from>-<to>.csv`. */
export function usageExportFileName(orgSlug: string, range: { from: string; to: string }): string {
  const safe = orgSlug.replace(/[^a-z0-9-]/gi, '').slice(0, 40) || 'org'
  return `usage-${safe}-${range.from}-${range.to}.csv`
}
