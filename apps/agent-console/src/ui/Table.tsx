/** A table whose rows stand below each other on a phone, which is too narrow for columns. The roles say that it is a table all the same. */
import { createContext, useContext, type ReactNode } from 'react'

export interface Column {
  id: string
  name: ReactNode
  /** Its name is for whoever hears the page: what stands in it needs none, such as a button. */
  isUnseen?: boolean
  /** Of its width. */
  className?: string
}

const Columns = createContext<readonly Column[]>([])

export function Table({ label, columns, children }: { label: string; columns: readonly Column[]; children: ReactNode }) {
  return (
    <Columns.Provider value={columns}>
      <div className="overflow-hidden rounded-lg border bg-paper">
        <table role="table" aria-label={label} className="w-full border-collapse text-start text-label max-sm:block">
          <thead role="rowgroup" className="max-sm:sr-only">
            <tr role="row" className="text-secondary">
              {columns.map(({ id, name, isUnseen, className = '' }) => (
                <th key={id} role="columnheader" scope="col" className={`border-0 px-3 py-2 text-start align-bottom font-normal first:ps-4 last:pe-4 ${className}`}>
                  {isUnseen ? <span className="sr-only">{name}</span> : name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody role="rowgroup" className="max-sm:block">
            {children}
          </tbody>
        </table>
      </div>
    </Columns.Provider>
  )
}

export const Row = ({ children, ...rest }: { children: ReactNode; [data: `data-${string}`]: string | undefined }) => (
  <tr role="row" className="border-t border-subtle align-top max-sm:relative max-sm:block max-sm:px-4 max-sm:py-3 max-sm:first:border-t-0" {...rest}>
    {children}
  </tr>
)

/** The row has the line, and a cell has none of its own (`style.css`). */
const CELL = 'border-0 px-3 py-3 text-start sm:first:ps-4 sm:last:pe-4 max-sm:block max-sm:p-0 empty:max-sm:hidden'

/** What the row is about. */
export const RowName = ({ className = '', children }: { className?: string; children: ReactNode }) => (
  <th role="rowheader" scope="row" className={`font-normal wrap-anywhere ${CELL} ${className}`}>
    {children}
  </th>
)

/** `of`: its column, whose name stands before the value on a phone. Left out: the value says itself what it is. */
export function Cell({ of, className = '', children }: { of?: string; className?: string; children: ReactNode }) {
  const column = useContext(Columns).find(({ id }) => id === of)
  return (
    <td role="cell" className={`wrap-anywhere ${CELL} ${className}`}>
      {/* the head of the column says it to whoever hears the page */}
      {column && (
        <span aria-hidden className="text-secondary sm:hidden">
          {column.name}:{' '}
        </span>
      )}
      {children}
    </td>
  )
}
