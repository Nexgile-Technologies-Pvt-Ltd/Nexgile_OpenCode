/**
 * What a spec touches, in its approval (IMP-1.2): the policy may have every entry looked at before the design is approved,
 * and each approval keeps the newest report with the marks of that moment (`spec_impact_approvals`).
 *
 * - The policy asks for a report, and for a mark on each listed entry that the approver may open. What they cannot open is
 *   not held against them: the report only counts it. For a guest, who opens none of it, all of the spec's own project counts.
 * - An old report does not refuse an approval. The dialog says so, and the approval keeps why it was old.
 * - Nothing of it applies while the kill switch `specs.impact` is off: nobody could mark an entry then.
 */
import type { OrgTx } from '@nexgile/db'
import { ApiError } from '../../http/errors.ts'
import { openEntries, type ImpactRead } from './read.ts'

export async function keepWith(tx: OrgTx, approvalId: string, read: ImpactRead, unread: ReadonlySet<string>): Promise<void> {
  if (!read.done) return
  const { report, old } = read.done
  await tx.named('specs.impact.keep')`
    insert into spec_impact_approvals (org_id, approval_id, report_id, open_entries, old)
    values (${tx.orgId}, ${approvalId}, ${report.id}, ${openEntries(read, unread)}, ${old ?? null}::jsonb)`
}

export const isLookedAt = (read: ImpactRead, unread: ReadonlySet<string> = new Set()): boolean => read.done !== null && openEntries(read, unread) === 0

/** 409 `impact_not_looked_at`, with the number of the entries that are open, or because nobody had the spec looked at. */
export function requireLookedAt(read: ImpactRead, unread: ReadonlySet<string>): void {
  if (!read.done) throw new ApiError('impact_not_looked_at', undefined, { details: { reason: 'no_report' } })
  if (!isLookedAt(read, unread)) throw new ApiError('impact_not_looked_at', undefined, { details: { count: openEntries(read, unread) } })
}
