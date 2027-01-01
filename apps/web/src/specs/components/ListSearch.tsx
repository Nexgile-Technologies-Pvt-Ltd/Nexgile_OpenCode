import { useEffect, useId, useRef, useState, type InputHTMLAttributes } from 'react'
import { flushSync } from 'react-dom'
import { Search } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'

/** From how many entries on a list has a search: fewer are seen at a glance. */
export const SEARCH_FROM = 8
/** The longest search a list takes. */
export const SEARCH_CHARS = 200

/**
 * Whether a list has its search: once it had enough entries, or while words are looked for. A filter that leaves three
 * of many, and the words that are deleted again, do not take the field away.
 */
export function useHasSearch(count: number, words: string): boolean {
  const has = count >= SEARCH_FROM || words !== ''
  const [had, setHad] = useState(has)
  useEffect(() => {
    if (has) setHad(true)
  }, [has])
  return had || has
}

/** Around a search field that nothing else gives a height: above a list in a window. */
export const SEARCH_IN_WINDOW = '[&_input]:h-9 [&_input]:rounded-md [&_input]:border-border'

/** The field alone. What is around it says how high it is. */
export function ListSearch(props: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <div className="relative min-w-0">
      <Search aria-hidden="true" className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
      <input {...props} type="search" className="w-full border bg-background ps-9 pe-3 text-label-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" />
    </div>
  )
}

/** The search field in the line above a list, where its name is only read out. */
export function LineSearch({ label, ...props }: InputHTMLAttributes<HTMLInputElement> & { id: string; label: string }) {
  return (
    <div data-line-search="" className="w-full min-w-0 sm:w-64 [&_input]:h-9 [&_input]:rounded-md [&_input]:border-border">
      <label htmlFor={props.id} className="sr-only">{label}</label>
      <ListSearch {...props} />
    </div>
  )
}

/**
 * The same for a line that is full: on a phone a button opens the field below it, so that the list begins high up. A field
 * with words in it is open, and stays when they are deleted.
 */
export function FoldedSearch({ label, value, ...props }: InputHTMLAttributes<HTMLInputElement> & { id: string; label: string; value: string }) {
  const [isOpen, setOpen] = useState(value !== '')
  useEffect(() => {
    if (value !== '') setOpen(true)
  }, [value])
  const place = useRef<HTMLDivElement>(null)
  const placeId = useId()
  const isShown = isOpen || value !== ''
  // at once, or a phone does not bring up its keyboard
  const open = () => {
    flushSync(() => setOpen(true))
    place.current?.querySelector('input')?.focus()
  }
  return (
    <>
      {!isShown && (
        <button type="button" className="inline-flex size-8 shrink-0 items-center justify-center rounded-md border border-border bg-background text-foreground/70 outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-accent sm:hidden pointer-coarse:size-11" aria-label={label} title={label} aria-expanded={false} aria-controls={placeId} onClick={open} data-search-open="">
          <Search aria-hidden="true" className="size-4" />
        </button>
      )}
      <div ref={place} id={placeId} className={`w-full min-w-0 sm:w-64 [&_input]:h-9 [&_input]:rounded-md [&_input]:border-border sm:[&_input]:h-8 ${isShown ? '' : 'max-sm:hidden'}`}>
        <label htmlFor={props.id} className="sr-only">{label}</label>
        <ListSearch {...props} value={value} />
      </div>
    </>
  )
}

/** How many entries a search found, beside its field; read out when it changes. Nothing while nothing is looked for. */
export function FoundCount({ found }: { found: number | null }) {
  const { t } = useTranslation()
  return <span role="status" className={found === null ? 'sr-only' : 'text-label-sm text-foreground/75'} data-list-found={found ?? ''}>{found !== null && t('specs.search.inList.found', { count: found, n: formatNumber(found) })}</span>
}

/** Nothing in the chosen state holds the words that are looked for, and others do: it says so, and one press shows them. */
export function FoundElsewhere({ count, onShow }: { count: number; onShow(): void }) {
  const { t } = useTranslation()
  return (
    <>
      <p className="max-w-xl text-label-sm text-muted-foreground" data-list-found-elsewhere={count}>{t('specs.search.inList.elsewhere', { count, n: formatNumber(count) })}</p>
      <SecondaryButton onClick={onShow} data-list-show-all="">{t('specs.search.inList.showAll')}</SecondaryButton>
    </>
  )
}
