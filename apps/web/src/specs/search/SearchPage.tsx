/**
 * The search page, `/o/:orgSlug/specs/search?q=<words>` (SPC-14 step 6): the results of the documents, comments,
 * work items and test cases (TST-1) of every project the person can view, in four groups (Documents, Comments, Work
 * items, Test cases), each in the order the search ranked them, 50 at a time up to the API's ten pages.
 *
 * The filter chips mirror the box's filter words: the type, thread state and "assigned to me" chips add or remove
 * `in:documents`, `is:open`, `assignee:me` and so on in the query, and every other filter the query holds
 * (`project:`, `spec:`, `kind:`, `status:`) has a chip that removes it. The address keeps the whole query, so a search
 * can be shared. Up and Down move between the results, Enter opens one.
 *
 * Above them stand the things that have the words as their name (`NamedThings`): this search does not read what is in them,
 * so with nothing found the page says so and leads to the searches of Knowledge and Feedback.
 */
import { type KeyboardEvent as ReactKeyboardEvent, type Ref, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { parseSpecsSearchQuery, type SpecsSearchResult } from '@nexgile/platform-client'
import { Check, ChevronDown, CircleHelp, FileText, Filter, FlaskConical, ListTodo, MessageSquareText, Search, SearchX, X } from 'lucide-react'
import { formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { useFlag, useSetFlag } from '../../shell/flags'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { useMoreAgain } from '../../shell/kept-place'
import { platform } from '../../shell/platform'
import { navigateShell, onEveryMove } from '../../shell/router'
import type { ChatClient } from '../agent/chat/store'
import { CodeTodayNote } from '../components/CodeTodayNote'
import { KeyBadge, ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_CONTROL, SPECS_FIELD, SPECS_PANEL, SpecsScreen } from '../components/SpecsScreen'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { feedbackPath, knowledgeSearchPath, searchPath } from '../paths'
import { cellWords, placeName } from '../places/model'
import { PlaceOptions } from '../places/parts'
import { useVersionTimes } from '../versions/parts'
import { EverywherePage } from './everywhere/EverywherePage'
import { openSearchResult } from './jump'
import { FILTER_CHIPS, FILTER_SYNTAX, GROUP_KEYS, groupResults, hasOnlyFilters, onlyProject, PAGE_RESULTS, queryFilters, resultPlace, resultTells, resultTitle, SEARCH_KINDS, searchableQuery, toggleFilter, wordsOf } from './model'
import { NamedThings } from './NamedThings'
import { useSearchShortcut } from './search-shortcut'
import { Snippet } from './Snippet'
import { usePlaceChoice, type PlaceChoice } from './usePlaceChoice'
import { useSpecsSearch, type SpecsSearchState } from './useSpecsSearch'

export interface SearchPageViewProps {
  orgSlug: string
  value: string
  state: SpecsSearchState
  onChange(value: string): void
  field?: Ref<HTMLInputElement>
  onOpen(result: SpecsSearchResult): void
  onMore(): void
  onRetry(): void
  /** Whether test cases are on (`specs.tests`): off, the page offers no `in:tests` chip. Default on. */
  /** The kinds of result whose switch is on. */
  on?: { tests: boolean; openPoints: boolean }
  /** RPL-7: the places of the one project that is searched. */
  place?: PlaceChoice | null
}

const CHIP = 'inline-flex min-h-8 max-w-full items-center gap-1.5 rounded-full border px-3 py-1 text-start text-label-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'
const ACTIVE_CHIP = 'border-accent/30 bg-accent-tint font-medium text-accent hover:bg-accent-tint-strong'
const GROUP_ICONS = { document: FileText, comment: MessageSquareText, work_item: ListTodo, test_case: FlaskConical, open_point: CircleHelp }

function ResultItem({ orgSlug, result, tell, inPlace, onOpen }: { orgSlug: string; result: SpecsSearchResult; /** What tells its document from another one of its name. */ tell: string | undefined; /** The name of the place the search is for. */ inPlace: string | null; onOpen(result: SpecsSearchResult): void }) {
  const { t } = useTranslation()
  const { day } = useVersionTimes()
  const place = resultPlace(result)
  return (
    <li className="relative flex min-w-0 flex-col gap-1 px-4 py-3.5 hover:bg-fill-hover/50 sm:px-5" data-search-result={result.objectType}>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <a
          href={result.url}
          className="min-w-0 rounded-sm text-label-lg font-semibold wrap-anywhere underline-offset-4 hover:text-accent hover:underline after:absolute after:inset-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          onClick={event => {
            if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return
            event.preventDefault()
            onOpen(result)
          }}
          data-search-result-link=""
        >
          {resultTitle(t, result, tell)}
        </a>
        <KeyBadge projectKey={result.projectKey} />
        {result.programme && <span className="inline-flex max-w-full items-center rounded-full bg-accent-tint px-2 py-0.5 text-caption wrap-anywhere text-accent" data-search-programme="">{result.programme}</span>}
        {result.objectType === 'comment' && result.anchor.resolved && (
          <span className="inline-flex max-w-full items-center gap-1 rounded-full bg-sunken px-2 py-0.5 text-caption wrap-anywhere text-muted-foreground" data-search-resolved="">
            <Check aria-hidden="true" className="size-3 shrink-0" />
            {t('specs.search.result.resolved')}
          </span>
        )}
      </div>
      {place && (
        <p className="min-w-0 text-label-sm wrap-anywhere text-muted-foreground" data-search-place="">
          {place}
        </p>
      )}
      {inPlace !== null && result.place && (
        <p className="min-w-0 text-label-sm font-medium wrap-anywhere" data-search-in-place={result.place.state}>{t('specs.search.result.inPlace', { place: inPlace, state: cellWords(result.place, t, day) })}</p>
      )}
      <Snippet snippet={result.snippet} />
      {result.codeToday?.map(({ place: rule, known }) => (
        <div key={rule} className="relative flex min-w-0 flex-col gap-1 text-label-sm" data-search-code-today={rule}>
          <span className="min-w-0 font-medium wrap-anywhere" dir="auto">{rule}</span>
          <CodeTodayNote today={known} at={{ orgSlug, projectKey: result.projectKey }} />
        </div>
      ))}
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

const CHIP_LINK = `${CHIP} border-border bg-background hover:bg-fill-hover`

/** Nothing found: what this search does not read, and in one project the way to the searches that do. */
function OtherSearches({ orgSlug, query }: { orgSlug: string; query: string }) {
  const { t } = useTranslation()
  const key = onlyProject(query)
  const words = parseSpecsSearchQuery(query).text
  return (
    <div className="flex flex-col items-center gap-3 px-5 text-center" data-search-elsewhere="">
      <p className="max-w-2xl text-label-sm text-muted-foreground">{t('specs.search.elsewhere.note')}</p>
      {key && (
        <div className="flex flex-wrap justify-center gap-2">
          <ShellLink href={knowledgeSearchPath(orgSlug, key, words)} className={CHIP_LINK}>{t('specs.search.elsewhere.knowledge', { project: key })}</ShellLink>
          <ShellLink href={feedbackPath(orgSlug, key, `?${new URLSearchParams({ q: words })}`)} className={CHIP_LINK}>{t('specs.search.elsewhere.feedback', { project: key })}</ShellLink>
        </div>
      )}
    </div>
  )
}

const ALL_ON = { tests: true, openPoints: true }

/** The page without its data hooks (unit tests render it with `react-dom/server`). */
export function SearchPageView({ orgSlug, value, state, onChange, field, onOpen, onMore, onRetry, on = ALL_ON, place = null }: SearchPageViewProps) {
  const { t } = useTranslation()
  const query = searchableQuery(value)
  const present = queryFilters(value)
  const chips = wordsOf(FILTER_CHIPS, on)
  const chipTokens = new Set<string>(chips.map(chip => chip.token))
  const others = present.filter(token => !chipTokens.has(token))
  const groups = groupResults(state.items)
  const tells = resultTells(state.items)
  const count = state.items.length + state.named.length
  const done = state.status === 'done'
  const loading = state.status === 'loading' && count === 0
  const placeAt = place ? place.places.findIndex(p => p.id === place.chosen) : -1
  const inPlace = place && placeAt >= 0 ? placeName(place.places[placeAt]!, placeAt + 1, t) : null
  const showEmpty = query === '' || (done && count === 0)
  const EmptyIcon = query === '' ? Search : SearchX
  return (
    <SpecsScreen orgSlug={orgSlug} title={t('specs.search.page.title')} data-search-page="">
      <form
        role="search"
        aria-label={t('specs.search.box.label')}
        className={SPECS_PANEL}
        onSubmit={event => {
          event.preventDefault()
        }}
      >
        <div className="flex flex-col gap-1.5 p-4 sm:p-5">
          <label htmlFor="specs-search-page-input" className="text-label-sm font-medium">
            {t('specs.search.page.label')}
          </label>
          <div className="relative">
            <Search aria-hidden="true" className="pointer-events-none absolute start-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <input
              ref={field}
              id="specs-search-page-input"
              type="search"
              autoComplete="off"
              spellCheck={false}
              maxLength={800}
              value={value}
              onChange={event => onChange(event.target.value)}
              aria-describedby="specs-search-page-help"
              className={`${SPECS_FIELD} ps-10`}
              data-search-page-input=""
            />
          </div>
        </div>
        <div className="flex flex-col gap-3 border-t border-border px-4 py-3 sm:px-5">
          <div className="flex flex-col items-start gap-2 sm:flex-row sm:items-center sm:gap-4">
            <span id="specs-search-filters" className="inline-flex items-center gap-1.5 text-label-sm font-semibold text-muted-foreground">
              <Filter aria-hidden="true" className="size-3.5" />
              {t('specs.search.filters.label')}
            </span>
            <div role="group" aria-labelledby="specs-search-filters" className="flex min-w-0 flex-wrap gap-2" data-search-chips="">
              {chips.map(chip => {
                const on = present.includes(chip.token)
                return (
                  <button
                    key={chip.token}
                    type="button"
                    aria-pressed={on}
                    onClick={() => onChange(toggleFilter(value, chip.token))}
                    className={`${CHIP} ${on ? ACTIVE_CHIP : 'border-border bg-background hover:bg-fill-hover'}`}
                    data-search-chip={chip.token}
                  >
                    {on && <Check aria-hidden="true" className="size-3.5 shrink-0" />}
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
                  className={`${CHIP} ${ACTIVE_CHIP} font-mono`}
                  data-search-chip={token}
                >
                  <span className="min-w-0 wrap-anywhere">{token}</span>
                  <X aria-hidden="true" className="size-3.5 shrink-0" />
                </button>
              ))}
            </div>
          </div>
          {place && (
            <div className="flex min-w-0 flex-col items-start gap-1.5 sm:flex-row sm:items-center sm:gap-3">
              <label htmlFor="specs-search-place" className="min-w-0 text-label-sm font-medium wrap-anywhere">{t('specs.search.page.place', { project: place.projectName })}</label>
              <select id="specs-search-place" className={`${SPECS_FIELD} max-w-64 truncate`} value={place.chosen ?? ''} onChange={event => place.choose(event.target.value || null)} data-search-for-place="">
                <option value="">{t('specs.search.page.placeAny')}</option>
                <PlaceOptions places={place.places} />
              </select>
            </div>
          )}
          <details className="group/syntax">
            <summary className="inline-flex min-h-7 w-fit cursor-pointer list-none items-center gap-1.5 rounded-md text-label-sm font-medium text-muted-foreground hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent [&::-webkit-details-marker]:hidden">
              <CircleHelp aria-hidden="true" className="size-3.5" />
              {t('specs.search.page.syntax')}
              <ChevronDown aria-hidden="true" className="size-3.5 group-open/syntax:rotate-180" />
            </summary>
            <div className="mt-2 flex flex-col gap-2 rounded-lg bg-sunken p-3 text-label-sm text-muted-foreground">
              <p id="specs-search-page-help">{t('specs.search.page.help')}</p>
              <div className="flex flex-wrap gap-1.5">
                {wordsOf(FILTER_SYNTAX, on).map(word => (
                  <code key={word} className="rounded-md border border-border bg-background px-1.5 py-0.5 font-mono text-foreground">{word}</code>
                ))}
              </div>
            </div>
          </details>
        </div>
      </form>
      <div className={showEmpty ? `${SPECS_PANEL} flex flex-col items-center gap-3 px-5 py-8 text-center sm:py-12` : done ? undefined : 'sr-only'}>
        {showEmpty && (
          <span className="grid size-11 place-items-center rounded-xl bg-accent-tint text-accent sm:size-12">
            <EmptyIcon aria-hidden="true" className="size-5" />
          </span>
        )}
        <p role="status" className="max-w-2xl text-label font-medium wrap-anywhere text-muted-foreground" data-search-count={done ? count : undefined}>
          {done && state.partly && count > 0 && <span className="block text-foreground" data-search-partly="">{t('specs.search.partly', { count })}</span>}{' '}
          {query === '' ? t('specs.search.page.empty') : done ? (count === 0 ? (hasOnlyFilters(query) ? t('specs.search.onlyFilters') : t('specs.search.page.none', { query })) : state.nextCursor ? t('specs.search.page.resultsMore', { count }) : t('specs.search.page.results', { count })) : ''}
        </p>
        {done && count === 0 && state.instead !== null && (
          <SecondaryButton onClick={() => onChange(state.instead!)} data-search-instead="">
            {t('specs.search.instead', { query: state.instead })}
          </SecondaryButton>
        )}
      </div>
      {done && count === 0 && query !== '' && !hasOnlyFilters(query) && <OtherSearches orgSlug={orgSlug} query={query} />}
      {loading && <SkeletonRows rows={3} label={t('specs.search.box.searching')} />}
      {state.problem && <SpecsProblemNotice problem={state.problem} {...(state.problem.retryable ? { onRetry } : {})} />}
      {count > 0 && (
        <div className="flex flex-col gap-6" onKeyDown={moveBetweenResults} data-search-results="">
          <NamedThings key={state.query} things={state.named} />
          {SEARCH_KINDS.map(kind => {
            const results = groups[kind]
            if (results.length === 0) return null
            const Icon = GROUP_ICONS[kind]
            return (
              <section key={kind} aria-labelledby={`specs-search-group-${kind}`} className={`${SPECS_PANEL} overflow-hidden`} data-search-group={kind}>
                <h2 id={`specs-search-group-${kind}`} className="flex flex-wrap items-center gap-2 border-b border-border bg-sunken px-4 py-3 text-label-lg font-semibold sm:px-5">
                  <Icon aria-hidden="true" className="size-4 shrink-0 text-accent" />
                  {t(GROUP_KEYS[kind])}{' '}
                  <span className="rounded-md bg-background px-1.5 py-0.5 text-caption font-medium text-muted-foreground">({formatNumber(results.length)})</span>
                </h2>
                <ul className="divide-y divide-border">
                  {results.map((result, index) => (
                    <ResultItem orgSlug={orgSlug} key={`${result.objectId}:${result.anchor.block ?? ''}:${result.anchor.part ?? ''}:${index}`} result={result} tell={tells.get(result)} inPlace={inPlace} onOpen={onOpen} />
                  ))}
                </ul>
              </section>
            )
          })}
          {state.nextCursor ? (
            <SecondaryButton onClick={onMore} disabled={state.loadingMore} className={`${SPECS_CONTROL} self-start`} data-search-more="">
              {state.loadingMore ? t('specs.search.box.searching') : t('specs.search.page.more')}
            </SecondaryButton>
          ) : (
            state.items.length >= PAGE_RESULTS * 10 && <p className="text-label-sm text-foreground/70">{t('specs.search.page.lastPage')}</p>
          )}
        </div>
      )}
      {done && state.partly && count > 0 && <OtherSearches orgSlug={orgSlug} query={query} />}
    </SpecsScreen>
  )
}

const queryOfAddress = () => (typeof window === 'undefined' ? '' : (new URLSearchParams(window.location.search).get('q') ?? ''))

/** EAS-5: with `specs.full_depth` one search over everything, with a tab for each kind. */
export default function SearchPage({ client = platform }: { client?: ChatClient }) {
  const isFullDepth = useSetFlag('specs.full_depth', useCurrentOrg().orgId)
  return isFullDepth ? <EverywherePage client={client} /> : <SearchOfText client={client} />
}

function SearchOfText({ client }: { client: SpecsClient }) {
  const org = useCurrentOrg()
  const [value, setValue] = useState(queryOfAddress)
  const query = searchableQuery(value)
  // SGN-10: the places of a project are its members'
  const place = usePlaceChoice(org.orgId, org.guest ? '' : query, client)
  const state = useSpecsSearch(org.orgId, query, { limit: PAGE_RESULTS, client, place: place?.chosen ?? null })
  useMoreAgain('found', state.status === 'done' ? state.items.length : null, state.nextCursor && !state.loadingMore && state.problem === null ? state.more : null)
  const on = { tests: useFlag('specs.tests', org.orgId), openPoints: useFlag('specs.open_points', org.orgId) }
  const written = useRef(query)
  const field = useRef<HTMLInputElement>(null)
  // The search of a project's page leads here with the project alone filled in: the words come next, so the cursor stands after it
  useEffect(() => {
    const input = field.current
    if (!input || !hasOnlyFilters(input.value)) return
    input.focus()
    input.setSelectionRange(input.value.length, input.value.length)
  }, [])
  useSearchShortcut(() => {
    field.current?.focus()
    field.current?.select()
  })
  // the address follows the words (replaced, so Back leaves the page rather than stepping through each key)
  useEffect(() => {
    if (written.current === query) return
    written.current = query
    navigateShell(searchPath(org.slug, query), { replace: true })
  }, [org.slug, query])
  // Another search of this page: Back and Forward, or a link with other words
  useEffect(() => onEveryMove(() => {
    const next = queryOfAddress()
    if (searchableQuery(next) === written.current) return
    written.current = searchableQuery(next)
    setValue(next)
  }), [])
  return <SearchPageView orgSlug={org.slug} value={value} state={state} onChange={setValue} field={field} onOpen={result => openSearchResult(result)} onMore={state.more} onRetry={state.retry} on={on} place={place} />
}
