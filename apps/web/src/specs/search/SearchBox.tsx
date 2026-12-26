/**
 * The search box of the Specs area (SPC-14 step 6), above every Specs page but the search page itself. Ctrl+Shift+F
 * (Cmd+Shift+F on macOS) puts the cursor in it from anywhere in Specs, the editor included.
 *
 * It is a combobox: as the person types it shows the first five results (200 ms after the last key), then "See all
 * results", which opens the search page with the words (so does Enter with no result chosen). Up and Down choose a
 * result, Enter opens it, Escape closes the list. Results are the ones the server answers for this person; snippets
 * are text with `<mark>` (`Snippet.tsx`). A search stopped at 3 s says `specs.search.errors.timeout`; PostgreSQL down
 * says `specs.project.errors.unavailable`.
 */
import { type KeyboardEvent as ReactKeyboardEvent, type RefObject, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Search } from 'lucide-react'
import type { SpecsSearchResult } from '@nexgile/platform-client'
import { isMac } from '@/lib/platform'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { navigateShell } from '../../shell/router'
import { KeyBadge } from '../components/parts'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { searchPath } from '../paths'
import { openSearchResult } from './jump'
import { BOX_RESULTS, fromFirstMark, hasOnlyFilters, isSearchShortcut, KIND_KEYS, resultPlace, searchableQuery, searchShortcutLabel } from './model'
import { Snippet } from './Snippet'
import { useSpecsSearch, type SpecsSearchState } from './useSpecsSearch'

export interface SearchBoxViewProps {
  shortcutBadge?: boolean
  value: string
  open: boolean
  /** The chosen option: a result's index, `results.length` for "See all results", -1 for none. */
  active: number
  state: SpecsSearchState
  mac: boolean
  inputRef?: RefObject<HTMLInputElement>
  onChange(value: string): void
  onKeyDown(event: ReactKeyboardEvent<HTMLInputElement>): void
  onFocus(): void
  onBlur(): void
  onOpen(result: SpecsSearchResult): void
  onSeeAll(): void
  onActive(index: number): void
}

function BoxResult({ result }: { result: SpecsSearchResult }) {
  const { t } = useTranslation()
  const place = resultPlace(result)
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        <span className="text-label-sm text-foreground/70">{t(KIND_KEYS[result.objectType])}</span>
        <KeyBadge projectKey={result.projectKey} />
        {result.programme && <span className="min-w-0 truncate text-caption text-muted-foreground" data-search-programme="">{result.programme}</span>}
        <span className="min-w-0 break-words font-medium [overflow-wrap:anywhere]" data-search-title="">
          {result.title}
        </span>
        {result.objectType === 'comment' && result.anchor.resolved && <span className="text-label-sm text-foreground/70">{t('specs.search.result.resolved')}</span>}
      </div>
      {place && <span className="min-w-0 break-words text-label-sm text-foreground/70 [overflow-wrap:anywhere]">{place}</span>}
      <Snippet snippet={fromFirstMark(result.snippet)} className="line-clamp-2" />
    </div>
  )
}

/** The box without its data hooks (unit tests render it with `react-dom/server`). */
export function SearchBoxView({ value, open, active, state, mac, shortcutBadge, inputRef, onChange, onKeyDown, onFocus, onBlur, onOpen, onSeeAll, onActive }: SearchBoxViewProps) {
  const { t } = useTranslation()
  const id = useId()
  const listId = `${id}-list`
  const optionId = (index: number) => `${id}-option-${index}`
  const query = searchableQuery(value)
  const results = state.items.slice(0, BOX_RESULTS)
  const shown = open && query !== ''
  const status = state.status === 'loading' && results.length === 0 ? t('specs.search.box.searching') : state.status === 'done' ? (results.length === 0 ? t('specs.search.box.none') : t('specs.search.box.count', { count: results.length })) : ''
  return (
    <div className="relative w-full max-w-md" data-search-box="">
      <label htmlFor={`${id}-input`} className="sr-only">
        {t('specs.search.box.label')}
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
        placeholder={shortcutBadge ? t('specs.search.box.label') : t('specs.search.box.placeholder', { keys: searchShortcutLabel(mac) })}
        aria-expanded={shown}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={shown && active >= 0 ? optionId(active) : undefined}
        aria-keyshortcuts={mac ? 'Meta+Shift+F' : 'Control+Shift+F'}
        onChange={event => onChange(event.target.value)}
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
        {shown && state.status === 'done' && results.length === 0 && (
          <p className="px-2 py-1.5 text-label-sm text-foreground/70" data-search-none="">
            {t(hasOnlyFilters(query) ? 'specs.search.onlyFilters' : 'specs.search.box.none')}
          </p>
        )}
        <ul id={listId} role="listbox" aria-label={t('specs.search.box.results')} className="flex flex-col">
          {shown &&
            results.map((result, index) => (
              <li
                key={`${result.objectType}:${result.objectId}:${result.anchor.block ?? ''}:${index}`}
                id={optionId(index)}
                role="option"
                aria-selected={active === index}
                className={`cursor-pointer rounded px-2 py-1.5 ${active === index ? 'bg-accent/10' : 'hover:bg-foreground/5'}`}
                onMouseDown={event => event.preventDefault()}
                onMouseEnter={() => onActive(index)}
                onClick={() => onOpen(result)}
                data-search-option={result.objectType}
              >
                <BoxResult result={result} />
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
              {t('specs.search.box.seeAll', { query })}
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

/** The box, with its search. */
export function SearchBox({ client = platform, shortcutBadge = false }: { client?: SpecsClient; shortcutBadge?: boolean }) {
  const org = useCurrentOrg()
  const [value, setValue] = useState('')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const input = useRef<HTMLInputElement>(null)
  const query = searchableQuery(value)
  // the words in the box are searched whether the list shows or not, so Escape then Down shows the same results
  const state = useSpecsSearch(org.orgId, query, { limit: BOX_RESULTS, client })
  const results = state.items.slice(0, BOX_RESULTS)
  const options = results.length + 1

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

  // Ctrl+Shift+F anywhere in Specs, before the editor sees it
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isSearchShortcut(event, isMac)) return
      event.preventDefault()
      event.stopPropagation()
      input.current?.focus()
      input.current?.select()
      setOpen(true)
    }
    document.addEventListener('keydown', onKeyDown, true)
    return () => document.removeEventListener('keydown', onKeyDown, true)
  }, [])

  // new results: nothing chosen yet
  useEffect(() => setActive(-1), [state.query])

  const close = () => {
    setOpen(false)
    setActive(-1)
  }
  const seeAll = () => {
    if (query === '') return
    close()
    navigateShell(searchPath(org.slug, query))
  }
  const openResult = (result: SpecsSearchResult, byKey = false) => {
    close()
    input.current?.blur()
    openSearchResult(result, undefined, byKey)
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
      if (chosen) openResult(chosen, true)
      else seeAll()
    }
  }
  return (
    <SearchBoxView
      shortcutBadge={shortcutBadge}
      value={value}
      open={open}
      active={active}
      state={state}
      mac={isMac}
      inputRef={input}
      onChange={next => {
        setValue(next)
        setOpen(true)
        // the results of the words before stay until the new ones come: Enter opens none of them
        setActive(-1)
      }}
      onKeyDown={onKeyDown}
      onFocus={() => setOpen(true)}
      onBlur={close}
      onOpen={openResult}
      onSeeAll={seeAll}
      onActive={setActive}
    />
  )
}

/** The Specs search landmark, embedded in the home header or above the other pages. */
export function SpecsSearchBar({ client, embedded = false, shortcutBadge = false }: { client?: SpecsClient; embedded?: boolean; shortcutBadge?: boolean }) {
  const { t } = useTranslation()
  return (
    <div role="search" aria-label={t('specs.search.box.label')} className={embedded ? 'w-full' : 'border-b border-border/50 px-4 py-2'} data-specs-search-bar="">
      <div className={embedded ? 'flex min-w-0 lg:justify-end' : 'mx-auto flex w-full max-w-5xl justify-end'}>
        <SearchBox shortcutBadge={shortcutBadge} {...(client ? { client } : {})} />
      </div>
    </div>
  )
}
