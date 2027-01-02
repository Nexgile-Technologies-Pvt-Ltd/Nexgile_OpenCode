/** What the page that finds runs says about its filter and its numbers, in the words of the reader. */
import type { Answer } from '../api/client.ts'
import type { TextKey, Texts } from '../i18n/index.ts'
import { linesFor } from '../agents/cost.ts'
import { channelName } from '../channels/kinds.ts'
import { choiceKey } from '../choices/chosen.ts'
import { nameOfRule, ruleOfKey } from '../rules/names.ts'
import { languageName } from '../ui/language-name.ts'
import { visible } from '../ui/outside.ts'
import { clearly, dayIn } from '../ui/time.ts'
import { ANY_MODEL, type Field, FIELDS, type Filter, isNot, isSame, NO_CENTRE, NONE, valuesOf } from './filter.ts'
import { amountIn, lengthIn, tagOf } from './lengths.ts'
import { isDay, spanIn } from './times.ts'
import { problemKey } from './words.ts'

export type Choices = Answer<'runs.choices'>

/** What stands under one end of a chart: `25 Dec 2026`, or `24 Dec, 09:00`. */
export const edgeIn = (language: Texts['language'], timeZone: string, at: string): string =>
  isDay(at) ? dayIn(language, at) : clearly(new Intl.DateTimeFormat(tagOf(language), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone }), Date.parse(at))

export function timeWords({ t, language }: Texts, { last, from, to }: Filter, timeZone: string): string {
  if (last !== undefined) return t(`runs.find.last.${last}` as TextKey)
  const one = (at: string): string => (isDay(at) ? dayIn(language, at) : clearly(new Intl.DateTimeFormat(tagOf(language), { dateStyle: 'medium', timeStyle: 'short', timeZone }), Date.parse(at)))
  if (from !== undefined && to !== undefined) return isDay(from) === isDay(to) ? spanIn(language, timeZone, from, to) : `${one(from)} – ${one(to)}`
  return from !== undefined ? t('runs.find.since', { at: one(from) }) : to !== undefined ? t('runs.find.until', { at: one(to) }) : t('runs.find.always')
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

/** What one button of the filter asks for. Some of them have several fields. */
const PAIRS = { tokens: ['moreTokensThan', 'fewerTokensThan'], score: ['scoreFrom', 'scoreTo'], document: ['document', 'documentVersion', 'documentBy'] } as const satisfies Record<string, readonly Field[]>
type OfPair = (typeof PAIRS)[keyof typeof PAIRS][number]
export type Part = Exclude<Field, 'last' | 'from' | 'to' | 'search' | 'not' | OfPair> | keyof typeof PAIRS
const isPair = (part: string): part is keyof typeof PAIRS => Object.hasOwn(PAIRS, part)
export const fieldsOf = (part: Part): readonly Field[] => (isPair(part) ? PAIRS[part] : [part])
export const isAsked = (filter: Filter, part: Part): boolean => fieldsOf(part).some((field) => filter[field] !== undefined)

/** More of them nobody reads in one line. */
const MOST_NAMED = 3
/** `Refunds or Help desk`, and of many `Refunds, Help desk or 4 others`. */
export function listWords({ t, language }: Texts, words: readonly string[], type: 'or' | 'and'): string {
  const named = words.length > MOST_NAMED ? [...words.slice(0, MOST_NAMED - 1), t('runs.find.others', { count: words.length - MOST_NAMED + 1 })] : words
  return new Intl.ListFormat(tagOf(language), { type: type === 'or' ? 'disjunction' : 'conjunction' }).format(named)
}

/** What a part of the filter is called. */
export const partName = ({ t }: Texts, part: Part): string => t(`runs.find.${part}` as TextKey)

export const numberIn = (language: Texts['language'], value: number, digits = 0): string => new Intl.NumberFormat(tagOf(language), { maximumFractionDigits: digits }).format(value)

/** What a part of the filter asks for, without its name: `Refunds or Help desk`, `over 4,000`. `choices`: with the names of what has an id. */
function askedWords(texts: Texts, part: Part, filter: Filter, choices: Choices | undefined): string {
  const { t, language } = texts
  const over = (value: string): string => t('runs.find.over', { value })
  if (part === 'tokens') {
    const [more, fewer] = [filter.moreTokensThan, filter.fewerTokensThan]
    const ends = [more === undefined ? [] : over(numberIn(language, Number(more))), fewer === undefined ? [] : t('runs.find.under', { value: numberIn(language, Number(fewer)) })].flat()
    return listWords(texts, ends, 'and')
  }
  if (part === 'score') {
    const [from, to] = [filter.scoreFrom, filter.scoreTo].map((score) => (score === undefined ? null : numberIn(language, Number(score), 3)))
    return from === null ? t('runs.find.score.to', { to: to! }) : to === null ? t('runs.find.score.from', { from: from! }) : from === to ? from! : t('runs.find.score.between', { from: from!, to: to! })
  }
  if (part === 'document') {
    const names = valuesOf(filter, part).map(documentWords)
    const versions = valuesOf(filter, 'documentVersion').map(visible)
    const ones = isNot(filter, part) ? t('runs.find.allBut', { list: listWords(texts, names, 'and') }) : listWords(texts, names, 'or')
    const inVersions = versions.length === 0 ? ones : t('runs.find.document.inVersion', { documents: ones, versions: listWords(texts, versions, 'or') })
    return filter.documentBy === undefined ? inVersions : t('runs.find.document.touched', { documents: inVersions })
  }
  if (part === 'moreThinkingThan') return over(numberIn(language, Number(filter[part])))
  if (part === 'firstWordOverMs') return over(lengthIn(language, Number(filter[part])))
  if (part === 'has') {
    const all = valuesOf(filter, 'has')
    return listWords(texts, all.map((one) => (one.startsWith('-') ? t('runs.find.without', { what: t(`runs.find.hasNo.${one.slice(1)}` as TextKey) }) : t(`runs.find.has.${one}` as TextKey))), 'and')
  }
  if (part === 'state' && !isNot(filter, 'state') && STATE_CHOICES.some(([states]) => states === filter.state)) return stateWords(texts, filter.state!)
  const values = valuesOf(filter, part)
  const words = values.map((value) => valueWords(texts, part, value, filter, choices))
  return isNot(filter, part) ? t('runs.find.allBut', { list: listWords(texts, words, 'and') }) : listWords(texts, words, 'or')
}

/** What stands on a button of the filter: `Tool: Read an invoice`, `Slower than 5 s`. */
export function partWords(texts: Texts, part: Part, filter: Filter, choices: Choices | undefined): string {
  const words = askedWords(texts, part, filter, choices)
  if (part === 'longerThanMs' || part === 'dearerThanUsd') return words
  // `Supplier: South` says already what it is about
  if (part === 'choice' && !isNot(filter, part) && valuesOf(filter, part).length === 1) return words
  // only what it must not have: `Runs without a wait for a person` says it as the button does
  return texts.t('runs.find.one', { what: partName(texts, part), one: words })
}

/** One value of a field in words. */
export function valueWords(texts: Texts, field: Exclude<Part, 'tokens' | 'score'>, value: string, { package: name }: Filter, choices: Choices | undefined): string {
  const { t, language } = texts
  /** Of something with its package in front of it. */
  const titleIn = (list: 'workflows' | 'agents' | 'tools'): string => {
    const at = value.indexOf('/')
    const [of, id] = at < 0 ? [name, value] : [value.slice(0, at), value.slice(at + 1)]
    return visible(choices?.packages.find((pack) => pack.id === of)?.[list].find((one) => one.id === id)?.title ?? id)
  }
  switch (field) {
    case 'package': return visible(choices?.packages.find(({ id }) => id === value)?.title ?? value)
    case 'workflow': return titleIn('workflows')
    case 'agent': return titleIn('agents')
    case 'tool': return titleIn('tools')
    case 'release': {
      const of = choices?.packages.find(({ releases }) => releases.some(({ id }) => id === value))
      return of ? `${visible(of.title ?? of.id)} ${of.releases.find(({ id }) => id === value)!.version}` : value
    }
    case 'choice': return choiceWords(texts, choices?.choices.find((one) => choiceKey(one) === value || choiceKey(one).endsWith(`/${value}`)) ?? { ...partsOfChoice(value), nameTitle: null, title: null })
    case 'state': return stateWords(texts, value)
    case 'who': return visible(choices?.who.find(({ id }) => id === value)?.name ?? t('runs.find.who.gone'))
    case 'startedBy': return t(`runs.find.by.${value}` as TextKey)
    case 'model': return value === ANY_MODEL ? t('runs.find.model.any') : visible(value.slice(value.indexOf('/') + 1))
    case 'longerThanMs': return t('runs.find.longer', { time: lengthIn(language, Number(value)) })
    case 'dearerThanUsd': return t('runs.find.dearer', { amount: amountIn(language, value) })
    case 'error': return errorWords(texts, value)
    case 'proof': return t(`runs.find.proof.${value}` as TextKey)
    case 'has': return t(`runs.find.has.${value}` as TextKey)
    case 'costCentre': return centreWords(texts, choices?.costCentres?.find(({ id }) => id === value) ?? { id: value, title: null })
    case 'endedWithinHours': return t(value === '24' ? 'runs.list.ended.day' : 'runs.list.ended.week')
    case 'mark': return t(`runs.find.mark.${value}` as TextKey)
    case 'severity': return t(`severity.${value}` as TextKey)
    case 'rule': return nameOfRule(texts, ruleOfKey(value))
    case 'channel': return value === NONE ? t('runs.find.channel.none') : channelName(texts, value)
    case 'language': return value === NONE ? t('runs.find.language.none') : languageName(language, value)
    case 'moreThinkingThan': case 'firstWordOverMs': return value
    case 'conversation': case 'case': return shortId(value)
    case 'tag': return visible(value)
    case 'document': return documentWords(value)
  }
}

type ChoiceNamed = Pick<Choices['choices'][number], 'name' | 'nameTitle' | 'key' | 'title'>
/** `Supplier: South`: with which of several connections a run works. */
export const choiceWords = ({ t }: Pick<Texts, 't'>, { name, nameTitle, key, title }: ChoiceNamed): string => t('runs.find.choice.one', { name: visible(nameTitle ?? name), choice: visible(title ?? key) })
function partsOfChoice(value: string): { name: string; key: string } {
  const [name = '', key = ''] = value.slice(value.indexOf('/') + 1).split(':')
  return { name, key }
}

/** `refund-rules/prices` of the number that a base gives a document, and any other number as it is. */
export const documentWords = (number: string): string => visible(number.replace(/^knowledge\//, ''))

/** Of a long id its beginning, by which people tell two apart. */
export const shortId = (id: string): string => visible(id.length > 20 ? `${id.slice(0, 13)}…` : id)

/** `Service (4711)`: finance knows the number, and others the name. */
export const centreWords = ({ t }: Texts, { id, title }: Choices['costCentres'][number]): string =>
  id === NO_CENTRE ? t('shell.noCentre') : title === null ? visible(id) : `${visible(title)} (${visible(id)})`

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
  return t(known ? known[1] : (`runs.state.${value}` as TextKey))
}

export function errorWords({ t }: Texts, code: string): string {
  const key = problemKey(code)
  return key ? `${t(key)} (${code})` : visible(code)
}

/** With their names, because their words alone do not say what they are about. */
const NAMED: ReadonlySet<Part> = new Set(['tokens', 'score', 'moreThinkingThan', 'firstWordOverMs', 'mark', 'severity', 'rule', 'channel', 'language', 'conversation', 'case', 'document'])
const PARTS = [...new Set(FIELDS.flatMap((field): Part[] => {
  if (field === 'last' || field === 'from' || field === 'to' || field === 'search' || field === 'not') return []
  return [(Object.keys(PAIRS) as Array<keyof typeof PAIRS>).find((pair) => (PAIRS[pair] as readonly Field[]).includes(field)) ?? (field as Part)]
}))]

/** What a whole filter asks for, in one line: `Last 7 days · Slower than 10 s · Tokens: over 4,000`. */
export function filterWords(texts: Texts, filter: Filter, choices: Choices | undefined, timeZone: string): string {
  const shown = PARTS.filter((part) => isAsked(filter, part))
  // the package stands there with what is asked for of it
  const parts = shown.filter((part) => part !== 'package' || isNot(filter, 'package') || !['workflow', 'agent', 'tool'].some((one) => shown.includes(one as Part)))
  return [timeWords(texts, filter, timeZone), ...parts.map((part) => (NAMED.has(part) || isNot(filter, part as Field) || (part === 'has' && filter.has!.includes('-')) ? partWords : askedWords)(texts, part, filter, choices))].join(' · ')
}

export const isUnchanged = (view: { filter: Record<string, string> }, filter: Filter): boolean => isSame(view.filter as Filter, { ...filter, search: undefined })
