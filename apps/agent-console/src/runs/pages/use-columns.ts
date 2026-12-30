/** The columns of the table, and how they are changed: in the address, where a view or a link brought them, and else for the person, who finds them in each browser. */
import { useRef, useState } from 'react'
import { useAnswer, useConsole } from '../../state/console.tsx'
import { type Arranged, type Column, columnsShown, type RowsBy } from '../arranged.ts'

export interface Columns {
  look: ReturnType<typeof useAnswer<'run_look.get'>>
  shown: readonly Column[]
  isOfAddress: boolean
  /** The last change could not be kept. It stands there all the same, until the page is loaded again. */
  hasFailed: boolean
  /** Shows them at once, and keeps them beside that. */
  change(columns: readonly Column[]): void
  /** Rejects when they were not kept. Null: the usual ones, or in the address none. */
  keep(columns: readonly Column[] | null): Promise<void>
}

export function useColumns(area: string, arranged: Arranged, onAddress: (columns: readonly Column[] | null) => void): Columns {
  const { client } = useConsole()
  const look = useAnswer('run_look.get', { params: { area } })
  const by = arranged.rows
  /** What was changed here, as long as the Runtime has not said it back. */
  const [own, setOwn] = useState<{ by: RowsBy; columns: readonly Column[] } | null>(null)
  const [hasFailed, setFailed] = useState(false)
  const last = useRef(0)
  /** One after the other, so that the last one counts. */
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const isOfAddress = arranged.columns !== null
  const keep = async (columns: readonly Column[] | null): Promise<void> => {
    if (isOfAddress) return onAddress(columns)
    const time = ++last.current
    const sent = queue.current.then(() => client('run_look.choose', { params: { area }, body: { columns: { [by]: columns && columns.map((column) => ({ ...column })) } } }))
    queue.current = sent.catch(() => undefined)
    await sent
    await look.refresh()
    if (time !== last.current) return
    setOwn(null)
    setFailed(false)
  }
  return {
    look, isOfAddress, hasFailed, keep,
    shown: !isOfAddress && own?.by === by ? own.columns : columnsShown(arranged, look.data),
    change: (columns) => {
      if (!isOfAddress) setOwn({ by, columns })
      keep(columns).catch(() => setFailed(true))
    },
  }
}
