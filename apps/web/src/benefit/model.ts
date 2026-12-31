/**
 * Settings > Benefit (CTL-11, docs/cloud/benefit.md), apart from React so that it can be tested alone: which time and which part of the work the page
 * shows (kept in its address), the numbers in words, and the calculation of the hours with the two values that the organisation enters.
 */
import { BENEFIT_BY, BENEFIT_LIMITS, BENEFIT_WORKS, type BenefitBy, type BenefitFilters, type BenefitLine, type BenefitReport, type BenefitSettings, type BenefitShare, type BenefitWork } from '@nexgile/platform-client'
import { dateTimeFormat, formatMonth, formatNumber, formatPercent, numberFormat, typedNumber } from '../format'
import { settingsProblem, type SettingsProblem } from '../settings/settings-errors'
import { reasonOf } from '../shell/errors'

export const BENEFIT_FLAG = 'cloud.adoption_numbers'
/** The page asks again so often while the numbers are worked out. */
export const COUNTING_MS = 5_000

/** A chart of single days has at most so many. */
export const DAYS_SHOWN = 92
/** Numbers can be worked out again so many months back: what people used is kept for 400 days. */
const AGAIN_MONTHS = 13

export type Say = (key: string, values?: Record<string, string | number>) => string

// ── which time ──────────────────────────────────────────────────────────────

/** `3m`: this month and the two before it. `2026-q4`: a quarter. `2026-12`: one month. */
export type Time = string
export const LAST_MONTHS = [3, 1, 6, 12, 24] as const
const DEFAULT_TIME: Time = '3m'

const monthIndex = (month: string): number => Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1
const monthAt = (index: number): string => `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`

export function isTime(text: string): boolean {
  if (/^2\d{3}-(?:0[1-9]|1[0-2])$/.test(text) || /^2\d{3}-q[1-4]$/.test(text)) return true
  return LAST_MONTHS.some((n) => text === `${n}m`)
}

/** What a time asks the API for. `today` is the month that it is now for the organisation: a quarter that goes on ends with it. */
export function monthsOf(time: Time, today: string): Pick<BenefitFilters, 'from' | 'to'> {
  if (time === DEFAULT_TIME) return {}
  const last = /^(\d+)m$/.exec(time)
  // Without its end: on the first day of a month nothing of this one is known, and the platform then ends with the one before
  if (last) return { from: monthAt(monthIndex(today) + 1 - Number(last[1])) }
  const quarter = /^(\d{4})-q([1-4])$/.exec(time)
  if (!quarter) return { from: time, to: time }
  const first = Number(quarter[1]) * 12 + (Number(quarter[2]) - 1) * 3
  return { from: monthAt(first), to: monthAt(Math.min(first + 2, Math.max(first, monthIndex(today)))) }
}

export interface TimeChoice { value: Time; name: string }
export interface TimeChoices { last: TimeChoice[]; quarters: TimeChoice[]; months: TimeChoice[] }

/** The times that are offered: only what is known, and at most as far back as one question may go. */
export function timeChoices(first: string | null, today: string, locale: string, say: Say): TimeChoices {
  const now = monthIndex(today)
  const from = Math.max(first === null ? now : monthIndex(first), now + 1 - BENEFIT_LIMITS.months)
  const months: TimeChoice[] = []
  const quarters: TimeChoice[] = []
  for (let at = now; at >= from; at--) {
    const month = monthAt(at)
    months.push({ value: month, name: formatMonth(month, { locale }) })
    const quarter = Math.floor((at % 12) / 3) + 1
    const value = `${month.slice(0, 4)}-q${quarter}`
    if (quarters.at(-1)?.value !== value) quarters.push({ value, name: say('web.benefit.time.quarter', { number: quarter, year: month.slice(0, 4) }) })
  }
  return { last: LAST_MONTHS.map((n) => ({ value: `${n}m`, name: say(n === 1 ? 'web.benefit.time.thisMonth' : 'web.benefit.time.last', { number: formatNumber(n, { locale }) }) })), quarters, months }
}

/** This month and those before it, from which on the numbers can be worked out again. */
export const monthsBefore = (today: string): string[] => Array.from({ length: AGAIN_MONTHS }, (_, at) => monthAt(monthIndex(today) - at))

// ── the address ─────────────────────────────────────────────────────────────

export interface View {
  time: Time
  group: string
  repository: string
  work: BenefitWork | ''
  by: BenefitBy
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
/** A repository and a kind of work say more of a space with one person than a group does. */
export const firstBy = (isPersonal: boolean): BenefitBy => (isPersonal ? 'month' : 'group')
export const byChoices = (isPersonal: boolean): readonly BenefitBy[] => (isPersonal ? BENEFIT_BY.filter((by) => by !== 'group' && by !== 'person') : BENEFIT_BY)

/** What the address asks for; what it says wrongly is left out, so that an old or a typed address still opens the page. */
export function viewOf(search: string, isPersonal: boolean): View {
  const asked = new URLSearchParams(search)
  const [time = '', group = '', repository = '', work = '', by = ''] = ['time', 'group', 'repository', 'work', 'by'].map((name) => asked.get(name) ?? '')
  return {
    time: isTime(time) ? time : DEFAULT_TIME,
    group: !isPersonal && (group === 'none' || UUID.test(group)) ? group : '',
    repository: UUID.test(repository) ? repository : '',
    work: (BENEFIT_WORKS as readonly string[]).includes(work) ? (work as BenefitWork) : '',
    by: (byChoices(isPersonal) as readonly string[]).includes(by) ? (by as BenefitBy) : firstBy(isPersonal),
  }
}

export function addressOf(view: View, isPersonal: boolean): string {
  const said = new URLSearchParams()
  if (view.time !== DEFAULT_TIME) said.set('time', view.time)
  for (const name of ['group', 'repository', 'work'] as const) if (view[name]) said.set(name, view[name])
  if (view.by !== firstBy(isPersonal)) said.set('by', view.by)
  const text = said.toString()
  return text && `?${text}`
}

export const filtersOf = (view: View, today: string): BenefitFilters => ({
  ...monthsOf(view.time, today), ...(view.group ? { group: view.group } : {}), ...(view.repository ? { repository: view.repository } : {}), ...(view.work ? { work: view.work } : {}),
})

// ── days ────────────────────────────────────────────────────────────────────

const DAY_MS = 86_400_000
export const daysLater = (day: string, days: number): string => new Date(Date.parse(day) + days * DAY_MS).toISOString().slice(0, 10)

/** The month that it is now in a time zone. */
export function monthNow(now: number, timeZone: string): string {
  const parts = Object.fromEntries(dateTimeFormat('en', { year: 'numeric', month: '2-digit', timeZone }).formatToParts(now).map(({ type, value }) => [type, value]))
  return `${parts.year}-${parts.month}`
}

const DAY: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }
export const dayWords = (day: string, locale: string): string => dateTimeFormat(locale, DAY).format(Date.parse(day))
/** "Oct 5 – 11, 2026": the days of a week that are in the numbers, so without those before the time or after the last day that was counted. */
export function weekWords(startsOn: string, first: string, last: string, locale: string): string {
  const from = Math.max(Date.parse(startsOn), Date.parse(first))
  const to = Math.min(Date.parse(startsOn) + 6 * DAY_MS, Date.parse(last))
  return to <= from ? dayWords(new Date(from).toISOString().slice(0, 10), locale) : dateTimeFormat(locale, DAY).formatRange(from, to)
}
/** The first and the last day of the time that a report is about, as far as they are known. */
export function daysOf(report: Pick<BenefitReport, 'from' | 'to' | 'countedUntil' | 'used'>): { first: string; last: string } {
  const first = report.used.days[0]?.startsOn ?? `${report.from}-01`
  const end = daysLater(`${monthAt(monthIndex(report.to) + 1)}-01`, -1)
  return { first, last: report.countedUntil && report.countedUntil < end ? report.countedUntil : end }
}

// ── numbers in words ────────────────────────────────────────────────────────

const oneDigit = (n: number, locale: string): string => numberFormat(locale, { maximumFractionDigits: 1 }).format(n)

/** "45 min", "3.4 h", "2.5 days". */
export function timeWords(minutes: number, locale: string, say: Say): string {
  if (Math.round(minutes) < 60) return say('web.benefit.minutes', { number: formatNumber(Math.round(minutes), { locale }) })
  const hours = minutes / 60
  if (hours < 72) return hourWords(hours, locale, say)
  const days = Math.round(hours / 2.4) / 10
  return say(days === 1 ? 'web.benefit.day' : 'web.benefit.days', { number: oneDigit(days, locale) })
}

/** Hours with one digit after the point until there are ten of them. */
export function hourWords(hours: number, locale: string, say: Say): string {
  const rounded = Math.abs(hours) < 10 ? Math.round(hours * 10) / 10 : Math.round(hours)
  // −0 is no number for a person
  return say('web.benefit.hours', { number: oneDigit(rounded === 0 ? 0 : rounded, locale) })
}

/** "6%"; "under 1%" for a little, so that it never reads as none. Null: of nothing. */
export function shareWords({ n, of }: BenefitShare, locale: string, say: Say): string | null {
  if (of === 0) return null
  const percent = (n / of) * 100
  if (percent > 0 && percent < 0.5) return say('web.benefit.underOnePercent', { percent: formatPercent(1, { locale }) })
  if (percent < 100 && percent >= 99.5) return formatPercent(99, { locale })
  return formatPercent(percent, { locale })
}

/** What agents had merged, of everything that was merged in these repositories. */
export const shareOfAll = (numbers: Pick<BenefitReport | BenefitLine, 'agents' | 'people' | 'programsMerged'>): BenefitShare => {
  const n = numbers.agents?.merged ?? 0
  return { n, of: n + (numbers.people?.merged ?? 0) + (numbers.programsMerged ?? 0) }
}

/** The use of the last month that is shown. */
export const lastUsed = (report: Pick<BenefitReport, 'used'>): BenefitReport['used']['months'][number] | null => report.used.months.at(-1) ?? null
/** On how many days of its last month somebody used an agent: what a space of one person has instead of a number of people. */
export function daysUsed(report: Pick<BenefitReport, 'used'>): number {
  const month = lastUsed(report)?.startsOn.slice(0, 7)
  return report.used.days.filter((day) => day.n > 0 && day.startsOn.startsWith(month ?? '-')).length
}

/** Nothing at all happened in this time and part. */
export const isEmpty = (report: BenefitReport): boolean =>
  report.agents !== null && report.agents.opened === 0 && report.agents.merged === 0 && report.agents.finished === 0 && report.used.months.every((month) => month.n === 0)

export const BY_KEYS: Readonly<Record<BenefitBy, string>> = {
  group: 'web.benefit.by.group', month: 'web.benefit.by.month', repository: 'web.benefit.by.repository', work: 'web.benefit.by.work', person: 'web.benefit.by.person',
}
export const WORK_KEYS: Readonly<Record<BenefitWork, string>> = {
  thread: 'web.benefit.work.thread', automation: 'web.benefit.work.automation', ticket: 'web.benefit.work.ticket', message: 'web.benefit.work.message', repair: 'web.benefit.work.repair', api: 'web.benefit.work.api', other: 'web.benefit.work.other',
}
const NONE_KEYS: Readonly<Partial<Record<BenefitBy, string>>> = { group: 'web.benefit.none.group', repository: 'web.benefit.none.repository', person: 'web.benefit.none.person' }
const GONE_KEYS: Readonly<Partial<Record<BenefitBy, string>>> = { group: 'web.benefit.gone.group', repository: 'web.benefit.gone.repository', person: 'web.benefit.gone.person' }

/** What a line is called; `isTyped`: somebody chose this name, so it can be anything. */
export function lineName(line: Pick<BenefitLine, 'key' | 'kind' | 'name'>, by: BenefitBy, locale: string, say: Say): { name: string; isTyped: boolean } {
  if (by === 'month') return { name: formatMonth(line.key, { locale }), isTyped: false }
  if (by === 'work') return { name: say(WORK_KEYS[line.key as BenefitWork] ?? WORK_KEYS.other), isTyped: false }
  // Also where its numbers are left out: this line has no name of its own then
  if (line.kind === 'none' || line.key === 'none') return { name: say(NONE_KEYS[by] ?? WORK_KEYS.other), isTyped: false }
  if (line.name) return { name: line.name, isTyped: true }
  return { name: say(GONE_KEYS[by] ?? WORK_KEYS.other), isTyped: false }
}
export const goneKey = (by: BenefitBy): string => GONE_KEYS[by] ?? WORK_KEYS.other

/** What is sent to change the settings: always all of them, with the version that the person saw. */
export type SettingsChange = Omit<BenefitSettings, 'version'> & { expectedVersion: number }

// ── the hours ───────────────────────────────────────────────────────────────

export interface HoursForm { /** In hours. */ request: string; /** In minutes. */ look: string }

export const hoursForm = (settings: Pick<BenefitSettings, 'requestMinutes' | 'lookMinutes'>): HoursForm => ({
  request: settings.requestMinutes === null ? '' : String(Math.round((settings.requestMinutes / 60) * 100) / 100),
  look: settings.lookMinutes === null ? '' : String(settings.lookMinutes),
})

/** "2", "1.5" and "1,5" are hours; "1,400" is refused rather than read as one. */
export function minutesOfHours(typed: string): number | null {
  const text = typedNumber(typed)
  return /^\d{1,3}(?:[.,]\d{1,2})?$/.test(text) ? Math.round(Number(text.replace(',', '.')) * 60) : null
}
export const minutesOf = (typed: string): number | null => (/^\d{1,4}$/.test(typedNumber(typed)) ? Number(typedNumber(typed)) : null)

export type HoursProblems = Partial<Record<keyof HoursForm, { key: string; values: Record<string, string> }>>

/** An empty field is a value that is not entered: without both there is no calculation. */
export function hoursProblems(form: HoursForm, locale: string): HoursProblems {
  const problems: HoursProblems = {}
  const request = minutesOfHours(form.request)
  const look = minutesOf(form.look)
  if (form.request.trim() !== '' && (request === null || request < 1 || request > BENEFIT_LIMITS.requestMinutes)) problems.request = { key: 'web.benefit.hoursCard.requestWrong', values: { max: formatNumber(BENEFIT_LIMITS.requestMinutes / 60, { locale }) } }
  if (form.look.trim() !== '' && (look === null || look > BENEFIT_LIMITS.lookMinutes)) problems.look = { key: 'web.benefit.hoursCard.lookWrong', values: { max: formatNumber(BENEFIT_LIMITS.lookMinutes, { locale }) } }
  return problems
}

/** Two texts that say the same number are the same: nothing is saved for them. */
export function hoursBody(form: HoursForm): Pick<BenefitSettings, 'requestMinutes' | 'lookMinutes'> {
  // Two digits after the point are under a third of a minute off: what nobody touched stays to the minute
  return { requestMinutes: form.request.trim() === '' ? null : minutesOfHours(form.request), lookMinutes: form.look.trim() === '' ? null : minutesOf(form.look) }
}
export const isHoursChanged = (form: HoursForm, was: BenefitSettings): boolean => {
  const body = hoursBody(form)
  return body.requestMinutes !== was.requestMinutes || body.lookMinutes !== was.lookMinutes
}

/** After somebody else saved first: what they saved, and in it what was typed here. */
export const hoursAfter = (form: HoursForm, before: BenefitSettings, now: BenefitSettings): HoursForm => {
  const [was, is] = [hoursForm(before), hoursForm(now)]
  return { request: form.request === was.request ? is.request : form.request, look: form.look === was.look ? is.look : form.look }
}

export interface Hours { merged: number; requestHours: number; lookHours: number; hours: number }
/** Merged ones of agents × what one takes a person, less what looking at them took. Null: a value is missing. */
export function hoursOf(merged: number, settings: Pick<BenefitSettings, 'requestMinutes' | 'lookMinutes'>): Hours | null {
  const { requestMinutes, lookMinutes } = settings
  if (requestMinutes === null || lookMinutes === null) return null
  return { merged, requestHours: requestMinutes / 60, lookHours: (merged * lookMinutes) / 60, hours: (merged * (requestMinutes - lookMinutes)) / 60 }
}

// ── what the platform refuses ───────────────────────────────────────────────

export type BenefitProblem = SettingsProblem & { /** Somebody changed it meanwhile. */ isConflict?: boolean }

export function benefitProblem(error: unknown): BenefitProblem {
  const reason = reasonOf(error)
  if (reason === 'version_conflict') return { key: 'web.benefit.problem.changedMeanwhile', isConflict: true }
  if (reason === 'people_not_shown') return { key: 'web.benefit.problem.peopleNotShown' }
  return settingsProblem(error)
}
