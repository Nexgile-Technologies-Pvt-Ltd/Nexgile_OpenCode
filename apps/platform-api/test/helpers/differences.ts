/** A difference between code and a document (DFT-1) written straight into its tables, for the suites that need one. */
import type { OrgTx } from '@nexgile/db'
import { textArray, writePlaces } from '../../src/drift/differences/store.ts'

export async function aDifference(
  tx: OrgTx,
  d: { projectId: string; documentId: string; now: number; question?: string; says?: string; code?: { repositoryId: string; path: string; text: string; value?: string }; and?: { documentId: string; says: string }; responsible?: string; state?: 'open' | 'code_wrong'; by?: string },
): Promise<{ id: string; number: number }> {
  const at = new Date(d.now)
  const id = Bun.randomUUIDv7()
  const decided = d.state === 'code_wrong'
  const [row] = await tx.named('test.difference')<{ number: number }>`
    insert into drift_differences (id, org_id, project_id, number, question, state, sides, since, responsible_user_id, decided_by, decided_at, created_at, updated_at)
    select ${id}, ${tx.orgId}, ${d.projectId}, coalesce(max(number), 0) + 1, ${d.question ?? 'How long is a basket kept?'}, ${d.state ?? 'open'}, ${textArray(tx, ['requirement', ...(d.and ? ['requirement'] : []), ...(d.code ? ['code'] : [])])}, ${at},
      ${d.responsible ?? null}, ${decided ? (d.by ?? null) : null}, ${decided ? at : null}, ${at}, ${at}
    from drift_differences where org_id = ${tx.orgId} and project_id = ${d.projectId} returning number`
  const none = { documentId: null, anchor: null, anchorText: null, repositoryId: null, commit: null, path: null, lineFrom: null, lineTo: null, names: [], shapes: [], since: at, byUserId: null, byName: null, changedAt: null, goneAt: null }
  await writePlaces(tx, { id, projectId: d.projectId }, [], [
    { ...none, kind: 'requirement', documentId: d.documentId, anchor: '1.1', anchorText: 'Saved basket', says: d.says ?? 'The basket is kept for 90 days.', value: '90 days' },
    ...(d.and ? [{ ...none, kind: 'requirement' as const, documentId: d.and.documentId, anchor: '1.1', anchorText: 'Saved basket', says: d.and.says, value: '30 days' }] : []),
    ...(d.code ? [{ ...none, kind: 'code' as const, repositoryId: d.code.repositoryId, commit: 'c'.repeat(40), path: d.code.path, lineFrom: 14, lineTo: 14, names: ['KEEP_DAYS'], says: d.code.text, value: d.code.value ?? '60 days' }] : []),
  ])
  await tx.named('test.difference_finding')`
    insert into drift_difference_findings (id, org_id, project_id, difference_id, found_by, source_key, found_at) values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${d.projectId}, ${id}, 'automation', 'automation:test', ${at})`
  return { id, number: row!.number }
}
