/**
 * The examples that must stay right when somebody changes the content rules (SAF-2; migration 0516_studio_rule_examples.sql says what the rows mean). The
 * rules of the steps are in examples.ts. Every function runs in the caller's organisation transaction.
 */
import type { OrgTx } from '@nexgile/db'

export interface ExampleRow {
  id: string
  revision: number
  sealed: Uint8Array
  chars: number
  beginning: string | null
  beginningNumber: number | null
  changedBy: string | null
  changedByName: string | null
  changedAt: Date
}

const examplesWith = (tx: OrgTx) => tx.fragment`
  e.id, e.revision, e.example_encrypted as sealed, e.chars, e.beginning, e.beginning_number as "beginningNumber", e.changed_by as "changedBy", u.display_name as "changedByName", e.changed_at as "changedAt"
  from studio_rule_examples e left join users u on u.id = e.changed_by`

/** In the order in which somebody added them. */
export function listExamples(tx: OrgTx, after: string | null = null, limit = 10_000): Promise<ExampleRow[]> {
  return tx.named('studio.rule_examples.list')<ExampleRow>`
    select ${examplesWith(tx)} where e.org_id = ${tx.orgId} and (${after}::uuid is null or e.id > ${after}::uuid) order by e.id limit ${limit}`
}

export async function findExample(tx: OrgTx, id: string): Promise<ExampleRow | null> {
  const [row] = await tx.named('studio.rule_examples.get')<ExampleRow>`select ${examplesWith(tx)} where e.org_id = ${tx.orgId} and e.id = ${id}`
  return row ?? null
}

export async function countExamples(tx: OrgTx): Promise<number> {
  const [row] = await tx.named('studio.rule_examples.count')<{ count: number }>`select count(*)::int as count from studio_rule_examples where org_id = ${tx.orgId}`
  return row!.count
}

export interface NewExample {
  id: string
  sealed: Uint8Array
  chars: number
  from: { beginning: string; number: number } | null
}

export async function insertExample(tx: OrgTx, { id, sealed, chars, from }: NewExample, by: { userId: string; at: Date }): Promise<void> {
  await tx.named('studio.rule_examples.insert')`
    insert into studio_rule_examples (org_id, id, revision, example_encrypted, chars, beginning, beginning_number, added_by, added_at, changed_by, changed_at)
    values (${tx.orgId}, ${id}, 1, ${sealed}, ${chars}, ${from?.beginning ?? null}, ${from?.number ?? null}, ${by.userId}, ${by.at}, ${by.userId}, ${by.at})`
}

export async function updateExample(tx: OrgTx, id: string, to: { sealed: Uint8Array; chars: number; userId: string; at: Date }): Promise<void> {
  await tx.named('studio.rule_examples.update')`
    update studio_rule_examples set revision = revision + 1, example_encrypted = ${to.sealed}, chars = ${to.chars}, changed_by = ${to.userId}, changed_at = ${to.at}
    where org_id = ${tx.orgId} and id = ${id}`
}

export async function deleteExample(tx: OrgTx, id: string): Promise<boolean> {
  return (await tx.named('studio.rule_examples.delete')`delete from studio_rule_examples where org_id = ${tx.orgId} and id = ${id} returning 1`).length > 0
}
