import { useEffect, useState, type InputHTMLAttributes } from 'react'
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
    <div className="w-full min-w-0 sm:w-64 [&_input]:h-9 [&_input]:rounded-md [&_input]:border-border">
      <label htmlFor={props.id} className="sr-only">{label}</label>
      <ListSearch {...props} />
    </div>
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
