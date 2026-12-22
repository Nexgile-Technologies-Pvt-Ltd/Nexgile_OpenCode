/**
 * Who may read and manage knowledge files (SAG-02 step 3): PLT-04's actions `knowledge.read` and `knowledge.manage`,
 * given only by the resolvers here (resource-only actions, like SPC-01's `specs.*`):
 *
 * - a project's files (`knowledge_project`, the project's id): read for anyone with a role on the project (SPC-01's
 *   effective role: project members, every member for an organisation-wide project, organisation owners and admins
 *   as the project's admin), manage for its Editors and above;
 * - the organisation's own files (`knowledge_org`, the organisation's id): read for every member, manage for owners
 *   and admins;
 * - one file (`knowledge_file`, the file's id): the rule of where it lives. A deleted file, or an id the organisation
 *   does not have, answers null (404);
 * - one link (`knowledge_link`, the link's id, step 8): the rule of its file (the right on its target is the route's
 *   own check);
 * - one folder (`knowledge_folder`, the folder's id, KB-2): the rule of where it lives, as a file.
 *
 * A caller without a role there gets null (404), so a project's or a file's existence does not leak; API token and
 * OAuth scopes only narrow the actions.
 */
import type { OrgTx } from '@nexgile/db'
import type { OrgRole } from '@nexgile/platform-client'
import type { Action } from '../authz/actions.ts'
import { defaultResourceGrants, memberIdOf, scopesOf, type ResourceGrantRegistry, type ResourceGrantResolver } from '../authz/authorize.ts'
import { scopesCover } from '../authz/scopes.ts'
import type { Principal } from '../http/context.ts'
import { effectiveRole, findLiveProject, type SpecsRole } from '../specs/authz.ts'

export const KNOWLEDGE_ACTION_NAMES = ['knowledge.read', 'knowledge.manage'] as const
export type KnowledgeAction = (typeof KNOWLEDGE_ACTION_NAMES)[number]

export const KNOWLEDGE_FILE_RESOURCE = 'knowledge_file'
export const KNOWLEDGE_PROJECT_RESOURCE = 'knowledge_project'
export const KNOWLEDGE_ORG_RESOURCE = 'knowledge_org'
export const KNOWLEDGE_LINK_RESOURCE = 'knowledge_link'
export const KNOWLEDGE_FOLDER_RESOURCE = 'knowledge_folder'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const PROJECT_MANAGERS: readonly SpecsRole[] = ['owner', 'admin', 'editor']
const ORG_MANAGERS: readonly OrgRole[] = ['owner', 'admin']

/** Where a file lives, as far as permissions go. */
export type KnowledgeScope = { kind: 'project'; role: SpecsRole | null } | { kind: 'org'; orgRole: OrgRole | null }

/** The knowledge actions of a caller in `scope`; null when they have no access there (404). Pure: the reads are in the resolvers. */
export function knowledgeActionsIn(scope: KnowledgeScope): Set<KnowledgeAction> | null {
  if (scope.kind === 'project') {
    if (!scope.role) return null
    return new Set<KnowledgeAction>(PROJECT_MANAGERS.includes(scope.role) ? ['knowledge.read', 'knowledge.manage'] : ['knowledge.read'])
  }
  if (!scope.orgRole) return null
  return new Set<KnowledgeAction>(ORG_MANAGERS.includes(scope.orgRole) ? ['knowledge.read', 'knowledge.manage'] : ['knowledge.read'])
}

async function orgRoleOf(tx: OrgTx, userId: string): Promise<OrgRole | null> {
  const rows = await tx.named('knowledge.authz.org_role')<{ role: OrgRole }>`
    select m.role from memberships m join organizations o on o.id = m.org_id
    where m.org_id = ${tx.orgId} and m.user_id = ${userId} and o.deleted_at is null`
  return rows[0]?.role ?? null
}

/** The scope of a project's files for `userId`, or null when the project is not a live one of the organisation. */
async function projectScope(tx: OrgTx, userId: string, projectId: string): Promise<KnowledgeScope | null> {
  const project = await findLiveProject(tx, projectId)
  if (!project) return null
  return { kind: 'project', role: await effectiveRole(tx, { userId }, project) }
}

/** Where a file lives: its project (null for an organisation file); null when the organisation has no such live file. */
export async function findKnowledgeFileProject(tx: OrgTx, fileId: string): Promise<{ projectId: string | null } | null> {
  if (!UUID.test(fileId)) return null
  const rows = await tx.named('knowledge.authz.file')<{ projectId: string | null }>`
    select project_id as "projectId" from knowledge_files where id = ${fileId} and org_id = ${tx.orgId} and status <> 'deleted'`
  return rows[0] ? { projectId: rows[0].projectId } : null
}

/** KB-2: where a folder lives (its project, null for one of the organisation's own); null when the organisation has no such folder. */
export async function findKnowledgeFolderProject(tx: OrgTx, folderId: string): Promise<{ projectId: string | null } | null> {
  if (!UUID.test(folderId)) return null
  const rows = await tx.named('knowledge.authz.folder')<{ projectId: string | null }>`
    select project_id as "projectId" from knowledge_folders where id = ${folderId} and org_id = ${tx.orgId}`
  return rows[0] ? { projectId: rows[0].projectId } : null
}

/** The scope of `userId` on the file, or null (404) when there is none. */
export async function knowledgeFileScope(tx: OrgTx, userId: string, fileId: string): Promise<KnowledgeScope | null> {
  const file = await findKnowledgeFileProject(tx, fileId)
  if (!file) return null
  return file.projectId ? projectScope(tx, userId, file.projectId) : { kind: 'org', orgRole: await orgRoleOf(tx, userId) }
}

/** The knowledge actions of `userId` on a project's files (or, for null, the organisation's own); null (404) without access. */
export async function knowledgeActionsAt(tx: OrgTx, userId: string, projectId: string | null): Promise<Set<KnowledgeAction> | null> {
  if (projectId === null) return knowledgeActionsIn({ kind: 'org', orgRole: await orgRoleOf(tx, userId) })
  if (!UUID.test(projectId)) return null
  const scope = await projectScope(tx, userId, projectId)
  return scope ? knowledgeActionsIn(scope) : null
}

/**
 * Whose files a search by `userId` may touch (step 6, checked before the query): the organisation's own files for a
 * member, and `projectId`'s files for anyone with a role on that project (null otherwise).
 */
export async function knowledgeReadScopes(tx: OrgTx, userId: string, projectId?: string | null): Promise<{ org: boolean; projectId: string | null }> {
  const org = Boolean(knowledgeActionsIn({ kind: 'org', orgRole: await orgRoleOf(tx, userId) })?.has('knowledge.read'))
  const project = projectId ? await knowledgeActionsAt(tx, userId, projectId) : null
  return { org, projectId: project?.has('knowledge.read') ? projectId! : null }
}

/** The actions a token's scopes (API token or OAuth scope names) leave of `actions`; all of them for a session. */
function narrowed(principal: Principal, actions: Set<KnowledgeAction> | null): ReadonlySet<Action> | null {
  if (!actions) return null
  const scopes = scopesOf(principal)
  const out = new Set<Action>()
  for (const a of actions) if (!scopes || scopesCover(scopes, a)) out.add(a)
  return out
}

/** Whether `userId` may do `action` on the file (for code that is not a route: the object class's `canRead`, MCP, agent snippets). */
export async function mayOnKnowledgeFile(tx: OrgTx, userId: string, fileId: string, action: KnowledgeAction): Promise<boolean> {
  const scope = await knowledgeFileScope(tx, userId, fileId)
  return Boolean(scope && knowledgeActionsIn(scope)?.has(action))
}

/** A file a person may read, as a list that names it needs it. */
export interface ReadableKnowledgeFile {
  id: string
  name: string
  currentVersion: number
  /** Null: one of the organisation's own. */
  projectId: string | null
}

/**
 * Which of `fileIds` `userId` may read now (`mayOnKnowledgeFile` for many files, one check per place): what a list that
 * names files asks before it shows a name or a quote (TRC-1). A deleted file, and one of another organisation, is not
 * among them.
 */
export async function readableKnowledgeFiles(tx: OrgTx, userId: string, fileIds: readonly string[]): Promise<Map<string, ReadableKnowledgeFile>> {
  const ids = [...new Set(fileIds)].filter((id) => UUID.test(id))
  const out = new Map<string, ReadableKnowledgeFile>()
  if (ids.length === 0) return out
  const rows = await tx.named('knowledge.authz.files')<ReadableKnowledgeFile>`
    select id, name, current_version as "currentVersion", project_id as "projectId" from knowledge_files
    where org_id = ${tx.orgId} and id = any(${`{${ids.join(',')}}`}::uuid[]) and status <> 'deleted'`
  const allowed = new Map<string | null, boolean>()
  for (const row of rows) {
    if (!allowed.has(row.projectId)) allowed.set(row.projectId, Boolean((await knowledgeActionsAt(tx, userId, row.projectId))?.has('knowledge.read')))
    if (allowed.get(row.projectId)) out.set(row.id, row)
  }
  return out
}

export function knowledgeResolvers(): ResourceGrantResolver[] {
  return [
    {
      type: KNOWLEDGE_FILE_RESOURCE,
      async resolve(tx, principal, ref) {
        const userId = memberIdOf(principal)
        if (!userId || ref.orgId !== tx.orgId) return null
        const scope = await knowledgeFileScope(tx, userId, ref.id)
        return scope ? narrowed(principal, knowledgeActionsIn(scope)) : null
      },
    },
    {
      type: KNOWLEDGE_PROJECT_RESOURCE,
      async resolve(tx, principal, ref) {
        const userId = memberIdOf(principal)
        if (!userId || ref.orgId !== tx.orgId || !UUID.test(ref.id)) return null
        const scope = await projectScope(tx, userId, ref.id)
        return scope ? narrowed(principal, knowledgeActionsIn(scope)) : null
      },
    },
    {
      type: KNOWLEDGE_LINK_RESOURCE,
      async resolve(tx, principal, ref) {
        const userId = memberIdOf(principal)
        if (!userId || ref.orgId !== tx.orgId || !UUID.test(ref.id)) return null
        const rows = await tx.named('knowledge.authz.link')<{ fileId: string }>`
          select file_id as "fileId" from knowledge_links where id = ${ref.id} and org_id = ${tx.orgId}`
        if (!rows[0]) return null
        const scope = await knowledgeFileScope(tx, userId, rows[0].fileId)
        return scope ? narrowed(principal, knowledgeActionsIn(scope)) : null
      },
    },
    {
      type: KNOWLEDGE_FOLDER_RESOURCE,
      async resolve(tx, principal, ref) {
        const userId = memberIdOf(principal)
        if (!userId || ref.orgId !== tx.orgId) return null
        const folder = await findKnowledgeFolderProject(tx, ref.id)
        if (!folder) return null
        const scope = folder.projectId ? await projectScope(tx, userId, folder.projectId) : { kind: 'org' as const, orgRole: await orgRoleOf(tx, userId) }
        return scope ? narrowed(principal, knowledgeActionsIn(scope)) : null
      },
    },
    {
      type: KNOWLEDGE_ORG_RESOURCE,
      async resolve(tx, principal, ref) {
        const userId = memberIdOf(principal)
        if (!userId || ref.orgId !== tx.orgId || ref.id !== tx.orgId) return null
        return narrowed(principal, knowledgeActionsIn({ kind: 'org', orgRole: await orgRoleOf(tx, userId) }))
      },
    },
  ]
}

/** Register the knowledge resolvers in `registry` (each type once; a registry that has them is left as it is). */
export function registerKnowledgeResolvers(registry: ResourceGrantRegistry = defaultResourceGrants): void {
  for (const resolver of knowledgeResolvers()) if (!registry.get(resolver.type)) registry.register(resolver)
}
