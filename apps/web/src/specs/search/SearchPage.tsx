/**
 * The search page, `/o/:orgSlug/specs/search?q=<words>` (SPC-14 step 6): the results of the documents, comments,
 * work items and test cases (TST-1) of every project the person can view, in four groups (Documents, Comments, Work
 * items, Test cases), each in the order the search ranked them, 50 at a time up to the API's ten pages.
 *
 * The filter chips mirror the box's filter words: the type, thread state and "assigned to me" chips add or remove
 * `in:documents`, `is:open`, `assignee:me` and so on in the query, and every other filter the query holds
 * (`project:`, `spec:`, `kind:`, `status:`) has a chip that removes it. The address keeps the whole query, so a search
 * can be shared. Up and Down move between the results, Enter opens one.
 */
import { type KeyboardEvent as ReactKeyboardEvent, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { SpecsSearchResult } from '@nexgile/platform-client'
import { SecondaryButton } from '../../pages/page-parts'
import { useFlag } from '../../shell/flags'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { platform } from '../../shell/platform'
import { navigateShell } from '../../shell/router'
import { KeyBadge, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { searchPath } from '../paths'
import { openSearchResult } from './jump'
import { FILTER_CHIPS, FILTER_SYNTAX, GROUP_KEYS, groupResults, PAGE_RESULTS, queryFilters, resultPlace, SEARCH_KINDS, searchableQuery, toggleFilter, withoutTests } from './model'
import { Snippet } from './Snippet'
import { useSpecsSearch, type SpecsSearchState } from './useSpecsSearch'

export interface SearchPageViewProps {
  value: string
  state: SpecsSearchState
  onChange(value: string): void
  onOpen(result: SpecsSearchResult): void
  onMore(): void
  onRetry(): void
  /** Whether test cases are on (`specs.tests`): off, the page offers no `in:tests` chip. Default on. */
  testsOn?: boolean
}

const CHIP = 'inline-flex h-7 items-center gap-1 rounded-full border px-3 text-label-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'

function ResultItem({ result, onOpen }: { result: SpecsSearchResult; onOpen(result: SpecsSearchResult): void }) {
  const { t } = useTranslation()
  const place = resultPlace(result)
  return (
    <li className="flex min-w-0 flex-col gap-1 rounded-md border border-border p-3" data-search-result={result.objectType}>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <a
          href={result.url}
          className="min-w-0 break-words rounded-sm text-label-lg font-semibold underline-offset-2 [overflow-wrap:anywhere] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          onClick={event => {
            if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return
            event.preventDefault()
            onOpen(result)
          }}
          data-search-result-link=""
        >
          {result.objectType === 'comment' ? t('specs.search.result.commentOn', { title: result.title }) : result.title}
        </a>
        <KeyBadge projectKey={result.projectKey} />
        {result.objectType === 'comment' && result.anchor.resolved && (
          <span className="inline-flex shrink-0 items-center rounded-full border border-border px-2 py-0.5 text-label-sm" data-search-resolved="">
            {t('specs.search.result.resolved')}
          </span>
        )}
      </div>
      {place && result.objectType !== 'comment' && (
        <p className="min-w-0 break-words text-label-sm text-foreground/70 [overflow-wrap:anywhere]" data-search-place="">
          {result.specSlug ? `${result.specSlug} · ${place}` : place}
        </p>
      )}
      <Snippet snippet={result.snippet} />
    </li>
  )
}

/** Up and Down between the results' links (Home and End to the first and last). */
function moveBetweenResults(event: ReactKeyboardEvent<HTMLElement>) {
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
  const links = Array.from(event.currentTarget.querySelectorAll<HTMLAnchorElement>('[data-search-result-link]'))
  if (links.length === 0) return
  const at = links.indexOf(document.activeElement as HTMLAnchorElement)
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? links.length - 1 : at === -1 ? 0 : Math.min(links.length - 1, Math.max(0, at + (event.key === 'ArrowDown' ? 1 : -1)))
  event.preventDefault()
  links[next]?.focus()
}

/** The page without its data hooks (unit tests render it with `react-dom/server`). */
export function SearchPageView({ value, state, onChange, onOpen, onMore, onRetry, testsOn = true }: SearchPageViewProps) {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  const query = searchableQuery(value)
  const present = queryFilters(value)
  const chips = withoutTests(FILTER_CHIPS, testsOn)
  const chipTokens = new Set<string>(chips.map(chip => chip.token))
  const others = present.filter(token => !chipTokens.has(token))
  const groups = groupResults(state.items)
  const count = state.items.length
  const loading = state.status === 'loading' && count === 0
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 px-4 py-8 font-sans text-foreground" data-search-page="">
      <h1 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none">
        {t('specs.search.page.title')}
      </h1>
      <form
        role="search"
        aria-label={t('specs.search.box.label')}
        className="flex flex-col gap-3"
        onSubmit={event => {
          event.preventDefault()
        }}
      >
        <div className="flex flex-col gap-1.5">
          <label htmlFor="specs-search-page-input" className="text-label-sm font-medium">
            {t('specs.search.page.label')}
          </label>
          <input
            id="specs-search-page-input"
            type="search"
            autoComplete="off"
            spellCheck={false}
            maxLength={800}
            value={value}
            onChange={event => onChange(event.target.value)}
            aria-describedby="specs-search-page-help"
            className="h-9 w-full rounded-md border border-border bg-background px-3 text-label-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-accent"
            data-search-page-input=""
          />
          <p id="specs-search-page-help" className="text-label-sm text-foreground/70">
            {t('specs.search.page.help')}{' '}
            {withoutTests(FILTER_SYNTAX, testsOn).map((word, index) => (
              <span key={word}>
                {index > 0 && ' '}
                <code className="whitespace-nowrap rounded bg-foreground/[0.06] px-1 font-mono">{word}</code>
              </span>
            ))}
          </p>
        </div>
        <div role="group" aria-label={t('specs.search.filters.label')} className="flex flex-wrap gap-2" data-search-chips="">
          {chips.map(chip => {
            const on = present.includes(chip.token)
            return (
              <button
                key={chip.token}
                type="button"
                aria-pressed={on}
                onClick={() => onChange(toggleFilter(value, chip.token))}
                className={`${CHIP} ${on ? 'border-accent bg-accent/10 font-medium' : 'border-border hover:bg-foreground/5'}`}
                data-search-chip={chip.token}
              >
                {t(chip.key)}
              </button>
            )
          })}
          {others.map(token => (
            <button
              key={token}
              type="button"
              onClick={() => onChange(toggleFilter(value, token))}
              aria-label={t('specs.search.filters.remove', { filter: token })}
              className={`${CHIP} border-accent bg-accent/10 font-mono`}
              data-search-chip={token}
            >
              {token}
              <span aria-hidden="true">×</span>
            </button>
          ))}
        </div>
      </form>
      <p role="status" className="text-label-sm text-foreground/70" data-search-count={state.status === 'done' ? count : undefined}>
        {query === '' ? t('specs.search.page.empty') : state.status === 'done' ? (count === 0 ? t('specs.search.page.none', { query }) : state.nextCursor ? t('specs.search.page.resultsMore', { count }) : t('specs.search.page.results', { count })) : ''}
      </p>
      {loading && <SkeletonRows rows={3} label={t('specs.search.box.searching')} />}
      {state.problem && <SpecsProblemNotice problem={state.problem} {...(state.problem.retryable ? { onRetry } : {})} />}
      {count > 0 && (
        <div className="flex flex-col gap-6" onKeyDown={moveBetweenResults} data-search-results="">
          {SEARCH_KINDS.map(kind =>
            groups[kind].length === 0 ? null : (
              <section key={kind} aria-labelledby={`specs-search-group-${kind}`} className="flex flex-col gap-2" data-search-group={kind}>
                <h2 id={`specs-search-group-${kind}`} className="text-label-lg font-semibold">
                  {t(GROUP_KEYS[kind])} <span className="font-normal text-foreground/70">({groups[kind].length})</span>
                </h2>
                <ul className="flex flex-col gap-2">
                  {groups[kind].map((result, index) => (
                    <ResultItem key={`${result.objectId}:${result.anchor.block ?? ''}:${result.anchor.part ?? ''}:${index}`} result={result} onOpen={onOpen} />
                  ))}
                </ul>
              </section>
            ),
          )}
          {state.nextCursor ? (
            <SecondaryButton onClick={onMore} disabled={state.loadingMore} className="self-start" data-search-more="">
              {state.loadingMore ? t('specs.search.box.searching') : t('specs.search.page.more')}
            </SecondaryButton>
          ) : (
            count >= PAGE_RESULTS * 10 && <p className="text-label-sm text-foreground/70">{t('specs.search.page.lastPage')}</p>
          )}
        </div>
      )}
    </div>
  )
}

const queryOfAddress = () => (typeof window === 'undefined' ? '' : (new URLSearchParams(window.location.search).get('q') ?? ''))

export default function SearchPage({ client = platform }: { client?: SpecsClient }) {
  const org = useCurrentOrg()
  const [value, setValue] = useState(queryOfAddress)
  const query = searchableQuery(value)
  const state = useSpecsSearch(org.orgId, query, { limit: PAGE_RESULTS, client })
  const testsOn = useFlag('specs.tests', org.orgId)
  const written = useRef(query)
  // the address follows the words (replaced, so Back leaves the page rather than stepping through each key)
  useEffect(() => {
    if (written.current === query) return
    written.current = query
    navigateShell(searchPath(org.slug, query), { replace: true })
  }, [org.slug, query])
  // Back and Forward to another search of this page
  useEffect(() => {
    const onPop = () => {
      const next = queryOfAddress()
      written.current = searchableQuery(next)
      setValue(next)
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])
  return <SearchPageView value={value} state={state} onChange={setValue} onOpen={result => openSearchResult(result)} onMore={state.more} onRetry={state.retry} testsOn={testsOn} />
}
