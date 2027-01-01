/** How an answer over several sources was worked out (ACR-3, docs/cloud/questions-over-several-sources.md), as the steps that somebody reads from the top to the bottom. */
import type { TFunction } from 'i18next'
import type { DataAcross, DataAcrossPart } from '@nexgile/platform-client'
import { durationInWords } from '@nexgile/shared/databases/missing'
import { activeLanguage, formatDollars, formatNumber, listFormat, numberFormat } from '../../format'
import { endOf, sizeOf, type Said } from './words'

/** As the record keeps them, a part can stand before the one whose rows it waits for. Here each comes after that one. */
export function stepsOf(parts: readonly DataAcrossPart[]): DataAcrossPart[] {
  const steps: DataAcrossPart[] = []
  const left = [...parts]
  while (left.length > 0) {
    const next = left.findIndex(({ waitsFor }) => waitsFor === null || !left.some(({ id }) => id === waitsFor))
    // two that wait for each other are in no plan; whatever came, nothing is left out
    steps.push(...left.splice(Math.max(next, 0), 1))
  }
  return steps
}

const WAITS: Said = { key: 'web.data.plan.waits', tone: 'quiet' }
const NOT_ASKED: Said = { key: 'web.data.plan.notAsked', tone: 'quiet' }
/** `isRunning`: the whole question, so what waits will still be asked. */
export const endOfPart = ({ state, reason }: Pick<DataAcrossPart, 'state' | 'reason'>, isRunning: boolean): Said => (state === 'waiting' ? (isRunning ? WAITS : NOT_ASKED) : endOf({ state, reason }))

/** The last step: what the sources gave is put together here. Null: there is no such step, because one source answered alone. */
export function endOfTogether({ parts: all, state, together }: Pick<DataAcross, 'parts' | 'state' | 'together'>): Said | null {
  const parts = all.filter(({ isExtra }) => !isExtra)
  if (together !== null) return { key: 'web.data.end.ok', tone: 'good' }
  if (parts.length < 2) return null
  // each source has added up its own sum, so there were no rows to put together, and the answer is there
  if (state === 'ok') return { key: 'web.data.end.ok', tone: 'good' }
  const isAllHere = parts.every((part) => part.state === 'ok')
  if (state === 'running') return isAllHere ? { key: 'web.data.end.running', tone: 'busy' } : WAITS
  if (state === 'stopped') return { key: 'web.data.reason.stopped', tone: 'quiet' }
  return isAllHere ? { key: 'web.data.end.failed', tone: 'bad' } : { key: 'web.data.plan.notDone', tone: 'quiet' }
}

/** "1,204 rows, 0.2 s, 1.1 MB read, in 2 questions". */
export const inOneLine = (words: readonly string[]): string => listFormat(activeLanguage(), { type: 'unit', style: 'short' }).format(words)

/** 4 ms, 0.2 s and 47 s: what took some time never reads as nothing. */
export function timeOf(ms: number, t: TFunction): string {
  if (ms < 100) return numberFormat(activeLanguage(), { style: 'unit', unit: 'millisecond', unitDisplay: 'short' }).format(Math.max(1, Math.round(ms)))
  const seconds = ms / 1_000
  return t('web.data.record.seconds', { seconds: formatNumber(seconds < 10 ? Math.round(seconds * 10) / 10 : Math.round(seconds)) })
}

/** What a step was about. `numberOfStep`: of the one whose rows say what this one is asked for. */
export function aboutPart({ title, waitsFor, by, keys, isFirstDay, isExtra }: DataAcrossPart, numberOfStep: number | null, t: TFunction): string {
  if (title === null) return ''
  if (isFirstDay) return t('web.data.plan.firstDay', { what: title })
  // ACR-6: the answer does not hang on it
  if (isExtra) return t('web.data.plan.partners', { what: title })
  if (waitsFor === null || numberOfStep === null) return title
  const step = formatNumber(numberOfStep)
  return keys === null || by === null ? t('web.data.plan.forThose', { what: title, step }) : t('web.data.plan.forKeys', { what: title, step, by, count: keys, number: formatNumber(keys) })
}

/** What a step took, as far as somebody knows it and may know it. */
export function tookOf({ rows, ms, bytes, usd, calls, questions, isAddedUp, behind }: DataAcrossPart, t: TFunction): string[] {
  return [
    rows !== null && t(isAddedUp ? 'web.data.plan.lines' : 'web.data.plan.rows', { count: rows, number: formatNumber(rows) }),
    ms !== null && timeOf(ms, t),
    bytes !== null && t('web.data.plan.read', { size: sizeOf(bytes) }),
    usd !== null && formatDollars(usd),
    calls !== null && t('web.data.plan.calls', { count: calls, number: formatNumber(calls) }),
    behind !== undefined && (behind === 'unknown' ? t('web.data.plan.copy') : t('web.data.plan.behind', { time: durationInWords(behind, activeLanguage()) })),
    questions > 1 && t('web.data.plan.questions', { count: questions, number: formatNumber(questions) }),
  ].filter((words) => words !== false)
}

/** ACR-9: what an answer cost one of its sources. */
export interface SourceCost {
  name: string
  /** In hundredths of what one person may read there in a day. Null: the source does not say what it reads, or nobody counts it. */
  ofDay: number | null
  /** So many questions of this answer it had at the same time, of so many that one person can have there. */
  places: { taken: number; of: number } | null
  calls: number | null
  ms: number | null
}
/** Each source once, in the order in which it was asked first. One that was never asked cost nothing and is not among them. */
export function costsOf(parts: readonly DataAcrossPart[]): SourceCost[] {
  const sum = (own: readonly DataAcrossPart[], of: 'bytes' | 'calls' | 'ms'): number | null => own.reduce<number | null>((all, part) => (part[of] === null ? all : (all ?? 0) + part[of]), null)
  const asked = stepsOf(parts).filter(({ connection, questions, ms }) => connection !== null && questions > 0 && ms !== null)
  return [...Map.groupBy(asked, ({ connection }) => connection!.id ?? connection!.name).values()].map((own) => {
    const day = own.find(({ dayBytes }) => dayBytes !== null)?.dayBytes ?? null
    const bytes = sum(own, 'bytes')
    const places = own.flatMap((part) => part.places ?? [])
    return {
      name: own[0]!.connection!.name, ofDay: bytes === null || !day ? null : (bytes / day) * 100, calls: sum(own, 'calls'), ms: sum(own, 'ms'),
      places: places.length === 0 ? null : { taken: Math.max(...places.map(({ taken }) => taken)), of: places.at(-1)!.of },
    }
  })
}
/** "0.1 %" and "2 %", and never nothing for what was something. */
function partOfDay(percent: number): { key: 'less' | 'of'; percent: string } {
  const text = (value: number, digits: number): string => numberFormat(activeLanguage(), { style: 'percent', maximumFractionDigits: digits }).format(value / 100)
  return percent < 0.1 ? { key: 'less', percent: text(0.1, 1) } : { key: 'of', percent: text(percent, percent < 1 ? 1 : 0) }
}
/** "2 % of your day, 1 of 3 places". `isMine`: whoever looks is the one who asked. */
export function costWords({ ofDay, places, calls, ms }: SourceCost, isMine: boolean, t: TFunction): string {
  const day = ofDay === null ? null : partOfDay(ofDay)
  return inOneLine([
    day && t(`web.data.cost.day.${day.key}${isMine ? 'YourDay' : 'TheirDay'}`, { percent: day.percent }),
    day === null && ms !== null && t('web.data.cost.worked', { time: timeOf(ms, t) }),
    calls !== null && calls > 0 && t('web.data.plan.calls', { count: calls, number: formatNumber(calls) }),
    places && t('web.data.cost.places', { count: places.of, taken: formatNumber(places.taken), of: formatNumber(places.of) }),
  ].filter((words) => typeof words === 'string'))
}
/** ACR-9: it waits at its source, and so many others come first. */
export const beforeWords = (before: number, t: TFunction): string => (before === 0 ? t('web.data.turn.next') : t('web.data.turn.before', { count: before, number: formatNumber(before) }))

/** By which fields the sources were put together, each once. Of a source that is closed for this person there is no name of a field. */
export const puttingBy = (parts: readonly Pick<DataAcrossPart, 'by'>[]): string[] => [...new Set(parts.flatMap(({ by }) => (by === null ? [] : [by])))]
