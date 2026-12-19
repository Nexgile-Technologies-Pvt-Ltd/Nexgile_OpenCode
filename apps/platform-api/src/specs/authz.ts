/**
 * Spec project roles, the permission matrix and the one permission check of the specs module (SPC-01 step 3).
 *
 * `authorizeSpecs` is not a second permission path: every decision goes through PLT-04's `decide()` (the route
 * binder's `authorize()`), and the actions of a project come from the `ResourceGrantResolver`s registered here for
 * `spec_project` (and `spec_project_key`, the same project named by its key), `spec` and `spec_document`. A resolver
 * answers the actions of the caller's effective role:
 *
 * - The caller must be a member of the organisation (PLT-04 answers 404 otherwise, before any resolver runs).
 * - The effective role is the higher of the project membership role and what the organisation gives: an
 *   organisation owner or admin acts as at least `admin` on every project; a project with `visibility:
 *   'organisation'` gives every member at least `viewer`. An organisation `viewer` is capped at `viewer`.
 * - No effective role (a private project the person is not a member of), an archived project, or an id the
 *   organisation does not have: the resolver answers null, which PLT-04 answers 404, so project ids do not leak.
 * - SPJ-2: an organisation owner or admin may also archive any project (`project.delete`, a project owner's right),
 *   and the `spec_project_any` resolver answers for a project whether it is archived or not, so the restore route
 *   is checked the same way (the actions of the role the person has on it) and can say that a project is not archived.
 * - Non-person sources (an agent, an automation, an MCP client, an API token) act as their person, and their
 *   scopes can only narrow the actions.
 * - A document whose `lock` is `approved` refuses `document.edit` to everyone (SPC-07).
 *
 * Later issues register their own object types with `registerSpecsResolver` (`spec_suggestion` SPC-04,
 * `spec_comment_thread` and `spec_comment` SPC-05, `spec_document_version` SPC-06, `work_item` SPC-10, …).
 */
import type { OrgTx } from '@nexgile/db'
import { SPEC_PROJECT_KEY_PATTERN, SPECS_ACTIONS, SPECS_ROLES, type OrgRole, type SpecsAction, type SpecsRole } from '@nexgile/platform-client'
import type { Action } from '../authz/actions.ts'
import { decide, defaultResourceGrants, memberIdOf, ResourceGrantRegistry, scopesOf, type Authorizer, type ResourceGrantResolver, type ResourceRef } from '../authz/authorize.ts'
import { roleAllows } from '../authz/policy.ts'
import type { Principal } from '../http/context.ts'
import { ApiError } from '../http/errors.ts'

/** Project roles (highest first) and project actions: the client's lists (packages/platform-client/src/schemas/specs.ts). */
export { SPECS_ACTIONS, SPECS_ROLES }
export type { SpecsAction, SpecsRole }

/** The PLT-04 action of a specs action: `specs.<action>`. */
export type SpecsAuthzAction = `specs.${SpecsAction}`
export const specsAction = (action: SpecsAction): SpecsAuthzAction & Action => `specs.${action}` as SpecsAuthzAction & Action

export type SpecsSource = 'person' | 'agent' | 'automation' | 'mcp' | 'api'

export interface SpecsActor {
  /** The person the call acts for: the person who asked the agent, the automation's run-as person, the MCP user, the token's owner. */
  userId: string
  source: SpecsSource
  sourceRef?: string
  /**
   * The MCP client a call of source `mcp` came through (HND-01): its registered name (HND-06's client, or a personal
   * API token's name). The item history and comments show it as "via <name>".
   */
  clientName?: string
  /** API token or agent scopes (PLT-14): `specs.<action>` names; they only narrow the role's actions. */
  scopes?: readonly string[]
  /** Set by SAG-04 on the actor of an automation run; copied to activity rows. */
  chainDepth?: number
}

const ALL: readonly SpecsRole[] = SPECS_ROLES
const COMMENTERS: readonly SpecsRole[] = ['owner', 'admin', 'editor', 'commenter']
const EDITORS: readonly SpecsRole[] = ['owner', 'admin', 'editor']
const ADMINS: readonly SpecsRole[] = ['owner', 'admin']
const OWNER: readonly SpecsRole[] = ['owner']

/** The matrix of SPC-01 step 3. `phase.approve` and `phase.reopen` follow the spec's approval policy (SPC-07); this is its default. */
export const SPECS_MATRIX: Readonly<Record<SpecsAction, readonly SpecsRole[]>> = {
  'project.view': ALL,
  'document.read': ALL,
  'document.comment': COMMENTERS,
  'document.suggest': COMMENTERS,
  'document.edit': EDITORS,
  'suggestion.decide': EDITORS,
  'comment.moderate': EDITORS,
  'spec.create': EDITORS,
  'version.name': EDITORS,
  'workItem.write': EDITORS,
  'repo.export': EDITORS,
  'spec.delete': ADMINS,
  'version.restore': ADMINS,
  'workItem.delete': ADMINS,
  'repo.import': ADMINS,
  'members.manage': ADMINS,
  'repositories.manage': ADMINS,
  'project.manage': ADMINS,
  'project.delete': OWNER,
  'phase.approve': ADMINS,
  'phase.reopen': ADMINS,
}

const RANK: Readonly<Record<SpecsRole, number>> = { owner: 5, admin: 4, editor: 3, commenter: 2, viewer: 1 }

/**
 * ACC-2: whether a person of the organisation may set up its AI connections (PLT-04's `secret.org.manage`: owners and
 * admins), so that the agent's readiness tells them how to fix it. An organisation editor who is a project Admin may not.
 */
export function mayManageOrgAi(orgRole: OrgRole): boolean {
  return roleAllows(orgRole, 'secret.org.manage')
}

export function isSpecsRole(value: unknown): value is SpecsRole {
  return typeof value === 'string' && (SPECS_ROLES as readonly string[]).includes(value)
}

export function roleAllowsSpecs(role: SpecsRole, action: SpecsAction): boolean {
  return SPECS_MATRIX[action].includes(role)
}

/** The actions of `role`, sorted. */
export function actionsOfSpecsRole(role: SpecsRole): SpecsAction[] {
  return SPECS_ACTIONS.filter((a) => roleAllowsSpecs(role, a)).sort()
}

/**
 * The actions a person has on a project from their effective role and their organisation role, sorted: the role's
 * actions, and `project.delete` for an organisation owner or admin (SPJ-2: they archive and restore any project of
 * the organisation, while their project role stays at least Admin).
 */
export function specsActionsOf(role: SpecsRole, orgRole: OrgRole | null): SpecsAction[] {
  const actions = actionsOfSpecsRole(role)
  if ((orgRole === 'owner' || orgRole === 'admin') && !actions.includes('project.delete')) return [...actions, 'project.delete' as const].sort()
  return actions
}

/** The higher of two roles (null counts as no role). */
export function higherRole(a: SpecsRole | null, b: SpecsRole | null): SpecsRole | null {
  if (!a) return b
  if (!b) return a
  return RANK[a] >= RANK[b] ? a : b
}

/** The lower of two roles. */
export function lowerRole(a: SpecsRole, b: SpecsRole): SpecsRole {
  return RANK[a] <= RANK[b] ? a : b
}

/**
 * The project role a person has from their organisation role, their project membership and the project's
 * visibility (the rules at the top of this file). Pure: the database reads are in `effectiveRole`.
 */
export function combineRoles(orgRole: OrgRole | null, projectRole: SpecsRole | null, visibility: 'private' | 'organisation'): SpecsRole | null {
  if (!orgRole) return null
  let role = projectRole
  if (orgRole === 'owner' || orgRole === 'admin') role = higherRole(role, 'admin')
  if (visibility === 'organisation') role = higherRole(role, 'viewer')
  if (role && orgRole === 'viewer') role = lowerRole(role, 'viewer')
  return role
}

/**
 * The SQL condition "`combineRoles(orgRole, pm.role, p.visibility)` is not null" for project lists, where `p` is
 * the project row and `pm` the caller's membership row of it (left joined): an organisation owner or admin sees every
 * project, anyone else the organisation-wide ones and those they are a member of.
 */
export function viewableProjectCondition(tx: OrgTx, orgRole: OrgRole) {
  if (orgRole === 'owner' || orgRole === 'admin') return tx.fragment`true`
  return tx.fragment`(p.visibility = 'organisation' or pm.role is not null)`
}

export interface SpecsProjectRef {
  id: string
  orgId: string
  visibility: 'private' | 'organisation'
}

/**
 * The effective role of `actor` on `project`, read in `tx` (a transaction of `project.orgId`): null when the
 * person is not a member of the organisation (or it is deleted), or has no role on a private project.
 */
export async function effectiveRole(tx: OrgTx, actor: Pick<SpecsActor, 'userId'>, project: SpecsProjectRef): Promise<SpecsRole | null> {
  return (await effectiveAccess(tx, actor, project)).role
}

/** `effectiveRole`, with the person's organisation role (null with it when they are not a member). */
export async function effectiveAccess(tx: OrgTx, actor: Pick<SpecsActor, 'userId'>, project: SpecsProjectRef): Promise<{ role: SpecsRole | null; orgRole: OrgRole | null }> {
  if (tx.orgId !== project.orgId) throw new Error('effectiveRole: the transaction is for another organisation')
  const rows = await tx.named('specs.authz.role')<{ orgRole: OrgRole; projectRole: SpecsRole | null }>`
    select m.role as "orgRole", pm.role as "projectRole"
    from memberships m
    join organizations o on o.id = m.org_id
    left join spec_project_members pm on pm.project_id = ${project.id} and pm.user_id = m.user_id
    where m.org_id = ${project.orgId} and m.user_id = ${actor.userId} and o.deleted_at is null`
  const row = rows[0]
  if (!row) return { role: null, orgRole: null }
  return { role: combineRoles(row.orgRole, row.projectRole, project.visibility), orgRole: row.orgRole }
}

/** What a resolver needs to know about the object an id names. */
export interface SpecsTargetInfo {
  projectId: string
  /** A document whose `lock` is `approved` (SPC-07): nobody may edit it. */
  locked?: boolean
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** A live (not archived) project of the transaction's organisation, or null. */
export async function findLiveProject(tx: OrgTx, projectId: string): Promise<SpecsProjectRef | null> {
  if (!UUID.test(projectId)) return null
  const rows = await tx.named('specs.authz.project')<{ id: string; visibility: 'private' | 'organisation' }>`
    select id, visibility from spec_projects where id = ${projectId} and org_id = ${tx.orgId} and archived_at is null`
  const row = rows[0]
  return row ? { id: row.id, orgId: tx.orgId, visibility: row.visibility } : null
}

/**
 * SPJ-2: a project of the transaction's organisation, archived or live (not purged yet), or null. Whether an archived
 * one's 30 days are over is the restore's own check (404 then).
 */
export async function findAnyProject(tx: OrgTx, projectId: string): Promise<SpecsProjectRef | null> {
  if (!UUID.test(projectId)) return null
  const rows = await tx.named('specs.authz.any_project')<{ id: string; visibility: 'private' | 'organisation' }>`
    select id, visibility from spec_projects where id = ${projectId} and org_id = ${tx.orgId}`
  const row = rows[0]
  return row ? { id: row.id, orgId: tx.orgId, visibility: row.visibility } : null
}

/** The actions `principal` has on the object `find` locates, or null (404) when there is none or no role on it. */
async function resolveActions(tx: OrgTx, principal: Principal, info: SpecsTargetInfo | null, findProject: (tx: OrgTx, projectId: string) => Promise<SpecsProjectRef | null> = findLiveProject): Promise<ReadonlySet<Action> | null> {
  if (!info) return null
  const userId = memberIdOf(principal)
  if (!userId) return null
  const project = await findProject(tx, info.projectId)
  if (!project) return null
  const { role, orgRole } = await effectiveAccess(tx, { userId }, project)
  if (!role) return null
  const scopes = scopesOf(principal)
  const actions = new Set<Action>()
  for (const a of specsActionsOf(role, orgRole)) {
    if (info.locked && a === 'document.edit') continue
    const name = specsAction(a)
    if (scopes && !scopes.includes(name)) continue
    actions.add(name)
  }
  return actions
}

/**
 * A resolver for one object type of the specs module, from a lookup of the object's project (and lock). `idPattern`
 * is what an id of the type looks like (a UUID unless said otherwise); any other id answers null (404) unread.
 */
export function specsResolver(
  type: string,
  find: (tx: OrgTx, id: string) => Promise<SpecsTargetInfo | null>,
  idPattern: RegExp = UUID,
  findProject?: (tx: OrgTx, projectId: string) => Promise<SpecsProjectRef | null>,
): ResourceGrantResolver {
  return {
    type,
    async resolve(tx, principal, ref: ResourceRef) {
      if (ref.orgId !== tx.orgId || !idPattern.test(ref.id)) return null
      return resolveActions(tx, principal, await find(tx, ref.id), findProject)
    },
  }
}

/**
 * Register the resolver of an object type that lives in a spec project: `findProjectId` returns the project id of
 * the object in the transaction's organisation (one indexed query), or null when the organisation has no such
 * object. A second registration of a type throws (PLT-04).
 */
export function registerSpecsResolver(
  type: string,
  findProjectId: (tx: OrgTx, id: string) => Promise<string | null>,
  registry: ResourceGrantRegistry = defaultResourceGrants,
): void {
  registry.register(
    specsResolver(type, async (tx, id) => {
      const projectId = await findProjectId(tx, id)
      return projectId ? { projectId } : null
    }),
  )
}

/**
 * The resolvers of this issue: a project by id or by key (`GET …/spec-projects/by-key/:key`), a spec, a document; and
 * SPJ-2's project archived or not (`POST …/spec-projects/:projectId/restore`).
 */
export function specsCoreResolvers(): ResourceGrantResolver[] {
  return [
    specsResolver('spec_project', async (_tx, id) => ({ projectId: id })),
    specsResolver('spec_project_any', async (_tx, id) => ({ projectId: id }), UUID, findAnyProject),
    specsResolver(
      'spec_project_key',
      async (tx, key) => {
        const rows = await tx.named('specs.authz.project_key')<{ id: string }>`select id from spec_projects where org_id = ${tx.orgId} and key = ${key} and archived_at is null`
        return rows[0] ? { projectId: rows[0].id } : null
      },
      SPEC_PROJECT_KEY_PATTERN,
    ),
    // A soft-deleted spec still resolves (its restore route needs it); the handlers answer 404 for everything else.
    specsResolver('spec', async (tx, id) => {
      const rows = await tx.named('specs.authz.spec')<{ projectId: string }>`select project_id as "projectId" from specs where id = ${id} and org_id = ${tx.orgId}`
      return rows[0] ? { projectId: rows[0].projectId } : null
    }),
    specsResolver('spec_document', findDocumentTarget),
  ]
}

/** A live document's project and lock (the `spec_document` resolver's lookup), or null. */
async function findDocumentTarget(tx: OrgTx, id: string): Promise<SpecsTargetInfo | null> {
  const rows = await tx.named('specs.authz.document')<{ projectId: string; lock: string; deleted: boolean }>`
    select d.project_id as "projectId", d.lock, (d.deleted_at is not null or s.deleted_at is not null) as deleted
    from spec_documents d left join specs s on s.id = d.spec_id
    where d.id = ${id} and d.org_id = ${tx.orgId}`
  const row = rows[0]
  if (!row || row.deleted) return null
  return { projectId: row.projectId, locked: row.lock === 'approved' }
}

/**
 * Whether a person may edit a document now (SPC-02's ticket `access`): `specs.document.edit` as the `spec_document`
 * resolver grants it (their role on its project, and not locked). False when the document is not there or the
 * person has no role on it. The route itself was authorized with `specs.document.read`.
 */
export async function mayEditDocument(tx: OrgTx, actor: Pick<SpecsActor, 'userId'>, documentId: string): Promise<boolean> {
  return (await documentAccess(tx, actor, documentId)) === 'write'
}

/**
 * A person's access to a live document now (SPC-02 step 10, the rights check of open connections): `write` with
 * `specs.document.edit`, `read` with `specs.document.read` only, `none` without either (no role on its project, an
 * archived project, a deleted document or spec).
 */
export async function documentAccess(tx: OrgTx, actor: Pick<SpecsActor, 'userId'>, documentId: string): Promise<'write' | 'read' | 'none'> {
  if (!UUID.test(documentId)) return 'none'
  const principal = { kind: 'user', userId: actor.userId, sessionId: '' } as Principal
  const actions = await resolveActions(tx, principal, await findDocumentTarget(tx, documentId))
  if (!actions?.has(specsAction('document.read'))) return 'none'
  return actions.has(specsAction('document.edit')) ? 'write' : 'read'
}

/** Register the resolvers of this issue in `registry` (each type once; a registry that has them is left as it is). */
export function registerSpecsResolvers(registry: ResourceGrantRegistry = defaultResourceGrants): void {
  for (const resolver of specsCoreResolvers()) if (!registry.get(resolver.type)) registry.register(resolver)
}

/** 403 from `authorizeSpecs` (PLT-01's `forbidden`). */
export class SpecsForbidden extends ApiError {
  constructor(readonly action: SpecsAction) {
    super('forbidden')
    this.name = 'SpecsForbidden'
  }
}

/** 404 from `authorizeSpecs` (PLT-01's `not_found`): no such object in the organisation, or no access to its project. */
export class SpecsNotFound extends ApiError {
  constructor() {
    super('not_found')
    this.name = 'SpecsNotFound'
  }
}

export interface SpecsTarget {
  projectId: string
  specId?: string
  documentId?: string
}

/**
 * The check for code that is not a route (SPC-02's socket, HND-01): the same decision as a route's
 * `authz: { action: 'specs.<action>', resource }`, on the caller's transaction of `tx.orgId`. The most specific
 * object of `target` is checked. Throws `SpecsNotFound` (404) or `SpecsForbidden` (403). `via` is a registry of
 * resource grants, or the app's authorizer (`deps.authorizer`: its registry, and its decisions counted as a route's).
 */
export async function authorizeSpecs(
  tx: OrgTx,
  actor: SpecsActor,
  action: SpecsAction,
  target: SpecsTarget,
  via: ResourceGrantRegistry | Pick<Authorizer, 'check'> = defaultResourceGrants,
): Promise<void> {
  const resource: ResourceRef = target.documentId
    ? { type: 'spec_document', id: target.documentId, orgId: tx.orgId }
    : target.specId
      ? { type: 'spec', id: target.specId, orgId: tx.orgId }
      : { type: 'spec_project', id: target.projectId, orgId: tx.orgId }
  const principal = { kind: 'user', userId: actor.userId, sessionId: '' } as Principal
  const on = { orgId: tx.orgId, resource }
  const decision = via instanceof ResourceGrantRegistry ? await decide(tx, principal, specsAction(action), on, via) : await via.check(tx, principal, specsAction(action), on)
  if (!decision.allow) {
    if (decision.status === 404) throw new SpecsNotFound()
    throw new SpecsForbidden(action)
  }
  if (actor.scopes && !actor.scopes.includes(specsAction(action))) throw new SpecsForbidden(action)
}

/** `authorizeSpecs` with its `via` fixed: the check that code outside this file is handed (SAG-01's job kinds). */
export type SpecsCheck = (tx: OrgTx, actor: SpecsActor, action: SpecsAction, target: SpecsTarget) => Promise<void>

/**
 * `authorizeSpecs` through the app's authorizer when `deps` has one (its registry, and its decisions counted as a
 * route's), else PLT-04's default registry. So only this file reads the authorizer.
 */
export function specsCheckOf(deps?: { authorizer?: Pick<Authorizer, 'check'> }): SpecsCheck {
  const via = deps?.authorizer ?? defaultResourceGrants
  return (tx, actor, action, target) => authorizeSpecs(tx, actor, action, target, via)
}

/** The actions `actor` has on a project (for `allowed` in the project's answer), sorted; empty when none. */
export async function allowedSpecsActions(tx: OrgTx, actor: Pick<SpecsActor, 'userId' | 'scopes'>, project: SpecsProjectRef): Promise<{ role: SpecsRole | null; allowed: SpecsAction[] }> {
  const { role, orgRole } = await effectiveAccess(tx, actor, project)
  if (!role) return { role: null, allowed: [] }
  const allowed = specsActionsOf(role, orgRole).filter((a) => !actor.scopes || actor.scopes.includes(specsAction(a)))
  return { role, allowed }
}
