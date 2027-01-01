/**
 * The search box of the Specs area (SPC-14 step 6), above every Specs page but the search page itself. Ctrl+Shift+F
 * (Cmd+Shift+F on macOS) puts the cursor in it from anywhere in Specs, the editor included.
 *
 * It is a combobox: as the person types it shows the first five results (200 ms after the last key), with up to three things
 * that have the words as their name (`boxEntries`), then "See all results", which opens the search page with the words (so does Enter with no result chosen). Up and Down choose a
 * result, Enter opens it, Escape closes the list. Results are the ones the server answers for this person; snippets
 * are text with `<mark>` (`Snippet.tsx`). A search stopped at 3 s says `specs.search.errors.timeout`; PostgreSQL down
 * says `specs.project.errors.unavailable`. With `specs.full_depth` (EAS-5) it shows the first result of three kinds, of the same search as the page,
 * and stands in the window's header (`HeaderSearch.tsx`) in the place of every page's own. When nothing holds all of the words, the list says so above what holds the most of them.
 */
import { type KeyboardEvent as ReactKeyboardEvent, type RefObject, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Search } from 'lucide-react'
import type { SearchEverywhereItem, SpecsSearchNamed, SpecsSearchResult } from '@nexgile/platform-client'
import { isMac } from '@/lib/platform'
import { useSetFlag } from '../../shell/flags'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { navigateShell } from '../../shell/router'
import { KeyBadge } from '../components/parts'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { matchSpecsRoute, searchPath } from '../paths'
import { firstOfKinds, itemKeyOf, keyOf, kindOf, projectOf, queryOf, titleOf, typesProject, urlOf, withoutProjects } from './everywhere/model'
import { useEverywhere } from './everywhere/useEverywhere'
import { openSearchResult } from './jump'
import { boxEntries, BOX_RESULTS, fromFirstMark, hasOnlyFilters, KIND_KEYS, namedTells, resultPlace, resultTells, resultTitle, searchableQuery, searchShortcutLabel } from './model'
import { NamedLine } from './NamedThings'
import { useSearchPlace } from './header-search'
import { useSearchName } from './search-name'
import { useSearchShortcut } from './search-shortcut'
import { Snippet } from './Snippet'
import { IDLE_SEARCH, useSpecsSearch, type SpecsSearchState } from './useSpecsSearch'

export interface SearchBoxViewProps {
  /** It finds more than Specs' pages, and is called so (`search-name.ts`). */
  everything?: boolean
  /** The key of the project whose page this is: a result of another project says which. */
  here?: string | undefined
  shortcutBadge?: boolean
  /** Nothing is in the project whose page this is: the last line leads to the search of all projects. */
  widens?: boolean
  value: string
  open: boolean
  /** The chosen option: a line's index, the number of lines for "See all results", -1 for none. */
  active: number
  state: SpecsSearchState
  mac: boolean
  inputRef?: RefObject<HTMLInputElement>
  onChange(value: string): void
  onKeyDown(event: ReactKeyboardEvent<HTMLInputElement>): void
  onFocus(): void
  onBlur(): void
  onOpen(result: SpecsSearchResult): void
  onOpenNamed(thing: SpecsSearchNamed): void
  onOpenFound(item: SearchEverywhereItem): void
  onSeeAll(): void
  onActive(index: number): void
}

function BoxResult({ result, tell }: { result: SpecsSearchResult; tell: string | undefined }) {
  const { t } = useTranslation()
  const place = resultPlace(result)
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        <span className="text-label-sm text-foreground/70">{t(KIND_KEYS[result.objectType])}</span>
        <KeyBadge projectKey={result.projectKey} />
        {result.programme && <span className="min-w-0 truncate text-caption text-muted-foreground" data-search-programme="">{result.programme}</span>}
        <span className="min-w-0 break-words font-medium [overflow-wrap:anywhere]" data-search-title="">
          {resultTitle(t, result, tell)}
        </span>
        {result.objectType === 'comment' && result.anchor.resolved && <span className="text-label-sm text-foreground/70">{t('specs.search.result.resolved')}</span>}
      </div>
      {place && <span className="min-w-0 break-words text-label-sm text-foreground/70 [overflow-wrap:anywhere]">{place}</span>}
      <Snippet snippet={fromFirstMark(result.snippet)} asWritten className="line-clamp-2" />
    </div>
  )
}

/** EAS-5: the first result of its kind. */
function BoxFound({ item, here }: { item: SearchEverywhereItem; here: string | undefined }) {
  const { t } = useTranslation()
  const project = projectOf(item)
  const key = itemKeyOf(item)
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        <span className="text-label-sm text-foreground/70">{t(kindOf(item))}</span>
        {project.key && project.key !== here && <KeyBadge projectKey={project.key} />}
        {key && <span className="shrink-0 font-mono text-label-sm">{key}</span>}
        <span className="min-w-0 font-medium wrap-anywhere" data-search-title="">{titleOf(t, item)}</span>
      </div>
      {item.kind !== 'named' && <Snippet snippet={fromFirstMark(item.kind === 'passage' ? item.hit.snippet : item.snippet, { escapes: item.kind === 'passage' })} asWritten className="line-clamp-2" />}
    </div>
  )
}

/** The box without its data hooks (unit tests render it with `react-dom/server`). */
export function SearchBoxView({ everything = false, here, value, open, active, state, mac, shortcutBadge, widens = false, inputRef, onChange, onKeyDown, onFocus, onBlur, onOpen, onOpenNamed, onOpenFound, onSeeAll, onActive }: SearchBoxViewProps) {
  const { t } = useTranslation()
  const id = useId()
  const listId = `${id}-list`
  const optionId = (index: number) => `${id}-option-${index}`
  const name = t(everything ? 'specs.search.box.everything' : 'specs.search.box.label')
  const query = searchableQuery(value)
  const results = boxEntries(state)
  const tells = resultTells(state.items)
  const namedTell = namedTells(state.named, t)
  const found = results.filter(entry => entry.instead === undefined).length
  const shown = open && query !== ''
  const isPartly = state.partly && found > 0
  const status = state.status === 'loading' && results.length === 0 ? t('specs.search.box.searching') : state.status === 'done' ? (found === 0 ? t('specs.search.box.none') : `${isPartly ? `${t('specs.search.partly', { count: found })} ` : ''}${t('specs.search.box.count', { count: found })}`) : ''
  return (
    <div className="relative w-full max-w-md" data-search-box="">
      <label htmlFor={`${id}-input`} className="sr-only">
        {name}
      </label>
      <Search aria-hidden="true" className="pointer-events-none absolute start-3 top-3 size-4 text-muted-foreground" />
      <input
        ref={inputRef}
        id={`${id}-input`}
        type="text"
        role="combobox"
        autoComplete="off"
        spellCheck={false}
        maxLength={800}
        value={value}
        placeholder={shortcutBadge ? name : t(everything ? 'specs.search.box.everythingPlaceholder' : 'specs.search.box.placeholder', { keys: searchShortcutLabel(mac) })}
        aria-expanded={shown}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={shown && active >= 0 ? optionId(active) : undefined}
        aria-keyshortcuts={mac ? 'Meta+Shift+F' : 'Control+Shift+F'}
        onChange={event => onChange(event.target.value)}
        enterKeyHint="search"
        onKeyDown={onKeyDown}
        onFocus={onFocus}
        onBlur={onBlur}
        className="h-10 w-full rounded-lg border border-border bg-raised ps-9 pe-3 text-label-sm text-foreground outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-accent"
        data-search-input=""
      />
      {shortcutBadge && !value && <kbd aria-hidden="true" className="pointer-events-none absolute end-3 top-1/2 -translate-y-1/2">{searchShortcutLabel(mac)}</kbd>}
      <p role="status" className="sr-only" data-search-status="">
        {shown ? status : ''}
      </p>
      <div
        className={`${shown ? 'flex' : 'hidden'} absolute inset-x-0 top-full z-dropdown mt-1 max-h-[70vh] flex-col overflow-y-auto rounded-md border border-border bg-background p-1 shadow-elev-2`}
        data-search-popup={shown ? 'open' : 'closed'}
      >
        {shown && state.problem && (
          <p className="px-2 py-1.5 text-label-sm text-destructive" data-search-problem={state.problem.key}>
            {t(state.problem.key, state.problem.values)}
          </p>
        )}
        {shown && state.status === 'loading' && results.length === 0 && <p className="px-2 py-1.5 text-label-sm text-foreground/70">{t('specs.search.box.searching')}</p>}
        {shown && state.status === 'done' && found === 0 && (
          <p className="px-2 py-1.5 text-label-sm text-foreground/70" data-search-none="">
            {t(hasOnlyFilters(query) ? 'specs.search.onlyFilters' : 'specs.search.box.none')}
          </p>
        )}
        {shown && isPartly && (
          <p className="px-2 py-1.5 text-label-sm text-foreground/70" data-search-partly="">
            {t('specs.search.partly', { count: found })}
          </p>
        )}
        <ul id={listId} role="listbox" aria-label={t('specs.search.box.results')} className="flex flex-col">
          {shown &&
            results.map((entry, index) => (
              <li
                key={entry.instead !== undefined ? 'instead' : entry.found ? keyOf(entry.found) : entry.named ? `${entry.named.kind}:${entry.named.objectId}` : `${entry.result.objectType}:${entry.result.objectId}:${entry.result.anchor.block ?? ''}:${index}`}
                id={optionId(index)}
                role="option"
                aria-selected={active === index}
                className={`cursor-pointer rounded px-2 py-1.5 ${active === index ? 'bg-accent/10' : 'hover:bg-foreground/5'}`}
                onMouseDown={event => event.preventDefault()}
                onMouseEnter={() => onActive(index)}
                onClick={() => (entry.instead !== undefined ? onChange(entry.instead) : entry.found ? onOpenFound(entry.found) : entry.named ? onOpenNamed(entry.named) : onOpen(entry.result))}
                data-search-option={entry.instead !== undefined ? 'instead' : entry.found ? (entry.found.tab ?? 'project') : entry.named ? entry.named.kind : entry.result.objectType}
              >
                {entry.instead !== undefined ? <span className="text-label-sm font-medium wrap-anywhere">{t('specs.search.instead', { query: entry.instead })}</span> : entry.found ? <BoxFound item={entry.found} here={here} /> : entry.named ? <NamedLine thing={entry.named} tell={namedTell.get(entry.named)} /> : <BoxResult result={entry.result} tell={tells.get(entry.result)} />}
              </li>
            ))}
          {shown && (
            <li
              id={optionId(results.length)}
              role="option"
              aria-selected={active === results.length}
              className={`cursor-pointer rounded px-2 py-1.5 text-label-sm font-medium text-accent ${active === results.length ? 'bg-accent/10' : 'hover:bg-foreground/5'}`}
              onMouseDown={event => event.preventDefault()}
              onMouseEnter={() => onActive(results.length)}
              onClick={onSeeAll}
              data-search-see-all=""
            >
              {widens ? t('specs.search.all.widenProject') : t('specs.search.box.seeAll', { query })}
            </li>
          )}
        </ul>
      </div>
    </div>
  )
}

/**
 * What a box with the cursor in it held when its page was replaced. A project's page draws one box while the project
 * loads and another once it is there: the second one, drawn in the same step, goes on where the person was typing.
 */
let handedOver: { value: string; open: boolean } | null = null

/** The words that were perhaps meant, without the project that the box put before them. */
const insteadOf = (words: string | null, isOnly: boolean) => (words !== null && isOnly ? withoutProjects(words) : words)

/** The key of the project whose page this is; the search stands on pages of the organisation too. */
function projectHere(): string | undefined {
  const route = matchSpecsRoute(decodeURI(window.location.pathname).split('/').slice(4).join('/'))
  return 'key' in route ? route.key : undefined
}

interface SearchBoxProps {
  client?: SpecsClient
  shortcutBadge?: boolean
  onSummon?: () => void
  /** It stands in the window's header, where it stays while the pages change. */
  inHeader?: boolean
  /** The key of the project that it looks in, while the words name none. */
  only?: string
}

/** The box, with its search. */
export function SearchBox({ client = platform, shortcutBadge = false, onSummon, inHeader = false, only }: SearchBoxProps) {
  const org = useCurrentOrg()
  const [value, setValue] = useState('')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const input = useRef<HTMLInputElement>(null)
  const query = searchableQuery(value)
  // the words in the box are searched whether the list shows or not, so Escape then Down shows the same results
  const isFullDepth = useSetFlag('specs.full_depth', org.orgId)
  const here = projectHere()
  const isOnly = only !== undefined && !typesProject(query)
  const inProject = (words: string) => (isOnly && words !== '' ? queryOf({ words, project: only }) : words)
  const ofText = useSpecsSearch(org.orgId, isFullDepth ? '' : query, { limit: BOX_RESULTS, client })
  const everywhere = useEverywhere(org.orgId, { q: isFullDepth ? inProject(query) : '', tab: 'all', since: null, place: null }, client)
  const state: SpecsSearchState = isFullDepth
    ? { ...IDLE_SEARCH, query: everywhere.q, status: everywhere.status, found: firstOfKinds(everywhere.items), instead: everywhere.items.length === 0 ? insteadOf(everywhere.page?.instead ?? null, isOnly) : null, partly: everywhere.page?.partly ?? false, problem: everywhere.problem }
    : ofText
  const results = boxEntries(state)
  const options = results.length + 1
  const widens = isOnly && state.status === 'done' && results.length === 0

  const latest = useRef({ value, open })
  latest.current = { value, open }
  useLayoutEffect(() => {
    const element = input.current
    if (!element) return
    if (handedOver) {
      const { value: words, open: listOpen } = handedOver
      handedOver = null
      element.focus({ preventScroll: true })
      setValue(words)
      setOpen(listOpen)
    }
    return () => {
      if (document.activeElement !== element) return
      const mine = latest.current
      handedOver = mine
      // no box took its place in this step: the next one starts empty
      queueMicrotask(() => {
        if (handedOver === mine) handedOver = null
      })
    }
  }, [])

  useSearchShortcut(() => {
    onSummon?.()
    input.current?.focus()
    input.current?.select()
    setOpen(true)
  }, inHeader)

  // new results: nothing chosen yet
  useEffect(() => setActive(-1), [state.query])

  const close = () => {
    setOpen(false)
    setActive(-1)
  }
  /** The person goes to what was found: in the header the words would go with them to every page. */
  const leave = () => {
    close()
    if (inHeader) setValue('')
  }
  const seeAll = () => {
    if (query === '') return
    leave()
    navigateShell(searchPath(org.slug, widens ? query : inProject(query)), { byLink: true })
  }
  const openResult = (result: SpecsSearchResult, byKey = false) => {
    leave()
    input.current?.blur()
    openSearchResult(result, undefined, byKey)
  }
  // the list stays open, with what the other words find
  const search = (next: string) => {
    setValue(next)
    setOpen(true)
    // the results of the words before stay until the new ones come: Enter opens none of them
    setActive(-1)
  }
  const openNamed = (thing: SpecsSearchNamed) => {
    leave()
    input.current?.blur()
    navigateShell(thing.url)
  }
  const openFound = (item: SearchEverywhereItem, byKey = false) => {
    if (item.kind === 'passage') return openResult(item.hit, byKey)
    leave()
    input.current?.blur()
    navigateShell(urlOf(item), { byLink: true })
  }
  const onKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      if (open && query !== '') {
        event.preventDefault()
        close()
      }
      return
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (query === '') return
      event.preventDefault()
      if (!open) setOpen(true)
      const step = event.key === 'ArrowDown' ? 1 : -1
      setActive(current => (current === -1 ? (step === 1 ? 0 : options - 1) : (current + step + options) % options))
      return
    }
    if (event.key === 'Enter') {
      if (query === '' || event.nativeEvent.isComposing) return
      event.preventDefault()
      const chosen = open && active >= 0 && active < results.length ? results[active] : undefined
      if (chosen?.instead !== undefined) search(chosen.instead)
      else if (chosen?.found) openFound(chosen.found, true)
      else if (chosen?.named) openNamed(chosen.named)
      else if (chosen) openResult(chosen.result, true)
      else seeAll()
    }
  }
  return (
    <SearchBoxView
      everything={isFullDepth}
      here={here}
      shortcutBadge={shortcutBadge}
      widens={widens}
      value={value}
      open={open}
      active={active}
      state={state}
      mac={isMac}
      inputRef={input}
      onChange={search}
      onKeyDown={onKeyDown}
      onFocus={() => setOpen(true)}
      onBlur={close}
      onOpen={openResult}
      onOpenNamed={openNamed}
      onOpenFound={openFound}
      onSeeAll={seeAll}
      onActive={setActive}
    />
  )
}

/**
 * The Specs search landmark, embedded in the home header or above the other pages. `onSummon`: its keys were pressed; a
 * page where the box can be folded away shows it then.
 */
export function SpecsSearchBar({ client, embedded = false, shortcutBadge = false, onSummon }: { client?: SpecsClient; embedded?: boolean; shortcutBadge?: boolean; onSummon?: () => void }) {
  const { orgId } = useCurrentOrg()
  const name = useSearchName(orgId)
  const place = useSearchPlace(orgId)
  // one place for it on every page
  if (place === 'header') return null
  if (place === 'wait') return <div data-answer-waits="" />
  return (
    <div role="search" aria-label={name} className={embedded ? 'w-full' : 'border-b border-border/50 px-4 py-2'} data-specs-search-bar="">
      <div className={embedded ? 'flex min-w-0 lg:justify-end' : 'mx-auto flex w-full max-w-5xl justify-end'}>
        <SearchBox shortcutBadge={shortcutBadge} {...(client ? { client } : {})} {...(onSummon ? { onSummon } : {})} />
      </div>
    </div>
  )
}
