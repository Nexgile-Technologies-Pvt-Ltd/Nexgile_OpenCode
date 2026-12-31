/**
 * TRC-6: the passages that an address leads to. `knowledge_passages` holds what answers of the agent cite: the words as the
 * file writes them, the headings above them and the version they were read in. A requirement's source (TRC-1) is a passage
 * of its own, and so is what a long run found only on paper (SOU-1, `recovery_promises`), and a search hit, by the id of its chunk
 * while the file is not read anew.
 */
import { createHash } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'

/** What is known of a passage. */
export interface StoredPassage {
  /** Null: only the heading above it is known. */
  quote: string | null
  headingPath: string[]
  /** TRC-2: what stands in its place in a later version. */
  now: { version: number; quote: string } | null
}

export interface CitedPassage {
  fileId: string
  version: number
  headingPath: readonly string[]
  quote: string | null
}

const keyOf = (p: CitedPassage) => createHash('sha256').update(JSON.stringify([p.headingPath, p.quote])).digest('hex')

/** Keeps the passages, each once for its version, and answers their ids in the same order. */
export async function keepPassages(tx: OrgTx, passages: readonly CitedPassage[]): Promise<string[]> {
  const ids: string[] = []
  for (const p of passages) {
    const key = keyOf(p)
    const [row] = await tx.named('knowledge.passages.keep')<{ id: string }>`
      insert into knowledge_passages (id, org_id, file_id, version, heading_path, quote, key)
      values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${p.fileId}, ${p.version}, array(select jsonb_array_elements_text(${{ path: p.headingPath }}::jsonb -> 'path')), ${p.quote}, ${key})
      on conflict (org_id, file_id, version, key) do update set key = excluded.key
      returning id`
    ids.push(row!.id)
  }
  return ids
}

/** The passage of this file with that id; null when nothing is known of it any more. */
export async function passageOf(tx: OrgTx, fileId: string, id: string): Promise<StoredPassage | null> {
  if (/^\d+$/.test(id)) return null
  const [row] = await tx.named('knowledge.passages.read')<{ quote: string | null; headingPath: string[]; nowVersion: number | null; nowQuote: string | null }>`
    select p.quote, p.heading_path as "headingPath", null::int as "nowVersion", null::text as "nowQuote" from knowledge_passages p
    where p.org_id = ${tx.orgId} and p.file_id = ${fileId} and p.id = ${id}
    union all
    select s.quote, s.heading_path, f.now_version, f.now_quote from requirement_sources s
    left join requirement_source_files f on f.org_id = s.org_id and f.source_id = s.id and f.now_file_id = s.file_id
    where s.org_id = ${tx.orgId} and s.file_id = ${fileId} and s.id = ${id}
    union all
    select r.quote, r.heading_path, null, null from recovery_promises r
    where r.org_id = ${tx.orgId} and r.file_id = ${fileId} and r.id = ${id}
    limit 1`
  if (!row) return null
  return { quote: row.quote, headingPath: row.headingPath, now: row.nowVersion !== null && row.nowQuote !== null ? { version: row.nowVersion, quote: row.nowQuote } : null }
}

/** The numbers of the chunks that a search found, in the same order: whoever opens one sees it in its file. */
export async function hitPassages(tx: OrgTx, hits: ReadonlyArray<{ fileId: string; headingPath: readonly string[]; text: string }>): Promise<Array<string | undefined>> {
  if (hits.length === 0) return []
  const rows = await tx.named('knowledge.passages.hits')<{ i: number; id: string }>`
    select h.i, min(c.id)::text as id
    from jsonb_to_recordset(${{ hits: hits.map((h, i) => ({ i, file: h.fileId, path: h.headingPath, text: h.text })) }}::jsonb -> 'hits') as h(i int, file uuid, path jsonb, text text)
    join knowledge_chunks c on c.org_id = ${tx.orgId} and c.file_id = h.file and c.text = h.text and to_jsonb(c.heading_path) = h.path
    group by h.i`
  const byHit = new Map(rows.map((r) => [r.i, r.id]))
  return hits.map((_, i) => byHit.get(i))
}

/** The file is refused or deleted: nothing of its words stays. */
export async function forgetCited(tx: OrgTx, fileId: string): Promise<void> {
  await tx.named('knowledge.passages.forget')`delete from knowledge_passages where org_id = ${tx.orgId} and file_id = ${fileId}`
}
