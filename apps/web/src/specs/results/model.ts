/**
 * What Results (SHL-5) keeps in its address, how its table is sorted, where the small lines run, and the text that is copied.
 *
 * `?period=month&from=2026-10&sort=-cost`: a period that is the one of today, a quarter, and the order by name are left out, so the
 * short address always shows the quarter that is going on.
 */
import { RESULT_NUMBERS, RESULT_PERIODS, type OrgResults, type OrgResultsProject, type ProjectResults, type ResultNumberName, type ResultsQuery } from '@nexgile/platform-client'
import { resultPeriodAt, resultPeriodFrom, resultPeriodName, resultPeriodStep, resultPeriodWords, resultPoints, sayResult, type ResultPeriod, type ResultPeriodKind, type ResultWords } from '@nexgile/shared/specs/project-results'
import { outOfItsPlace } from '@nexgile/ui/from-right'
import { dateTimeFormat } from '../../format'
import { projectsApart, withNames } from '../by-name'

/** The kind of the side sheet that lists what a number was counted from: `?sheet=result:cost`. */
export const RESULT_SHEET = 'result'

export interface ResultSort {
  by: 'name' | ResultNumberName
  /** The largest first. */
  isDown: boolean
}
export const BY_NAME: ResultSort = { by: 'name', isDown: false }

export interface ResultsView {
  period: ResultPeriod
  sort: ResultSort
}

/** Whatever is not a period or a column reads as the one that a new page shows. */
export function readResultsView(search: string, nowMs: number): ResultsView {
  const query = new URLSearchParams(search)
  const kind = RESULT_PERIODS.find((k) => k === query.get('period')) ?? 'quarter'
  const now = resultPeriodAt(kind, new Date(nowMs))
  const asked = resultPeriodFrom(kind, query.get('from') ?? '')
  const sort = query.get('sort') ?? ''
  const by = RESULT_NUMBERS.find((n) => n === sort.replace(/^-/, ''))
  return { period: asked && asked.start <= now.start ? asked : now, sort: by ? { by, isDown: sort.startsWith('-') } : { by: 'name', isDown: sort === '-name' } }
}

export function resultsSearch({ period, sort }: ResultsView, nowMs: number): string {
  const query = new URLSearchParams()
  if (period.kind !== 'quarter') query.set('period', period.kind)
  if (period.start.getTime() !== resultPeriodAt(period.kind, new Date(nowMs)).start.getTime()) query.set('from', resultPeriodName(period))
  if (sort.by !== 'name' || sort.isDown) query.set('sort', `${sort.isDown ? '-' : ''}${sort.by}`)
  const written = query.toString()
  return written === '' ? '' : `?${written}`
}

export const askOf = (period: ResultPeriod): Pick<ResultsQuery, 'period' | 'from'> => ({ period: period.kind, from: resultPeriodName(period) })

/** Another length of time, at the end of the one that is shown: from the year 2026 to its last quarter, never past today. */
export function ofKind(period: ResultPeriod, kind: ResultPeriodKind, nowMs: number): ResultPeriod {
  const now = resultPeriodAt(kind, new Date(nowMs))
  const last = resultPeriodAt(kind, new Date(period.end.getTime() - 1))
  return last.start > now.start ? now : last
}

/** The period before, or null when it was over before there was anything; the next one, or null when it has not begun. */
export function neighbours(period: ResultPeriod, since: string | null, nowMs: number): { earlier: ResultPeriod | null; later: ResultPeriod | null } {
  const earlier = resultPeriodStep(period, -1)
  const later = resultPeriodStep(period, 1)
  return { earlier: since !== null && earlier.end <= new Date(`${since}T00:00:00.000Z`) ? null : earlier, later: later.start.getTime() > nowMs ? null : later }
}

/**
 * Whether fewer than half of the numbers could be counted yet. In the first days of a year every page of Results is like that, also where a
 * release was frozen already, and what people look for is the time that has just ended. While one has failed nobody knows.
 */
export const isHardlyCounted = (numbers: ProjectResults['numbers']): boolean => {
  const states = RESULT_NUMBERS.map((name) => numbers[name].state)
  return !states.includes('failed') && states.filter((state) => state === 'counted').length < RESULT_NUMBERS.length / 2
}

// ── the table ───────────────────────────────────────────────────────────────

export const hasNumbers = (p: OrgResultsProject): boolean => RESULT_NUMBERS.some((name) => p.numbers[name].state === 'counted')

/** By a number: projects without one stand last whichever way it goes, and among equals the names decide. Two of one name have their key beside it. */
export function sortProjects(all: readonly OrgResultsProject[], sort: ResultSort, locale: string): OrgResultsProject[] {
  const projects = withNames(all, projectsApart(all))
  const byName = (a: OrgResultsProject, b: OrgResultsProject) => a.name.localeCompare(b.name, locale, { numeric: true, sensitivity: 'base' }) || a.id.localeCompare(b.id)
  if (sort.by === 'name') return projects.toSorted((a, b) => (sort.isDown ? byName(b, a) : byName(a, b)))
  const { by } = sort
  return projects.toSorted((a, b) => {
    const [x, y] = [a.numbers[by].value, b.numbers[by].value]
    if (x === null || y === null) return x === y ? byName(a, b) : x === null ? 1 : -1
    return (sort.isDown ? y - x : x - y) || byName(a, b)
  })
}

/** The first press on a column shows the names from A and the largest numbers; the next one turns it round. */
export const nextSort = (sort: ResultSort, by: ResultSort['by']): ResultSort => (sort.by === by ? { by, isDown: !sort.isDown } : { by, isDown: by !== 'name' })

// ── the small line ──────────────────────────────────────────────────────────

export interface TrendDot {
  /** Which of the twelve it is. */
  at: number
  x: number
  y: number
}
/** The pieces of the line, broken where there was too little to count; a piece of one is a dot. Higher is more. */
export function trendLines(values: ReadonlyArray<number | null>, { width, height, edge }: { width: number; height: number; edge: number }): TrendDot[][] {
  const known = values.filter((v) => v !== null)
  const [least, most] = [Math.min(...known), Math.max(...known)]
  const step = values.length > 1 ? (width - 2 * edge) / (values.length - 1) : 0
  const pieces: TrendDot[][] = []
  for (const [at, value] of values.entries()) {
    if (value === null) continue
    const dot = { at, x: edge + at * step, y: most === least ? height / 2 : height - edge - ((value - least) / (most - least)) * (height - 2 * edge) }
    const last = pieces.at(-1)
    if (last && last.at(-1)!.at === at - 1) last.push(dot)
    else pieces.push([dot])
  }
  return pieces
}
/** The point that is nearest to `share` of the width, among those that have a value. */
export function nearestPoint(values: ReadonlyArray<number | null>, share: number): number | null {
  const at = share * (values.length - 1)
  let nearest: number | null = null
  for (const [n, value] of values.entries()) if (value !== null && (nearest === null || Math.abs(n - at) < Math.abs(nearest - at))) nearest = n
  return nearest
}

/** What each point of the line is called: "June 2026", or "April to June 2026" for one of a quarter. */
export const pointNames = (period: ResultPeriod, words: ResultWords): string[] =>
  resultPoints(period).map((p) => {
    if (p.kind !== 'year' || p.start.getUTCMonth() === 0) return resultPeriodWords(p.kind, `${resultPeriodName(p)}-01`, words)
    // twelve months that are no year of the calendar
    const month = (at: Date) => dateTimeFormat(words.locale, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(at)
    return words.t('specs.results.fromTo', { from: month(p.start), to: month(new Date(p.end.getTime() - 1)) })
  })

// ── the text ────────────────────────────────────────────────────────────────

/** The numbers that a page shows: what agents cost is no question where no AI is used, unless they worked before. */
export const shownNumbers = (numbers: ProjectResults['numbers'] | null, usesAi: boolean): readonly ResultNumberName[] =>
  usesAi || numbers?.cost.state === 'counted' ? RESULT_NUMBERS : RESULT_NUMBERS.filter((name) => name !== 'cost')

/** The page as plain text for a mail or a report: a line for each number with what it was counted from and how, then the projects. */
export function resultsText(of: { name: string; results: ProjectResults | OrgResults }, projects: readonly OrgResultsProject[], more: number, words: ResultWords, shown: readonly ResultNumberName[] = RESULT_NUMBERS): string {
  const { t, locale } = words
  const { period, madeAt, numbers } = of.results
  const [when, before] = [resultPeriodWords(period.kind, period.from, words), resultPeriodWords(period.kind, period.beforeFrom, words)]
  const made = dateTimeFormat(locale, { dateStyle: 'long', timeStyle: 'short', timeZone: 'UTC' }).format(new Date(madeAt))
  const lines = shown.map((name) => {
    const n = sayResult(name, numbers[name], words)
    const value = n.change === null ? n.value : t('specs.results.text.changed', { value: n.value, change: n.change })
    return `${t('specs.results.text.line', { name: n.name, value })}\n  ${[n.from, n.how].filter(Boolean).map((s) => (/[.!?]$/.test(s) ? s : `${s}.`)).join(' ')}`
  })
  const rows = projects.map((p) => {
    const said = RESULT_NUMBERS.flatMap((name) => (p.numbers[name].state === 'counted' ? [t('specs.results.text.line', { name: t(COLUMN_WORDS[name]), value: sayResult(name, { ...p.numbers[name], before: null }, words).value })] : []))
    return `- ${t('specs.results.text.line', { name: p.name, value: said.length === 0 ? t('specs.results.few', { count: 5 }) : said.join(', ') })}`
  })
  // it goes into a mail: without the signs that hold a name in Arabic in its place on a page (names-in-place.ts)
  return outOfItsPlace([
    t('specs.results.file.title', { name: of.name }),
    t('specs.results.file.compared', { period: when, before }),
    t(period.running ? 'specs.results.file.madeRunning' : 'specs.results.file.made', { at: made }),
    '',
    ...lines,
    ...(rows.length === 0 ? [] : ['', t('specs.results.table.title'), ...rows, ...(more > 0 ? [t('specs.results.table.more', { count: more })] : [])]),
    '',
    t('specs.results.text.noPeople'),
  ].join('\n'))
}

export const COLUMN_WORDS: Readonly<Record<ResultNumberName, string>> = {
  agreed: 'specs.results.table.agreed',
  merged: 'specs.results.table.merged',
  sentBack: 'specs.results.table.sentBack',
  tested: 'specs.results.table.tested',
  differences: 'specs.results.table.differences',
  cost: 'specs.results.table.cost',
}
