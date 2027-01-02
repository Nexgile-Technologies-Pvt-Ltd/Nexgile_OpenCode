import { type ReactNode } from 'react'
import { MOST_SEARCHED, usePageSearch } from '@nexgile/ui/page-search'
import { useTexts } from '../../state/console.tsx'
import { useOpened } from '../../state/use-opened.ts'
import { Button } from '../../ui/Button.tsx'

const FIRST = 200
const LAST = 20

/** The rows of a table of any length: as `LongList`. */
export function LongRows<T>({ items, columns, children }: { items: readonly T[]; columns: number; children(item: T): ReactNode }) {
  const { t } = useTexts()
  const [asked, setShown] = useOpened('rows', FIRST)
  const isCut = items.length > asked + LAST
  const isSearched = usePageSearch(isCut && items.length <= MOST_SEARCHED) && items.length <= MOST_SEARCHED
  if (!isCut) return <tbody>{items.map(children)}</tbody>
  const shown = isSearched ? items.length - LAST : asked
  const left = items.length - shown - LAST
  return (
    <>
      <tbody>{items.slice(0, shown).map(children)}</tbody>
      {left > 0 && <tbody>
        <tr className="border-b border-subtle">
          <td colSpan={columns} className="px-3 py-2 text-secondary">
            <span className="mr-3">{t('runs.long.left', { count: left })}</span>
            <Button onClick={() => setShown(shown + FIRST)}>{t('runs.long.more', { count: Math.min(FIRST, left) })}</Button>
          </td>
        </tr>
      </tbody>}
      <tbody>{items.slice(-LAST).map(children)}</tbody>
    </>
  )
}
