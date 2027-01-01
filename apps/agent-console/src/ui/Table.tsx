/** A table whose rows stand below each other where it is too narrow for columns, such as on a phone. The roles say that it is a table all the same. */
import { createContext, useContext, useMemo, type ReactNode } from 'react'

export interface Column {
  id: string
  name: ReactNode
  /** Its name is for whoever hears the page: what stands in it needs none, such as a button. */
  isUnseen?: boolean
  /** Of its width. */
  className?: string
}

/**
 * Where the place of the table is too narrow for its columns, the rows stand below each other. The place counts and not the window: beside the
 * navigation, or beside another part, it is much narrower. `tiny`: up to three columns with a word or two each, in a card beside another. `small`: the same with four. `short`: up to three columns with a word or a line each. `few`: up to five columns.
 * `many`: of six or more, each would be too narrow for a time long before that. `numbers`: of six or more, and nearly all are short numbers.
 */
const LOOKS = {
  tiny: {
    table: '@max-xs:block', head: '@max-xs:sr-only', title: '', body: '@max-xs:block', name: '@xs:hidden',
    row: '@max-xs:relative @max-xs:block @max-xs:px-4 @max-xs:py-3 @max-xs:first:border-t-0',
    cell: '@xs:first:ps-4 @xs:last:pe-4 @max-xs:block @max-xs:p-0 empty:@max-xs:hidden',
  },
  small: {
    table: '@max-sm:block', head: '@max-sm:sr-only', title: '', body: '@max-sm:block', name: '@sm:hidden',
    row: '@max-sm:relative @max-sm:block @max-sm:px-4 @max-sm:py-3 @max-sm:first:border-t-0',
    cell: '@sm:first:ps-4 @sm:last:pe-4 @max-sm:block @max-sm:p-0 empty:@max-sm:hidden',
  },
  short: {
    table: '@max-md:block', head: '@max-md:sr-only', title: '', body: '@max-md:block', name: '@md:hidden',
    row: '@max-md:relative @max-md:block @max-md:px-4 @max-md:py-3 @max-md:first:border-t-0',
    cell: '@md:first:ps-4 @md:last:pe-4 @max-md:block @max-md:p-0 empty:@max-md:hidden',
  },
  few: {
    table: '@max-xl:block', head: '@max-xl:sr-only', title: '', body: '@max-xl:block', name: '@xl:hidden',
    row: '@max-xl:relative @max-xl:block @max-xl:px-4 @max-xl:py-3 @max-xl:first:border-t-0',
    cell: '@xl:first:ps-4 @xl:last:pe-4 @max-xl:block @max-xl:p-0 empty:@max-xl:hidden',
  },
  many: {
    table: '@max-4xl:block', head: '@max-4xl:sr-only', title: '', body: '@max-4xl:block', name: '@4xl:hidden',
    row: '@max-4xl:relative @max-4xl:block @max-4xl:px-4 @max-4xl:py-3 @max-4xl:first:border-t-0',
    cell: '@4xl:first:ps-4 @4xl:last:pe-4 @max-4xl:block @max-4xl:p-0 empty:@max-4xl:hidden',
  },
  numbers: {
    table: '@max-2xl:block', head: '@max-2xl:sr-only', title: '@2xl:px-2', body: '@max-2xl:block', name: '@2xl:hidden',
    row: '@max-2xl:relative @max-2xl:block @max-2xl:px-4 @max-2xl:py-3 @max-2xl:first:border-t-0',
    cell: '@2xl:px-2 @2xl:first:ps-4 @2xl:last:pe-4 @max-2xl:block @max-2xl:p-0 empty:@max-2xl:hidden',
  },
} as const
export type TableLook = keyof typeof LOOKS

const Around = createContext<{ columns: readonly Column[]; look: TableLook }>({ columns: [], look: 'few' })

/** `isInCard`: it stands in a box that has a line around it already. */
export function Table({ label, columns, look = 'few', isInCard = false, children }: { label: string; columns: readonly Column[]; look?: TableLook; isInCard?: boolean; children: ReactNode }) {
  return (
    <Around.Provider value={useMemo(() => ({ columns, look }), [columns, look])}>
      <div className={`@container ${isInCard ? '' : 'overflow-hidden rounded-lg border bg-paper'}`}>
        <table role="table" aria-label={label} className={`w-full border-collapse text-start text-label ${LOOKS[look].table}`}>
          <thead role="rowgroup" className={LOOKS[look].head}>
            <tr role="row" className="text-secondary">
              {columns.map(({ id, name, isUnseen, className = '' }) => (
                <th key={id} role="columnheader" scope="col" className={`border-0 px-3 py-2 text-start align-bottom font-normal first:ps-4 last:pe-4 ${LOOKS[look].title} ${className}`}>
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

/** `isOpen`: what it is about stands beside the table, or below it. */
export const Row = ({ children, isOpen = false, ...rest }: { children: ReactNode; isOpen?: boolean; [data: `data-${string}`]: string | undefined }) => (
  <tr role="row" className={`border-t border-subtle align-top ${isOpen ? 'bg-accent-tint' : ''} ${useLook().row}`} {...rest}>
    {children}
  </tr>
)

/** The row has the line, and a cell has none of its own (`style.css`). */
/** A button (`min-h-9`) keeps its words whole: a column that is as narrow as one letter of "Accept again" is too narrow. */
const CELL = 'border-0 px-3 py-3 text-start wrap-anywhere [&_.min-h-9]:wrap-break-word'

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
  // where the rows stand below each other, a name with nothing behind it would look as if something was missing
  const isEmpty = children === null || children === undefined || children === false || children === ''
  return (
    <td role="cell" className={`${CELL} ${look.cell} ${className}`}>
      {/* the head of the column says it to whoever hears the page */}
      {column && !isEmpty && (
        <span aria-hidden className={`text-secondary ${look.name}`}>
          {column.name}:{' '}
        </span>
      )}
      {children}
    </td>
  )
}
