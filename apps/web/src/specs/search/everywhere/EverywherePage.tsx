/**
 * EAS-5: the search page while `specs.full_depth` is on, `/o/:orgSlug/specs/search?q=…&tab=…&since=…`: one search over everything that is
 * written, with a tab for each kind and how many it has. "All" shows the best of each. The passage of the chosen result stands beside the list
 * on a wide screen; on a narrow one a result opens at once.
 *
 * - The words, the project, the tab and the time stand in the address, so that a search can be sent to somebody, who finds in it what they may
 *   see. What is typed takes the place of the address before; a tab, a project or a time is a step that Back undoes.
 * - Enter in the field goes to the first result, of these words and not of those before; Up and Down move between the results, Enter opens one, Tab
 *   leads on to the panel.
 * - A kind whose index did not answer is named, and the others are shown.
 */
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type Ref } from 'react'
import { useTranslation } from 'react-i18next'
import { parseSpecsSearchQuery, type SearchEverywhereItem, type SearchTab, type SpecProjectListItem } from '@nexgile/platform-client'
import { ChevronDown, CircleHelp, Search, SearchX } from 'lucide-react'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { formatList, formatNumber } from '../../../format'
import { SecondaryButton } from '../../../pages/page-parts'
import { useFlag } from '../../../shell/flags'
import { useCurrentOrg, type CurrentOrg } from '../../../shell/OrgRoute'
import { useMoreAgain } from '../../../shell/kept-place'
import { platform } from '../../../shell/platform'
import { navigateShell, useShellSearch } from '../../../shell/router'
import type { ChatClient } from '../../agent/chat/store'
import { SkeletonRows, SpecsProblemNotice } from '../../components/parts'
import { SPECS_CONTROL, SPECS_FIELD, SPECS_FILTER_SELECT, SPECS_PANEL } from '../../components/specs-styles'
import { SpecsScreen } from '../../components/SpecsScreen'
import { useMedia } from '../../hooks/use-media'
import { useSpecsProjects } from '../../hooks/useSpecsProject'
import { NotChecked } from '../../knowledge/SearchHits'
import { placeName } from '../../places/model'
import { PlaceOptions } from '../../places/parts'
import { openSearchResult } from '../jump'
import { FILTER_SYNTAX, hasOnlyFilters, searchableQuery, wordsOf } from '../model'
import { useSearchShortcut } from '../search-shortcut'
import { usePlaceChoice, type PlaceChoice } from '../usePlaceChoice'
import { Beside } from './Beside'
import { CodeResults } from './CodeResults'
import { addressOf, everywherePath, fieldOf, keyOf, PAGE_TABS, queryOf, SINCE_DAYS, TAB_KEYS, tellsOf, typesProject, urlOf, withoutProjects, type PageTab, type SearchAddress } from './model'
import { Row } from './Row'
import { Tabs } from './Tabs'
import { useCodeSearch, useEverywhere, type CodeState, type EverywhereState } from './useEverywhere'

/** From this width on the passage stands beside the list. */
const WITH_PANEL = '(min-width: 64rem)'

/** What was chosen last, for whoever comes back to the search from what they opened. */
let lastChosen: { address: string; key: string } | null = null

export interface EverywhereViewProps {
  org: CurrentOrg
  /** What stands in the field, as it is typed. */
  words: string
  address: SearchAddress
  state: EverywhereState & { more(): void; retry(): void }
  code: CodeState & { retry(): void; wake(): void }
  projects: readonly Pick<SpecProjectListItem, 'id' | 'key' | 'name' | 'myRole'>[]
  place: PlaceChoice | null
  /** What the organisation has switched on. */
  on: { tests: boolean; openPoints: boolean; code: boolean }
  hasPanel: boolean
  field?: Ref<HTMLInputElement>
  client: ChatClient
  onWords(words: string): void
  onChange(change: Partial<SearchAddress>, byKey?: boolean): void
  onOpen(item: SearchEverywhereItem): void
}

/** Up and Down between the results' names (Home and End to the first and last). */
function moveBetweenResults(event: ReactKeyboardEvent<HTMLElement>) {
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key) || !(event.target as HTMLElement).matches('[data-search-result-link]')) return
  const links = Array.from(event.currentTarget.querySelectorAll<HTMLAnchorElement>('[data-search-result-link]'))
  const at = links.indexOf(event.target as HTMLAnchorElement)
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? links.length - 1 : Math.min(links.length - 1, Math.max(0, at + (event.key === 'ArrowDown' ? 1 : -1)))
  event.preventDefault()
  links[next]?.focus()
}

/** The page without its data hooks (unit tests render it with `react-dom/server`). */
export function EverywhereView(props: EverywhereViewProps) {
  const { org, words, address, state, code, projects, place, on, hasPanel, field, client, onWords, onChange, onOpen } = props
  const { t } = useTranslation()
  const id = useId()
  const query = queryOf(address)
  const { tab } = address
  const project = projects.find((p) => p.key === address.project) ?? null
  const results = useRef<HTMLDivElement>(null)
  /** Down goes into the list; false: there is none. */
  const intoList = (): boolean => {
    const first = results.current?.querySelector<HTMLAnchorElement>('[data-search-result-link]')
    first?.focus()
    return first !== null && first !== undefined
  }
  const toChosen = () => results.current?.querySelector<HTMLAnchorElement>('[data-search-result-link]:not([tabindex="-1"])')?.focus()
  const { status } = tab === 'code' ? code : state
  /** Enter came before the answer: what stands there is still of the words before, so the first result waits for its own. */
  const isAwaited = useRef(false)
  useEffect(() => {
    if (status === 'loading' || !isAwaited.current) return
    isAwaited.current = false
    if (document.activeElement?.matches('[data-search-page-input]')) toChosen()
  }, [status])
  // who comes from the field in the header stands on the page's title: from there Down goes into the list as well
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'ArrowDown' || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
      const at = document.activeElement
      if ((isFocusLost() || at?.tagName === 'H1') && intoList()) event.preventDefault()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])
  const counts = useMemo(() => state.page && new Map<PageTab, number>([['all', state.page.total], ...state.page.tabs.map(({ tab: one, count }) => [one, count] as const)]), [state.page])
  const offered = PAGE_TABS.filter((one) => one === 'all' || one === tab || (one === 'code' ? on.code : !state.page || state.page.tabs.some((had) => had.tab === one)))
  return (
    <SpecsScreen orgSlug={org.slug} title={t('specs.search.page.title')} data-search-page="everywhere">
      <div className="flex min-w-0 flex-col gap-3">
        <form
          role="search"
          aria-label={t('specs.search.box.everything')}
          onSubmit={(event) => {
            event.preventDefault()
            if (status === 'loading') isAwaited.current = true
            else toChosen()
          }}
        >
          <label htmlFor={`${id}-input`} className="sr-only">{t('specs.search.page.label')}</label>
          <div className="relative">
            <Search aria-hidden="true" className="pointer-events-none absolute start-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <input
              ref={field}
              id={`${id}-input`}
              type="search"
              autoComplete="off"
              spellCheck={false}
              maxLength={800}
              value={words}
              placeholder={t('specs.search.all.placeholder')}
              onChange={(event) => {
                isAwaited.current = false
                onWords(event.target.value)
              }}
              onKeyDown={(event) => {
                if (event.key !== 'ArrowDown' || event.nativeEvent.isComposing) return
                if (intoList()) event.preventDefault()
              }}
              aria-describedby={`${id}-help`}
              className={`${SPECS_FIELD} bg-raised! ps-10 text-label!`}
              data-search-page-input=""
            />
          </div>
        </form>
        <div className="flex min-w-0 flex-col gap-2 xl:flex-row xl:items-center xl:justify-between xl:gap-4">
          <Tabs tabs={offered} open={tab} counts={counts} missing={state.page?.missing ?? []} isCounting={!state.page && state.status !== 'error' && query !== ''} id={id} onOpen={(next, byKey) => onChange({ tab: next }, byKey)} />
          <div className="flex min-w-0 flex-wrap items-center gap-2 xl:shrink-0">
            <Choice label={t('specs.search.all.project')} value={address.project ?? ''} onChange={(key) => onChange({ project: key || null })} data="project">
              <option value="">{t('specs.search.all.anyProject')}</option>
              {address.project !== null && !project && <option value={address.project}>{address.project}</option>}
              {projects.map((p) => <option key={p.id} value={p.key}>{p.name}</option>)}
            </Choice>
            {place && (
              <Choice label={t('specs.search.page.place', { project: place.projectName })} value={place.chosen ?? ''} onChange={(next) => place.choose(next || null)} data="place">
                <option value="">{t('specs.search.page.placeAny')}</option>
                <PlaceOptions places={place.places} />
              </Choice>
            )}
            <Choice label={t('specs.search.all.time')} value={address.since === null ? '' : String(address.since)} onChange={(days) => onChange({ since: days ? Number(days) : null })} data="since">
              <option value="">{t('specs.search.all.anyTime')}</option>
              {[...new Set([...SINCE_DAYS, ...(address.since === null ? [] : [address.since])])].map((days) => <option key={days} value={days}>{t(SINCE_KEYS[days] ?? 'specs.search.all.days', { count: days })}</option>)}
            </Choice>
          </div>
        </div>
      </div>

      <div role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-tab-${tab}`} className="flex min-w-0 flex-col gap-4" ref={results} data-search-panel={tab}>
        {tab === 'code' ? (
          <CodeResults orgSlug={org.slug} project={project} words={parseSpecsSearchQuery(query).text.trim()} state={code} mayWake={project?.myRole === 'owner' || project?.myRole === 'admin'} />
        ) : (
          <Results org={org} address={address} query={query} state={state} project={project} place={place} hasPanel={hasPanel} client={client} onChange={onChange} onOpen={onOpen} />
        )}
      </div>

      <details className="group/syntax w-fit max-w-full">
        <summary className="inline-flex min-h-7 w-fit cursor-pointer list-none items-center gap-1.5 rounded-md text-label-sm font-medium text-muted-foreground hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
          <CircleHelp aria-hidden="true" className="size-3.5" />
          {t('specs.search.page.syntax')}
          <ChevronDown aria-hidden="true" className="size-3.5 group-open/syntax:rotate-180" />
        </summary>
        <div className="mt-2 flex flex-col gap-2 rounded-lg bg-sunken p-3 text-label-sm text-muted-foreground">
          <p id={`${id}-help`}>{t('specs.search.all.help')}</p>
          <div className="flex flex-wrap gap-1.5">
            {wordsOf(FILTER_SYNTAX, on).map((word) => <code key={word} className="rounded-md border border-border bg-background px-1.5 py-0.5 font-mono text-foreground">{word}</code>)}
          </div>
        </div>
      </details>
    </SpecsScreen>
  )
}

const SINCE_KEYS: Readonly<Record<number, string>> = { 7: 'specs.search.all.week', 30: 'specs.search.all.month', 90: 'specs.search.all.quarter', 365: 'specs.search.all.year' }

function Choice({ label, value, onChange, data, children }: { label: string; value: string; onChange(value: string): void; data: string; children: ReactNode }) {
  return (
    <select aria-label={label} value={value} onChange={(event) => onChange(event.target.value)} className={`${SPECS_FILTER_SELECT} h-9! max-w-56 truncate`} data-search-choice={data}>
      {children}
    </select>
  )
}

interface ResultsProps extends Pick<EverywhereViewProps, 'org' | 'address' | 'state' | 'place' | 'hasPanel' | 'client' | 'onChange' | 'onOpen'> {
  query: string
  project: { id: string; key: string } | null
}

function Results({ org, address, query, state, project, place, hasPanel, client, onChange, onOpen }: ResultsProps) {
  const { t, i18n } = useTranslation()
  const { tab } = address
  const { page, items } = state
  const [chosen, setChosen] = useState<string | null>(() => (lastChosen?.address === everywherePath(org.slug, address) ? lastChosen.key : null))
  const tells = useMemo(() => tellsOf(items, t), [items, t])
  const item = items.find((one) => keyOf(one) === chosen) ?? items[0]
  const choose = useRef((one: SearchEverywhereItem) => setChosen(keyOf(one)))
  const open = (one: SearchEverywhereItem) => {
    lastChosen = { address: everywherePath(org.slug, address), key: keyOf(one) }
    onOpen(one)
  }
  const isDone = state.status === 'done'
  const count = tab === 'all' ? (page?.total ?? 0) : (page?.tabs.find((one) => one.tab === tab)?.count ?? 0)
  const placeAt = place ? place.places.findIndex((p) => p.id === place.chosen) : -1
  const inPlace = place && placeAt >= 0 ? placeName(place.places[placeAt]!, placeAt + 1, t) : null
  const missing = isDone ? (page?.missing ?? []).filter((one) => tab === 'all' || one === tab) : []
  if (query === '') return <Empty>{t('specs.search.all.empty')}</Empty>
  return (
    <>
      <p role="status" className="sr-only" data-search-count={isDone ? count : undefined}>
        {isDone ? t(tab === 'all' ? 'specs.search.all.found' : 'specs.search.all.foundIn', { count, n: formatNumber(count), kind: t(TAB_KEYS[tab]) }) : state.status === 'loading' ? t('specs.search.box.searching') : ''}
      </p>
      {missing.length > 0 && (
        <div role="status" className="flex min-w-0 flex-wrap items-center gap-3 rounded-lg border border-info/40 bg-info/10 px-4 py-2.5 text-label-sm" data-search-missing={missing.join(' ')}>
          <span className="min-w-0 flex-1 wrap-anywhere">{t(missing.length === 1 && page!.total > 0 ? 'specs.search.all.missingOne' : page!.total > 0 ? 'specs.search.all.missing' : 'specs.search.all.missingAlone', { kinds: formatList(missing.map((one: SearchTab) => t(TAB_KEYS[one])), { locale: i18n.language }) })}</span>
          <SecondaryButton onClick={state.retry} data-search-missing-retry="">{t('specs.project.retry')}</SecondaryButton>
        </div>
      )}
      {isDone && <NotChecked sources={page?.notChecked ?? []} />}
      {isDone && page?.partly && items.length > 0 && <p className="text-label-sm font-medium" data-search-partly="">{t('specs.search.partly', { count: items.length })}</p>}
      {state.problem && <SpecsProblemNotice problem={state.problem} {...(state.problem.retryable ? { onRetry: state.retry } : {})} />}
      {state.status === 'loading' && items.length === 0 && <SkeletonRows rows={4} label={t('specs.search.box.searching')} />}
      {isDone && items.length === 0 && missing.length === 0 && <Nothing address={address} query={query} state={state} onChange={onChange} />}
      {item && (
        <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(0,8fr)_minmax(0,5fr)]" aria-busy={state.status === 'loading'}>
          <div className="flex min-w-0 flex-col gap-3">
            {/* the arrow keys of the names in it */}
            <ul className={`${SPECS_PANEL} min-w-0 divide-y divide-border overflow-hidden`} aria-label={t('specs.search.box.results')} onKeyDown={moveBetweenResults} data-search-results="">
              {items.map((one) => (
                <Row key={keyOf(one)} item={one} orgSlug={org.slug} tell={tells.get(one)} withProject={address.project === null} inPlace={inPlace} isBeside={hasPanel} isChosen={one === item} onChoose={choose.current} onOpen={open} />
              ))}
            </ul>
            {state.nextCursor ? (
              <SecondaryButton onClick={state.more} disabled={state.loadingMore} className={`${SPECS_CONTROL} self-start`} data-search-more="">{state.loadingMore ? t('specs.search.box.searching') : t('specs.search.page.more')}</SecondaryButton>
            ) : isDone && count > items.length && (
              <p className="text-label-sm text-muted-foreground" data-search-rest="">{t(tab === 'all' ? 'specs.search.all.bestOfEach' : 'specs.search.page.lastPage')}</p>
            )}
            {hasPanel && <p className="text-label-sm text-muted-foreground" data-search-keys="">{t('specs.search.all.keys')}</p>}
          </div>
          {hasPanel && <div className="min-w-0 lg:sticky lg:top-4"><Beside key={keyOf(item)} org={org} item={item} tell={tells.get(item)} project={project} client={client} onOpen={open} /></div>}
        </div>
      )}
    </>
  )
}

function Empty({ icon: Icon = Search, children }: { icon?: typeof Search; children: ReactNode }) {
  return (
    <div className={`${SPECS_PANEL} flex flex-col items-center gap-3 px-5 py-8 text-center text-label sm:py-12`} data-search-empty="">
      <span className="grid size-11 place-items-center rounded-xl bg-accent-tint text-accent sm:size-12"><Icon aria-hidden="true" className="size-5" /></span>
      <div className="flex max-w-2xl flex-col items-center gap-3 font-medium wrap-anywhere text-muted-foreground">{children}</div>
    </div>
  )
}

/** No result: what could be tried instead, of what narrows this search. */
function Nothing({ address, query, state, onChange }: Pick<ResultsProps, 'address' | 'query' | 'state' | 'onChange'>) {
  const { t } = useTranslation()
  const { page } = state
  const { tab, project, since } = address
  if (hasOnlyFilters(query)) return <Empty icon={SearchX}><p>{t('specs.search.onlyFilters')}</p></Empty>
  const elsewhere = tab !== 'all' && page !== null && page.total > 0
  // the project of the search is chosen beside the field, so it is not among the words
  const instead = page?.instead === undefined ? null : fieldOf(page.instead).words
  return (
    <Empty icon={SearchX}>
      <p data-search-none="">{elsewhere ? t('specs.search.all.noneHere', { kind: t(TAB_KEYS[tab]), query: address.words.trim() }) : t('specs.search.page.none', { query: address.words.trim() })}</p>
      <div className="flex flex-wrap justify-center gap-2">
        {instead !== null && <SecondaryButton onClick={() => onChange({ words: instead })} data-search-instead="">{t('specs.search.instead', { query: instead })}</SecondaryButton>}
        {elsewhere && <SecondaryButton onClick={() => onChange({ tab: 'all' })} data-search-widen="tab">{t('specs.search.all.widenTab', { count: page.total, n: formatNumber(page.total) })}</SecondaryButton>}
        {project !== null && <SecondaryButton onClick={() => onChange({ project: null })} data-search-widen="project">{t('specs.search.all.widenProject')}</SecondaryButton>}
        {since !== null && <SecondaryButton onClick={() => onChange({ since: null })} data-search-widen="since">{t('specs.search.all.widenTime')}</SecondaryButton>}
      </div>
    </Empty>
  )
}

export function EverywherePage({ client = platform }: { client?: ChatClient }) {
  const org = useCurrentOrg()
  const address = addressOf(useShellSearch())
  const [words, setWords] = useState(address.words)
  const { snapshot } = useSpecsProjects(org.orgId, client)
  const projects = snapshot.items
  const on = { tests: useFlag('specs.tests', org.orgId), openPoints: useFlag('specs.open_points', org.orgId), code: [useFlag('specs.search_all_code', org.orgId), useFlag('specs.open_repository', org.orgId)].every(Boolean) && !org.guest }
  const hasPanel = useMedia(WITH_PANEL)
  const query = queryOf(address)
  // SGN-10: the places of a project are its members'
  const place = usePlaceChoice(org.orgId, org.guest ? '' : query, client)
  const isCode = address.tab === 'code'
  const state = useEverywhere(org.orgId, { q: query, tab: address.tab, since: address.since, place: place?.chosen ?? null }, client)
  useMoreAgain('found', state.status === 'done' ? state.items.length : null, state.nextCursor && !state.loadingMore && state.problem === null ? state.more : null)
  const code = useCodeSearch(org.orgId, isCode && on.code ? (projects.find((p) => p.key === address.project)?.id ?? null) : null, isCode ? parseSpecsSearchQuery(query).text.trim() : null, client)

  const go = (next: SearchAddress, replace: boolean) => navigateShell(everywherePath(org.slug, next), { replace })
  /** What the address has of the words that stand in the field: other words in it came from Back, Forward or a link. */
  const written = useRef(address.words)
  useEffect(() => {
    if (address.words === written.current) return
    written.current = address.words
    setWords(address.words)
  }, [address.words])
  const type = (typed: string) => {
    // a project that is typed is chosen beside the field, and deleted there it is chosen no more
    const project = typesProject(words) && !typesProject(typed) ? null : address.project
    setWords(typed)
    const next = { ...address, ...fieldOf(queryOf({ words: typed, project })) }
    written.current = next.words
    if (queryOf(next) !== query) go(next, true)
  }
  const change = (part: Partial<SearchAddress>, byKey = false) => {
    let typed = words
    if ('project' in part) setWords((typed = withoutProjects(words)))
    written.current = searchableQuery(typed)
    go({ ...address, words: searchableQuery(typed), ...part }, byKey)
  }

  const field = useRef<HTMLInputElement>(null)
  // The search of a project's page leads here with the project alone filled in: the words come next
  useEffect(() => {
    if (field.current?.value === '') field.current.focus()
  }, [])
  useSearchShortcut(() => {
    field.current?.focus()
    field.current?.select()
  })
  const open = (item: SearchEverywhereItem) => {
    if (item.kind === 'passage') openSearchResult(item.hit)
    else navigateShell(urlOf(item), { byLink: true })
  }
  return <EverywhereView org={org} words={words} address={address} state={state} code={code} projects={projects} place={place} on={on} hasPanel={hasPanel} field={field} client={client} onWords={type} onChange={change} onOpen={open} />
}
