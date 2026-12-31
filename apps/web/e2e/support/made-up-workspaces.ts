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
