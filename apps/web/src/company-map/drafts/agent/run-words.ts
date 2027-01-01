/** What the page says of a piece of work of the agent (DRF-1): how far it is, what it did, and what it cost. Without React, so a test reads every sentence. */
import { type CompanyMapDraftPoint, type CompanyMapDraftQuestion, type CompanyMapDraftRun, type CompanyMapDraftRunSummary, type CompanyMapDraftStep } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import type { TFunction } from 'i18next'
import { activeLanguage, formatDateTime, formatList, formatNumber, numberFormat } from '../../../format'

export type RunState = Pick<CompanyMapDraftRunSummary, 'state' | 'pause' | 'seconds'>
export const isActive = ({ state }: Pick<CompanyMapDraftRunSummary, 'state'>): boolean => state === 'waiting' || state === 'asking'
export const sourcesWords = ({ sources }: Pick<CompanyMapDraftRunSummary, 'sources'>): string => formatList(sources.map(({ name }) => written(name)))
const counted = (t: TFunction, what: string, count: number): string => t(`companyMap.agent.count.${what}`, { count, number: formatNumber(count) })

/** "40 sec", "6 min", "2 hr 5 min". */
export function timeWords(seconds: number): string {
  const of = (unit: 'second' | 'minute' | 'hour', value: number) => numberFormat(activeLanguage(), { style: 'unit', unit, unitDisplay: 'short', maximumFractionDigits: 0 }).format(value)
  if (seconds < 60) return of('second', Math.round(seconds))
  const minutes = Math.round(seconds / 60)
  return minutes < 60 ? of('minute', minutes) : [of('hour', Math.floor(minutes / 60)), ...(minutes % 60 === 0 ? [] : [of('minute', minutes % 60)])].join(' ')
}

export type Tone = 'busy' | 'warn' | 'good' | 'quiet' | 'bad'
/** How it is, in a few words. */
export function stateWords(t: TFunction, { state, pause, seconds }: RunState): { text: string; tone: Tone } {
  const time = timeWords(seconds)
  if (pause !== null) return { text: t('companyMap.agent.state.paused'), tone: 'warn' }
  const tone = { waiting: 'busy', asking: 'warn', done: 'good', failed: 'bad', stopped: 'quiet' } as const
  return { text: t(`companyMap.agent.state.${state}`, { time }), tone: tone[state] }
}

/** Why it waits, or ended before everything was done. Null: there is nothing to say. */
export function whyWords(t: TFunction, run: Pick<CompanyMapDraftRunSummary, 'state' | 'why' | 'pause' | 'person' | 'sources'>): string | null {
  if (run.pause !== null) return t(`companyMap.agent.pause.${run.pause.why}`, { source: written(run.sources.find(({ key }) => key === run.pause!.source)?.name ?? run.pause.source), time: formatDateTime(run.pause.next) })
  if (run.why !== null) return t(`companyMap.agent.why.${run.why}`, { name: run.person?.name ?? t('companyMap.agent.somebody') })
  return run.state === 'stopped' ? t('companyMap.agent.why.stopped') : null
}

const dollars = (usd: number): string => {
  const digits = Number.isInteger(usd) ? 0 : 2
  return numberFormat(activeLanguage(), { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(usd)
}
/** A cost that nobody can read as nothing: less than a cent is said so. */
const spent = (t: TFunction, usd: number): string => (usd > 0 && usd < 0.01 ? t('companyMap.agent.cost.little', { cent: dollars(0.01) }) : dollars(usd))
export function costWords(t: TFunction, { model, usd, mostUsd }: Pick<CompanyMapDraftRunSummary, 'model' | 'usd' | 'mostUsd'>): string {
  if (model === null) return t('companyMap.agent.cost.none')
  return usd === null ? t('companyMap.agent.cost.unknown', { model: written(model) }) : t('companyMap.agent.cost.of', { usd: spent(t, usd), most: dollars(mostUsd) })
}

type Do = CompanyMapDraftStep['do']
export interface StepLine { do: Do; is: 'done' | 'now' | 'later'; text: string }
const ORDER: readonly Do[] = ['read', 'found', 'tried', 'named', 'rest']
/** Every step that it takes, also those that are still to come. After its end only what it did. */
export function stepLines(t: TFunction, run: Pick<CompanyMapDraftRun, 'steps' | 'state' | 'model' | 'sources' | 'person'>): StepLine[] {
  const there = new Map(run.steps.map((step) => [step.do, step]))
  return ORDER.filter((what) => there.has(what) || (isActive(run) && (what !== 'named' || run.model !== null))).map((what) => {
    const step = there.get(what)
    const is = step?.isDone ? 'done' : step && isActive(run) ? 'now' : 'later'
    return { do: what, is, text: step ? stepWords(t, step, run.sources.length, is, run.person?.name ?? t('companyMap.agent.somebody')) : t(`companyMap.agent.step.${what}.later`) }
  })
}
function stepWords(t: TFunction, step: CompanyMapDraftStep, sources: number, is: StepLine['is'], name: string): string {
  const of = (what: string, count: number) => counted(t, what, count)
  switch (step.do) {
    case 'read': {
      if (!step.isDone) return t('companyMap.agent.step.read.later')
      const done = t('companyMap.agent.step.read.done', { sources: of('sources', step.sources), tables: of('tables', step.tables), columns: of('columns', step.columns) })
      return step.partly ? `${done}. ${t('companyMap.agent.step.read.partly', { tables: of('tables', step.partly), name })}` : done
    }
    case 'found': return !step.isDone ? t('companyMap.agent.step.found.later') : step.several === 0 ? t('companyMap.agent.step.found.done', { things: of('things', step.things) }) : t(sources === 2 ? 'companyMap.agent.step.found.both' : 'companyMap.agent.step.found.several', { things: of('things', step.things), count: step.several, number: formatNumber(step.several) })
    case 'tried': return step.isDone ? t('companyMap.agent.step.tried.done', { links: of('links', step.links), count: step.hold, hold: formatNumber(step.hold), dropped: formatNumber(step.dropped) }) : step.links > 0 ? t('companyMap.agent.step.tried.now', { links: of('links', step.links) }) : t('companyMap.agent.step.tried.later')
    case 'named': return step.isDone || is === 'later' ? t('companyMap.agent.step.named.done', { tables: of('tables', step.tables) }) : t('companyMap.agent.step.named.now', { done: formatNumber(step.tables), all: formatNumber(step.of) })
    case 'rest': return step.points === 0 ? t('companyMap.agent.step.rest.none') : t('companyMap.agent.step.rest.done', { points: of('points', step.points) })
  }
}
/** From 0 to 100. Each step is as long as the others: nobody knows how long the next one takes. What waits for an answer is one more. */
export function progressOf(run: Pick<CompanyMapDraftRun, 'steps' | 'state' | 'model' | 'openQuestions'>): number {
  if (run.state === 'done') return 100
  const steps = ORDER.filter((what) => what !== 'named' || run.model !== null)
  const share = (what: Do): number => {
    const step = run.steps.find((one) => one.do === what)
    return !step ? 0 : step.isDone ? 1 : step.do === 'named' ? step.tables / Math.max(1, step.of) : 0.3
  }
  return Math.round((steps.reduce((sum, what) => sum + share(what), 0) / (steps.length + Number(run.openQuestions > 0))) * 100)
}

/** Questions that nobody has answered, the oldest first, and what somebody said already, the last one first. */
export const openQuestions = ({ questions }: Pick<CompanyMapDraftRun, 'questions'>): CompanyMapDraftQuestion[] => questions.filter(({ answer }) => answer === null)
export const answeredQuestions = ({ questions }: Pick<CompanyMapDraftRun, 'questions'>): CompanyMapDraftQuestion[] => questions.filter(({ answer }) => answer !== null).sort((a, b) => (b.answeredAt ?? '').localeCompare(a.answeredAt ?? ''))
export function questionWords(t: TFunction, { asks, text, source, options }: CompanyMapDraftQuestion, nameOf: (key: string) => string): string {
  return asks === 'which_table' ? t('companyMap.agent.asks.which', { source: nameOf(source ?? ''), first: written(options[0]!.text), other: written(options[1]!.text) }) : written(text)
}
/** Why the first answer looks better, or why the agent asks. Empty: nothing speaks for one of them. */
export function becauseWords(t: TFunction, { asks, because, reasons, options }: CompanyMapDraftQuestion): string {
  if (asks === 'agent') return written(because)
  const said = reasons.filter(({ sign }) => sign !== 'only_order').map(({ sign, tables = 0 }) => t(`companyMap.agent.asks.sign.${sign}`, { count: tables, number: formatNumber(tables) }))
  return said.length === 0 ? t('companyMap.agent.asks.noSign') : t('companyMap.agent.asks.better', { table: written(options[0]!.text), signs: formatList(said) })
}
export function answerWords(t: TFunction, { answer, options }: CompanyMapDraftQuestion): string {
  return written(options.find(({ id }) => id === answer)?.text ?? '') || t('companyMap.agent.asks.unknown')
}

/** What it could not find out, each in a sentence that says what somebody can do. */
export function pointWords(t: TFunction, { why, source, of, count, said }: CompanyMapDraftPoint, nameOf: (key: string) => string): string {
  const name = source === null ? null : nameOf(source)
  if (why === 'said') return name === null ? written(said ?? '') : t('companyMap.agent.point.said', { text: written(said ?? ''), source: name })
  return t(`companyMap.agent.point.${why}`, { source: name ?? '', of: written(of ?? ''), count: count ?? 0, number: formatNumber(count ?? 0) })
}
