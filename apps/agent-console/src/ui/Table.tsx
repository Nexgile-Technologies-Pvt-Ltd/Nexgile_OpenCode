/** A table whose rows stand below each other on a phone, which is too narrow for columns. The roles say that it is a table all the same. */
import { createContext, useContext, useMemo, type ReactNode } from 'react'

export interface Column {
  id: string
  name: ReactNode
  /** Its name is for whoever hears the page: what stands in it needs none, such as a button. */
  isUnseen?: boolean
  /** Of its width. */
  className?: string
}

/** Of six columns or more, each would be too narrow for a time long before the screen is one of a phone. `box`: the rows stand below each other where the place of the table is too narrow. */
const LOOKS = {
  phone: {
    table: 'max-sm:block', head: 'max-sm:sr-only', body: 'max-sm:block', name: 'sm:hidden',
    row: 'max-sm:relative max-sm:block max-sm:px-4 max-sm:py-3 max-sm:first:border-t-0',
    cell: 'sm:first:ps-4 sm:last:pe-4 max-sm:block max-sm:p-0 empty:max-sm:hidden',
  },
  box: {
    table: '@max-4xl:block', head: '@max-4xl:sr-only', body: '@max-4xl:block', name: '@4xl:hidden',
    row: '@max-4xl:relative @max-4xl:block @max-4xl:px-4 @max-4xl:py-3 @max-4xl:first:border-t-0',
    cell: '@4xl:first:ps-4 @4xl:last:pe-4 @max-4xl:block @max-4xl:p-0 empty:@max-4xl:hidden',
  },
} as const
export type TableLook = keyof typeof LOOKS

const Around = createContext<{ columns: readonly Column[]; look: TableLook }>({ columns: [], look: 'phone' })

export function Table({ label, columns, look = 'phone', children }: { label: string; columns: readonly Column[]; look?: TableLook; children: ReactNode }) {
  return (
    <Around.Provider value={useMemo(() => ({ columns, look }), [columns, look])}>
      <div className={`overflow-hidden rounded-lg border bg-paper ${look === 'box' ? '@container' : ''}`}>
        <table role="table" aria-label={label} className={`w-full border-collapse text-start text-label ${LOOKS[look].table}`}>
          <thead role="rowgroup" className={LOOKS[look].head}>
            <tr role="row" className="text-secondary">
              {columns.map(({ id, name, isUnseen, className = '' }) => (
                <th key={id} role="columnheader" scope="col" className={`border-0 px-3 py-2 text-start align-bottom font-normal first:ps-4 last:pe-4 ${className}`}>
                  {isUnseen ? <span className="sr-only">{name}</span> : name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody role="rowgroup" className={LOOKS[look].body}>
            {children}
          </tbody>
        </table>
      </div>
    </Around.Provider>
  )
}

const useLook = () => LOOKS[useContext(Around).look]

export const Row = ({ children, ...rest }: { children: ReactNode; [data: `data-${string}`]: string | undefined }) => (
  <tr role="row" className={`border-t border-subtle align-top ${useLook().row}`} {...rest}>
    {children}
  </tr>
)

/** The row has the line, and a cell has none of its own (`style.css`). */
const CELL = 'border-0 px-3 py-3 text-start wrap-anywhere'

/** What the row is about. */
export const RowName = ({ className = '', children }: { className?: string; children: ReactNode }) => (
  <th role="rowheader" scope="row" className={`font-normal ${CELL} ${useLook().cell} ${className}`}>
    {children}
  </th>
)

/** `of`: its column, whose name stands before the value on a phone. Left out: the value says itself what it is. */
export function Cell({ of, className = '', children }: { of?: string; className?: string; children: ReactNode }) {
  const column = useContext(Around).columns.find(({ id }) => id === of)
  const look = useLook()
  return (
    <td role="cell" className={`${CELL} ${look.cell} ${className}`}>
      {/* the head of the column says it to whoever hears the page */}
      {column && (
        <span aria-hidden className={`text-secondary ${look.name}`}>
          {column.name}:{' '}
        </span>
      )}
      {children}
    </td>
  )
}
