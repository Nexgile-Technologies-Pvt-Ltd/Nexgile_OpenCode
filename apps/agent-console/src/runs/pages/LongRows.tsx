import { type ReactNode } from 'react'
import { useTexts } from '../../state/console.tsx'
import { useOpened } from '../../state/use-opened.ts'
import { Button } from '../../ui/Button.tsx'

const FIRST = 200
const LAST = 20

/** The rows of a table of any length: as `LongList`. */
export function LongRows<T>({ items, columns, children }: { items: readonly T[]; columns: number; children(item: T): ReactNode }) {
  const { t } = useTexts()
  const [shown, setShown] = useOpened('rows', FIRST)
  if (items.length <= shown + LAST) return <tbody>{items.map(children)}</tbody>
  const left = items.length - shown - LAST
  return (
    <>
      <tbody>{items.slice(0, shown).map(children)}</tbody>
      <tbody>
        <tr className="border-b border-subtle">
          <td colSpan={columns} className="px-3 py-2 text-secondary">
            <span className="mr-3">{t('runs.long.left', { count: left })}</span>
            <Button onClick={() => setShown(shown + FIRST)}>{t('runs.long.more', { count: Math.min(FIRST, left) })}</Button>
          </td>
        </tr>
      </tbody>
      <tbody>{items.slice(-LAST).map(children)}</tbody>
    </>
  )
}
