/** What the page says of a piece of work of the agent (DRF-1): how far it is, what it did, and what it cost. Without React, so a test reads every sentence. */
import { type CompanyMapDraftPaper, type CompanyMapDraftPoint, type CompanyMapDraftQuestion, type CompanyMapDraftRun, type CompanyMapDraftRunSummary, type CompanyMapDraftStep } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import type { TFunction } from 'i18next'
import { activeLanguage, formatDateTime, formatList, formatNumber, numberFormat } from '../../../format'
import { choicesOf, choiceWords } from './number-words'

export type RunState = Pick<CompanyMapDraftRunSummary, 'state' | 'pause' | 'seconds'> & { why?: CompanyMapDraftRunSummary['why'] }
export const isActive = ({ state }: Pick<CompanyMapDraftRunSummary, 'state'>): boolean => state === 'waiting' || state === 'asking'
const counted = (t: TFunction, what: string, count: number): string => t(`companyMap.agent.count.${what}`, { count, number: formatNumber(count) })
type Subject = Pick<CompanyMapDraftRunSummary, 'sources' | 'paperCount'>
/** What it works with: "CRM, ERP and 3 documents". */
export const subjectWords = (t: TFunction, { sources, paperCount }: Subject): string => formatList([...sources.map(({ name }) => written(name)), ...(paperCount > 0 ? [counted(t, 'papers', paperCount)] : [])])
/** Whether it ended before it came to any of its documents. */
export const readNone = (run: Pick<CompanyMapDraftRun, 'state' | 'papers'>): boolean => !isActive(run) && run.papers.length > 0 && run.papers.every(({ state }) => state !== 'read')
/** "The agent drafts: CRM and ERP". Without a source it only reads documents. */
export const titleWords = (t: TFunction, run: Subject & Pick<CompanyMapDraftRunSummary, 'state'> & { papers?: CompanyMapDraftRun['papers'] }): string =>
  t(`companyMap.agent.title.${run.sources.length === 0 ? (isActive(run) ? 'reads' : run.papers && readNone({ ...run, papers: run.papers }) ? 'notRead' : 'hasRead') : isActive(run) ? 'works' : 'over'}`, { sources: subjectWords(t, run) })

/** "40 sec", "6 min", "2 hr 5 min". */
export function timeWords(seconds: number): string {
  const of = (unit: 'second' | 'minute' | 'hour', value: number) => numberFormat(activeLanguage(), { style: 'unit', unit, unitDisplay: 'short', maximumFractionDigits: 0 }).format(value)
  if (seconds < 60) return of('second', Math.round(seconds))
  const minutes = Math.round(seconds / 60)
  return minutes < 60 ? of('minute', minutes) : [of('hour', Math.floor(minutes / 60)), ...(minutes % 60 === 0 ? [] : [of('minute', minutes % 60)])].join(' ')
}

export type Tone = 'busy' | 'warn' | 'good' | 'quiet' | 'bad'
/** How it is, in a few words. */
export function stateWords(t: TFunction, { state, pause, seconds, why = null }: RunState): { text: string; tone: Tone } {
  const time = timeWords(seconds)
  if (pause !== null) return { text: t('companyMap.agent.state.paused'), tone: 'warn' }
  // programs wrote what the agent did not come to: it is over, and not everything was done
  if (state === 'done' && why !== null) return { text: t('companyMap.agent.state.failed', { time }), tone: 'warn' }
  const tone = { waiting: 'busy', asking: 'warn', done: 'good', failed: 'bad', stopped: 'quiet' } as const
  return { text: t(`companyMap.agent.state.${state}`, { time }), tone: tone[state] }
}

const DAY_MS = 86_400_000
/** When the new day of a source begins that has given all that it gives in one: at midnight UTC, and the draft looks again by then. */
const newDay = (next: string): Date => new Date(Math.ceil(Date.parse(next) / DAY_MS) * DAY_MS)

/** Why it waits, or ended before everything was done. Null: there is nothing to say. */
export function whyWords(t: TFunction, run: Pick<CompanyMapDraftRunSummary, 'state' | 'why' | 'pause' | 'person' | 'sources'>): string | null {
  if (run.pause !== null) return t(`companyMap.agent.pause.${run.pause.why}`, { source: written(run.sources.find(({ key }) => key === run.pause!.source)?.name ?? run.pause.source), time: formatDateTime(run.pause.why === 'day' ? newDay(run.pause.next).toISOString() : run.pause.next) })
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
/** `not`: it is over, and nothing of it was done. */
export interface StepLine { do: Do; is: 'done' | 'now' | 'later' | 'not'; text: string }
const ORDER: readonly Do[] = ['papers', 'read', 'found', 'tried', 'named', 'numbers', 'rest']
type Steps = Pick<CompanyMapDraftRun, 'steps' | 'state' | 'why' | 'model' | 'sources' | 'paperCount' | 'person'>
/** What a draft of this kind does: one without documents reads none, and one without a source has nothing to look for. */
const stepsOf = ({ sources, paperCount, model }: Steps): Do[] => ORDER.filter((what) => (what === 'papers' ? paperCount > 0 : what === 'rest' ? true : sources.length > 0 && (what !== 'named' || model !== null)))
/** Every step that it takes, also those that are still to come. After its end only what it did. */
export function stepLines(t: TFunction, run: Steps): StepLine[] {
  // whoever ended early does not know that nothing stays open
  const there = new Map(run.steps.filter((step) => run.why === null || !(step.do === 'rest' && step.points === 0)).map((step) => [step.do, step]))
  const own = stepsOf(run)
  return ORDER.filter((what) => there.has(what) || (isActive(run) && own.includes(what))).map((what) => {
    const step = there.get(what)
    const is = step?.isDone ? (step.do === 'papers' && step.papers === 0 ? 'not' : 'done') : step && isActive(run) ? 'now' : 'later'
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
    case 'found': {
      if (!step.isDone) return t('companyMap.agent.step.found.later')
      const done = step.several === 0 ? t('companyMap.agent.step.found.done', { things: of('things', step.things) }) : t(sources === 2 ? 'companyMap.agent.step.found.both' : 'companyMap.agent.step.found.several', { things: of('things', step.things), count: step.several, number: formatNumber(step.several) })
      return step.unheard ? `${done}. ${t('companyMap.agent.step.found.unheard', { tables: of('tables', step.unheard) })}` : done
    }
    case 'tried': return step.isDone ? t('companyMap.agent.step.tried.done', { links: of('links', step.links), count: step.hold, hold: formatNumber(step.hold), dropped: formatNumber(step.dropped) }) : step.links > 0 ? t('companyMap.agent.step.tried.now', { links: of('links', step.links) }) : t('companyMap.agent.step.tried.later')
    case 'named': return step.isDone || is === 'later' ? t('companyMap.agent.step.named.done', { tables: of('tables', step.tables) }) : t('companyMap.agent.step.named.now', { done: formatNumber(step.tables), all: formatNumber(step.of) })
    case 'numbers': {
      const places = step.others === 0 ? of('views', step.views) : formatList([of('views', step.views), of('others', step.others)])
      if (is === 'later') return t('companyMap.agent.step.numbers.later')
      return step.isDone ? t('companyMap.agent.step.numbers.done', { places, count: step.found, found: formatNumber(step.found), proposed: formatNumber(step.proposed) }) : t('companyMap.agent.step.numbers.now', { places })
    }
    case 'papers': {
      if (is === 'not') return t('companyMap.agent.step.papers.none')
      if (is === 'later') return t('companyMap.agent.step.papers.later')
      if (!step.isDone) return t('companyMap.agent.step.papers.now', { done: formatNumber(step.papers), all: formatNumber(step.of) })
      const values = { papers: of('papers', step.papers), sentences: of('sentences', step.sentences), dropped: formatNumber(step.dropped) }
      return t(step.dropped > 0 ? 'companyMap.agent.step.papers.dropped' : 'companyMap.agent.step.papers.done', values)
    }
    case 'rest': return step.points === 0 ? t('companyMap.agent.step.rest.none') : t('companyMap.agent.step.rest.done', { points: of('points', step.points) })
  }
}
/** From 0 to 100. Each step is as long as the others: nobody knows how long the next one takes. What waits for an answer is one more. */
export function progressOf(run: Steps & Pick<CompanyMapDraftRun, 'openQuestions'>): number {
  if (run.state === 'done') return 100
  const steps = stepsOf(run)
  const share = (what: Do): number => {
    const step = run.steps.find((one) => one.do === what)
    return !step ? 0 : step.isDone ? 1 : step.do === 'named' ? step.tables / Math.max(1, step.of) : step.do === 'papers' ? step.papers / Math.max(1, step.of) : 0.3
  }
  return Math.round((steps.reduce((sum, what) => sum + share(what), 0) / (steps.length + Number(run.openQuestions > 0))) * 100)
}

/** Questions that nobody has answered, the oldest first, and what somebody said already, the last one first. */
export const openQuestions = ({ questions }: Pick<CompanyMapDraftRun, 'questions'>): CompanyMapDraftQuestion[] => questions.filter(({ answer }) => answer === null)
export const answeredQuestions = ({ questions }: Pick<CompanyMapDraftRun, 'questions'>): CompanyMapDraftQuestion[] => questions.filter(({ answer }) => answer !== null).sort((a, b) => (b.answeredAt ?? '').localeCompare(a.answeredAt ?? ''))
export function questionWords(t: TFunction, { asks, text, source, options, numbers, rows }: CompanyMapDraftQuestion, nameOf: (key: string) => string, run: Pick<CompanyMapDraftRun, 'numbers'>): string {
  if (rows) {
    const of = { like: written(rows.like), column: written(rows.column), table: written(rows.table), numbers: formatList(numbers.flatMap((id) => { const own = run.numbers.find((one) => one.id === id); return own ? [`“${written(own.title)}”`] : [] })) }
    return rows.values === null ? t('companyMap.agent.asks.marked', of) : t('companyMap.agent.asks.rows', { ...of, values: formatList(rows.values.map((value) => `“${written(value)}”`), { type: 'disjunction' }) })
  }
  const limited = asks === 'limit' ? run.numbers.find(({ id }) => id === numbers[0])?.title : undefined
  if (limited !== undefined) return t('companyMap.agent.asks.limit', { name: written(limited) })
  const title = asks === 'which_number' ? run.numbers.find(({ id }) => id === numbers[0])?.title : undefined
  if (title !== undefined) return t('companyMap.agent.asks.whichNumber', { source: nameOf(source ?? ''), name: written(title), count: numbers.length, number: formatNumber(numbers.length) })
  return asks === 'which_table' ? t('companyMap.agent.asks.which', { source: nameOf(source ?? ''), first: written(options[0]!.text), other: written(options[1]!.text) }) : written(text)
}
/** Why the first answer looks better, or why the agent asks. Empty: nothing speaks for one of them. */
export function becauseWords(t: TFunction, { asks, because, reasons, options }: CompanyMapDraftQuestion): string {
  if (asks !== 'which_table') return written(because)
  const said = reasons.filter(({ sign }) => sign !== 'only_order').map(({ sign, tables = 0 }) => t(`companyMap.agent.asks.sign.${sign}`, { count: tables, number: formatNumber(tables) }))
  return said.length === 0 ? t('companyMap.agent.asks.noSign') : t('companyMap.agent.asks.better', { table: written(options[0]!.text), signs: formatList(said) })
}
export function answerWords(t: TFunction, question: CompanyMapDraftQuestion, run: Pick<CompanyMapDraftRun, 'numbers'>): string {
  const option = question.options.find(({ id }) => id === question.answer)
  return (option && optionWords(t, question, option, run)) || t('companyMap.agent.asks.unknown')
}
/** What an answer says. Between numbers it is the place of each, and last that every one of them counts. */
export function optionWords(t: TFunction, question: Pick<CompanyMapDraftQuestion, 'asks' | 'numbers' | 'rows'>, { id, text }: CompanyMapDraftQuestion['options'][number], run: Pick<CompanyMapDraftRun, 'numbers'>): string {
  if (question.rows) return t(id === 'out' ? 'companyMap.agent.asks.leaveOut' : 'companyMap.agent.asks.counts')
  if (question.asks !== 'which_number') return written(text)
  if (id === 'each') return t('companyMap.agent.asks.each')
  const number = run.numbers.find((one) => one.id === question.numbers[Number(id) - 1])
  return number ? choiceWords(t, number, choicesOf(question, run)) : written(text)
}

/** What it could not find out, each in a sentence that says what somebody can do. */
export function pointWords(t: TFunction, { why, source, of, count, said }: CompanyMapDraftPoint, nameOf: (key: string) => string): string {
  const name = source === null ? null : nameOf(source)
  if (why === 'said') return name === null ? written(said ?? '') : t('companyMap.agent.point.said', { text: written(said ?? ''), source: name })
  // of documents that were too many: they belong to no source
  if (why === 'later' && name === null) return t('companyMap.agent.point.papersLater', { count: count ?? 0, number: formatNumber(count ?? 0) })
  const isMany = of === null && (why === 'some_rows' || why === 'masked' || why === 'maybe_masked')
  if (isMany) return t(`companyMap.agent.point.${why}Many`, { source: name ?? '', number: formatNumber(count ?? 0) })
  return t(`companyMap.agent.point.${why}`, { source: name ?? '', of: written(of ?? ''), count: count ?? 0, number: formatNumber(count ?? 0) })
}

/**
 * What became of a document: where it is from with what it gave, or why it gave nothing, and the same in a word. `isOver`: the sentences are placed when the sources are read, so a draft that still
 * goes on does not say of a document that nothing of it is used.
 */
export function paperWords(t: TFunction, { state, from, used, dropped, newer }: Pick<CompanyMapDraftPaper, 'state' | 'from' | 'used' | 'dropped' | 'newer'>, isOver = true): { text: string; chip: string; tone: Tone } {
  if (state !== 'read') return { text: state === 'waiting' ? written(from ?? '') : t(`companyMap.agent.papers.why.${state}`), chip: t(`companyMap.agent.papers.is.${state}`), tone: state === 'waiting' ? 'busy' : state === 'unread' || state === 'no_text' ? 'warn' : 'quiet' }
  const gave = [from === null ? null : written(from), used === 0 ? (isOver ? t('companyMap.agent.papers.nothing') : null) : t('companyMap.agent.papers.used', { count: used, number: formatNumber(used) }), dropped === 0 ? null : t('companyMap.agent.papers.dropped', { count: dropped, number: formatNumber(dropped) })]
  return newer > 0
    ? { text: [t('companyMap.agent.papers.newer', { count: newer, number: formatNumber(newer) }), ...gave.slice(1)].filter(Boolean).join(' · '), chip: t('companyMap.agent.papers.is.old'), tone: 'warn' }
    : { text: gave.filter(Boolean).join(' · '), chip: t('companyMap.agent.papers.is.read'), tone: 'good' }
}
