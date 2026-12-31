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
 * - `knowledge.decide` (SRC-5: whether many files of a source may be marked as withdrawn) for the project's Owners and
 *   Admins, and for an organisation source the organisation's;
 * - one folder (`knowledge_folder`, the folder's id, KB-2) or one source (`knowledge_source`, SRC-1): the rule of where
 *   it lives, as a file.
 *
 * KNW-3: the files of a private area are its person's, who reads and manages them; to everybody else they do not exist, whatever
 * their role. The database hides the area's rows from the others (policy `private_area`), and `privateAccess` gives them no role.
 *
 * A caller without a role there gets null (404), so a project's or a file's existence does not leak; API token and
 * OAuth scopes only narrow the actions. SRC-1: a personal token has its owner's rights; a service token its own role in
 * the organisation and no person's project roles (`KnowledgeCaller`), so an `admin` one manages every project's files,
 * an `editor` or `viewer` one reads those of organisation-wide projects.
 *
 * SCP-2: the files of a list of demands that only named people read are there for them alone, whatever their role. The
 * database hides them from the person of the transaction (policy `limited_people`, migration 0257_contract_scope.sql); what
 * is asked here for somebody else, in a job, is held against the same rule (`isOpenTo`).
 *
 * SRC-6: a role is not enough for a file copied from a document system: the person must be one who may open it there
 * (readers/, the policy `source_readers`). The database takes the others' files away, so to the rules here such a file does
 * not exist (404), for an Owner too. The functions that are asked about a caller look with that caller's eyes, whoever the
 * transaction is for.
 *
 * SRC-8: a file of a source that is shared with some projects is one of the organisation's that only people with a role on one
 * of these may read (404 for others; the policy `shared_with`). Which of them count in one project: ./shared/rule.ts.
 */
import type { FileReader, OrgTx } from '@nexgile/db'
import { standingOf, type OrgRole } from '@nexgile/platform-client'
import type { Action } from '../authz/actions.ts'
import { callerOf as callerOfPrincipal, defaultResourceGrants, scopesOf, type ResourceGrantRegistry, type ResourceGrantResolver } from '../authz/authorize.ts'
import { scopesCover } from '../authz/scopes.ts'
import type { Principal } from '../http/context.ts'
import { combineRoles, effectiveAccess, findLiveKnowledgePlace, findLiveProject, isReadOnly, lowerRole, type SpecsRole } from '../specs/authz.ts'
import { noteFilesOpened } from './private/opened.ts'
import { isFolderShown } from './readers/folders.ts'
import { stillReads, unchecked } from './readers/fresh.ts'
import { countsIn, inScopes, isSourceShown, linkNotShared, ofProject, type KnowledgeReadScopes } from './shared/rule.ts'

export const KNOWLEDGE_ACTION_NAMES = ['knowledge.read', 'knowledge.manage', 'knowledge.decide'] as const
export type KnowledgeAction = (typeof KNOWLEDGE_ACTION_NAMES)[number]

export const KNOWLEDGE_FILE_RESOURCE = 'knowledge_file'
export const KNOWLEDGE_PROJECT_RESOURCE = 'knowledge_project'
/** KNW-3: a project, or the caller's own private area in one: for the routes that keep files, notes and folders in a place. */
export const KNOWLEDGE_PLACE_RESOURCE = 'knowledge_place'
export const KNOWLEDGE_ORG_RESOURCE = 'knowledge_org'
export const KNOWLEDGE_LINK_RESOURCE = 'knowledge_link'
export const KNOWLEDGE_FOLDER_RESOURCE = 'knowledge_folder'
export const KNOWLEDGE_SOURCE_RESOURCE = 'knowledge_source'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const PROJECT_MANAGERS: readonly SpecsRole[] = ['owner', 'admin', 'editor']
const PROJECT_DECIDERS: readonly SpecsRole[] = ['owner', 'admin']
const ORG_MANAGERS: readonly OrgRole[] = ['owner', 'admin']

/**
 * SRC-1: whose rights count: a person's (a session, or a token of theirs), or a service token's own role
 * (`serviceRole`), whoever made it. A plain string is a person's id.
 */
export interface KnowledgeCaller {
  userId: string
  serviceRole?: OrgRole | null
}
type Caller = string | KnowledgeCaller
const callerOf = (caller: Caller): KnowledgeCaller => (typeof caller === 'string' ? { userId: caller } : caller)

/** SRC-6: whose files `caller` sees; a service token's own role opens no file at its source. */
export function readerOfCaller(caller: Caller): FileReader {
  const { userId, serviceRole } = callerOf(caller)
  return serviceRole ? 'nobody' : { userId }
}

/** The caller a principal is, or null for one that is nobody of an organisation. */
export function knowledgeCallerOf(principal: Principal): KnowledgeCaller | null {
  const caller = callerOfPrincipal(principal)
  return caller && { userId: caller.userId, ...(caller.serviceRole && { serviceRole: standingOf(caller.serviceRole).role }) }
}

/** Where a file lives, as far as permissions go. */
export type KnowledgeScope = { kind: 'project'; role: SpecsRole | null; areas?: true } | { kind: 'org'; orgRole: OrgRole | null }

/** The knowledge actions of a caller in `scope`; null when they have no access there (404). Pure: the reads are in the resolvers. */
export function knowledgeActionsIn(scope: KnowledgeScope): Set<KnowledgeAction> | null {
  if (scope.kind === 'project') {
    if (!scope.role) return null
    // SGN-7: a role for a part of the project reads the files its documents and work items use
    if (scope.areas) return new Set<KnowledgeAction>(['knowledge.read'])
    if (PROJECT_DECIDERS.includes(scope.role)) return new Set<KnowledgeAction>(KNOWLEDGE_ACTION_NAMES)
    return new Set<KnowledgeAction>(PROJECT_MANAGERS.includes(scope.role) ? ['knowledge.read', 'knowledge.manage'] : ['knowledge.read'])
  }
  if (!scope.orgRole) return null
  return new Set<KnowledgeAction>(ORG_MANAGERS.includes(scope.orgRole) ? KNOWLEDGE_ACTION_NAMES : ['knowledge.read'])
}

async function orgRoleOf(tx: OrgTx, caller: Caller): Promise<OrgRole | null> {
  const { userId, serviceRole } = callerOf(caller)
  if (serviceRole) return serviceRole
  const rows = await tx.named('knowledge.authz.org_role')<{ role: OrgRole }>`
    select m.role from memberships m join organizations o on o.id = m.org_id
    where m.org_id = ${tx.orgId} and m.user_id = ${userId} and o.deleted_at is null`
  return rows[0]?.role ?? null
}

/** SRC-13: the member whose confirmed address this is: who sends an email or a thread is known by it. */
export async function memberByAddress(tx: OrgTx, address: string): Promise<{ userId: string; role: OrgRole } | null> {
  const [member] = await tx.named('knowledge.authz.by_address')<{ userId: string; role: OrgRole }>`
    select u.id as "userId", m.role from users u join memberships m on m.user_id = u.id and m.org_id = ${tx.orgId}
    where u.primary_email = ${address.trim().toLowerCase()} and u.email_verified and u.deleted_at is null and u.disabled_at is null and u.suspended_at is null`
  return member ?? null
}

/**
 * The scope of a project's files for `caller`, or null when the project is not a live one of the organisation. KNW-3: of a private
 * area too, where only its person has a role; `find: findLiveProject` for what there is only in a project.
 */
async function projectScope(tx: OrgTx, caller: Caller, projectId: string, find = findLiveKnowledgePlace): Promise<KnowledgeScope | null> {
  const project = await find(tx, projectId)
  if (!project) return null
  const { userId, serviceRole } = callerOf(caller)
  if (!serviceRole) {
    const { role, areas } = await effectiveAccess(tx, { userId }, project)
    return areas ? { kind: 'project', role, areas } : { kind: 'project', role }
  }
  if (project.kind === 'private') return { kind: 'project', role: null }
  const role = combineRoles(serviceRole, null, project.visibility)
  // RPL-9: a service token reads the project of a system that was switched off, as everybody does
  return { kind: 'project', role: role && (await isReadOnly(tx, project.id)) ? lowerRole(role, 'viewer') : role }
}

/** KB-2: where a folder lives (its project, null for one of the organisation's own); null when the organisation has no such folder. */
export async function findKnowledgeFolderProject(tx: OrgTx, folderId: string): Promise<{ projectId: string | null } | null> {
  if (!UUID.test(folderId)) return null
  const rows = await tx.named('knowledge.authz.folder')<{ projectId: string | null }>`
    select project_id as "projectId" from knowledge_folders where id = ${folderId} and org_id = ${tx.orgId}`
  return rows[0] ? { projectId: rows[0].projectId } : null
}

/** SRC-1: where a source lives (its project, null for one of the organisation's own files); null when the organisation has no such source. */
export async function findKnowledgeSourceProject(tx: OrgTx, sourceId: string): Promise<{ projectId: string | null } | null> {
  if (!UUID.test(sourceId)) return null
  const rows = await tx.named('knowledge.authz.source')<{ projectId: string | null }>`
    select project_id as "projectId" from knowledge_sources where id = ${sourceId} and org_id = ${tx.orgId}`
  return rows[0] ? { projectId: rows[0].projectId } : null
}

/** An id no account has: what is hidden from it is hidden from everybody who is on no list. */
export const NOBODY = '00000000-0000-0000-0000-000000000000'

/** SCP-2: `knowledge_files` rows (`f`) that no list of demands keeps from `caller`; a service token is nobody by name. */
export const isOpenTo = (tx: OrgTx, caller: Caller) => {
  const { userId, serviceRole } = callerOf(caller)
  const hidden = tx.fragment`((select hidden_knowledge_files_of(${serviceRole ? NOBODY : userId}::uuid))::uuid[])`
  return tx.fragment`f.id <> all (${hidden}) and (f.attached_to is null or f.attached_to <> all (${hidden}))`
}

/**
 * SRC-6.3: what becomes of a file that a person may read as far as is known, when its source did not say just now that it is
 * still so (readers/fresh.ts): 503 `unavailable`, for who can try again, or as if it was not there.
 */
export type WhenUnchecked = 'refuse' | 'leave_out'

/** The scope of `caller` on the file, or null (404) when there is none. */
export async function knowledgeFileScope(tx: OrgTx, caller: Caller, fileId: string, whenUnchecked: WhenUnchecked = 'refuse'): Promise<KnowledgeScope | null> {
  if (!UUID.test(fileId)) return null
  const [file] = await tx.readFilesAs(readerOfCaller(caller), () => tx.named('knowledge.authz.file_for')<{ projectId: string | null; mirrored: boolean; onlyOpenedBy: string | null }>`
    select f.project_id as "projectId", f.access_state = 'mirrored' as mirrored, f.only_opened_by as "onlyOpenedBy" from knowledge_files f where f.id = ${fileId} and f.org_id = ${tx.orgId} and f.status <> 'deleted' and ${isOpenTo(tx, caller)}`)
  if (!file) return null
  const scope: KnowledgeScope | null = file.projectId ? await projectScope(tx, caller, file.projectId) : { kind: 'org', orgRole: await orgRoleOf(tx, caller) }
  if (file.mirrored && scope && knowledgeActionsIn(scope) && !(await stillReads(tx, readerOfCaller(caller), fileId, whenUnchecked))) return null
  // KNW-3: somebody else is let to it, so who added it cannot keep it private any more
  const { userId, serviceRole } = callerOf(caller)
  if (file.onlyOpenedBy !== null && (serviceRole || file.onlyOpenedBy !== userId) && scope && knowledgeActionsIn(scope)) await noteFilesOpened(tx, serviceRole ? null : userId, [fileId])
  return scope
}

/** The knowledge actions of `caller` on a project's files (or, for null, the organisation's own); null (404) without access. */
export async function knowledgeActionsAt(tx: OrgTx, caller: Caller, projectId: string | null): Promise<Set<KnowledgeAction> | null> {
  if (projectId === null) return knowledgeActionsIn({ kind: 'org', orgRole: await orgRoleOf(tx, caller) })
  if (!UUID.test(projectId)) return null
  const scope = await projectScope(tx, caller, projectId)
  return scope ? knowledgeActionsIn(scope) : null
}

/**
 * Whose files a search by `caller` may touch (step 6, checked before the query): the organisation's own files for a
 * member, and `projectId`'s files for anyone with a role on that project (null otherwise).
 */
export async function knowledgeReadScopes(tx: OrgTx, caller: Caller, projectId?: string | null): Promise<KnowledgeReadScopes> {
  const org = Boolean(knowledgeActionsIn({ kind: 'org', orgRole: await orgRoleOf(tx, caller) })?.has('knowledge.read'))
  const project = projectId ? await knowledgeActionsAt(tx, caller, projectId) : null
  return { org, projectId: project?.has('knowledge.read') ? projectId! : null }
}

/**
 * Whether there is a knowledge file with text that `userId` may read for work on the project (its own files and the
 * organisation's): an agent is asked for its sources only then (TRC-1).
 */
export async function hasReadableKnowledge(tx: OrgTx, userId: string, projectId: string): Promise<boolean> {
  const scopes = await knowledgeReadScopes(tx, userId, projectId)
  if (!scopes.org && !scopes.projectId) return false
  const rows = await tx.readFilesAs({ userId }, () => tx.named('knowledge.authz.any_file')<{ found: boolean }>`
    select exists (select 1 from knowledge_files f where f.org_id = ${tx.orgId} and f.status = 'ready' and ${inScopes(tx, scopes, projectId)}
      and ${isOpenTo(tx, userId)}) as found`)
  return rows[0]?.found === true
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
export async function mayOnKnowledgeFile(tx: OrgTx, userId: string, fileId: string, action: KnowledgeAction, whenUnchecked: WhenUnchecked = 'refuse'): Promise<boolean> {
  const scope = await knowledgeFileScope(tx, userId, fileId, whenUnchecked)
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
 * among them, and neither is one whose source could not say just now who may open it (SRC-6.3), unless the caller is about
 * just these files (`whenUnchecked: 'refuse'`). SRC-8: `inProject` takes only those that are this project's or, of the organisation's, count in it: what may be
 * named anew there. `countingIn` is for what rests on a file already, which may have moved to another project since: only a
 * file of a source that is not shared with the project (any more) is left out. `places`: whether they read the files of a project, or the organisation's
 * own (null), where the caller knows it already.
 */
export async function readableKnowledgeFiles(tx: OrgTx, userId: string, fileIds: readonly string[], opts: { inProject?: string; countingIn?: string; whenUnchecked?: WhenUnchecked; places?: ReadonlyMap<string | null, boolean> } = {}): Promise<Map<string, ReadableKnowledgeFile>> {
  const ids = [...new Set(fileIds)].filter((id) => UUID.test(id))
  const out = new Map<string, ReadableKnowledgeFile>()
  if (ids.length === 0) return out
  const rows = await tx.readFilesAs({ userId }, () => tx.named('knowledge.authz.files')<ReadableKnowledgeFile & { mirrored: boolean }>`
    select f.id, f.name, f.current_version as "currentVersion", f.project_id as "projectId", f.access_state = 'mirrored' as mirrored from knowledge_files f
    where f.org_id = ${tx.orgId} and f.id = any(${`{${ids.join(',')}}`}::uuid[]) and f.status <> 'deleted' and ${isOpenTo(tx, userId)} and ${opts.inProject === undefined ? countsIn(tx, opts.countingIn ?? null) : ofProject(tx, opts.inProject)}`)
  const allowed = new Map<string | null, boolean>(opts.places)
  const toCheck: string[] = []
  for (const { mirrored, ...row } of rows) {
    if (!allowed.has(row.projectId)) allowed.set(row.projectId, Boolean((await knowledgeActionsAt(tx, userId, row.projectId))?.has('knowledge.read')))
    if (!allowed.get(row.projectId)) continue
    out.set(row.id, row)
    if (mirrored) toCheck.push(row.id)
  }
  for (const id of (await unchecked(tx, { userId }, toCheck, opts.whenUnchecked ?? 'leave_out')).keys()) out.delete(id)
  return out
}

export function knowledgeResolvers(): ResourceGrantResolver[] {
  return [
    {
      type: KNOWLEDGE_FILE_RESOURCE,
      async resolve(tx, principal, ref) {
        const caller = knowledgeCallerOf(principal)
        if (!caller || ref.orgId !== tx.orgId) return null
        const scope = await knowledgeFileScope(tx, caller, ref.id)
        return scope ? narrowed(principal, knowledgeActionsIn(scope)) : null
      },
    },
    {
      type: KNOWLEDGE_PROJECT_RESOURCE,
      async resolve(tx, principal, ref) {
        const caller = knowledgeCallerOf(principal)
        if (!caller || ref.orgId !== tx.orgId || !UUID.test(ref.id)) return null
        const scope = await projectScope(tx, caller, ref.id, findLiveProject)
        return scope ? narrowed(principal, knowledgeActionsIn(scope)) : null
      },
    },
    {
      type: KNOWLEDGE_PLACE_RESOURCE,
      async resolve(tx, principal, ref) {
        const caller = knowledgeCallerOf(principal)
        if (!caller || ref.orgId !== tx.orgId || !UUID.test(ref.id)) return null
        const scope = await projectScope(tx, caller, ref.id)
        return scope ? narrowed(principal, knowledgeActionsIn(scope)) : null
      },
    },
    {
      type: KNOWLEDGE_LINK_RESOURCE,
      async resolve(tx, principal, ref) {
        const caller = knowledgeCallerOf(principal)
        if (!caller || ref.orgId !== tx.orgId || !UUID.test(ref.id)) return null
        const rows = await tx.readFilesAs(readerOfCaller(caller), () => tx.named('knowledge.authz.link')<{ fileId: string }>`
          select file_id as "fileId" from knowledge_links where id = ${ref.id} and org_id = ${tx.orgId}`)
        // SRC-8: a link to a file that is not shared with its target's project any more can still be taken away there, so who
        // reads that project may name the link. The file stays closed: the route says what it is about to nobody
        const gone = await linkNotShared(tx, ref.id)
        if (gone) {
          const place = await projectScope(tx, caller, gone.projectId)
          return place ? narrowed(principal, knowledgeActionsIn(place)) : null
        }
        if (!rows[0]) return null
        const scope = await knowledgeFileScope(tx, caller, rows[0].fileId)
        return scope ? narrowed(principal, knowledgeActionsIn(scope)) : null
      },
    },
    {
      type: KNOWLEDGE_FOLDER_RESOURCE,
      async resolve(tx, principal, ref) {
        const caller = knowledgeCallerOf(principal)
        if (!caller || ref.orgId !== tx.orgId) return null
        const folder = await findKnowledgeFolderProject(tx, ref.id)
        if (!folder || !(await tx.readFilesAs(readerOfCaller(caller), () => isFolderShown(tx, ref.id, folder.projectId)))) return null
        const scope = folder.projectId ? await projectScope(tx, caller, folder.projectId) : { kind: 'org' as const, orgRole: await orgRoleOf(tx, caller) }
        return scope ? narrowed(principal, knowledgeActionsIn(scope)) : null
      },
    },
    {
      type: KNOWLEDGE_SOURCE_RESOURCE,
      async resolve(tx, principal, ref) {
        const caller = knowledgeCallerOf(principal)
        if (!caller || ref.orgId !== tx.orgId) return null
        const source = await findKnowledgeSourceProject(tx, ref.id)
        // SRC-8: of a shared source of other projects nobody is told that it is there
        if (source && !(await tx.readFilesAs(readerOfCaller(caller), () => isSourceShown(tx, ref.id)))) return null
        return source ? narrowed(principal, await knowledgeActionsAt(tx, caller, source.projectId)) : null
      },
    },
    {
      type: KNOWLEDGE_ORG_RESOURCE,
      async resolve(tx, principal, ref) {
        const caller = knowledgeCallerOf(principal)
        if (!caller || ref.orgId !== tx.orgId || ref.id !== tx.orgId) return null
        return narrowed(principal, knowledgeActionsIn({ kind: 'org', orgRole: await orgRoleOf(tx, caller) }))
      },
    },
  ]
}

/** Register the knowledge resolvers in `registry` (each type once; a registry that has them is left as it is). */
export function registerKnowledgeResolvers(registry: ResourceGrantRegistry = defaultResourceGrants): void {
  for (const resolver of knowledgeResolvers()) if (!registry.get(resolver.type)) registry.register(resolver)
}
