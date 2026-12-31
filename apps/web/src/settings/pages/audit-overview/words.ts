/** Words, numbers and small sums of the overview of the audit log (SEE-6). */
import type { i18n as I18n, TFunction } from 'i18next'
import type { AuditLook, AuditOverview, AuditOverviewSums, LookWords } from '@nexgile/platform-client'
import { activeLanguage, dateTimeFormat, formatCountryName, formatDate, formatDateTime, formatDay, formatNumber, numberFormat, relativeTimeFormat } from '../../../format'
import { serverNow } from '../../../server-clock'
import { type AuditFilterValues, localDay } from '../../audit-filters'

export const KEY = 'web.settings.audit'
/** The texts of the page by what comes after `web.settings.audit.`. The build finds here that the settings need all of them (`build/locale-split.ts`). */
export const auditText = (t: TFunction) => (name: string, values: Record<string, unknown> = {}): string => t(`web.settings.audit.${name}`, values)
/** The same, and null for one that does not exist. Asking for a text that is not there would load the texts of the whole app (`src/app-strings.ts`). */
export const auditTextIfAny = (t: TFunction, i18n: I18n) => (name: string): string | null => (i18n.exists(`web.settings.audit.${name}`) ? auditText(t)(name) : null)

/** "97.8 %". What is not quite everything never reads as 100. Null: there is nothing to share. */
export function shareWords(part: number, all: number): string {
  if (all === 0) return '–'
  const share = Math.round((part * 1000) / all) / 1000
  const honest = part < all && share === 1 ? 0.999 : part > 0 && share === 0 ? 0.001 : share
  return numberFormat(activeLanguage(), { style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(honest)
}
export const wentWell = ({ events, denied, failed }: AuditOverviewSums): number => events - denied - failed

const signed = (value: number, options: Intl.NumberFormatOptions = {}): string => numberFormat(activeLanguage(), { signDisplay: 'exceptZero', maximumFractionDigits: 1, ...options }).format(value)
/** "+29", "−3", "0". */
export const differenceWords = (now: number, before: number): string => signed(now - before)
/** "+6 %". From nothing there is no share: the number itself. */
export const changeWords = (now: number, before: number): string => (before === 0 ? differenceWords(now, before) : signed((now - before) / before, { style: 'percent', maximumFractionDigits: 0 }))
/** "−0.7 points" in the share that went well. Null: one of both times had no events. */
export function pointsOf(now: AuditOverviewSums, before: AuditOverviewSums): string | null {
  if (now.events === 0 || before.events === 0) return null
  return signed((wentWell(now) / now.events - wentWell(before) / before.events) * 100, { minimumFractionDigits: 1 })
}

const DAY_MS = 86_400_000
/** "today, 09:40", "yesterday, 02:00", or the date with the time. */
export function momentWords(time: string, now = serverNow()): string {
  const [at, today] = [new Date(time), new Date(now)]
  const day = (one: Date) => Date.UTC(one.getFullYear(), one.getMonth(), one.getDate()) / DAY_MS
  const ago = day(at) - day(today)
  if (ago !== 0 && ago !== -1) return formatDateTime(at)
  return `${relativeTimeFormat(activeLanguage()).format(ago, 'day')}, ${dateTimeFormat(activeLanguage(), { timeStyle: 'short' }).format(at)}`
}

/** The last moment of a time that ends at midnight belongs to the day before. */
export const lastMoment = (to: string): number => Date.parse(to) - 1
export const spanWords = (t: TFunction, from: string, to: string): string => {
  const [first, last] = [formatDate(from), formatDate(lastMoment(to))]
  return first === last ? first : t(`${KEY}.overview.ownTime`, { from: first, to: last })
}

export const wordsOfLooks = (t: TFunction): LookWords => ({
  t: auditText(t), number: formatNumber, day: (day) => formatDay(day), moment: (time) => momentWords(time),
  country: formatCountryName,
})

/** What stands under a bar: the day of the week in a week, else a date under every few bars. */
export function barLabels({ times, step }: Pick<AuditOverview, 'times' | 'step'>): Array<string | null> {
  const every = Math.ceil(times.length / 7)
  const format = dateTimeFormat(activeLanguage(), step === 'month' ? { month: 'short' } : times.length <= 7 && step === 'day' ? { weekday: 'short' } : { day: 'numeric', month: 'short' })
  return times.map(({ from }, at) => (at % every === 0 ? format.format(new Date(from)) : null))
}

/** Which events of the list a line is about. Null: they are not in the log, as those of a program that does not ask any more. */
export function lookFilters(look: AuditLook): Partial<AuditFilterValues> | null {
  const first = localDay(new Date(look.at))
  const who = (one: { type: string; id: string }) => (one.type === 'user' || one.type === 'api_token' ? { actor: `${one.type}:${one.id}` } : { actor: one.type })
  const until = (day: string) => ({ from: first, to: day > first ? day : first })
  switch (look.kind) {
    case 'refusals': return { ...until(look.day), ...who(look.who), outcome: 'denied' }
    case 'country': case 'token': return { ...until(first), ...who(look.who) }
    case 'rights': return { ...until(first), kind: 'rights', ...(look.by ? who(look.by) : {}) }
    case 'export': return { ...until(look.day), ...who(look.who), kind: 'taken_out' }
    case 'night': return { ...until(localDay(new Date(Date.parse(look.until) - 1))), ...who(look.who) }
    case 'sending': return null
  }
}
