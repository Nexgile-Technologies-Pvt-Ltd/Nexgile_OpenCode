/** The pages of a company that may be used for decisions (KDL-5): one version each, as its owner has approved it. */
import { all, one, partOf, sqlOf, type AreaTx } from './internal.ts'
import { byLetters } from './order.ts'

/** A document, by the connection through which it is read and by its number there. */
export interface PageName {
  connection: string
  page: string
}

export interface ApprovedPageRow extends PageName {
  version: string
  title: string
  address: string
  /** A role. */
  owner: string
  from: string
  /** The last day, in the time zone of the area. */
  until: string
  /** `{ country: ['DE'] }`: for these cases only. */
  holdsFor: Record<string, string[]>
  note: string | null
  approvedBy: string
  approvedAt: Date
  /** Somebody has seen another version since. */
  newerVersion: string | null
  newerAt: Date | null
  /** What its owner was told since it was approved, last: another version, its last day is near, or it is over. */
  told: PageNeed | null
  /** Of the emails that say so. */
  messageId: string | null
}

/** What a page needs its owner for: to look at another version, and to say whether it still holds before its last day and after it. */
export type PageNeed = 'newer' | 'ends' | 'over'
/** A page as its owner approves it. Nobody has seen another version of it, and nobody was told anything. */
export type NewApprovedPage = Omit<ApprovedPageRow, 'newerVersion' | 'newerAt' | 'told' | 'messageId'>

interface RawPage extends Omit<ApprovedPageRow, 'holdsFor'> {
  holdsFor: string
}
const toPage = (row: RawPage): ApprovedPageRow => ({ ...row, holdsFor: JSON.parse(row.holdsFor) as Record<string, string[]> })

/** Takes the place of what was approved for this page before. */
export async function putApprovedPage(tx: AreaTx, page: NewApprovedPage): Promise<void> {
  await sqlOf(tx)`
    insert into approved_pages (area_id, connection, page, version, title, address, owner, valid_from, valid_until, holds_for, note, approved_by, approved_at)
    values (${tx.area}, ${page.connection}, ${page.page}, ${page.version}, ${page.title}, ${page.address}, ${page.owner}, ${page.from}::date, ${page.until}::date, ${JSON.stringify(page.holdsFor)}::text::jsonb, ${page.note}, ${page.approvedBy}, ${page.approvedAt})
    on conflict (area_id, connection, page) do update set version = excluded.version, title = excluded.title, address = excluded.address, owner = excluded.owner, valid_from = excluded.valid_from, valid_until = excluded.valid_until,
      holds_for = excluded.holds_for, note = excluded.note, approved_by = excluded.approved_by, approved_at = excluded.approved_at, newer_version = null, newer_at = null, told = null, message_id = null`
}

/** Sorted by title. `holds`: they stay as they are until the transaction ends. */
export async function listApprovedPages(tx: AreaTx, { connection = null, page = null, messageId = null, holds = false }: { connection?: string | null; page?: string | null; messageId?: string | null; holds?: boolean } = {}): Promise<ApprovedPageRow[]> {
  const rows = all(
    await sqlOf(tx)<RawPage>`
      select connection, page, version, title, address, owner, to_char(valid_from, 'YYYY-MM-DD') as "from", to_char(valid_until, 'YYYY-MM-DD') as until, holds_for::text as "holdsFor", note,
        approved_by as "approvedBy", approved_at as "approvedAt", newer_version as "newerVersion", newer_at as "newerAt", told, message_id as "messageId"
      from approved_pages
      where area_id = ${tx.area} and (${connection}::text is null or connection = ${connection}) and (${page}::text is null or page = ${page})
        and (${messageId}::text is null or message_id = ${messageId})
      order by ${byLetters(tx, partOf(tx)`title`)}, connection, page ${holds ? partOf(tx)`for update` : partOf(tx)``}`,
  )
  return rows.map(toPage)
}

/** False: it is not approved. */
export async function deleteApprovedPage(tx: AreaTx, { connection, page }: PageName): Promise<boolean> {
  return one(await sqlOf(tx)`delete from approved_pages where area_id = ${tx.area} and connection = ${connection} and page = ${page} returning page`) !== null
}

/**
 * Notes the versions in which documents were seen. Gives those approved pages of which somebody sees another version than the approved one
 * for the first time: from this moment on they are not used.
 */
export async function noteSeenVersions(tx: AreaTx, connection: string, seen: ReadonlyArray<{ page: string; version: string }>, at: Date): Promise<PageName[]> {
  const part = partOf(tx)
  const others = part`jsonb_to_recordset(${JSON.stringify(seen)}::text::jsonb) as s (page text, version text)
    where p.area_id = ${tx.area} and p.connection = ${connection} and p.page = s.page and p.version <> s.version and p.newer_version is null`
  if (seen.length === 0 || (await sqlOf(tx)`select 1 from approved_pages p, ${others} limit 1`).length === 0) return []
  // whoever changes more than one page holds all of them first, in one order: else two would wait for each other
  await listApprovedPages(tx, { holds: true })
  return all(await sqlOf(tx)<PageName>`update approved_pages p set newer_version = s.version, newer_at = ${at} from ${others} returning p.connection, p.page`)
}

/** The emails with this number say what these pages need their owner for. */
export async function setPagesMessage(tx: AreaTx, pages: ReadonlyArray<PageName & { need: PageNeed }>, messageId: string): Promise<void> {
  const named = pages.map(({ connection, page, need }) => ({ connection, page, need }))
  await sqlOf(tx)`
    update approved_pages p set message_id = ${messageId}, told = s.need
    from jsonb_to_recordset(${JSON.stringify(named)}::text::jsonb) as s (connection text, page text, need text)
    where p.area_id = ${tx.area} and p.connection = s.connection and p.page = s.page`
}
