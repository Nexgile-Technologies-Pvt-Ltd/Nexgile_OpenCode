/** An urgent fix (IMP-5) written straight into its table, for the suites that need an id of one in a given state. */
import type { OrgTx } from '@nexgile/db'

export async function anUrgentFix(tx: OrgTx, f: { projectId: string; ownerId: string; text: string; now: number; state?: 'open' | 'done'; merged?: boolean }): Promise<string> {
  const id = Bun.randomUUIDv7()
  const at = new Date(f.now)
  const due = new Date(f.now + 2 * 86_400_000).toISOString().slice(0, 10)
  const closedAt = f.state === 'done' ? at : null
  await tx.named('tests.urgent_fix')`
    insert into urgent_fixes (id, org_id, project_id, body, origin, recorded_by, recorded_at, pr_state, merged_at, owner_user_id, due_on, state, closed_at, no_test_reason, updated_at)
    values (${id}, ${tx.orgId}, ${f.projectId}, ${f.text}, 'person', ${f.ownerId}, ${at}, ${f.merged ? 'merged' : null}, ${f.merged ? at : null}, ${f.ownerId}, ${due}::date, ${f.state ?? 'open'}, ${closedAt}, ${closedAt ? 'No test yet' : null}, ${at})`
  return id
}
