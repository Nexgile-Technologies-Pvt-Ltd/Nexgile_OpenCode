/**
 * The documents of Knowledge on which the company map rests (DRF-3, docs/cloud/company-map-drafts.md). An entry holds a sentence of a document and where it stands, and nothing else of it. Who may
 * open the document reads the sentence. Everybody else, and a model from which its label keeps the document, is told that there is one, and not which.
 */
import type { OrgTx } from '@nexgile/db'
import { readableKnowledgeFiles } from '../../knowledge/authz.ts'
import { textArray } from '../../modules/oauth/clients.ts'

/** Entries begin to rest on these documents: from what an entry calls it to the file. */
export async function notePapers(tx: OrgTx, documents: Iterable<readonly [ref: string, fileId: string]>): Promise<void> {
  const rows = [...new Map([...documents].map(([ref, fileId]) => [`${fileId} ${ref}`, { ref, file_id: fileId }])).values()]
  if (rows.length === 0) return
  await tx.named('company_map.papers_note')`
    insert into company_map_papers (org_id, ref, file_id) select ${tx.orgId}, p.ref, p.file_id from jsonb_to_recordset(${JSON.stringify(rows)}::text::jsonb) as p (ref text, file_id uuid)
    where char_length(p.ref) between 1 and 1000 on conflict do nothing`
}
export interface ReadPaper { ref: string; fileId: string; /** Of the text. */ version: number; /** `2026-10-01` */ dated: string | null }
/** Somebody has read these, and the entries rest on this version of them. */
export async function papersAreRead(tx: OrgTx, papers: readonly ReadPaper[], at: Date): Promise<void> {
  if (papers.length === 0) return
  await tx.named('company_map.papers_read')`
    update company_map_papers c set read_version = p.version, looked_at = ${at}, dated = p.dated from jsonb_to_recordset(${JSON.stringify(papers.map(({ ref, fileId, version, dated }) => ({ ref, file_id: fileId, version, dated })))}::text::jsonb) as p (ref text, file_id uuid, version integer, dated date)
    where c.org_id = ${tx.orgId} and c.ref = p.ref and c.file_id = p.file_id`
}

/**
 * The documents that one of these people may not open, or that nobody can open any more, by what the entries call them. `people` null: nobody in particular, who may open none. A label that keeps a
 * document from the model of the transaction counts as well. `among`: only these are asked about.
 */
export async function closedPapers(tx: OrgTx, people: readonly string[] | null, among?: ReadonlySet<string>): Promise<Set<string>> {
  const all = await tx.named('company_map.papers')<{ ref: string; fileId: string }>`select ref, file_id as "fileId" from company_map_papers where org_id = ${tx.orgId}`
  const papers = among ? all.filter(({ ref }) => among.has(ref)) : all
  if (papers.length === 0 || people === null) return new Set(papers.map(({ ref }) => ref))
  const closed = new Set<string>()
  for (const userId of new Set(people)) {
    const left = papers.filter(({ ref }) => !closed.has(ref))
    if (left.length === 0) break
    const open = await readableKnowledgeFiles(tx, userId, left.map(({ fileId }) => fileId))
    for (const { ref, fileId } of left) if (!open.has(fileId)) closed.add(ref)
  }
  return closed
}

/** The files that the map calls by one of these names already. */
export async function filesNamed(tx: OrgTx, refs: readonly string[]): Promise<Map<string, Set<string>>> {
  const rows = await tx.named('company_map.papers_named')<{ ref: string; fileId: string }>`select ref, file_id as "fileId" from company_map_papers where org_id = ${tx.orgId} and ref = any(${textArray(refs)})`
  return new Map([...Map.groupBy(rows, ({ ref }) => ref)].map(([ref, own]) => [ref, new Set(own.map(({ fileId }) => fileId))]))
}
