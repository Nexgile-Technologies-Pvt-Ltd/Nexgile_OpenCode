/** What the page that finds runs says about its filter and its numbers, in the words of the reader. */
import type { Answer } from '../api/client.ts'
import type { TextKey, Texts } from '../i18n/index.ts'
import { linesFor } from '../agents/cost.ts'
import { visible } from '../ui/outside.ts'
import { dayIn } from '../ui/time.ts'
import { type Field, FIELDS, type Filter, isSame } from './filter.ts'
import { problemKey } from './words.ts'

export type Choices = Answer<'runs.choices'>

const tagOf = (language: Texts['language']): string => (language === 'en' ? 'en-GB' : 'de-DE')
const isDay = (text: string): boolean => text.length === 10

/** `25–31 Dec 2026`, or `24 Dec 2026, 09:00 – 10:00` for a part of a day, in the time zone of the area. */
export function spanIn(language: Texts['language'], timeZone: string, from: string, to: string): string {
  if (isDay(from) && isDay(to)) return new Intl.DateTimeFormat(tagOf(language), { dateStyle: 'medium', timeZone: 'UTC' }).formatRange(Date.parse(from), Date.parse(to))
  return new Intl.DateTimeFormat(tagOf(language), { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone }).formatRange(Date.parse(from), Date.parse(to))
}

/** What stands under one end of a chart: `25 Dec 2026`, or `24 Dec, 09:00`. */
export const edgeIn = (language: Texts['language'], timeZone: string, at: string): string =>
  isDay(at) ? dayIn(language, at) : new Intl.DateTimeFormat(tagOf(language), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone }).format(Date.parse(at))

export function timeWords({ t, language }: Texts, { last, from, to }: Filter, timeZone: string): string {
  if (last !== undefined) return t(`runs.find.last.${last}` as TextKey)
  const one = (at: string): string => (isDay(at) ? dayIn(language, at) : new Intl.DateTimeFormat(tagOf(language), { dateStyle: 'medium', timeStyle: 'short', timeZone }).format(Date.parse(at)))
  if (from !== undefined && to !== undefined) return isDay(from) === isDay(to) ? spanIn(language, timeZone, from, to) : `${one(from)} – ${one(to)}`
  return from !== undefined ? t('runs.find.since', { at: one(from) }) : to !== undefined ? t('runs.find.until', { at: one(to) }) : t('runs.find.always')
}

const UNITS = [[86_400_000, { en: 'd', de: 'T.' }], [3_600_000, { en: 'h', de: 'Std.' }], [60_000, { en: 'min', de: 'Min.' }], [1000, { en: 's', de: 's' }], [1, { en: 'ms', de: 'ms' }]] as const

/** `3.1 s`, `4 min 30 s`, `250 ms`: the two largest parts. */
export function lengthIn(language: Texts['language'], ms: number): string {
  const part = (value: number, unit: (typeof UNITS)[number][1], digits = 0): string => `${new Intl.NumberFormat(tagOf(language), { maximumFractionDigits: digits }).format(value)}\u00A0${unit[language]}`
  if (ms < 1) return part(0, UNITS[3][1])
  const at = UNITS.findIndex(([size]) => ms >= size)
  const [size, unit] = UNITS[at]!
  if (size <= 1000) return part(ms / size, unit, size === 1000 && ms < 60_000 ? 1 : 0)
  const [nextSize, next] = UNITS[at + 1]!
  const rest = Math.floor((ms % size) / nextSize)
  return part(Math.floor(ms / size), unit) + (rest > 0 ? ` ${part(rest, next)}` : '')
}

/** Round lengths for the lines of a chart, in the unit that a person would take. */
export function linesOfTime(mostMs: number): number[] {
  const unit = [86_400_000, 3_600_000, 60_000, 1000].find((size) => mostMs >= 2 * size) ?? 1
  return linesFor(mostMs / unit).map((line) => line * unit)
}

/** Whole numbers for the lines of a chart: there is no half run. */
export function linesOfCount(most: number): number[] {
  if (most <= 3) return Array.from({ length: Math.max(most, 0) + 1 }, (_, line) => line)
  const lines = linesFor(most)
  return lines.every(Number.isInteger) ? lines : [0, 5, 10]
}

/** What one field of the filter asks for. `choices`: with the names of what has an id. Null for the time, which has its own words. */
export function fieldWords(texts: Texts, field: Exclude<Field, 'last' | 'from' | 'to'>, value: string, { package: name }: Filter, choices: Choices | undefined): string {
  const { t, language } = texts
  const pack = choices?.packages.find(({ id }) => id === name)
  const titleIn = (list: ReadonlyArray<{ id: string; title: string | null }> | undefined): string => visible(list?.find(({ id }) => id === value)?.title ?? value)
  switch (field) {
    case 'package': return visible(pack?.title ?? value)
    case 'workflow': return titleIn(pack?.workflows)
    case 'agent': return titleIn(pack?.agents)
    case 'tool': return titleIn(pack?.tools)
    case 'release': {
      const of = choices?.packages.find(({ releases }) => releases.some(({ id }) => id === value))
      return of ? `${visible(of.title ?? of.id)} ${of.releases.find(({ id }) => id === value)!.version}` : value
    }
    case 'state': return stateWords(texts, value)
    case 'who': return visible(choices?.who.find(({ id }) => id === value)?.name ?? t('runs.find.who.gone'))
    case 'startedBy': return t(`runs.find.by.${value}` as TextKey)
    case 'model': return visible(value.slice(value.indexOf('/') + 1))
    case 'longerThanMs': return t('runs.find.longer', { time: lengthIn(language, Number(value)) })
    case 'dearerThanUsd': return t('runs.find.dearer', { amount: amountIn(language, value) })
    case 'error': return errorWords(texts, value)
    case 'endedWithinHours': return t(value === '24' ? 'runs.list.ended.day' : 'runs.list.ended.week')
    case 'search': case 'tag': return visible(value)
  }
}

/** What people look for: several states stand together. */
export const STATE_CHOICES = [
  ['queued,running,waiting,paused', 'runs.list.open'],
  ['waiting', 'runs.state.waiting'],
  ['failed,overdue', 'runs.list.bad'],
  ['failed', 'runs.state.failed'],
  ['overdue', 'runs.state.overdue'],
  ['done', 'runs.state.done'],
  ['canceled', 'runs.state.canceled'],
] as const satisfies ReadonlyArray<readonly [string, TextKey]>

export function stateWords({ t }: Texts, value: string): string {
  const known = STATE_CHOICES.find(([states]) => states === value)
  return known ? t(known[1]) : value.split(',').map((one) => t(`runs.state.${one}` as TextKey)).join(', ')
}

export function errorWords({ t }: Texts, code: string): string {
  const key = problemKey(code)
  return key ? `${t(key)} (${code})` : visible(code)
}

/** `USD 0.05` */
export const amountIn = (language: Texts['language'], usd: string): string =>
  new Intl.NumberFormat(tagOf(language), { style: 'currency', currency: 'USD', currencyDisplay: 'code', minimumFractionDigits: 2, maximumFractionDigits: Number(usd) > 0 && Number(usd) < 0.0001 ? 6 : Number(usd) < 1 ? 4 : 2 }).format(Number(usd))

/** What a whole filter asks for, in one line: `Last 7 days · Longer than 10 sec`. */
export function filterWords(texts: Texts, filter: Filter, choices: Choices | undefined, timeZone: string): string {
  const fields = FIELDS.filter((field) => field !== 'last' && field !== 'from' && field !== 'to').flatMap((field) => (filter[field] === undefined ? [] : [[field, filter[field]] as const]))
  // the package stands there with what is asked for of it
  const shown = fields.filter(([field]) => field !== 'package' || fields.every(([one]) => !['workflow', 'agent', 'tool'].includes(one)))
  return [timeWords(texts, filter, timeZone), ...shown.map(([field, value]) => fieldWords(texts, field, value, filter, choices))].join(' · ')
}

export const isUnchanged = (view: { filter: Record<string, string> }, filter: Filter): boolean => isSame(view.filter as Filter, { ...filter, search: undefined })
