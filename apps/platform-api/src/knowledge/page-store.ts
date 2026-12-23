/** The pages of files with scans in the database (DRD-5, `knowledge_pages`; file-pages.ts says what they are). All in the caller's transaction. */
import type { OrgTx } from '@nexgile/db'
import type { KnowledgePage, KnowledgePageState, OwnPage } from './file-pages.ts'
import { parseHiddenLines, type HiddenLines } from './hidden-lines.ts'

/** Rows of one insert. */
const INSERT_BATCH = 500

export interface VersionRef {
  fileId: string
  version: number
}

/** The version's pages in their order; empty for a file without scans. */
export async function pagesOf(tx: OrgTx, at: VersionRef): Promise<KnowledgePage[]> {
  const rows = await tx.named('knowledge.pages.get')<KnowledgePage & { hiddenLines: unknown }>`
    select page, state, text, read_text as "readText", confidence, corrected_text as "correctedText", hidden_lines as "hiddenLines" from knowledge_pages
    where file_id = ${at.fileId} and version = ${at.version} and org_id = ${tx.orgId} order by page`
  return rows.map((row) => ({ ...row, hiddenLines: parseHiddenLines(row.hiddenLines) }))
}

/**
 * Keeps what a conversion said of the version's pages, and answers them. What was read before stays, so that a file that
 * is converted again is not read again; a scan that could not be read waits once more. Of the scans, `maxPages` are read.
 * A page that a person corrected stays as it is, also when the converter does not take it for a scan any more.
 */
export async function savePages(tx: OrgTx, at: VersionRef, pages: readonly OwnPage[], maxPages: number): Promise<KnowledgePage[]> {
  await tx.named('knowledge.pages.shorten')`
    delete from knowledge_pages where file_id = ${at.fileId} and version = ${at.version} and org_id = ${tx.orgId} and page > ${pages.length} and corrected_at is null`
  if (pages.length === 0) return []
  let scans = 0
  const rows = pages.map(({ text, scanned, hidden = [] }, i): { page: number; state: KnowledgePageState; text: string; hidden: HiddenLines[] | null } => {
    if (scanned) scans += 1
    return { page: i + 1, state: !scanned ? 'text' : scans <= maxPages ? 'waiting' : 'left_out', text, hidden: hidden.length > 0 ? hidden : null }
  })
  for (let i = 0; i < rows.length; i += INSERT_BATCH) {
    await tx.named('knowledge.pages.save')`
      insert into knowledge_pages as p (org_id, file_id, version, page, state, text, hidden_lines)
      select ${tx.orgId}, ${at.fileId}, ${at.version}, r.page, r.state, r.text, r.hidden
      from jsonb_to_recordset((${{ rows: rows.slice(i, i + INSERT_BATCH) }}::jsonb) -> 'rows') as r(page int, state text, text text, hidden jsonb)
      on conflict (file_id, version, page) do update set text = excluded.text,
        state = case when p.corrected_at is not null or (p.state = 'read' and excluded.state <> 'text') then p.state else excluded.state end,
        hidden_lines = case when p.corrected_at is not null or (p.read_text <> '' and excluded.state <> 'text') then p.hidden_lines else excluded.hidden_lines end,
        read_text = case when p.corrected_at is not null or excluded.state <> 'text' then p.read_text end,
        confidence = case when p.corrected_at is not null or excluded.state <> 'text' then p.confidence end,
        read_at = case when p.corrected_at is not null or excluded.state <> 'text' then p.read_at end`
  }
  return pagesOf(tx, at)
}

/** Keeps what was read of a page that waited (null: it could not be read) and its hidden lines, unless the file would have more than `maxChars` of text with it. */
export async function savePageRead(tx: OrgTx, at: VersionRef, page: number, read: { text: string; confidence: number; hidden?: readonly HiddenLines[] } | null, maxChars: number): Promise<void> {
  const [now] = await tx.named('knowledge.pages.length')<{ chars: number }>`
    select coalesce(sum(char_length(coalesce(corrected_text, read_text, text))), 0)::float8 as chars from knowledge_pages where file_id = ${at.fileId} and version = ${at.version} and org_id = ${tx.orgId}`
  const fits = read !== null && Number(now?.chars ?? 0) + read.text.length <= maxChars
  await tx.named('knowledge.pages.read')`
    update knowledge_pages set state = ${fits ? 'read' : read ? 'left_out' : 'failed'}, read_text = ${fits ? read.text : null}, confidence = ${fits ? read.confidence : null}, read_at = now(),
      hidden_lines = case when ${fits && read.text !== ''} then nullif((${{ hidden: read?.hidden ?? [] }}::jsonb) -> 'hidden', '[]'::jsonb) else hidden_lines end
    where file_id = ${at.fileId} and version = ${at.version} and org_id = ${tx.orgId} and page = ${page} and state = 'waiting'`
}

/** The file cannot be opened: no page that waits will be read. */
export async function failWaiting(tx: OrgTx, at: VersionRef): Promise<void> {
  await tx.named('knowledge.pages.fail')`
    update knowledge_pages set state = 'failed' where file_id = ${at.fileId} and version = ${at.version} and org_id = ${tx.orgId} and state = 'waiting'`
}

/** The file is refused, or its pages no longer apply: their text goes. */
export async function forgetPages(tx: OrgTx, at: VersionRef): Promise<void> {
  await tx.named('knowledge.pages.delete')`delete from knowledge_pages where file_id = ${at.fileId} and version = ${at.version} and org_id = ${tx.orgId}`
}

/** Whether a person corrected a page of the version. */
export async function hasCorrections(tx: OrgTx, at: VersionRef): Promise<boolean> {
  const rows = await tx.named('knowledge.pages.corrected')`
    select 1 from knowledge_pages where file_id = ${at.fileId} and version = ${at.version} and org_id = ${tx.orgId} and corrected_at is not null limit 1`
  return rows.length > 0
}

/** The pages that were corrected in the version before this one and are not in it: a new version is read anew. */
export async function droppedCorrections(tx: OrgTx, at: VersionRef): Promise<number[]> {
  if (at.version === 1) return []
  const rows = await tx.named('knowledge.pages.dropped')<{ page: number }>`
    select p.page from knowledge_pages p
    where p.file_id = ${at.fileId} and p.org_id = ${tx.orgId} and p.corrected_at is not null
      and p.version = (select max(version) from knowledge_versions where file_id = ${at.fileId} and org_id = ${tx.orgId} and version < ${at.version})
      and not exists (select 1 from knowledge_pages n where n.file_id = p.file_id and n.version = ${at.version} and n.page = p.page and n.corrected_at is not null)
    order by p.page`
  return rows.map((r) => r.page)
}
