/**
 * What there is in a document system, as a tree in which an administrator chooses one place (KBS-8). Each branch is asked for when somebody opens it. The keys are those that every tree has:
 * the arrows move and open, Enter and the space bar choose, and a letter goes to the next name that begins with it.
 */
import { lookedFor } from '@nexgile/agent-spec/signs'
import { type FormEvent, type KeyboardEvent, useEffect, useId, useRef, useState } from 'react'
import { ApiError } from '../../api/client.ts'
import { failureOf } from '../../state/lost.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { FIELD } from '../../ui/field.ts'
import { Icon } from '../../ui/Icon.tsx'
import { visible } from '../../ui/outside.ts'
import { Waiting } from '../../ui/Page.tsx'
import { canBeChosen, type ChosenPlace, opens, type Place, type Places, placeText } from '../document-systems.ts'
import { systemCalled } from '../systems.ts'
import { Refused } from './Refused.tsx'

/** A system that is asked for the first time signs in, and may take its time. */
const WITHIN_MS = 45_000

interface OfTree {
  area: string
  base: string
  connection: string
  system: string
  /** Null: nothing yet. */
  chosen: ChosenPlace | null
  onChoose(place: ChosenPlace): void
}

interface Listed {
  places: Place[]
  next: string | null
  /** The system can find others by their name, and names not all of them here. */
  hasOthers: boolean
  isSearched: boolean
  state: 'asks' | 'known' | ReturnType<typeof failureOf>
}
const NOTHING: Listed = { places: [], next: null, hasOthers: false, isSearched: false, state: 'asks' }

function usePlaces({ area, base, connection }: Pick<OfTree, 'area' | 'base' | 'connection'>, within: string | null, words: string) {
  const { client } = useConsole()
  const [listed, setListed] = useState(NOTHING)
  const running = useRef<AbortController | null>(null)
  const ask = async (page: string | null): Promise<void> => {
    running.current?.abort()
    const own = new AbortController()
    running.current = own
    setListed((now) => ({ ...(page === null ? { ...NOTHING, isSearched: now.isSearched } : now), state: 'asks' }))
    const query = { connection, ...(within !== null && { within }), ...(page !== null && { page }), ...(words !== '' && { search: words }) }
    try {
      const { places, next, more = false, isSearched }: Places = await client('knowledge_bases.source_places', { params: { area, base }, query }, { signal: own.signal, timeoutMs: WITHIN_MS })
      if (!own.signal.aborted) setListed((now) => ({ places: page === null ? places : [...now.places, ...places.filter(({ id }) => !now.places.some((one) => one.id === id))], next, hasOthers: more, isSearched, state: 'known' }))
    } catch (error) {
      if (!own.signal.aborted) setListed((now) => ({ ...now, next: page, state: failureOf(error) }))
    }
  }
  useEffect(() => {
    void ask(null)
    return () => running.current?.abort()
  }, [area, base, connection, within, words])
  return { ...listed, onMore: () => void ask(listed.next) }
}

/** The rows that can be seen, in their order: a branch that is closed has none. */
const rowsOf = (tree: HTMLElement): HTMLElement[] => [...tree.querySelectorAll<HTMLElement>('[role="treeitem"]')]
const doorOf = (row: HTMLElement): HTMLElement | null => row.querySelector('[data-door]')
const firstIn = (place: Element | null | undefined): HTMLElement | null | undefined => place?.querySelector<HTMLElement>('[role="treeitem"]')

export function PlaceTree({ area, base, connection, system, chosen, onChoose }: OfTree) {
  const { t } = useTexts()
  const id = useId()
  const [written, setWritten] = useState('')
  const [words, setWords] = useState('')
  const top = usePlaces({ area, base, connection }, null, words)
  /** The one row that the Tab key reaches. Null: the first. */
  const [at, setAt] = useState<string | null>(null)
  const tree = useRef<HTMLUListElement>(null)
  const { title } = systemCalled(system)
  const search = (event: FormEvent): void => {
    event.preventDefault()
    // the form around it is not sent
    event.stopPropagation()
    setAt(null)
    setWords(written.trim())
  }
  const press = (event: KeyboardEvent<HTMLUListElement>): void => {
    const rows = rowsOf(event.currentTarget)
    const now = event.target as HTMLElement
    const index = rows.indexOf(now)
    if (index < 0 || event.altKey || event.ctrlKey || event.metaKey) return
    const go = (row: HTMLElement | null | undefined): void => row?.focus()
    const isOpen = now.getAttribute('aria-expanded')
    const { key } = event
    if (key === 'ArrowDown') go(rows[index + 1])
    else if (key === 'ArrowUp') go(rows[index - 1])
    else if (key === 'Home') go(rows[0])
    else if (key === 'End') go(rows.at(-1))
    else if (key === 'ArrowRight' && isOpen !== null) isOpen === 'false' ? doorOf(now)?.click() : go(firstIn(now.nextElementSibling))
    else if (key === 'ArrowLeft') isOpen === 'true' ? doorOf(now)?.click() : go(firstIn(now.closest('[role="group"]')?.parentElement))
    else if (key === 'Enter' || key === ' ') now.click()
    else if (key.length === 1 && /\S/.test(key)) go([...rows.slice(index + 1), ...rows.slice(0, index)].find((row) => lookedFor(row.dataset.name ?? '').startsWith(lookedFor(key))))
    else return
    event.preventDefault()
  }
  const branch = { area, base, connection, system, chosen, onChoose, at, onAt: setAt }
  const isEmpty = top.state === 'known' && top.places.length === 0
  return (
    <div data-field="place">
      <p id={id} className="text-label font-medium">
        {t('bases.sources.place', { system: title })}
      </p>
      <p id={`${id}-more`} className="mb-2 text-label text-secondary">
        {t(systemCalled(system).isOfPages ? 'bases.sources.place.more.pages' : 'bases.sources.place.more')}
      </p>
      {(top.isSearched || words !== '') && (
        <div className="mb-2 flex flex-wrap items-end gap-2">
          <label className="min-w-0 flex-1 basis-56 text-label sm:max-w-90">
            <span className="mb-1 block">{t('bases.sources.place.search')}</span>
            <input type="search" value={written} maxLength={200} onChange={(event) => setWritten(event.target.value)} onKeyDown={(event) => event.key === 'Enter' && search(event)} className={FIELD} />
          </label>
          <Button onClick={search}>{t('bases.documents.go')}</Button>
        </div>
      )}
      {isEmpty ? (
        <p className="rounded-lg border px-4 py-3 text-label">{words === '' ? t('bases.sources.place.nothing', { system: title }) : t('bases.sources.place.notFound')}</p>
      ) : (
        <ul
          ref={tree}
          role="tree"
          aria-labelledby={id}
          aria-describedby={`${id}-more`}
          aria-busy={top.state === 'asks'}
          onKeyDown={press}
          onFocus={({ target }) => target.dataset.place !== undefined && setAt(target.dataset.place)}
          className="max-h-96 overflow-y-auto rounded-lg border bg-paper p-2 text-label"
        >
          <Rows {...branch} {...top} names={[]} level={1} isTop />
        </ul>
      )}
      {top.hasOthers && top.state === 'known' && <p className="mt-1 text-label text-secondary">{t('bases.sources.place.others')}</p>}
    </div>
  )
}

const ROW = 'flex min-h-8 items-center rounded-md outline-focus-ring focus-visible:outline-2 pointer-coarse:min-h-11'

interface OfBranch extends OfTree {
  at: string | null
  onAt(id: string | null): void
  /** Of the places above. */
  names: readonly string[]
  level: number
}

function Rows({ places, next, state, onMore, isTop = false, ...branch }: OfBranch & ReturnType<typeof usePlaces> & { isTop?: boolean }) {
  const { t } = useTexts()
  const { names, system } = branch
  const mark = `${names.length}:${names.join('/')}`
  const size = next === null && state === 'known' ? places.length : -1
  return (
    <>
      {places.map((place, index) => (
        <Branch key={place.id} {...branch} place={place} size={size} index={index} isFirst={isTop && index === 0} />
      ))}
      {state === 'asks' ? (
        <li role="none" className="px-2 py-1">
          <Waiting label={t('bases.sources.place.asks', { system: systemCalled(system).title })} />
        </li>
      ) : (
        <>
          {state === 'known' && places.length === 0 && (
            <li role="none" className="px-2 py-1.5 text-secondary">
              {t('bases.sources.place.empty')}
            </li>
          )}
          {(next !== null || typeof state === 'object') && <More {...branch} mark={mark} isFirst={isTop && places.length === 0} problem={typeof state === 'object' ? state : null} onMore={onMore} />}
        </>
      )}
    </>
  )
}

/** The last row of a branch that is not known to its end: the next places, or why they did not come. A tree has only entries, so what went wrong stands in the row that asks again. */
function More({ level, at, mark, isFirst, problem, onMore }: OfBranch & { mark: string; isFirst: boolean; problem: ReturnType<typeof failureOf> | null; onMore(): void }) {
  const { voice, texts: { t } } = useConsole()
  const own = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (problem) voice.say(own.current?.textContent ?? '')
  }, [problem])
  const place = `more ${mark}`
  return (
    <li role="none">
      <div role="treeitem" aria-level={level} data-place={place} tabIndex={at === place || (at === null && isFirst) ? 0 : -1} onClick={onMore} className={`${ROW} cursor-pointer flex-wrap gap-x-3 gap-y-1 px-2 py-1 hover:bg-fill-hover`}>
        {problem && (
          <div ref={own} className="min-w-0 basis-full">
            {problem instanceof ApiError ? <Refused failure={{ error: problem, isHeard: true }} /> : <p className="font-medium text-destructive">{t('bases.sources.place.lost')}</p>}
          </div>
        )}
        <span className="font-semibold text-accent">{t(problem ? 'shell.again' : 'bases.sources.place.next')}</span>
      </div>
    </li>
  )
}

function Branch({ place, size, index, isFirst, ...branch }: OfBranch & { place: Place; size: number; index: number; isFirst: boolean }) {
  const texts = useTexts()
  const { chosen, onChoose, names, level, at, onAt } = branch
  const [isOpen, setOpen] = useState(false)
  const id = useId()
  const own = useRef<HTMLDivElement>(null)
  const [mayOpen, mayTake] = [opens(place), canBeChosen(place)]
  const name = visible(place.name)
  const path = [...names, place.name]
  const isChosen = chosen?.id === place.id
  const turn = (): void => {
    // the focus is not lost with a row that goes away
    if (isOpen && own.current?.nextElementSibling?.contains(document.activeElement)) own.current.focus()
    if (isOpen && at !== null) onAt(place.id)
    setOpen(!isOpen)
  }
  return (
    // the row alone is the entry, and what is below it stands beside it: otherwise the names of all the places below would belong to its own
    <li role="none">
      <div
        ref={own}
        role="treeitem"
        aria-labelledby={`${id}-name ${id}-kind`}
        aria-level={level}
        aria-posinset={index + 1}
        aria-setsize={size}
        {...(mayOpen && { 'aria-expanded': isOpen })}
        {...(isOpen && { 'aria-owns': `${id}-inside` })}
        {...(mayTake && { 'aria-selected': isChosen })}
        {...(!mayOpen && !mayTake && { 'aria-disabled': true })}
        data-place={place.id}
        data-name={name}
        tabIndex={at === place.id || (at === null && isFirst) ? 0 : -1}
        onClick={() => {
          own.current?.focus()
          if (mayTake) onChoose({ id: place.id, names: path })
          else if (mayOpen) turn()
        }}
        className={`${ROW} gap-1.5 px-1 ${isChosen ? 'bg-accent-tint' : 'hover:bg-fill-hover'} ${mayTake || mayOpen ? 'cursor-pointer' : 'text-secondary'}`}
      >
        <span
          aria-hidden
          data-door
          onClick={(event) => {
            event.stopPropagation()
            if (mayOpen) turn()
          }}
          className={`inline-flex size-7 shrink-0 items-center justify-center rounded-md pointer-coarse:size-11 ${mayOpen ? 'hover:bg-fill-pressed' : 'invisible'}`}
        >
          <Icon name="down" className={isOpen ? '' : '-rotate-90'} />
        </span>
        {mayTake && (
          <span aria-hidden className={`inline-flex size-4 shrink-0 items-center justify-center rounded-full border ${isChosen ? 'border-transparent bg-accent-solid text-on-accent' : 'border-control'}`}>
            {isChosen && <Icon name="check" className="size-3" />}
          </span>
        )}
        <span className="min-w-0 flex-1 py-1 wrap-anywhere">
          <bdi id={`${id}-name`} className={mayTake ? '' : 'font-medium'}>
            {name}
          </bdi>{' '}
          <span id={`${id}-kind`} className="text-secondary">
            {placeText(texts, place)}
          </span>
        </span>
      </div>
      {isOpen && <Inside {...branch} id={`${id}-inside`} within={place.id} names={path} level={level + 1} />}
    </li>
  )
}

function Inside({ id, within, ...branch }: OfBranch & { id: string; within: string }) {
  const listed = usePlaces(branch, within, '')
  return (
    <ul id={id} role="group" aria-busy={listed.state === 'asks'} className="ps-5 max-sm:ps-3">
      <Rows {...branch} {...listed} />
    </ul>
  )
}
