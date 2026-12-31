import type { OrgTx } from '@nexgile/db'
import { uuidArray } from '../work-items/rules.ts'

/**
 * SOU-4: where the questions stand that somebody answered beside a meeting, for the statements that rest on the answers: by the question's
 * id. The database hides the questions of a file from whoever may not open it.
 */
export async function askedInMeetings(tx: OrgTx, projectId: string, ids: readonly string[]): Promise<Map<string, { fileId: string; second: number | null }>> {
  if (ids.length === 0) return new Map()
  const rows = await tx.named('specs.meetings.asked')<{ id: string; fileId: string; second: number | null }>`
    select q.id, q.file_id as "fileId", p.second from spec_meeting_questions q join spec_meeting_points p on p.org_id = q.org_id and p.id = q.decision_id
    where q.org_id = ${tx.orgId} and q.project_id = ${projectId} and q.id = any(${uuidArray(ids)}::uuid[])`
  return new Map(rows.map((r) => [r.id, { fileId: r.fileId, second: r.second }]))
}
