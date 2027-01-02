/** What a program has read from scans and photos, one row for each page (FIL-2). `../recognition` writes and opens the words; here they are bytes. */
import { all, one, partOf, sqlOf, type AreaTx } from './internal.ts'

export type PageState = 'reading' | 'read' | 'blank' | 'failed'
/** `too_much`: it was ended for its time or its memory. `broken`: it could not open the page. */
export type WhyNotRead = 'too_much' | 'broken'

export interface ReadPageRow {
  fileId: string
  page: number
  /** Null: of a file of a knowledge base. */
  runId: string | null
  state: PageState
  busyUntil: Date | null
  why: WhyNotRead | null
  words: number
  unsure: number
  certainty: number
  content: Uint8Array | null
  version: number
  readAt: Date | null
}

const columnsOf = (tx: AreaTx) => partOf(tx)`file_id as "fileId", page, run_id as "runId", state, busy_until as "busyUntil", why, words, unsure, certainty::float8 as certainty, content, version, read_at as "readAt"`
const fromRow = (row: ReadPageRow): ReadPageRow => ({ ...row, content: row.content && new Uint8Array(row.content) })

/** In the order of the pages. */
export async function listReadPages(tx: AreaTx, fileId: string): Promise<ReadPageRow[]> {
  return all(await sqlOf(tx)<ReadPageRow>`select ${columnsOf(tx)} from read_pages where area_id = ${tx.area} and file_id = ${fileId} order by page`).map(fromRow)
}

/** Of every file that belongs to this run. */
export async function listReadPagesOfRun(tx: AreaTx, runId: string): Promise<ReadPageRow[]> {
  return all(await sqlOf(tx)<ReadPageRow>`select ${columnsOf(tx)} from read_pages where area_id = ${tx.area} and run_id = ${runId} and state = 'read' order by file_id, page`).map(fromRow)
}

export async function getReadPage(tx: AreaTx, fileId: string, page: number): Promise<ReadPageRow | null> {
  const row = one(await sqlOf(tx)<ReadPageRow>`select ${columnsOf(tx)} from read_pages where area_id = ${tx.area} and file_id = ${fileId} and page = ${page}`)
  return row && fromRow(row)
}

/** Without the words: how much was read of each of these files. */
export async function countReadPages(tx: AreaTx, fileIds: readonly string[]): Promise<Map<string, Array<Omit<ReadPageRow, 'content'>>>> {
  if (fileIds.length === 0) return new Map()
  const rows = await sqlOf(tx)<Omit<ReadPageRow, 'content'>>`
    select file_id as "fileId", page, run_id as "runId", state, busy_until as "busyUntil", why, words, unsure, certainty::float8 as certainty, version, read_at as "readAt"
    from read_pages where area_id = ${tx.area} and file_id in (select jsonb_array_elements_text(${JSON.stringify(fileIds)}::text::jsonb)) order by file_id, page`
  return Map.groupBy(rows, ({ fileId }) => fileId)
}

/** Takes the reading of a page until `busyUntil`. How often somebody has begun with it now, or null: somebody else reads it, or it is read. */
export async function takePage(tx: AreaTx, { fileId, page, runId, now, busyUntil }: { fileId: string; page: number; runId: string | null; now: Date; busyUntil: Date }): Promise<number | null> {
  const row = one(await sqlOf(tx)<{ tries: number }>`
    insert into read_pages (area_id, file_id, page, run_id, state, busy_until) values (${tx.area}, ${fileId}, ${page}, ${runId}, 'reading', ${busyUntil})
    on conflict (area_id, file_id, page) do update set busy_until = excluded.busy_until, tries = read_pages.tries + 1 where read_pages.state = 'reading' and read_pages.busy_until <= ${now} returning tries`)
  return row?.tries ?? null
}

/** `was`: the end of the time that we have now. Null: the reading is not ours any more. */
export async function keepPage(tx: AreaTx, { fileId, page, was, busyUntil }: { fileId: string; page: number; was: Date; busyUntil: Date }): Promise<boolean> {
  return (await sqlOf(tx)`update read_pages set busy_until = ${busyUntil} where area_id = ${tx.area} and file_id = ${fileId} and page = ${page} and state = 'reading' and busy_until = ${was} returning page`).length > 0
}

/** Nobody could read it now. Whoever needs it the next time tries it again. */
export async function letGoOfPage(tx: AreaTx, { fileId, page, was }: { fileId: string; page: number; was: Date }): Promise<void> {
  await sqlOf(tx)`delete from read_pages where area_id = ${tx.area} and file_id = ${fileId} and page = ${page} and state = 'reading' and busy_until = ${was}`
}

export type PageFound = { at: Date } & ({ state: 'read'; words: number; unsure: number; certainty: number; content: Uint8Array } | { state: 'blank' } | { state: 'failed'; why: WhyNotRead })

/** The end of a reading. When another program has taken it over meanwhile, the first one that is done counts: both have read the same page. */
export async function putPage(tx: AreaTx, { fileId, page }: { fileId: string; page: number }, found: PageFound): Promise<void> {
  const { words, unsure, certainty, content } = found.state === 'read' ? found : { words: 0, unsure: 0, certainty: 0, content: null }
  await sqlOf(tx)`
    update read_pages set state = ${found.state}, busy_until = null, why = ${found.state === 'failed' ? found.why : null}, words = ${words}, unsure = ${unsure}, certainty = ${certainty}, content = ${content}, read_at = ${found.at}
    where area_id = ${tx.area} and file_id = ${fileId} and page = ${page} and state = 'reading'`
}

/** The same page with a corrected word. False: somebody else has corrected one meanwhile. */
export async function correctPage(tx: AreaTx, { fileId, page, version }: { fileId: string; page: number; version: number }, { words, unsure, certainty, content }: { words: number; unsure: number; certainty: number; content: Uint8Array }): Promise<boolean> {
  return (await sqlOf(tx)`
    update read_pages set words = ${words}, unsure = ${unsure}, certainty = ${certainty}, content = ${content}, version = version + 1 where area_id = ${tx.area} and file_id = ${fileId} and page = ${page} and state = 'read' and version = ${version} returning page`).length > 0
}

/** All that was read of the pages of a file, for one whose pages have other numbers now. Who reads one at this moment finds that it is gone. */
export async function forgetPagesOf(tx: AreaTx, fileId: string): Promise<void> {
  await sqlOf(tx)`delete from read_pages where area_id = ${tx.area} and file_id = ${fileId}`
  await sqlOf(tx)`delete from page_pieces where area_id = ${tx.area} and file_id = ${fileId}`
}
