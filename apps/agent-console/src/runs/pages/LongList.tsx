import { Fragment, type ReactNode } from 'react'
import { MOST_SEARCHED, usePageSearch } from '@nexgile/ui/page-search'
import { useTexts } from '../../state/console.tsx'
import { useOpened } from '../../state/use-opened.ts'
import { Button } from '../../ui/Button.tsx'

/** The first ones, and the last ones: what a run did at last is what most people come for. */
const FIRST = 200
const LAST = 20

/** A list of any length. A long one shows its beginning and its end, and more on request, so that the page stays quick. */
export function LongList<T>({ items, keyOf, isWhole = false, upTo = 0, className, children }: { items: readonly T[]; keyOf(item: T): string | number; isWhole?: boolean; /** So many of the first ones are there in any case. */ upTo?: number; className?: string; children(item: T, before: T | undefined): ReactNode }) {
  const { t } = useTexts()
  const [asked, setShown] = useOpened('lines', FIRST)
  const wanted = Math.max(asked, upTo)
  const isCut = !isWhole && items.length > wanted + LAST
  const isSearched = usePageSearch(isCut && items.length <= MOST_SEARCHED) && items.length <= MOST_SEARCHED
  const row = (item: T, index: number): ReactNode => <Fragment key={keyOf(item)}>{children(item, items[index - 1])}</Fragment>
  if (!isCut) return <ol className={className}>{items.map(row)}</ol>
  // the last ones stay in their list, so that whoever reads them keeps the place
  const shown = isSearched ? items.length - LAST : wanted
  const left = items.length - shown - LAST
  return (
    <>
      <ol className={className}>{items.slice(0, shown).map(row)}</ol>
      {left > 0 && <div className="my-3 flex flex-wrap items-center gap-3 rounded-lg border border-dashed px-4 py-2 text-label text-secondary">
        <span>{t('runs.long.left', { count: left })}</span>
        <Button onClick={() => setShown(shown + FIRST)}>{t('runs.long.more', { count: Math.min(FIRST, left) })}</Button>
      </div>}
      <ol start={items.length - LAST + 1} className={className}>
        {items.slice(-LAST).map((item, index) => row(item, items.length - LAST + index))}
      </ol>
    </>
  )
}
