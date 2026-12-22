/**
 * LNG-1.2: a passage whose text did not change keeps its vector when its file is read again. A note is indexed every few
 * seconds while people type in it, and a better converter reads every file again: most of their passages stay as they
 * are, and computing one takes up to a second.
 *
 * `replaceChunks` (ingest.ts) asks for the vectors before it deletes the old passages, and gives them to the new ones
 * with the same headings and text; both in its transaction. The file is marked for the job in any case (fill.ts).
 */
import { createHash } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'
import { textArray } from '../../modules/oauth/clients.ts'

export interface KeptVector {
  key: string
  model: string
  embedding: string
}

/** Vectors of one statement: each takes some 4 kB as text. */
const BATCH = 200

/** What the two statements compute as `md5(heading_text || E'\n' || text)`. */
const textKey = (p: { headingText: string; text: string }) => createHash('md5').update(`${p.headingText}\n${p.text}`).digest('hex')

/** The vectors the file's passages have now, of those whose text is among `next`. */
export async function vectorsOfSameText(tx: OrgTx, fileId: string, next: ReadonlyArray<{ headingText: string; text: string }>): Promise<KeptVector[]> {
  if (next.length === 0) return []
  return tx.named('knowledge.vectors.same_text')<KeptVector>`
    select distinct on (c.key, v.model) c.key, v.model, v.embedding::text as embedding
    from (select id, md5(heading_text || E'\n' || text) as key from knowledge_chunks where file_id = ${fileId} and org_id = ${tx.orgId}) c
    join knowledge_chunk_vectors v on v.chunk_id = c.id
    where c.key = any(${textArray(next.map(textKey))}::text[])`
}

/** Gives the file's new passages the vectors of the same text, and leaves the rest to the job. */
export async function keepVectors(tx: OrgTx, fileId: string, vectors: readonly KeptVector[]): Promise<void> {
  for (let i = 0; i < vectors.length; i += BATCH) {
    await tx.named('knowledge.vectors.keep')`
      insert into knowledge_chunk_vectors (chunk_id, org_id, model, embedding)
      select c.id, c.org_id, r.model, r.embedding::real[]
      from jsonb_to_recordset((${{ rows: vectors.slice(i, i + BATCH) }}::jsonb) -> 'rows') as r(key text, model text, embedding text)
      join knowledge_chunks c on c.file_id = ${fileId} and c.org_id = ${tx.orgId} and md5(c.heading_text || E'\n' || c.text) = r.key
      on conflict do nothing`
  }
  await tx.named('knowledge.vectors.wait')`
    update knowledge_files set vectors_model = null, vectors_until = null
    where id = ${fileId} and org_id = ${tx.orgId} and (vectors_model is not null or vectors_until is not null)`
}
