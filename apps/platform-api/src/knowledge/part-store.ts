/** The parts of a long file that is being read, kept until its last one is there (DRD-12, `knowledge_parts`; file-parts.ts says what they are). */
import type { OrgTx } from '@nexgile/db'
import { parseFilePart, type FilePart, type PartsStart } from './file-parts.ts'
import type { VersionRef } from './page-store.ts'

/** Rows of one insert. */
const INSERT_BATCH = 200

export interface KeptParts {
  total: number
  converterVersion: number | null
  /** From the first on, without a gap. */
  parts: FilePart[]
}

/** What is there of a version already; null when nothing is. */
export async function partsKept(tx: OrgTx, at: VersionRef): Promise<KeptParts | null> {
  const rows = await tx.named('knowledge.parts.get')<{ part: number; total: number; converterVersion: number | null; markdown: string; facts: Record<string, unknown> }>`
    select part, total, converter_version as "converterVersion", markdown, facts from knowledge_parts
    where file_id = ${at.fileId} and version = ${at.version} and org_id = ${tx.orgId} order by part`
  const [first] = rows
  if (!first) return null
  const gap = rows.findIndex((r, i) => r.part !== i + 1)
  const parts = (gap === -1 ? rows : rows.slice(0, gap)).map((r) => parseFilePart(r.part, { ...r.facts, markdown: r.markdown }))
  return { total: first.total, converterVersion: first.converterVersion, parts }
}

export async function keepParts(tx: OrgTx, at: VersionRef, start: Pick<PartsStart, 'total' | 'converterVersion'>, parts: readonly FilePart[]): Promise<void> {
  const rows = parts.map(({ part, markdown, ...facts }) => ({ part, markdown, facts }))
  for (let i = 0; i < rows.length; i += INSERT_BATCH) {
    await tx.named('knowledge.parts.keep')`
      insert into knowledge_parts (org_id, file_id, version, part, total, converter_version, markdown, facts)
      select ${tx.orgId}, ${at.fileId}, ${at.version}, r.part, ${start.total}, ${start.converterVersion}, r.markdown, r.facts
      from jsonb_to_recordset((${{ rows: rows.slice(i, i + INSERT_BATCH) }}::jsonb) -> 'rows') as r(part int, markdown text, facts jsonb)
      on conflict (file_id, version, part) do update set total = excluded.total, converter_version = excluded.converter_version, markdown = excluded.markdown, facts = excluded.facts`
  }
}

/** The file is read, or will not be: what was kept of any of its versions goes. */
export async function forgetParts(tx: OrgTx, fileId: string): Promise<void> {
  await tx.named('knowledge.parts.forget')`delete from knowledge_parts where file_id = ${fileId} and org_id = ${tx.orgId}`
}
