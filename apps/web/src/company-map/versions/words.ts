/** The words of the tab Versions (CMP-7). */
import type { TFunction } from 'i18next'
import type { CompanyMapUsePart, CompanyMapValue, CompanyMapValues, CompanyMapVersion, CompanyMapVersionMark } from '@nexgile/platform-client'
import { isPercent, numberInWords, unitBeside } from '@nexgile/shared/databases/answer-words'
import { activeLanguage, dateTimeFormat, formatDateTime, formatList, formatNumber, numberFormat } from '../../format'
import { entryName } from '../../studio/ontology/entry-name'

/** `32`, or its moment for who is not told that there are others between. To the second: whoever approves one entry after the other makes several versions in a minute, and each has to have a name of its own. */
export const shortVersion = ({ number, at }: CompanyMapVersionMark): string => (number === null ? formatDateTime(at, { withSeconds: true }) : formatNumber(number))
export const versionName = (t: TFunction, mark: CompanyMapVersionMark): string => t(mark.number === null ? 'companyMap.versions.ofTime' : 'companyMap.versions.name', { version: shortVersion(mark) })

/** In the middle of a sentence. */
export const versionInText = (t: TFunction, mark: CompanyMapVersionMark): string => t(mark.number === null ? 'companyMap.versions.inTextOfTime' : 'companyMap.versions.inText', { version: shortVersion(mark) })

export function pairName(t: TFunction, from: CompanyMapVersionMark | null, to: CompanyMapVersionMark): string {
  const version = shortVersion(to)
  if (from === null) return to.number === 1 ? t('companyMap.versions.first') : t('companyMap.versions.fromNothing', { version })
  return t('companyMap.versions.pair', { from: shortVersion(from), to: version })
}

const quoted = (title: string): string => `“${title}”`
/** What a version is about: what somebody wrote, or else what happened to which entries. */
export function versionSays(t: TFunction, { made, note, entries, total }: Pick<CompanyMapVersion, 'made' | 'note' | 'entries' | 'total'>): string {
  if (note !== null) return note
  const more = total - entries.length
  const names = formatList([...entries.map((one) => quoted(entryName(one))), ...(more > 0 ? [t('companyMap.versions.more', { count: more, number: formatNumber(more) })] : [])])
  // whoever approves a new entry and whoever approves a change do the same, and it reads as what came of it
  const isNew = made === 'approve' && entries.length > 0 && entries.every(({ became }) => became === 'new')
  return t(`companyMap.versions.made.${isNew ? 'new' : made}`, { names, count: total })
}
export const madeBy = (t: TFunction, { made, by }: Pick<CompanyMapVersion, 'made' | 'by'>): string => by?.name ?? t(made === 'outdated' ? 'companyMap.versions.byLook' : 'companyMap.versions.bySomebody')

/** The part of the product that a place belongs to, in the order in which they are listed. */
export const USE_PLACES = ['map', 'studio', 'cowork', 'goals', 'specs', 'outside'] as const
export const PLACE_OF: Readonly<Record<CompanyMapUsePart, (typeof USE_PLACES)[number]>> = {
  map: 'map', studio: 'studio', answer: 'cowork', schedule: 'cowork', automation: 'cowork', watch: 'goals', goal: 'goals', term: 'specs', requirement: 'specs', document: 'specs', program: 'outside',
}

/** A number of the source as people write it, with its unit. */
export const valueInWords = (value: string, unit: string | null): string => [numberInWords(value, unit, activeLanguage()), unitBeside(unit, activeLanguage())].filter(Boolean).join(' ')

/** `December 2026`, `2026`: a day without a time, so it is the same for everybody. */
export function periodName(t: TFunction, { period, from }: Pick<CompanyMapValues['periods'][number], 'period' | 'from'>): string {
  if (period === 'all' || from === null) return t('companyMap.values.all')
  return dateTimeFormat(activeLanguage(), { timeZone: 'UTC', year: 'numeric', ...(period === 'month' && { month: 'long' }) }).format(new Date(`${from}T00:00:00Z`))
}

/** The days of a known answer, such as "Nov 1 – 30, 2026", or that it is about everything. */
export function daysName(t: TFunction, { from, until }: Pick<NonNullable<CompanyMapValues['known']>, 'from' | 'until'>): string {
  if (from === null || until === null) return t('companyMap.values.all')
  return dateTimeFormat(activeLanguage(), { timeZone: 'UTC', dateStyle: 'medium' }).formatRange(new Date(`${from}T00:00:00Z`), new Date(`${until}T00:00:00Z`))
}

export interface ValueChange { kind: 'less' | 'more' | 'same' | 'other'; words: string }
/** How much more or less the second one is. Null: one of them is missing, or they count something else. */
export function changeOfValues(t: TFunction, before: CompanyMapValue, after: CompanyMapValue): ValueChange | null {
  if (before.value === null || after.value === null) return null
  // another unit is another thing: 12 percent is not less than 700 euros
  if (before.unit !== after.unit) return { kind: 'other', words: t('companyMap.values.otherUnit') }
  const [was, is] = [Number(before.value), Number(after.value)]
  if (!Number.isFinite(was) || !Number.isFinite(is)) return null
  if (before.value === after.value || was === is) return { kind: 'same', words: t('companyMap.values.same') }
  const kind = is < was ? 'less' : 'more'
  if (isPercent(after.unit)) return { kind, words: t(`companyMap.values.points.${kind}`, { points: numberFormat(activeLanguage(), { maximumSignificantDigits: 3 }).format(Math.abs(is - was)) }) }
  if (was === 0) return { kind, words: t(`companyMap.values.than0.${kind}`) }
  const share = Math.abs((is - was) / was)
  // 0.02 % is a difference, and rounding must not say that it is none
  const size = numberFormat(activeLanguage(), { style: 'percent', ...(share >= 0.001 ? { maximumFractionDigits: share >= 0.1 ? 0 : 1 } : { maximumSignificantDigits: 1 }) }).format(share)
  return { kind, words: t(`companyMap.values.by.${kind}`, { percent: size }) }
}
