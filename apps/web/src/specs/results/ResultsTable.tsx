/**
 * All projects that the person sees as a whole, each with its six numbers (SHL-5): sorted by any column, which the address keeps. A project
 * with nothing to count yet says so across its line. On a phone each project is a small list instead of a line, and the order is chosen from
 * a list, so that nothing has to be scrolled sideways; the roles keep it a table for a screen reader there too.
 */
import { useId, type Ref } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowDown, ArrowUp } from 'lucide-react'
import { RESULT_NUMBERS, type OrgResults, type OrgResultsProject, type ResultNumber, type ResultNumberName } from '@nexgile/platform-client'
import { resultValue } from '@nexgile/shared/specs/project-results'
import { nameProps } from '../../shell/display'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_PANEL, SPECS_SELECT } from '../components/specs-styles'
import type { SpecsProblem } from '../specs-errors'
import { COLUMN_WORDS, hasNumbers, nextSort, sortProjects, type ResultSort } from './model'

/** From this width of the panel on it is a table; below it a list of its projects. */
const GRID = '@3xl:grid @3xl:gap-x-3 @3xl:px-2.5'
const COLUMNS = `${GRID} @3xl:grid-cols-[minmax(9rem,1.8fr)_repeat(4,minmax(4.5rem,1fr))_minmax(5.5rem,1.1fr)_minmax(5.5rem,1fr)]`
/** Without what agents cost (`shownNumbers`). */
const COLUMNS_WITHOUT_COST = `${GRID} @3xl:grid-cols-[minmax(9rem,1.8fr)_repeat(4,minmax(4.5rem,1fr))_minmax(5.5rem,1.1fr)]`
const columnsOf = (shown: readonly ResultNumberName[]) => (shown.includes('cost') ? COLUMNS : COLUMNS_WITHOUT_COST)

const isFailed = (p: OrgResultsProject) => RESULT_NUMBERS.some((name) => p.numbers[name].state === 'failed')
/** A project that has nothing to count yet says so once, across its line. */
const isBare = (p: OrgResultsProject) => !hasNumbers(p) && !isFailed(p)
/** Nothing to count, or too little. Other reasons, such as "No release yet", have room in a cell. */
const hasNothing = (n: Pick<ResultNumber, 'state'>) => n.state === 'few' || n.state === 'no_agent'

export interface ResultsTableProps {
  /** Null while they are counted. */
  results: Pick<OrgResults, 'projects' | 'moreProjects'> | null
  problem: SpecsProblem | null
  isRetrying: boolean
  onRetry(): void
  /** The project whose page this is. */
  current: string | null
  sort: ResultSort
  onSort(sort: ResultSort): void
  hrefOf(project: OrgResultsProject): string
  headingRef?: Ref<HTMLHeadingElement>
  /** Which of the numbers (`shownNumbers`). */
  shown?: readonly ResultNumberName[]
}

export function ResultsTable({ results, problem, isRetrying, onRetry, current, sort, onSort, hrefOf, headingRef, shown = RESULT_NUMBERS }: ResultsTableProps) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const locale = i18n.language || 'en'
  const projects = results ? sortProjects(results.projects, sort, locale) : []
  const columns: ReadonlyArray<ResultSort['by']> = ['name', ...shown]
  const wordsOf = (by: ResultSort['by']) => t(by === 'name' ? 'specs.results.table.project' : COLUMN_WORDS[by])
  return (
    <section aria-labelledby={id} className={`${SPECS_PANEL} @container min-w-0 px-4 pt-3.5 pb-3`} data-results-table={results ? projects.length : 'loading'}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 pb-2">
        <h2 id={id} ref={headingRef} tabIndex={-1} className="text-label-lg font-semibold outline-none">{t('specs.results.table.title')}</h2>
        {projects.length > 1 && (
          <label className="flex min-w-0 max-w-full items-center gap-2 text-label-sm text-muted-foreground @3xl:hidden">
            {t('specs.results.table.sortBy')}
            <select value={`${sort.isDown ? '-' : ''}${sort.by}`} onChange={(event) => onSort({ by: columns.find((by) => by === event.target.value.replace(/^-/, '')) ?? 'name', isDown: event.target.value.startsWith('-') })} className={`${SPECS_SELECT} min-w-0 text-foreground pointer-coarse:h-11`} data-results-sort="">
              {columns.flatMap((by) => [false, true].map((isDown) => (
                <option key={`${by}${isDown}`} value={`${isDown ? '-' : ''}${by}`}>{t(by === 'name' ? (isDown ? 'specs.results.table.fromZ' : 'specs.results.table.fromA') : isDown ? 'specs.results.table.most' : 'specs.results.table.least', { column: wordsOf(by) })}</option>
              )))}
            </select>
          </label>
        )}
      </div>
      {problem && <SpecsProblemNotice problem={problem} onRetry={onRetry} retrying={isRetrying} />}
      {!results && !problem && <SkeletonRows rows={3} label={t('specs.results.counting')} />}
      {results && (
        <div role="table" aria-labelledby={id} className="min-w-0 text-label-sm">
          <div role="rowgroup" className="hidden @3xl:block">
            <div role="row" className={`${columnsOf(shown)} items-end border-b border-border py-1.5`}>
              {columns.map((by) => {
                const isBy = sort.by === by
                const Arrow = sort.isDown ? ArrowDown : ArrowUp
                return (
                  <div key={by} role="columnheader" aria-sort={isBy ? (sort.isDown ? 'descending' : 'ascending') : 'none'} className="min-w-0">
                    <button type="button" onClick={() => onSort(nextSort(sort, by))} className="inline-flex min-h-7 max-w-full items-center gap-1 rounded-sm text-start font-medium text-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:min-h-11" data-results-sort-by={by}>
                      <span className="min-w-0 wrap-anywhere">{wordsOf(by)}</span>
                      {isBy && <Arrow aria-hidden="true" className="size-3.5 shrink-0" />}
                    </button>
                  </div>
                )
              })}
            </div>
          </div>
          <div role="rowgroup">
            {projects.map((p) => <Line key={p.id} project={p} isCurrent={p.id === current} href={hrefOf(p)} wordsOf={wordsOf} shown={shown} />)}
          </div>
        </div>
      )}
      {projects.some((p) => !isBare(p) && shown.some((name) => hasNothing(p.numbers[name]))) && <p className="pt-3 text-label-sm text-muted-foreground" data-results-dash="">{t('specs.results.table.dash')}</p>}
      {results && results.moreProjects > 0 && <p className="pt-3 text-label-sm text-muted-foreground" data-results-more={results.moreProjects}>{t('specs.results.table.more', { count: results.moreProjects })}</p>}
    </section>
  )
}

function Line({ project, isCurrent, href, wordsOf, shown }: { shown: readonly ResultNumberName[]; project: OrgResultsProject; isCurrent: boolean; href: string; wordsOf(by: ResultNumberName): string }) {
  const { t, i18n } = useTranslation()
  const words = { t, locale: i18n.language || 'en' }
  return (
    <div role="row" className={`${columnsOf(shown)} min-w-0 items-baseline rounded-sm border-b border-border/70 py-2.5 last:border-b-0 ${isCurrent ? 'bg-accent-tint/60 px-2' : ''}`} data-results-project={project.key}>
      <div role="rowheader" className="min-w-0 font-semibold">
        <ShellLink href={href} aria-current={isCurrent ? 'page' : undefined} className="inline-flex max-w-full items-center rounded-sm wrap-anywhere no-underline hover:text-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:min-h-11"><span {...nameProps(project.name)} /></ShellLink>
      </div>
      {isBare(project) ? (
        <div role="cell" aria-colspan={shown.length} className="col-start-2 -col-end-1 min-w-0 pt-0.5 wrap-anywhere text-muted-foreground @3xl:pt-0" data-results-none="">{t('specs.results.few', { count: 5 })}</div>
      ) : (
        shown.map((name) => {
          const n = project.numbers[name]
          const said = resultValue(name, n, words)
          return (
            <div key={name} role="cell" className="flex min-w-0 justify-between gap-3 py-0.5 tabular-nums @3xl:block @3xl:py-0" data-results-cell={name}>
              <span aria-hidden="true" className="text-muted-foreground @3xl:hidden">{wordsOf(name)}</span>
              {hasNothing(n) ? (
                // the reason has more words than room: a dash for the eye, the words for the pointer and a screen reader
                <span className="min-w-0 text-end text-muted-foreground @3xl:text-start" title={said}><span aria-hidden="true">–</span><span className="sr-only">{said}</span></span>
              ) : <span className={`min-w-0 text-end wrap-anywhere @3xl:text-start ${n.state === 'counted' ? '' : 'text-muted-foreground'}`}>{said}</span>}
            </div>
          )
        })
      )}
    </div>
  )
}
