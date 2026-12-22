/** The pages of files with scans in the database (DRD-5, `knowledge_pages`; file-pages.ts says what they are). All in the caller's transaction. */
import type { OrgTx } from '@nexgile/db'
import type { KnowledgePage, KnowledgePageState, OwnPage } from './file-pages.ts'

/** Rows of one insert. */
const INSERT_BATCH = 500

export interface VersionRef {
  fileId: string
  version: number
}

/** The version's pages in their order; empty for a file without scans. */
export async function pagesOf(tx: OrgTx, at: VersionRef): Promise<KnowledgePage[]> {
  return tx.named('knowledge.pages.get')<KnowledgePage>`
    select page, state, text, read_text as "readText", confidence from knowledge_pages
    where file_id = ${at.fileId} and version = ${at.version} and org_id = ${tx.orgId} order by page`
}

/**
 * Keeps what a conversion said of the version's pages, and answers them. What was read before stays, so that a file that
 * is converted again is not read again; a scan that could not be read waits once more. Of the scans, `maxPages` are read.
 */
export async function savePages(tx: OrgTx, at: VersionRef, pages: readonly OwnPage[], maxPages: number): Promise<KnowledgePage[]> {
  await tx.named('knowledge.pages.shorten')`
    delete from knowledge_pages where file_id = ${at.fileId} and version = ${at.version} and org_id = ${tx.orgId} and page > ${pages.length}`
  let scans = 0
  const rows = pages.map(({ text, scanned }, i): { page: number; state: KnowledgePageState; text: string } => {
    if (scanned) scans += 1
    return { page: i + 1, state: !scanned ? 'text' : scans <= maxPages ? 'waiting' : 'left_out', text }
  })
  for (let i = 0; i < rows.length; i += INSERT_BATCH) {
    await tx.named('knowledge.pages.save')`
      insert into knowledge_pages as p (org_id, file_id, version, page, state, text)
      select ${tx.orgId}, ${at.fileId}, ${at.version}, r.page, r.state, r.text
      from jsonb_to_recordset((${{ rows: rows.slice(i, i + INSERT_BATCH) }}::jsonb) -> 'rows') as r(page int, state text, text text)
      on conflict (file_id, version, page) do update set text = excluded.text,
        state = case when p.state = 'read' and excluded.state <> 'text' then 'read' else excluded.state end,
        read_text = case when excluded.state <> 'text' then p.read_text end,
        confidence = case when excluded.state <> 'text' then p.confidence end,
        read_at = case when excluded.state <> 'text' then p.read_at end`
  }
  return pagesOf(tx, at)
}

/** Keeps what was read of a page that waited (null: it could not be read), unless the file would have more than `maxChars` of text with it. */
export async function savePageRead(tx: OrgTx, at: VersionRef, page: number, read: { text: string; confidence: number } | null, maxChars: number): Promise<void> {
  const [now] = await tx.named('knowledge.pages.length')<{ chars: number }>`
    select coalesce(sum(char_length(coalesce(read_text, text))), 0)::float8 as chars from knowledge_pages where file_id = ${at.fileId} and version = ${at.version} and org_id = ${tx.orgId}`
  const fits = read !== null && Number(now?.chars ?? 0) + read.text.length <= maxChars
  await tx.named('knowledge.pages.read')`
    update knowledge_pages set state = ${fits ? 'read' : read ? 'left_out' : 'failed'}, read_text = ${fits ? read.text : null}, confidence = ${fits ? read.confidence : null}, read_at = now()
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
