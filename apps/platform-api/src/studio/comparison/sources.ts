/**
 * Whether a person may read the document that an entry of the business map quotes (STU-7). An entry names it as a person does,
 * `ref: refund-policy.pdf`, so it is looked for by its name among the organisation's Knowledge. A name that nothing there has says nothing
 * about rights: the document lies somewhere else, and the quote is a part of the package.
 */
import type { OrgTx } from '@nexgile/db'
import { readableKnowledgeFiles } from '../../knowledge/authz.ts'

/** Those of `refs` that are documents of the organisation, and none of them with this name is open to the person. */
export async function closedSources(tx: OrgTx, userId: string | null, refs: readonly string[]): Promise<Set<string>> {
  const names = [...new Set(refs)]
  if (names.length === 0) return new Set()
  const files = await tx.readFilesAs('platform', () => tx.named('studio.sources.by_name')<{ id: string; name: string }>`
    select id, name from knowledge_files where org_id = ${tx.orgId} and status <> 'deleted' and name in (select jsonb_array_elements_text((${{ names }}::jsonb)->'names'))`)
  if (files.length === 0) return new Set()
  const open = userId === null ? new Map() : await readableKnowledgeFiles(tx, userId, files.map(({ id }) => id))
  const readable = new Set(files.filter(({ id }) => open.has(id)).map(({ name }) => name))
  return new Set(files.map(({ name }) => name).filter((name) => !readable.has(name)))
}
