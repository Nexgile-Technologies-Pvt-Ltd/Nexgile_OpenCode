/** How an answer over several sources was worked out (ACR-3, docs/cloud/questions-over-several-sources.md), as the steps that somebody reads from the top to the bottom. */
import type { TFunction } from 'i18next'
import type { DataAcross, DataAcrossPart } from '@nexgile/platform-client'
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
export function endOfTogether({ parts, state, together }: Pick<DataAcross, 'parts' | 'state' | 'together'>): Said | null {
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
export function aboutPart({ title, waitsFor, by, keys, isFirstDay }: DataAcrossPart, numberOfStep: number | null, t: TFunction): string {
  if (title === null) return ''
  if (isFirstDay) return t('web.data.plan.firstDay', { what: title })
  if (waitsFor === null || numberOfStep === null) return title
  const step = formatNumber(numberOfStep)
  return keys === null || by === null ? t('web.data.plan.forThose', { what: title, step }) : t('web.data.plan.forKeys', { what: title, step, by, count: keys, number: formatNumber(keys) })
}

/** What a step took, as far as somebody knows it and may know it. */
export function tookOf({ rows, ms, bytes, usd, calls, questions, isAddedUp }: DataAcrossPart, t: TFunction): string[] {
  return [
    rows !== null && t(isAddedUp ? 'web.data.plan.lines' : 'web.data.plan.rows', { count: rows, number: formatNumber(rows) }),
    ms !== null && timeOf(ms, t),
    bytes !== null && t('web.data.plan.read', { size: sizeOf(bytes) }),
    usd !== null && formatDollars(usd),
    calls !== null && t('web.data.plan.calls', { count: calls, number: formatNumber(calls) }),
    questions > 1 && t('web.data.plan.questions', { count: questions, number: formatNumber(questions) }),
  ].filter((words) => words !== false)
}

/** By which fields the sources were put together, each once. Of a source that is closed for this person there is no name of a field. */
export const puttingBy = (parts: readonly Pick<DataAcrossPart, 'by'>[]): string[] => [...new Set(parts.flatMap(({ by }) => (by === null ? [] : [by])))]
