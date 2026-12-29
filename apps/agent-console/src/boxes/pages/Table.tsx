/** A small table that is a list of names with their values on a phone. */
import type { ReactNode } from 'react'

const COLUMNS = 'sm:grid sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)_minmax(0,4fr)] sm:gap-x-4'
/** An empty cell is left out, and the next one stays below the name of its own column. */
const PLACES = ['sm:col-start-2', 'sm:col-start-3'] as const

export function Table({ id, title, columns, children }: { id: string; title: string; columns: readonly string[]; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="min-w-0 rounded-lg border bg-paper">
      <h2 id={id} className="px-4 pt-4 pb-2 text-label-lg font-semibold">
        {title}
      </h2>
      <div aria-hidden className={`hidden border-b border-subtle px-4 pb-2 text-label text-secondary ${COLUMNS}`}>
        {columns.map((column) => (
          <span key={column}>{column}</span>
        ))}
      </div>
      <div className="divide-y divide-subtle">{children}</div>
    </section>
  )
}

/** Where the columns have names, the name before a value is there for a screen reader alone. */
export function Row({ name, columns, cells }: { name: string; columns: readonly string[]; cells: readonly ReactNode[] }) {
  return (
    <div className={`px-4 py-3 ${COLUMNS}`}>
      <h3 className="font-medium break-words">{name}</h3>
      <dl className="mt-1 space-y-1 sm:contents">
        {cells.map((cell, index) =>
          cell === null ? null : (
            <div key={columns[index]} className={`min-w-0 ${PLACES[index] ?? ''}`}>
              <dt className="text-label text-secondary sm:sr-only">{columns[index]}</dt>
              <dd className="min-w-0 wrap-anywhere">{cell}</dd>
            </div>
          ),
        )}
      </dl>
    </div>
  )
}
