/** Finds an entry of the map (GRF-1): what fits comes while somebody types, and a press leads to it. In the list the same words say which rows are left. */
import { useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { Search, X } from 'lucide-react'
import { findIn, type Found, type Graph, type GraphEntry, graphKey } from '@nexgile/agent-ontology/graph'
import { useListRoom } from '@nexgile/ui/use-list-room'
import { useTypedSearch } from '../../shell/use-typed-search'
import type { MoreFound } from './use-more-found'
import { KIND_ICON, kindWord, nameOf, type Names, sourceWord } from './words'

export interface FindFieldProps {
  /** Everything that the person may see, whatever the filters leave. */
  all: Graph
  /** Keys of what the filters leave. */
  shown: ReadonlySet<string>
  names: Names | undefined
  words: string
  /** What fits beside the names, and whether somebody still looks. */
  more: MoreFound
  onWords(words: string): void
  /** Null in the list: there the words are a filter, and nothing opens below the field. */
  onFound: ((entry: GraphEntry) => void) | null
  className?: string
}
const MOST = 8
/** When nothing is found: that nothing is there is only said when everything was looked through. */
const say = (t: TFunction, words: string, { state }: MoreFound): string => (state === 'done' ? t('companyMap.graph.find.nothing', { words: words.trim() }) : t(state === 'asking' ? 'companyMap.graph.find.asking' : 'companyMap.graph.find.partly'))

export function FindField({ all, shown, names, words: asked, more, onWords, onFound, className = '' }: FindFieldProps) {
  const { t } = useTranslation()
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const [words, setWords] = useTypedSearch(asked, onWords)
  const [isOpen, setIsOpen] = useState(false)
  const [at, setAt] = useState(0)
  const found = useMemo(() => {
    if (!onFound || words.trim() === '') return []
    const isLeft = ({ entry, key }: Found): boolean => shown.has(key) || shown.has(graphKey(entry))
    const fits = findIn(all, words, more.keys)
    // what is in the picture comes first
    return [...fits.filter(isLeft), ...fits.filter((one) => !isLeft(one))].map((one) => ({ ...one, isHidden: !isLeft(one) }))
  }, [all, shown, words, more.keys, onFound])
  const first = found.slice(0, MOST)
  const hasList = isOpen && onFound !== null && words.trim() !== ''
  const active = hasList ? first[Math.min(at, first.length - 1)] : undefined
  const optionId = (place: number): string => `${id}-${place}`
  const list = useRef<HTMLUListElement>(null)
  useListRoom(list, hasList, at)

  function take(one: (typeof found)[number]): void {
    setIsOpen(false)
    setWords('')
    onFound?.(one.entry)
  }
  function onKey(event: KeyboardEvent): void {
    // an input method is still at work on the word
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Escape' && (hasList || words !== '')) {
      if (hasList) setIsOpen(false)
      else setWords('')
    } else if (!onFound) return
    else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (first.length === 0) return
      if (!hasList) setIsOpen(true)
      else setAt((before) => (Math.min(before, first.length - 1) + (event.key === 'ArrowDown' ? 1 : first.length - 1)) % first.length)
    } else if (event.key === 'Enter' && active) take(active)
    else return
    event.preventDefault()
    event.stopPropagation()
  }
  return (
    <div className={`relative min-w-0 ${className}`} role="search" onBlur={(event) => !event.currentTarget.contains(event.relatedTarget) && setIsOpen(false)}>
      <Search aria-hidden="true" className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-tertiary" />
      <input
        ref={input} type="text" dir="auto" maxLength={200} value={words} placeholder={t('companyMap.graph.find.label')} aria-label={t('companyMap.graph.find.label')}
        autoComplete="off" spellCheck={false} enterKeyHint="search"
        {...(onFound && { role: 'combobox', 'aria-expanded': hasList, 'aria-controls': `${id}-list`, 'aria-autocomplete': 'list' as const, ...(active && { 'aria-activedescendant': optionId(first.indexOf(active)) }) })}
        onChange={(event) => { setWords(event.target.value); setAt(0); setIsOpen(true) }}
        onFocus={() => setIsOpen(true)} onClick={() => setIsOpen(true)} onKeyDown={onKey}
        className="h-9 w-full rounded-lg border border-[color:var(--border-control)] bg-raised ps-8 pe-9 text-label shadow-lift-1 outline-none placeholder:text-tertiary focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:h-11 pointer-coarse:text-[1rem]"
        data-map-find=""
      />
      {words !== '' && (
        <button type="button" aria-label={t('companyMap.graph.find.clear')} onClick={() => { setWords(''); input.current?.focus() }} className="absolute end-0 top-0 grid h-full w-9 place-items-center rounded-lg text-tertiary outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-inset pointer-coarse:w-11">
          <X aria-hidden="true" className="size-4" />
        </button>
      )}
      {onFound && (
        <ul
          ref={list} id={`${id}-list`} role="listbox" aria-label={t('companyMap.graph.find.label')} hidden={!hasList || first.length === 0}
          className="absolute inset-x-0 top-full z-20 mt-1 max-h-[min(24rem,60dvh)] overflow-y-auto rounded-xl border border-border bg-popover p-1 shadow-elev-2" data-map-found=""
        >
          {hasList && first.map((one, place) => {
            const { entry, box, isHidden } = one
            const Icon = KIND_ICON[entry.kind]
            return (
              // pressing it with the mouse must not take the focus from the field, or the list closes before the press counts
              <li
                key={`${one.key} ${graphKey(entry)}`} id={optionId(place)} role="option" aria-selected={one === active} onMouseDown={(event) => event.preventDefault()} onClick={() => take(one)}
                className="flex min-h-9 cursor-pointer items-start gap-2 rounded-lg px-2 py-1.5 text-label-sm hover:bg-fill-hover aria-selected:bg-fill-hover aria-selected:hover:inset-ring-1 aria-selected:hover:inset-ring-border pointer-coarse:min-h-11"
                data-found={graphKey(entry)}
              >
                <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-accent" />
                <span className="min-w-0 flex-1">
                  <span dir="auto" className="line-clamp-2 font-medium wrap-anywhere">{nameOf(entry)}</span>
                  <span className="text-secondary wrap-anywhere">
                    {box ? t('companyMap.graph.find.partOf', { kind: kindWord(t, entry.kind), thing: nameOf(box.entry) }) : [kindWord(t, entry.kind), ...entry.sources.map((source) => sourceWord(source, names))].join(', ')}
                    {isHidden && `, ${t('companyMap.graph.find.hidden')}`}
                  </span>
                </span>
              </li>
            )
          })}
        </ul>
      )}
      {hasList && first.length === 0 && <p className="absolute inset-x-0 top-full z-20 mt-1 rounded-xl border border-border bg-popover p-3 text-label-sm text-secondary shadow-elev-2 wrap-anywhere" data-map-found="">{say(t, words, more)}</p>}
      <p role="status" className="sr-only">{hasList && (first.length === 0 ? say(t, words, more) : t('companyMap.graph.find.found', { count: found.length }))}</p>
    </div>
  )
}
