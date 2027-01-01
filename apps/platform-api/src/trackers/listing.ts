/**
 * The list of a project's issues in GitHub, GitLab and Linear. They give it in the order in which the issues were made, behind a
 * cursor of their own, and none can be asked for "what comes behind this number". An issue that was moved in keeps the day
 * on which it was made and gets a new number, so the numbers are not in the order of the list either.
 *
 * So the place in the list is **how many issues came before it** (`TicketCursor.after`), and the tracker's cursor is its token.
 * A run that goes on without the token, after it was stopped, counts its way there with pages that hold only numbers. An issue
 * that was deleted meanwhile moves the others by one; the comparison of all numbers at the end of a run finds what was missed.
 */
import type { ReadTicket, TicketCursor } from './client.ts'
import { TrackerError } from './errors.ts'

export interface ListPage<T> {
  items: T[]
  /** How many issues the page went past: more than `items` when one of them could not be read. */
  passed: number
  /** Null: it was the last page. */
  cursor: string | null
}
/** One page of the list, behind a cursor of the tracker. */
export type ListPages<T> = (cursor: string | null, size: number) => Promise<ListPage<T>>

const NUMBERS_PER_PAGE = 100
/** No tracker we read has so many pages; an answer that never ends would. */
const PAGES_MAX = 5_000

export async function ticketsBehind(from: TicketCursor | null, size: number, whole: ListPages<ReadTicket>, numbers: ListPages<string>): Promise<{ tickets: ReadTicket[]; next: TicketCursor | null }> {
  const passed = from ? Number(from.after) : 0
  const cursor = passed === 0 ? null : (from?.token ?? (await cursorAt(passed, numbers)))
  if (passed > 0 && cursor === null) return { tickets: [], next: null }
  const page = await whole(cursor, size)
  return { tickets: page.items, next: page.cursor === null || page.passed === 0 ? null : { after: String(passed + page.passed), token: page.cursor } }
}

/** The tracker's cursor behind so many issues; null: the list is not that long any more. */
async function cursorAt(passed: number, numbers: ListPages<string>): Promise<string | null> {
  let cursor: string | null = null
  for (let left = passed, pages = 0; left > 0; pages++) {
    const page: ListPage<string> = await numbers(cursor, Math.min(NUMBERS_PER_PAGE, left))
    if (page.cursor === null || page.passed === 0) return null
    if (pages > PAGES_MAX) throw new TrackerError('not_understood')
    left -= page.passed
    cursor = page.cursor
  }
  return cursor
}

/** Every id of the list, in the order of the ids. */
export async function allIds(numbers: ListPages<string>, perPage = NUMBERS_PER_PAGE): Promise<string[]> {
  const ids = new Set<string>()
  let cursor: string | null = null
  for (let pages = 0; ; pages++) {
    const page: ListPage<string> = await numbers(cursor, perPage)
    for (const id of page.items) ids.add(id)
    if (page.cursor === null || page.passed === 0) break
    if (pages > PAGES_MAX) throw new TrackerError('not_understood')
    cursor = page.cursor
  }
  return [...ids].sort((a, b) => Number(BigInt(a) - BigInt(b)))
}
