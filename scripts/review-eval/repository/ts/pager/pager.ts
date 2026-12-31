export interface Page<T> {
  items: T[]
  /** Give it back for the next page; null: that was the last one. */
  next: string | null
}

export interface Row {
  id: number
  title: string
}

/** Rows after `after`, by id, at most `limit`. */
export type Read = (after: number, limit: number) => Promise<Row[]>

export const MAX_PAGE = 100

export function parseCursor(cursor: string | null): number {
  if (cursor === null) return 0
  const n = Number(cursor)
  if (!Number.isSafeInteger(n) || n < 0) throw new Error('not a cursor')
  return n
}

export async function page(read: Read, cursor: string | null, limit: number): Promise<Page<Row>> {
  const size = Math.min(Math.max(1, limit), MAX_PAGE)
  // one more than asked for says whether there is another page
  const rows = await read(parseCursor(cursor), size + 1)
  const items = rows.slice(0, size)
  return { items, next: rows.length > size ? String(items[items.length - 1]!.id) : null }
}

/** Every row, page by page. */
export async function* all(read: Read): AsyncGenerator<Row> {
  let cursor: string | null = null
  do {
    const { items, next }: Page<Row> = await page(read, cursor, MAX_PAGE)
    yield* items
    cursor = next
  } while (cursor !== null)
}
