/** Workspaces that only the database knows (no runner, no container): for pages that name workspaces and what happened in them. */
import { literal, systemSql } from '../specs/support/chat-turns.ts'

export interface MadeUpWorkspace {
  id: string
  name: string
}

/** Stopped workspaces of `ownerId` with these names; the others of `peopleIds` may work in them. They go with their organisation. */
export async function madeUpWorkspaces(org: { id: string }, ownerId: string, names: readonly string[], peopleIds: readonly string[] = []): Promise<MadeUpWorkspace[]> {
  const made = names.map(name => ({ id: crypto.randomUUID(), name }))
  await systemSql(made.flatMap(({ id, name }) => [
    `insert into workspaces (id, org_id, name, owner_user_id, kind, desired_state, state, provider) values ('${id}', '${org.id}', ${literal(name)}, '${ownerId}', 'interactive', 'stopped', 'stopped', 'fake')`,
    ...[ownerId, ...peopleIds].map(person => `insert into workspace_access (workspace_id, user_id, org_id, role) values ('${id}', '${person}', '${org.id}', '${person === ownerId ? 'owner' : 'editor'}') on conflict do nothing`),
  ]))
  return made
}

/** As the platform leaves a workspace that somebody deleted. */
export const deletedForGood = (workspace: MadeUpWorkspace): Promise<string> => systemSql([`update workspaces set state = 'deleted', desired_state = 'deleted', deleted_at = now() where id = '${workspace.id}'`])

/** It runs since ten minutes as far as the pages know; no machine is there, and nobody looks for one before tomorrow. Nothing said which rules it holds, as with a program of before them. */
export const runsAnOlderVersion = (workspace: MadeUpWorkspace): Promise<string> => systemSql([
  `update workspaces set state = 'running', desired_state = 'running', state_changed_at = now() - interval '10 minutes', retry_at = now() + interval '1 day' where id = '${workspace.id}'`,
  `delete from workspace_rules_held where workspace_id = '${workspace.id}'`,
])

/** As after a start with today's program. */
export const saysThatItHoldsAll = (org: { id: string }, workspace: MadeUpWorkspace): Promise<string> => systemSql([
  `insert into workspace_rules_held (org_id, workspace_id, version, messages, held_at) values ('${org.id}', '${workspace.id}', 'today', true, now())`,
])
