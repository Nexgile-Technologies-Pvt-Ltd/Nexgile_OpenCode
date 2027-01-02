/** A list that shows only the beginning says so: under what a search found, and behind the first of some choices (#2520). */
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { formatNumber } from '../../format'
import { SPECS_LINK_ACTION } from './specs-styles'

/** "The first 20 are shown. Type more words to find others." */
export const FOUND_MORE = 'specs.sources.add.foundMore'

/** `count`: so many are shown; null while all that fit are. */
export function FoundMore({ count, className = 'text-foreground/70' }: { count: number | null; className?: string }) {
  const { t } = useTranslation()
  return (
    <p role="status" className={`text-label-sm empty:hidden ${className}`} data-found-more={count ?? undefined}>
      {count === null ? null : t(FOUND_MORE, { count })}
    </p>
  )
}

/** The first `most` of some buttons, and one that brings the others. It is gone then, so the first of them gets the focus. */
export function FirstChoices<T>({ items, most, disabled = false, children }: { items: readonly T[]; most: number; disabled?: boolean; children(item: T): ReactNode }) {
  const { t } = useTranslation()
  const [isAll, setAll] = useState(false)
  const box = useRef<HTMLSpanElement>(null)
  const more = items.length - most
  useLayoutEffect(() => {
    if (isAll) box.current?.querySelector<HTMLElement>('button, a')?.focus()
  }, [isAll])
  return (
    <>
      {items.slice(0, most).map(children)}
      {more > 0 && (isAll ? (
        <span ref={box} className="contents">{items.slice(most).map(children)}</span>
      ) : (
        <button type="button" className={`${SPECS_LINK_ACTION} min-h-7 px-1 text-label-sm`} disabled={disabled} onClick={() => setAll(true)} data-choices-more={more}>
          {t('common.countMore', { count: more, formatted: formatNumber(more) })}
        </button>
      ))}
    </>
  )
}
