/** The pages of a company that may be used for decisions (KDL-5): one version each, as its owner has approved it. */
import { all, one, sqlOf, type AreaTx } from './internal.ts'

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
  /** Of the emails that say so. */
  messageId: string | null
}

interface RawPage extends Omit<ApprovedPageRow, 'holdsFor'> {
  holdsFor: string
}
const toPage = (row: RawPage): ApprovedPageRow => ({ ...row, holdsFor: JSON.parse(row.holdsFor) as Record<string, string[]> })

/** Takes the place of what was approved for this page before. */
export async function putApprovedPage(tx: AreaTx, page: Omit<ApprovedPageRow, 'newerVersion' | 'newerAt' | 'messageId'>): Promise<void> {
  await sqlOf(tx)`
    insert into approved_pages (area_id, connection, page, version, title, address, owner, valid_from, valid_until, holds_for, note, approved_by, approved_at)
    values (${tx.area}, ${page.connection}, ${page.page}, ${page.version}, ${page.title}, ${page.address}, ${page.owner}, ${page.from}::date, ${page.until}::date, ${JSON.stringify(page.holdsFor)}::text::jsonb, ${page.note}, ${page.approvedBy}, ${page.approvedAt})
    on conflict (area_id, connection, page) do update set version = excluded.version, title = excluded.title, address = excluded.address, owner = excluded.owner, valid_from = excluded.valid_from, valid_until = excluded.valid_until,
      holds_for = excluded.holds_for, note = excluded.note, approved_by = excluded.approved_by, approved_at = excluded.approved_at, newer_version = null, newer_at = null, message_id = null`
}

/** Sorted by title. `isNewer`: only those of which somebody has seen another version. */
export async function listApprovedPages(tx: AreaTx, { connection = null, page = null, messageId = null, isNewer = false }: { connection?: string | null; page?: string | null; messageId?: string | null; isNewer?: boolean } = {}): Promise<ApprovedPageRow[]> {
  const rows = all(
    await sqlOf(tx)<RawPage>`
      select connection, page, version, title, address, owner, to_char(valid_from, 'YYYY-MM-DD') as "from", to_char(valid_until, 'YYYY-MM-DD') as until, holds_for::text as "holdsFor", note,
        approved_by as "approvedBy", approved_at as "approvedAt", newer_version as "newerVersion", newer_at as "newerAt", message_id as "messageId"
      from approved_pages
      where area_id = ${tx.area} and (${connection}::text is null or connection = ${connection}) and (${page}::text is null or page = ${page})
        and (${messageId}::text is null or message_id = ${messageId}) and (not ${isNewer} or newer_version is not null)
      order by lower(title), connection, page`,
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
  if (seen.length === 0) return []
  return all(
    await sqlOf(tx)<PageName>`
      update approved_pages p set newer_version = s.version, newer_at = ${at}
      from jsonb_to_recordset(${JSON.stringify(seen)}::text::jsonb) as s (page text, version text)
      where p.area_id = ${tx.area} and p.connection = ${connection} and p.page = s.page and p.version <> s.version and p.newer_version is null
      returning p.connection, p.page`,
  )
}

/** The emails with this number say that these pages have another version. */
export async function setPagesMessage(tx: AreaTx, pages: readonly PageName[], messageId: string): Promise<void> {
  await sqlOf(tx)`
    update approved_pages p set message_id = ${messageId}
    from jsonb_to_recordset(${JSON.stringify(pages)}::text::jsonb) as s (connection text, page text)
    where p.area_id = ${tx.area} and p.connection = s.connection and p.page = s.page`
}
