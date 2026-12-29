/** DFT-2: the difference that a comment on a document marks (marks.ts makes those), for whoever reads the comment. */
import type { OrgTx } from '@nexgile/db'
import type { ThreadDifference } from '@nexgile/platform-client'
import { sidesAgree, type SideValue } from '@nexgile/spec-model/differences'
import { uuidArray } from '../../modules/storage/lifecycle.ts'
import { effectiveRole, findLiveDocumentProject } from '../../specs/authz.ts'

/** By thread, for threads of one document. A guest of the document, and somebody whom it alone is shared with, read the comment without it: differences are for who may open the project. */
export async function differencesOfThreads(tx: OrgTx, userId: string, threadIds: readonly string[]): Promise<Map<string, ThreadDifference>> {
  if (threadIds.length === 0) return new Map()
  const rows = await tx.named('drift.differences.of_threads')<{ threadId: string; projectId: string; right: SideValue | null } & SideValue & Pick<ThreadDifference, 'projectKey' | 'number' | 'state'>>`
    select x.thread_id as "threadId", d.project_id as "projectId", p.key as "projectKey", d.number, d.state, x.says, x.value,
      case when y.position is null then null else jsonb_build_object('says', y.says, 'value', y.value) end as right
    from drift_difference_places x join drift_differences d on d.org_id = x.org_id and d.id = x.difference_id join spec_projects p on p.org_id = d.org_id and p.id = d.project_id
      left join drift_difference_places y on d.state = 'code_wrong' and y.org_id = d.org_id and y.difference_id = d.id and y.position = d.right_position and y.position <> x.position
    where x.org_id = ${tx.orgId} and x.thread_id = any(${uuidArray(threadIds)}::uuid[])`
  if (rows.length === 0) return new Map()
  const project = await findLiveDocumentProject(tx, rows[0]!.projectId)
  if (!project || !(await effectiveRole(tx, { userId }, project))) return new Map()
  return new Map(rows.map((r) => [r.threadId, { projectKey: r.projectKey, number: r.number, state: r.state, ...(r.right && sidesAgree([r.right, r]) === false ? { hasToChange: true as const } : {}) }]))
}
