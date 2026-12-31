/** Everything that was found on pages that are pictures, one row for each page (BLD-4). `../recognition/pieces` writes and opens the pieces; here they are bytes. */
import type { Decimal } from '../contracts/index.ts'
import { all, one, partOf, sqlOf, type AreaTx } from './internal.ts'

/** `waiting`: who reads it was away, and it is asked again at `dueAt`. */
export type PiecesState = 'reading' | 'waiting' | 'read' | 'failed'
/**
 * `no_money`: the limit of the day or of the file is reached. `too_many`: one file has more such pages than the area reads. `stopped`: somebody has stopped
 * the area, and the page is read once it goes on.
 */
export type WhyNoPieces = 'too_much' | 'broken' | 'not_allowed' | 'no_money' | 'too_many' | 'away' | 'stopped'

export interface PagePiecesRow {
  fileId: string
  page: number
  /** Null: of a file of a knowledge base. */
  runId: string | null
  state: PiecesState
  busyUntil: Date | null
  dueAt: Date | null
  tries: number
  why: WhyNoPieces | null
  /** `here`, or the role of the model in the settings of the area. */
  reader: string
  model: string | null
  pieces: number
  unsurePieces: number
  /** Of the pieces and of the words of the first reading together, as an agent gets them. */
  words: number
  unsure: number
  certainty: number
  /** Of all its readings together. */
  costUsd: Decimal
  /** While the page is read again, those of before. */
  content: Uint8Array | null
  version: number
  readAt: Date | null
  /** A person has asked for everything on this page, whatever its file, its field, its base or the area says. */
  isWanted: boolean
  /** When somebody did so last. */
  askedAt: Date | null
}
/** What there is of a page, in numbers. */
export type PiecesCounted = Pick<PagePiecesRow, 'pieces' | 'unsurePieces' | 'words' | 'unsure' | 'certainty'>

const numbersOf = (tx: AreaTx) => partOf(tx)`
  file_id as "fileId", page, run_id as "runId", state, busy_until as "busyUntil", due_at as "dueAt", tries, why, reader, model, pieces, unsure_pieces as "unsurePieces", words, unsure, certainty::float8 as certainty, trim_scale(cost_usd)::text as "costUsd", version, read_at as "readAt", wanted as "isWanted", asked_at as "askedAt"`
const columnsOf = (tx: AreaTx) => partOf(tx)`${numbersOf(tx)}, content`
const fromRow = (row: PagePiecesRow): PagePiecesRow => ({ ...row, content: row.content && new Uint8Array(row.content) })

/** In the order of the pages. */
export async function listPagePieces(tx: AreaTx, fileId: string): Promise<PagePiecesRow[]> {
  return all(await sqlOf(tx)<PagePiecesRow>`select ${columnsOf(tx)} from page_pieces where area_id = ${tx.area} and file_id = ${fileId} order by page`).map(fromRow)
}

/** Of every file that belongs to this run. */
export async function listPagePiecesOfRun(tx: AreaTx, runId: string): Promise<PagePiecesRow[]> {
  return all(await sqlOf(tx)<PagePiecesRow>`select ${columnsOf(tx)} from page_pieces where area_id = ${tx.area} and run_id = ${runId} and content is not null order by file_id, page`).map(fromRow)
}

/**
 * How much stands on the pages of these files of which more than the words was found, for a list. Where somebody has said that the words of a file are
 * enough, only the pages for which a person has asked count.
 */
export async function countPagePieces(tx: AreaTx, fileIds: readonly string[]): Promise<Map<string, Array<Pick<PagePiecesRow, 'page' | 'words' | 'unsure' | 'certainty'>>>> {
  if (fileIds.length === 0) return new Map()
  const rows = await sqlOf(tx)<Pick<PagePiecesRow, 'fileId' | 'page' | 'words' | 'unsure' | 'certainty'>>`
    select p.file_id as "fileId", p.page, p.words, p.unsure, p.certainty::float8 as certainty from page_pieces p
    left join files f on f.area_id = p.area_id and f.id = p.file_id
    left join question_files q on q.area_id = p.area_id and q.id = p.file_id
    where p.area_id = ${tx.area} and p.file_id in (select jsonb_array_elements_text(${JSON.stringify(fileIds)}::text::jsonb)) and p.content is not null
      and (p.wanted or coalesce(f.reading, q.reading) is distinct from 'text')
    order by p.file_id, p.page`
  return Map.groupBy(rows, ({ fileId }) => fileId)
}

export async function getPagePieces(tx: AreaTx, fileId: string, page: number): Promise<PagePiecesRow | null> {
  const row = one(await sqlOf(tx)<PagePiecesRow>`select ${columnsOf(tx)} from page_pieces where area_id = ${tx.area} and file_id = ${fileId} and page = ${page}`)
  return row && fromRow(row)
}

/**
 * Takes the reading of a page until `busyUntil`. How often somebody has begun with it now, or null: somebody else reads it, it is read, or its time has
 * not come. What was set aside for a reading of which nobody has heard the end counts as spent.
 */
export async function takePieces(
  tx: AreaTx, { fileId, page, runId, reader, model, now, busyUntil }: { fileId: string; page: number; runId: string | null; reader: string; model: string | null; now: Date; busyUntil: Date },
): Promise<number | null> {
  const row = one(await sqlOf(tx)<{ tries: number }>`
    insert into page_pieces (area_id, file_id, page, run_id, state, busy_until, reader, model) values (${tx.area}, ${fileId}, ${page}, ${runId}, 'reading', ${busyUntil}, ${reader}, ${model})
    on conflict (area_id, file_id, page) do update set
      state = 'reading', busy_until = excluded.busy_until, due_at = null, why = null, reader = excluded.reader, model = excluded.model,
      cost_usd = page_pieces.cost_usd + page_pieces.held_usd, held_usd = 0, tries = page_pieces.tries + case when page_pieces.state = 'waiting' and page_pieces.why is null then 0 else 1 end
    where (page_pieces.state = 'reading' and page_pieces.busy_until <= ${now}) or (page_pieces.state = 'waiting' and page_pieces.due_at <= ${now})
    returning tries`)
  return row?.tries ?? null
}

/** How many pages of a file are read so, or were tried. Those that are over the limit of the area are not among them. */
export async function countPiecesOfFile(tx: AreaTx, fileId: string): Promise<number> {
  return one(await sqlOf(tx)<{ count: number }>`select count(*)::int as count from page_pieces where area_id = ${tx.area} and file_id = ${fileId} and why is distinct from 'too_many'`)!.count
}

/** Another number: something was found on the pages of this file since, or put right. */
export async function countPiecesSeen(tx: AreaTx, fileId: string): Promise<number> {
  return one(await sqlOf(tx)<{ seen: number }>`
    select ((select coalesce(sum(version), 0) from page_pieces where area_id = ${tx.area} and file_id = ${fileId} and content is not null)
      + (select coalesce(sum(version - 1), 0) from read_pages where area_id = ${tx.area} and file_id = ${fileId} and content is not null))::int as seen`)!.seen
}

/** `was`: the end of the time that we have now. False: the reading is not ours any more. */
export async function keepPieces(tx: AreaTx, { fileId, page, was, busyUntil }: { fileId: string; page: number; was: Date; busyUntil: Date }): Promise<boolean> {
  return (await sqlOf(tx)`update page_pieces set busy_until = ${busyUntil} where area_id = ${tx.area} and file_id = ${fileId} and page = ${page} and state = 'reading' and busy_until = ${was} returning page`).length > 0
}

/**
 * The reading was ended before anybody has answered, because its run or the program ends. What was set aside counts as spent, for the page may have been
 * sent. One that a person has asked for, or that has waited before, is read as soon as somebody can (`listDuePieces`). Otherwise whoever needs the file
 * next does it.
 */
export async function letGoOfPieces(tx: AreaTx, { fileId, page, was, at }: { fileId: string; page: number; was: Date; at: Date }): Promise<void> {
  const sql = sqlOf(tx)
  await sql`delete from page_pieces where area_id = ${tx.area} and file_id = ${fileId} and page = ${page} and state = 'reading' and busy_until = ${was} and not wanted and content is null and tries = 1 and cost_usd = 0 and held_usd = 0`
  await sql`
    update page_pieces set state = 'waiting', busy_until = null, due_at = ${at}, why = case when wanted or tries > 1 then 'away' end, cost_usd = cost_usd + held_usd, held_usd = 0, tries = greatest(1, tries - 1)
    where area_id = ${tx.area} and file_id = ${fileId} and page = ${page} and state = 'reading' and busy_until = ${was}`
}

/** `counts`: false when the page was not even asked for, such as when the money of the day is spent. */
export type PiecesFound = { costUsd: Decimal } & (
  | ({ state: 'read'; at: Date; content: Uint8Array } & PiecesCounted)
  | { state: 'waiting'; dueAt: Date; why: WhyNoPieces; counts: boolean }
  | { state: 'failed'; why: WhyNoPieces }
)

/**
 * The end of a reading. False: another program has taken it over meanwhile, and this one says nothing any more: what was set aside for it counts as spent
 * already. The pieces of before stay where the page could not be read again.
 */
export async function putPieces(tx: AreaTx, { fileId, page, was }: { fileId: string; page: number; was: Date }, found: PiecesFound): Promise<boolean> {
  const read = found.state === 'read' ? found : null
  const uncounted = found.state === 'waiting' && !found.counts ? 1 : 0
  return (await sqlOf(tx)`
    update page_pieces set
      state = ${found.state}, busy_until = null, due_at = ${found.state === 'waiting' ? found.dueAt : null}, why = ${found.state === 'read' ? null : found.why}, cost_usd = cost_usd + ${found.costUsd}::numeric, held_usd = 0,
      tries = greatest(1, tries - ${uncounted}::int), pieces = coalesce(${read?.pieces ?? null}::int, pieces), unsure_pieces = coalesce(${read?.unsurePieces ?? null}::int, unsure_pieces),
      words = coalesce(${read?.words ?? null}::int, words), unsure = coalesce(${read?.unsure ?? null}::int, unsure), certainty = coalesce(${read?.certainty ?? null}::numeric, certainty),
      content = coalesce(${read?.content ?? null}, content), read_at = coalesce(${read?.at ?? null}, read_at), version = version + ${read ? 1 : 0}::int
    where area_id = ${tx.area} and file_id = ${fileId} and page = ${page} and state = 'reading' and busy_until = ${was} returning page`).length > 0
}

/** The same page with a piece that a person has put right. False: something about it has changed meanwhile. */
export async function correctPieces(tx: AreaTx, { fileId, page, version }: { fileId: string; page: number; version: number }, { pieces, unsurePieces, words, unsure, certainty, content }: PiecesCounted & { content: Uint8Array }): Promise<boolean> {
  return (await sqlOf(tx)`
    update page_pieces set pieces = ${pieces}, unsure_pieces = ${unsurePieces}, words = ${words}, unsure = ${unsure}, certainty = ${certainty}, content = ${content}, version = version + 1
    where area_id = ${tx.area} and file_id = ${fileId} and page = ${page} and content is not null and version = ${version} returning page`).length > 0
}

/** Pages whose time has come: a person has asked for them, who reads them was away, the money of the day was spent, or the program that read them ended. The oldest first. `fileId`: only those of this file. */
export async function listDuePieces(tx: AreaTx, now: Date, most: number, fileId: string | null = null): Promise<Array<Pick<PagePiecesRow, 'fileId' | 'page' | 'runId'>>> {
  return all(await sqlOf(tx)<Pick<PagePiecesRow, 'fileId' | 'page' | 'runId'>>`
    select file_id as "fileId", page, run_id as "runId" from page_pieces where area_id = ${tx.area} and (${fileId}::text is null or file_id = ${fileId}) and ((state = 'waiting' and due_at <= ${now} and (why is not null or wanted)) or (state = 'reading' and busy_until <= ${now})) order by coalesce(due_at, busy_until), file_id, page limit ${most}`)
}

/** The time of these pages has come, and nobody reads them now: their level was changed, or nobody is there any more who could. They are looked at again later. */
export async function postponePieces(tx: AreaTx, { fileId, pages, now, until }: { fileId: string; pages: readonly number[]; now: Date; until: Date }): Promise<void> {
  await sqlOf(tx)`
    update page_pieces set state = 'waiting', busy_until = null, due_at = ${until}, why = coalesce(why, 'away'), cost_usd = cost_usd + held_usd, held_usd = 0
    where area_id = ${tx.area} and file_id = ${fileId} and page in (select jsonb_array_elements_text(${JSON.stringify(pages)}::text::jsonb)::int) and ((state = 'waiting' and due_at <= ${now}) or (state = 'reading' and busy_until <= ${now}))`
}

/**
 * A person has asked for everything on these pages: they are read next, whether or not somebody has read them before. What was found there stays until
 * then, and one that somebody reads now is left to them. So many.
 */
export async function askForPieces(tx: AreaTx, { fileId, runId, pages, now }: { fileId: string; runId: string | null; pages: readonly number[]; now: Date }): Promise<number> {
  return (await sqlOf(tx)`
    insert into page_pieces (area_id, file_id, page, run_id, state, due_at, wanted, asked_at)
    select ${tx.area}, ${fileId}, page::int, ${runId}, 'waiting', ${now}::timestamptz, true, ${now}::timestamptz from jsonb_array_elements_text(${JSON.stringify(pages)}::text::jsonb) as p (page) order by page::int
    on conflict (area_id, file_id, page) do update set state = 'waiting', due_at = excluded.due_at, why = null, tries = 1, wanted = true, asked_at = excluded.asked_at where page_pieces.state <> 'reading'
    returning page`).length
}

/** The file has more pages than the area reads with everything on them, and these are over it. */
export async function passOverPieces(tx: AreaTx, { fileId, runId, pages }: { fileId: string; runId: string | null; pages: readonly number[] }): Promise<void> {
  await sqlOf(tx)`
    insert into page_pieces (area_id, file_id, page, run_id, state, why)
    select ${tx.area}, ${fileId}, page::int, ${runId}, 'failed', 'too_many' from jsonb_array_elements_text(${JSON.stringify(pages)}::text::jsonb) as p (page) order by page::int
    on conflict do nothing`
}

/** Nobody wants more than the words of this file any more. What was found stays, and nobody sees it until somebody wants it again. */
export async function letPiecesBe(tx: AreaTx, fileId: string): Promise<void> {
  const sql = sqlOf(tx)
  await sql`delete from page_pieces where area_id = ${tx.area} and file_id = ${fileId} and state = 'waiting' and content is null and cost_usd = 0`
  await sql`
    update page_pieces set wanted = false, state = case when state <> 'waiting' then state when content is null then 'failed' else 'read' end, why = case when state <> 'waiting' then why when content is null then 'away' end,
      due_at = null
    where area_id = ${tx.area} and file_id = ${fileId} and (wanted or state = 'waiting')`
}

/** Everything that was found on the files of these runs. */
export async function forgetPagePieces(tx: AreaTx, runIds: readonly string[]): Promise<void> {
  await sqlOf(tx)`delete from page_pieces where area_id = ${tx.area} and run_id in (select jsonb_array_elements_text(${JSON.stringify(runIds)}::text::jsonb))`
}
/** Of these files, whoever they belong to. */
export async function forgetPiecesOfFiles(tx: AreaTx, fileIds: readonly string[]): Promise<void> {
  await sqlOf(tx)`delete from page_pieces where area_id = ${tx.area} and file_id in (select jsonb_array_elements_text(${JSON.stringify(fileIds)}::text::jsonb))`
}

// --- Money ------------------------------------------------------------------------------------------------------------------

/**
 * Sets aside what a page can cost at the most, before it is sent. `day`: in the time zone of the area. `usd`: the day would cost more with it than it may,
 * or the file would. Then nothing is set aside. Pages of one area wait here for each other, so that two of them never take the same last cent.
 */
export async function holdPageMoney(tx: AreaTx, { fileId, page, was, day, usd, mostADay, mostAFile }: { fileId: string; page: number; was: Date; day: string; usd: Decimal; mostADay: Decimal; mostAFile: Decimal }): Promise<'held' | 'day' | 'file' | 'gone'> {
  const sql = sqlOf(tx)
  await sql`insert into page_reading_costs (area_id, day) values (${tx.area}, ${day}::text::date) on conflict do nothing`
  const today = one(await sql<{ hasRoom: boolean }>`select usd + ${usd}::numeric <= ${mostADay}::numeric as "hasRoom" from page_reading_costs where area_id = ${tx.area} and day = ${day}::text::date for update`)!
  const file = one(await sql<{ hasRoom: boolean }>`select coalesce(sum(cost_usd + held_usd), 0) + ${usd}::numeric <= ${mostAFile}::numeric as "hasRoom" from page_pieces where area_id = ${tx.area} and file_id = ${fileId}`)!
  if (!file.hasRoom) return 'file'
  if (!today.hasRoom) return 'day'
  const isOurs = (await sql`update page_pieces set held_usd = ${usd}::numeric where area_id = ${tx.area} and file_id = ${fileId} and page = ${page} and state = 'reading' and busy_until = ${was} returning page`).length > 0
  if (!isOurs) return 'gone'
  await sql`update page_reading_costs set usd = usd + ${usd}::numeric, pages = pages + 1 where area_id = ${tx.area} and day = ${day}::text::date`
  return 'held'
}
/** What it did cost takes the place of what was set aside. */
export async function settlePageMoney(tx: AreaTx, day: string, held: Decimal, spent: Decimal): Promise<void> {
  await sqlOf(tx)`update page_reading_costs set usd = greatest(0, usd - ${held}::numeric + ${spent}::numeric) where area_id = ${tx.area} and day = ${day}::text::date`
}
export async function pageMoneyOf(tx: AreaTx, day: string): Promise<{ usd: Decimal; pages: number }> {
  return one(await sqlOf(tx)<{ usd: Decimal; pages: number }>`select trim_scale(usd)::text as usd, pages from page_reading_costs where area_id = ${tx.area} and day = ${day}::text::date`) ?? { usd: '0', pages: 0 }
}
