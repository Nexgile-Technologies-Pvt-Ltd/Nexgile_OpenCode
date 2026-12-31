/** The repositories in which somebody can start work from a chat (DOR-4): those of the workspaces in which they work, and all of the organisation for whoever may make a workspace. */
import type { OrgTx } from '@nexgile/db'
import { memberAllows, type Standing } from '../../authz/policy.ts'
import { runnableWorkspaces } from '../../handoff/workspaces.ts'
import { isArchivedSql } from '../../specs/repo-sync/unread.ts'

export interface WorkRepository {
  id: string
  name: string
}
const MOST = 500

/** Those that the person used last come first, and then the others by name. */
export async function repositoriesFor(tx: OrgTx, userId: string, who: Standing): Promise<WorkRepository[]> {
  const all = await tx.named('cowork_chat.repositories')<WorkRepository>`
    select r.id, r.full_name as name from repositories r where r.org_id = ${tx.orgId} and r.removed_at is null and r.provider <> 'import' and not ${isArchivedSql(tx)} order by lower(r.full_name), r.id limit ${MOST}`
  const workspaces = await runnableWorkspaces(tx, userId, all.map((r) => r.id))
  const used = new Map<string, number>()
  for (const w of workspaces) for (const id of w.repositories) used.set(id, Math.max(used.get(id) ?? 0, new Date(w.lastRun ?? w.lastActive ?? 0).getTime()))
  const mine = memberAllows(who, 'workspace.create') ? all : all.filter((r) => used.has(r.id))
  return [...mine].sort((a, b) => (used.get(b.id) ?? -1) - (used.get(a.id) ?? -1))
}

export const named = (all: readonly WorkRepository[], name: string): WorkRepository[] => all.filter((r) => r.name.toLowerCase() === name.toLowerCase())
