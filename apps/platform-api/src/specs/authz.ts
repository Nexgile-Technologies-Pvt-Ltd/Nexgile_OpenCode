/**
 * Spec project roles, the permission matrix and the one permission check of the specs module (SPC-01 step 3).
 *
 * `authorizeSpecs` is not a second permission path: every decision goes through PLT-04's `decide()` (the route
 * binder's `authorize()`), and the actions of a project come from the `ResourceGrantResolver`s registered here for
 * `spec_project` (and `spec_project_key`, the same project named by its key), `spec` and `spec_document`. A resolver
 * answers the actions of the caller's effective role:
 *
 * - The caller must be a member of the organisation (PLT-04 answers 404 otherwise, before any resolver runs).
 * - The effective role is the higher of the project membership role and what the organisation gives: whoever has the
 *   organisation's right `specs.manage` (an owner, an admin, or by an own role, CTL-3) acts as at least `admin` on every project; a
 *   project with `visibility: 'organisation'` gives every member at least `viewer`. Without the right `specs.work` (an organisation
 *   viewer) a role is capped at `viewer`.
 * - No effective role (a private project the person is not a member of), an archived project, or an id the
 *   organisation does not have: the resolver answers null, which PLT-04 answers 404, so project ids do not leak.
 * - SPJ-2: an organisation owner or admin may also archive any project (`project.delete`, a project owner's right),
 *   and the `spec_project_any` resolver answers for a project whether it is archived or not, so the restore route
 *   is checked the same way (the actions of the role the person has on it) and can say that a project is not archived.
 * - A document shared with the person (EDT-7, `spec_document_shares`) adds the document actions of the share's role
 *   (`viewer` or `commenter`; an organisation `viewer` is capped at `viewer`) to what their project role gives, for
 *   the objects that name it as `sharedDocumentId`: the `spec_document_shared` type (the routes of the document's
 *   own content: its text, its live editing, its comments, suggestions and versions) and the comment, suggestion,
 *   version and attachment types of that document. Never for `spec_document` itself, so routes that read across
 *   documents (links, checks, knowledge) stay with the project role, and never a project action.
 * - A guest of the organisation (SGN-2, `../authz/guest.ts`) is not a member and has no project role. On the documents
 *   given to them they read, and as a Commenter or Approver comment (`actionsOfGuestRole`), for the same objects that a
 *   share counts for, and only on routes that say they admit guests.
 * - Non-person sources (an agent, an automation, an MCP client, a personal API token) act as their person, and their
 *   scopes can only narrow the actions.
 * - A service token (PLT-14) acts with its own organisation role and has no role on any project, whoever made it: an
 *   `admin` token is an Admin of every project, an `editor` or `viewer` token a Viewer of the organisation-wide ones.
 * - A document whose `lock` is `approved` refuses `document.edit` to everyone (SPC-07).
 * - KB-3: the organisation's knowledge project (`spec_projects.kind` `org_knowledge`, which holds the documents of the
 *   organisation's own knowledge notes) gives only the actions on its documents (`ORG_KNOWLEDGE_ACTIONS`): every
 *   member reads them (its visibility is the organisation's), owners and admins edit, comment on and version them, as
 *   `knowledge.manage` lets them manage the organisation's files. It is not a project of people: `findLiveProject`,
 *   `findAnyProject` and the `spec_project*` resolvers do not find it, so its project routes answer 404 to everyone,
 *   and no project list, search or count shows it (`viewableProjectCondition`). Only a document's own resolvers
 *   (`findLiveDocumentProject`) reach it, and `spec_project_events`, the project event stream's, which needs
 *   `document.read` (the same people as `project.view` on a project of people), and `spec_project_demands`: the
 *   organisation's own lists of demands are in it (SCP-7), and its owners and admins change them as its notes.
 * - KNW-3: a private area (`spec_projects.kind` `private`) belongs to one person and to one project. Only that person has a role in
 *   it, while they have one on its project (`privateAccess`); an owner of the organisation has none, and the database shows its
 *   rows to nobody else (the policy `private_area`). As the knowledge project it has documents only, and no list, search or count of projects shows it.
 * - SGN-4: a programme (`spec_projects.kind` `programme`) is a project here in everything: its own members, roles and
 *   visibility decide. Which projects are in it (`programme_projects`) decides nothing, so a role on a programme gives
 *   none on them, and the other way round.
 *
 * - RPL-9: the project of a system that was switched off (`parity_closings`) is read only: everybody has at most the role
 *   Viewer there, in every module, since all of them ask `effectiveRole`. Its Admins still manage its members, and whoever
 *   could archive it still can (`heldWhileReadOnly`), so that somebody can read it in ten years. What a Viewer never reads, such as
 *   what people answered, is read there by the role that somebody holds (`spec_project_record`, for routes that read).
 *
 * - SGN-7: a role for areas (`spec_project_area_members`) is a role on parts of a private project: features with all that is
 *   under them, and what belongs to those. It counts only for somebody without a role on the whole project, and only on a
 *   transaction that is made for such people (`OrgTx.areasOf`: the routes of `../authz/area-routes.ts`, the agent's turns, the
 *   tools) or where a document's own access is asked (`documentAccess`). It gives the actions of `AREA_ACTIONS` at most. What
 *   belongs to the parts is worked out in the database (`area_documents_of`, the migration project_areas), whose policy `area_limit`
 *   hides the rest, so a resolver that finds an object there has found one of theirs.
 *
 * Later issues register their own object types with `registerSpecsResolver` (`spec_suggestion` SPC-04,
 * `spec_comment_thread` and `spec_comment` SPC-05, `spec_document_version` SPC-06, `work_item` SPC-10, …).
 */
import { forNobody, type Db, type OrgTx, type SpecProjectKind, type SqlFragment, type Tx } from '@nexgile/db'
import { SPEC_PROJECT_KEY_PATTERN, SPECS_ACTIONS, SPECS_ROLES, SPECS_SHARE_ROLES, standingOf, type GuestRole, type SpecsAction, type SpecsRole, type SpecsShareRole } from '@nexgile/platform-client'
import type { Action } from '../authz/actions.ts'
import { callerOf, decide, decideGuest, defaultResourceGrants, deniedError, ResourceGrantRegistry, type Caller, scopesOf, type Authorizer, type ResourceGrantResolver, type ResourceRef } from '../authz/authorize.ts'
import { guestDocument, guestProjectRole, guestStay } from '../authz/guest.ts'
import { standingOfEveryRow, standingOfRow, type Who } from '../authz/own-roles.ts'
import { memberAllows, type Standing } from '../authz/policy.ts'
import { scopesCover } from '../authz/scopes.ts'
import type { Principal } from '../http/context.ts'
import { ApiError } from '../http/errors.ts'
import { noteDocumentOpened } from '../knowledge/private/opened.ts'
import { hasAccount } from '../modules/identity/has-account.ts'
import { areasOn } from './areas/reach.ts'
import { projectIdOfKey } from './former-names.ts'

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
 * ACC-2: whether a person of the organisation may set up its AI connections (PLT-04's `secret.org.manage`: owners,
 * admins, and an own role with it), so that the agent's readiness tells them how to fix it. An organisation editor who is a project Admin may not.
 */
export function mayManageOrgAi(who: Who): boolean {
  return memberAllows(who, 'secret.org.manage')
}

/** SPJ-1: whether a person of the organisation may make projects (`specs.project.create`), so may copy one they can view. */
export function mayCreateProjects(who: Who): boolean {
  return memberAllows(who, 'specs.project.create')
}

/** DSI-5: whether a person of the organisation may choose what is read through its connections (`knowledge.connect`). */
export function mayChooseFromConnections(who: Who): boolean {
  return memberAllows(who, 'knowledge.connect')
}

/** SCP-9: whether a person of the organisation may say which repositories new ones are made from, as they say which Git hosts are connected (`git.installation.manage`). */
export function mayManageGit(who: Who): boolean {
  return memberAllows(who, 'git.installation.manage')
}

/** Whether somebody counts as an Admin of every project of the organisation, whether they were let into it or not. */
export const managesProjects = (who: Who | null): boolean => who !== null && memberAllows(who, 'specs.manage')

/** Whether somebody may do more in Specs than look, as far as a project lets them. */
export const worksInSpecs = (who: Who | null): boolean => who !== null && memberAllows(who, 'specs.work')

export function isSpecsRole(value: unknown): value is SpecsRole {
  return typeof value === 'string' && (SPECS_ROLES as readonly string[]).includes(value)
}

export function roleAllowsSpecs(role: SpecsRole, action: SpecsAction): boolean {
  return SPECS_MATRIX[action].includes(role)
}

/** Whether a role writes comments in documents. */
export const commentsInDocuments = (role: SpecsRole | null | undefined): boolean => !!role && roleAllowsSpecs(role, 'document.comment')

/** Changes the project's work items: its Editors and above. */
export const writesWorkItems = (role: SpecsRole | null | undefined): boolean => !!role && roleAllowsSpecs(role, 'workItem.write')

/** Runs the project: its Owners and Admins, who say who is in it and how it works. */
export const runsProject = (role: SpecsRole | null | undefined): boolean => !!role && roleAllowsSpecs(role, 'project.manage')

/** The project is theirs: of its Owners there is always one, and only an Owner makes another. */
export const ownsProject = (role: SpecsRole | null | undefined): boolean => role === 'owner'

/** The same two of a row of `spec_project_members`, in a statement. */
export const runsProjectRow = (tx: Pick<Tx, 'fragment'>, pm = tx.fragment`pm`) => tx.fragment`(${pm}.role = any (${`{${specsRolesWith('project.manage').join(',')}}`}::text[]))`
export const ownsProjectRow = (tx: Pick<Tx, 'fragment'>, pm = tx.fragment`pm`) => tx.fragment`(${pm}.role = 'owner')`
/** A row of `spec_project_members` whose role may do `action` in the project. What the organisation lets the person do comes on top (`combineRoles`). */
export const projectRowMay = (tx: Pick<Tx, 'fragment'>, action: SpecsAction, pm = tx.fragment`pm`) => tx.fragment`(${pm}.role = any (${`{${specsRolesWith(action).join(',')}}`}::text[]))`

/** The roles that have `action`, for a statement that has to ask it of many people or projects at once (RPO-17). */
export function specsRolesWith(action: SpecsAction): SpecsRole[] {
  return SPECS_ROLES.filter((role) => roleAllowsSpecs(role, action))
}

/** The actions of `role`, sorted. */
export function actionsOfSpecsRole(role: SpecsRole): SpecsAction[] {
  return SPECS_ACTIONS.filter((a) => roleAllowsSpecs(role, a)).sort()
}

/**
 * The actions a person has on a project from their effective role and who they are in the organisation, sorted: the role's
 * actions, and `project.delete` for whoever manages the projects of the organisation (SPJ-2: they archive and restore any project of
 * the organisation, while their project role stays at least Admin).
 */
export function specsActionsOf(role: SpecsRole, who: Who | null): SpecsAction[] {
  const actions = actionsOfSpecsRole(role)
  if (managesProjects(who) && !actions.includes('project.delete')) return [...actions, 'project.delete' as const].sort()
  return actions
}

/** The roles a document can be shared with (EDT-7), highest first: the client's list (schemas/specs-shares.ts). */
export { SPECS_SHARE_ROLES }
export type { SpecsShareRole }

/** What a share can give: the document actions of a Commenter at most, never a project action. */
export const DOCUMENT_SHARE_ACTIONS: readonly SpecsAction[] = ['document.read', 'document.comment', 'document.suggest']

export function isSpecsShareRole(value: unknown): value is SpecsShareRole {
  return typeof value === 'string' && (SPECS_SHARE_ROLES as readonly string[]).includes(value)
}

/**
 * The role a share gives a person of the organisation (EDT-7): none outside the organisation, at most `viewer` for
 * somebody who may only look in Specs, as `combineRoles` caps a project role.
 */
export function shareRoleOf(who: Who | null, shareRole: SpecsShareRole | null): SpecsShareRole | null {
  if (!who || !shareRole) return null
  return worksInSpecs(who) ? shareRole : 'viewer'
}

/** The actions a share of `role` gives on its document, sorted. */
export function actionsOfShareRole(role: SpecsShareRole): SpecsAction[] {
  return actionsOfSpecsRole(role).filter((a) => DOCUMENT_SHARE_ACTIONS.includes(a))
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
 * The project role a person has from who they are in the organisation, their project membership and the project's
 * visibility (the rules at the top of this file). Pure: the database reads are in `effectiveRole`.
 */
export function combineRoles(who: Who | null, projectRole: SpecsRole | null, visibility: 'private' | 'organisation'): SpecsRole | null {
  if (!who) return null
  let role = projectRole
  if (managesProjects(who)) role = higherRole(role, 'admin')
  if (visibility === 'organisation') role = higherRole(role, 'viewer')
  if (role && !worksInSpecs(who)) role = lowerRole(role, 'viewer')
  return role
}

/**
 * The SQL condition that a row of `spec_projects` (the alias `p`) is a project or a programme of people: not the organisation's
 * knowledge project (KB-3), and not somebody's private area (KNW-3).
 */
export const ofPeople = (tx: Pick<Tx, 'fragment'>, p = tx.fragment`p`) => tx.fragment`${p}.kind not in ('org_knowledge', 'private')`

/**
 * The SQL condition "`combineRoles(who, pm.role, p.visibility)` is not null" for project lists, where `p` is
 * the project row and `pm` the caller's membership row of it (left joined): whoever manages the projects of the organisation sees every
 * one, anyone else the organisation-wide ones and those they are a member of.
 */
export function viewableProjectCondition(tx: OrgTx, who: Who) {
  // SGN-7: on a transaction made for it, with the projects the person has a role on a part of; `area_limit` shows no more of them
  if (tx.areasOf && !managesProjects(who)) return tx.fragment`(${ofPeople(tx)} and (p.visibility = 'organisation' or pm.role is not null or p.id = any (array(select a.project_id from area_projects_of(area_viewer()) a where ${areasOn(tx.orgId, tx.areasOf)} union all select o.id from guest_own_projects() o (id)))))`
  return wholeProjectCondition(tx, who)
}

/** The same without the projects that the person sees only a part of (SHL-5): for numbers that are about a whole project. */
export function wholeProjectCondition(tx: OrgTx, who: Who) {
  // KB-3: the organisation's knowledge project is never listed, nor (KNW-3) a private area
  if (managesProjects(who)) return ofPeople(tx)
  return tx.fragment`(${ofPeople(tx)} and (p.visibility = 'organisation' or pm.role is not null))`
}

/**
 * A project of people (`project`), a programme of several (`programme`, SGN-4), the organisation's knowledge project of KB-3
 * (`org_knowledge`), or the private area of a person in one of the first two (`private`, KNW-3).
 */
export type { SpecProjectKind }

/**
 * KB-3: the most anyone may do in the organisation's knowledge project: read, comment on, suggest in, edit and version
 * its documents (the organisation's notes), and nothing of a project. Its role decides within this set: owners and
 * admins (its admins) have all of it, other members (its viewers, as an organisation-wide project's) read.
 */
export const ORG_KNOWLEDGE_ACTIONS: ReadonlySet<SpecsAction> = new Set<SpecsAction>([
  'document.read',
  'document.edit',
  'document.suggest',
  'document.comment',
  'suggestion.decide',
  'comment.moderate',
  'version.name',
  'version.restore',
])

/** KNW-3: the most its person may do in a private area: what a note of the organisation gives its owners, and pages of their own. */
export const PRIVATE_AREA_ACTIONS: ReadonlySet<SpecsAction> = ORG_KNOWLEDGE_ACTIONS

/** The actions there are at all in a project of this kind; null: those of the role. */
const ACTIONS_OF_KIND: Partial<Record<SpecProjectKind, ReadonlySet<SpecsAction>>> = { org_knowledge: ORG_KNOWLEDGE_ACTIONS, private: PRIVATE_AREA_ACTIONS }
const isActionOf = (project: SpecsProjectRef, action: SpecsAction): boolean => (project.kind && ACTIONS_OF_KIND[project.kind]?.has(action)) ?? true

export interface SpecsProjectRef {
  id: string
  orgId: string
  visibility: 'private' | 'organisation'
  /** Absent: a project of people. */
  kind?: SpecProjectKind
  /** KNW-3, of a private area: the project it belongs to, and whose it is. */
  area?: { projectId: string; userId: string | null }
}

/** RPL-9: whether the project's system was switched off (parity/closing/service.ts), so that it is read only. */
const READ_ONLY = (tx: OrgTx, projectId: string) =>
  tx.fragment`exists (select 1 from parity_closings c where c.org_id = ${tx.orgId} and c.read_only_project_id = ${projectId} and c.closed_at is not null) as "readOnly"`

/** RPL-9: the SQL condition that a row of `spec_projects` (the alias `p`) is read only: what comes in from outside changes no such project. */
export const readOnlyRow = (tx: Pick<Tx, 'fragment'>, p = tx.fragment`p`) =>
  tx.fragment`exists (select 1 from parity_closings off where off.org_id = ${p}.org_id and off.read_only_project_id = ${p}.id and off.closed_at is not null)`

/** The SQL condition that the project of a row (`project`, null for what is the organisation's) was archived or is read only: nobody asks another system for news of it. */
export const ofClosedProject = (tx: Pick<Tx, 'fragment'>, org: SqlFragment, project: SqlFragment) =>
  tx.fragment`exists (select 1 from spec_projects its where its.org_id = ${org} and its.id = ${project} and (its.archived_at is not null or ${readOnlyRow(tx, tx.fragment`its`)}))`

export async function isReadOnly(tx: OrgTx, projectId: string): Promise<boolean> {
  const [row] = await tx.named('specs.authz.read_only')<{ readOnly: boolean }>`select ${READ_ONLY(tx, projectId)}`
  return row?.readOnly ?? false
}

/** RPL-9: for a write that somebody may do without a role that writes (they are named for it, or it is a Viewer's too): 403 while the project is read only. */
export async function refuseReadOnly(tx: OrgTx, projectId: string): Promise<void> {
  if (await isReadOnly(tx, projectId)) throw new ApiError('forbidden', 'The system of this project was switched off. The project can only be read.', { details: { reason: 'project_read_only' } })
}

/** Whether it is that refusal: nobody's rights are missing, and nothing else can be written there either. */
export const isReadOnlyRefusal = (err: unknown): boolean => err instanceof ApiError && (err.details as { reason?: unknown } | undefined)?.reason === 'project_read_only'

/** RPL-9: what a role keeps on a project that is read only, besides a Viewer's actions. */
const heldWhileReadOnly = (held: SpecsRole): SpecsAction[] => (['members.manage', 'project.delete'] as const).filter((a) => roleAllowsSpecs(held, a))

/**
 * The effective role of `actor` on `project`, read in `tx` (a transaction of `project.orgId`): null when the
 * person is not a member of the organisation (or it is deleted), or has no role on a private project.
 */
export async function effectiveRole(tx: OrgTx, actor: Caller, project: SpecsProjectRef): Promise<SpecsRole | null> {
  return (await effectiveAccess(tx, actor, project)).role
}

/** What somebody is to a project: their role now, and (RPL-9) the one they hold while it is read only (null: it is not). */
export interface ProjectAccess {
  role: SpecsRole | null
  /** Who they are in the organisation; null: no member. */
  who: Standing | null
  heldRole: SpecsRole | null
  /** SGN-7: `role` is for parts of the project only (`AREA_ACTIONS`), on a transaction that shows no more than those. */
  areas?: true
  /** SGN-10: a guest of the organisation, with this role on the whole project (`GUEST_PROJECT_ACTIONS`). */
  guest?: true
}
const NO_ACCESS: ProjectAccess = { role: null, who: null, heldRole: null }
function accessOf(row: { who: Standing; projectRole: SpecsRole | null; readOnly: boolean }, project: SpecsProjectRef): ProjectAccess {
  const role = combineRoles(row.who, row.projectRole, project.visibility)
  return row.readOnly && role ? { role: lowerRole(role, 'viewer'), who: row.who, heldRole: role } : { role, who: row.who, heldRole: null }
}
/** The actions this access gives on the project (`specsActionsOf`), and what the role keeps while it is read only. */
const actionsOfAccess = ({ role, who, heldRole }: ProjectAccess): SpecsAction[] => (role ? [...new Set([...specsActionsOf(role, who), ...(heldRole ? heldWhileReadOnly(heldRole) : [])])].sort() : [])

/** RPL-9: the actions that somebody's role gives on the project also while it is read only: for closing it, and the dates of an archive. */
export async function heldActionsOn(tx: OrgTx, actor: Pick<SpecsActor, 'userId'>, project: SpecsProjectRef): Promise<SpecsAction[]> {
  const { role, heldRole, who, areas } = await effectiveAccess(tx, actor, project)
  return role && !areas ? specsActionsOf(heldRole ?? role, who) : []
}

/** `effectiveRole`, with who the person is in the organisation (null with it when they are not a member). */
export async function effectiveAccess(tx: OrgTx, actor: Caller, project: SpecsProjectRef): Promise<ProjectAccess> {
  if (tx.orgId !== project.orgId) throw new Error('effectiveRole: the transaction is for another organisation')
  if (project.kind === 'private') return privateAccess(tx, actor, project)
  if (actor.serviceRole) return accessOf({ who: standingOf(actor.serviceRole), projectRole: null, readOnly: await isReadOnly(tx, project.id) }, project)
  const rows = await tx.named('specs.authz.role')<{ who: Standing; projectRole: SpecsRole | null; readOnly: boolean }>`
    select ${standingOfRow(tx)} as who, pm.role as "projectRole", ${READ_ONLY(tx, project.id)}
    from memberships m
    join organizations o on o.id = m.org_id
    left join spec_project_members pm on pm.project_id = ${project.id} and pm.user_id = m.user_id
    where m.org_id = ${project.orgId} and m.user_id = ${actor.userId} and o.deleted_at is null and ${hasAccount(tx, tx.fragment`m.user_id`)}`
  const row = rows[0]
  return row ? withAreaRole(tx, actor.userId, project, accessOf(row, project)) : guestAccess(tx, actor.userId, project)
}

/**
 * KNW-3: what somebody has in a private area: its person may write there while they have a role on the project it belongs to (Viewer
 * too: it is theirs), and read when that project is read only; nobody else has anything, whatever they are in the organisation. A person with the
 * organisation's view-only role, one with a role on parts of the project, a guest and a service token have no area.
 */
async function privateAccess(tx: OrgTx, actor: Caller, project: SpecsProjectRef): Promise<ProjectAccess> {
  if (actor.serviceRole || !project.area || project.area.userId !== actor.userId) return NO_ACCESS
  const at = await findLiveProject(tx, project.area.projectId)
  const may = at && (await privateAreaIn(tx, actor.userId, at))
  if (!may) return NO_ACCESS
  // no more than an Editor's organisation role, so that an organisation's owner has nothing here that another person has not
  return { role: may === 'write' ? 'admin' : 'viewer', who: { role: 'editor' }, heldRole: null }
}

/** KNW-3: what the person may do in a private area of their own in the project, whether they have one yet or not; null: they have none there. */
export async function privateAreaIn(tx: OrgTx, userId: string, project: SpecsProjectRef): Promise<'write' | 'read' | null> {
  const { role, who, heldRole, areas, guest } = await effectiveAccess(tx, { userId }, project)
  if (!role || !worksInSpecs(who) || areas || guest) return null
  return heldRole ? 'read' : 'write'
}

/** `access`, or what a role for parts of the project gives when there is no other (SGN-7). The database answers Viewer for a project that is read only. */
async function withAreaRole(tx: OrgTx, userId: string, project: SpecsProjectRef, access: ProjectAccess): Promise<ProjectAccess> {
  const role = access.role === null && tx.areasOf === userId ? await areaRoleOf(tx, userId, project) : null
  return role ? { ...access, role, areas: true } : access
}

/** The most a role for areas gives (SGN-7): what somebody does inside a part. What changes the project, or what belongs to a part, is for people with a role on the whole of it. */
export const AREA_ACTIONS: ReadonlySet<SpecsAction> = new Set<SpecsAction>([
  'project.view',
  'document.read',
  'document.comment',
  'document.suggest',
  'document.edit',
  'suggestion.decide',
  'comment.moderate',
  'version.name',
  'workItem.write',
])

/**
 * The most a guest's role on a whole project gives (SGN-10): the work in it. What is the project's Owners' and Admins' stays
 * theirs, also what an Editor of the organisation does with its repositories.
 */
export const GUEST_PROJECT_ACTIONS: ReadonlySet<SpecsAction> = new Set<SpecsAction>([...AREA_ACTIONS, 'spec.create'])

/** What somebody who is no member has on the project: the role they were given as a guest (SGN-10), or nothing. */
async function guestAccess(tx: OrgTx, userId: string, project: SpecsProjectRef): Promise<ProjectAccess> {
  const role = project.kind === undefined || project.kind === 'project' ? await guestProjectRole(tx, userId, project.id) : null
  return role ? { ...NO_ACCESS, role, guest: true } : NO_ACCESS
}

/** The role `userId` has on parts of the project, with none on the whole of it (`area_projects_of` in the database decides), or null. */
export async function areaRoleOf(tx: OrgTx, userId: string, project: SpecsProjectRef): Promise<SpecsRole | null> {
  if (project.visibility !== 'private' || !areasOn(tx.orgId, userId)) return null
  const rows = await tx.named('specs.authz.area_role')<{ role: string }>`select role from area_projects_of(${userId}) where project_id = ${project.id}`
  return isSpecsRole(rows[0]?.role) ? rows[0].role : null
}

/** The projects `userId` has a role on parts of only, with that role. */
export async function areaRoles(tx: OrgTx, userId: string): Promise<Map<string, SpecsRole>> {
  const rows = await tx.named('specs.authz.area_role')<{ id: string; role: SpecsRole }>`select project_id as id, role from area_projects_of(${userId}) where ${areasOn(tx.orgId, userId)}`
  return new Map(rows.map((r) => [r.id, r.role]))
}

/** Whether a document is in one of the parts a person has a role on (SGN-7): not one that was only shared with them. */
async function inAreasOf(tx: OrgTx, userId: string, documentId: string): Promise<boolean> {
  const [row] = await tx.named('specs.authz.area_document')<{ found: boolean }>`select exists (select 1 from area_documents_of(${userId}) where document_id = ${documentId}) as found`
  return row?.found === true
}

/**
 * `effectiveAccess`, and the role a share of `documentId` gives the person (EDT-7, `shareRoleOf`), in one read: what
 * a resolver of an object of that document needs. `shareRole` is null without a share, or outside the organisation, and
 * at most `viewer` while the project is read only.
 */
export async function effectiveDocumentAccess(
  tx: OrgTx,
  actor: Pick<SpecsActor, 'userId'>,
  project: SpecsProjectRef,
  documentId: string,
): Promise<ProjectAccess & { shareRole: SpecsShareRole | null }> {
  if (tx.orgId !== project.orgId) throw new Error('effectiveDocumentAccess: the transaction is for another organisation')
  if (project.kind === 'private') return { ...(await privateAccess(tx, actor, project)), shareRole: null }
  const rows = await tx.named('specs.authz.role_shared')<{ who: Standing; projectRole: SpecsRole | null; shareRole: SpecsShareRole | null; readOnly: boolean }>`
    select ${standingOfRow(tx)} as who, pm.role as "projectRole", ds.role as "shareRole", ${READ_ONLY(tx, project.id)}
    from memberships m
    join organizations o on o.id = m.org_id
    left join spec_project_members pm on pm.project_id = ${project.id} and pm.user_id = m.user_id
    left join spec_document_shares ds on ds.org_id = m.org_id and ds.document_id = ${documentId} and ds.project_id = ${project.id} and ds.user_id = m.user_id
    where m.org_id = ${project.orgId} and m.user_id = ${actor.userId} and o.deleted_at is null and ${hasAccount(tx, tx.fragment`m.user_id`)}`
  const row = rows[0]
  if (!row) return { ...(await guestAccess(tx, actor.userId, project)), shareRole: null }
  const access = await withAreaRole(tx, actor.userId, project, accessOf(row, project))
  return { ...access, shareRole: row.readOnly && row.shareRole ? shareRoleOf(row.who, 'viewer') : shareRoleOf(row.who, row.shareRole) }
}

/** What a resolver needs to know about the object an id names. */
export interface SpecsTargetInfo {
  projectId: string
  /** A document whose `lock` is `approved` (SPC-07): nobody may edit it. */
  locked?: boolean
  /** IMP-11: a retired feature: nobody suggests a change to it either. */
  retired?: boolean
  /**
   * The document whose shares (EDT-7) count for this object: set by the resolvers of a document's own content (the
   * `spec_document_shared` type, and its comments, suggestions, versions and attachments). Absent: the project role
   * alone decides.
   */
  sharedDocumentId?: string
  /** SGN-7: the document this is, or is of. A role for areas counts only when it is in one of them. */
  documentId?: string
  /** RPL-9: something to read only: while the project is read only, the role that somebody holds counts. */
  record?: true
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * A live (not archived) project of the transaction's organisation, or null. KB-3: the organisation's knowledge project
 * is not one (null), so nothing of a project (its routes, knowledge files, feedback, automations, chats) reaches it. Nor
 * is a private area (KNW-3): what may reach one asks `findLiveKnowledgePlace`.
 */
export async function findLiveProject(tx: OrgTx, projectId: string): Promise<SpecsProjectRef | null> {
  const project = await findLiveDocumentProject(tx, projectId)
  return project && project.kind !== 'org_knowledge' && project.kind !== 'private' ? project : null
}

/** Whether a project was deleted, and is kept for a while: no work begins in it. */
export async function isArchived(tx: OrgTx, projectId: string): Promise<boolean> {
  const rows = await tx.named('specs.authz.archived')`select 1 from spec_projects where id = ${projectId} and org_id = ${tx.orgId} and archived_at is not null`
  return rows.length > 0
}

/** KNW-3: a live project, or a private area that this transaction sees: where knowledge files, notes and folders of a project are. */
export async function findLiveKnowledgePlace(tx: OrgTx, projectId: string): Promise<SpecsProjectRef | null> {
  const project = await findLiveDocumentProject(tx, projectId)
  return project && project.kind !== 'org_knowledge' ? project : null
}

/**
 * KB-3: the live project a document lives in, of either kind (the organisation's knowledge project too), or null:
 * what the resolvers of a document and of its content (comments, suggestions, versions, attachments) read.
 */
export async function findLiveDocumentProject(tx: OrgTx, projectId: string): Promise<SpecsProjectRef | null> {
  if (!UUID.test(projectId)) return null
  const rows = await tx.named('specs.authz.project')<{ id: string; visibility: 'private' | 'organisation'; kind: SpecProjectKind; areaOf: string | null; areaTo: string | null }>`
    select id, visibility, kind, private_of as "areaOf", private_to as "areaTo" from spec_projects where id = ${projectId} and org_id = ${tx.orgId} and archived_at is null`
  const row = rows[0]
  return row ? { id: row.id, orgId: tx.orgId, visibility: row.visibility, kind: row.kind, ...(row.areaOf ? { area: { projectId: row.areaOf, userId: row.areaTo } } : {}) } : null
}

/**
 * Whether somebody who reads the project reads its code as well: which files and lines a rule or an oddity is in. A guest (SGN-10) and
 * somebody with a role on parts of the project (SGN-7) do not: they are told that there is a place in the code, not which.
 */
export async function readsCode(tx: OrgTx, userId: string, projectId: string): Promise<boolean> {
  const project = await findLiveDocumentProject(tx, projectId)
  if (!project) return false
  const { role, areas, guest } = await effectiveAccess(tx, { userId }, project)
  // with no role at all: a service token whose maker has left, or a guest of one document
  return role ? !areas && !guest : (await guestStay(tx, userId)) === null
}

/** RPL-9: a live project that can be changed: what a job writes into it stops when its system is switched off. */
export async function findOpenProject(tx: OrgTx, projectId: string): Promise<SpecsProjectRef | null> {
  const project = await findLiveProject(tx, projectId)
  return project && !(await isReadOnly(tx, project.id)) ? project : null
}

/** #2546: whether a job that waited may still work on its project: it was not archived and its system was not switched off since it was queued. */
export const isStillOpen = (db: Pick<Db, 'withOrg'>, orgId: string, projectId: string): Promise<boolean> =>
  db.withOrg(orgId, async (tx) => (await findOpenProject(tx, projectId)) !== null, { name: 'specs.project.still_open' })

/**
 * SPJ-2: a project of the transaction's organisation, archived or live (not purged yet), or null. Whether an archived
 * one's 30 days are over is the restore's own check (404 then). Never the organisation's knowledge project (KB-3) or a private area (KNW-3).
 */
export async function findAnyProject(tx: OrgTx, projectId: string): Promise<SpecsProjectRef | null> {
  if (!UUID.test(projectId)) return null
  const rows = await tx.named('specs.authz.any_project')<{ id: string; visibility: 'private' | 'organisation'; kind: SpecProjectKind }>`
    select id, visibility, kind from spec_projects p where id = ${projectId} and org_id = ${tx.orgId} and ${ofPeople(tx)}`
  const row = rows[0]
  return row ? { id: row.id, orgId: tx.orgId, visibility: row.visibility, kind: row.kind } : null
}

type FindProject = (tx: OrgTx, projectId: string) => Promise<SpecsProjectRef | null>

/**
 * The specs actions a person has on an object (`info`): their project role's (with SPJ-2's `project.delete` of
 * whoever manages all projects), and a share's of `info.sharedDocumentId` (EDT-7). Null when they have neither (or the
 * project is not there for `findProject`): the object answers 404.
 */
async function specsActionsOn(tx: OrgTx, caller: Caller, info: SpecsTargetInfo, findProject: FindProject = findLiveDocumentProject): Promise<SpecsAction[] | null> {
  const { userId } = caller
  if (tx.guestUserId !== undefined) return guestActionsOn(tx, userId, info)
  const project = await findProject(tx, info.projectId)
  if (!project) return null
  // a document is shared with people, never with a service token
  const { shareRole, ...access } = info.sharedDocumentId && !caller.serviceRole
    ? await effectiveDocumentAccess(tx, { userId }, project, info.sharedDocumentId)
    : { ...(await effectiveAccess(tx, caller, project)), shareRole: null }
  const documentId = info.sharedDocumentId ?? info.documentId
  if (access.areas && documentId && !(await inAreasOf(tx, userId, documentId))) access.role = null
  if (!access.role && !shareRole) return caller.serviceRole ? null : guestActionsOn(tx, userId, info)
  const actions = new Set<SpecsAction>(actionsOfAccess(access))
  if (info.record && access.heldRole) for (const a of specsActionsOf(access.heldRole, access.who)) actions.add(a)
  if (access.areas) for (const a of [...actions]) if (!AREA_ACTIONS.has(a)) actions.delete(a)
  if (access.guest) for (const a of [...actions]) if (!GUEST_PROJECT_ACTIONS.has(a)) actions.delete(a)
  if (shareRole) for (const a of actionsOfShareRole(shareRole)) actions.add(a)
  if (info.locked) actions.delete('document.edit')
  // IMP-11: nobody proposes a change to what the product no longer has
  if (info.retired) actions.delete('document.suggest')
  // KB-3, KNW-3: the organisation's knowledge project and a private area have documents only
  for (const a of [...actions]) if (!isActionOf(project, a)) actions.delete(a)
  if (actions.size === 0) return null
  return [...actions].sort()
}

/** What a guest's role on a document allows there (SGN-2): a Viewer reads; a Commenter and an Approver also comment. */
export function actionsOfGuestRole(role: GuestRole): SpecsAction[] {
  return role === 'viewer' ? ['document.read'] : ['document.comment', 'document.read']
}

/**
 * SGN-2: the actions a guest of the organisation has on an object of a document (`info.sharedDocumentId`), or null. An
 * object of a project (no document) is never a guest's. Reaching this gives nothing by itself: a route admits guests
 * only when its `authz` says so, and `decide()` answers anyone who is not a member 404 before.
 */
async function guestActionsOn(tx: OrgTx, userId: string, info: SpecsTargetInfo): Promise<SpecsAction[] | null> {
  if (!info.sharedDocumentId) return null
  const given = await guestDocument(tx, userId, info.sharedDocumentId)
  return given && actionsOfGuestRole(given.role)
}

/** The actions `principal` has on the object `find` locates, or null (404) when there is none or no role on it. */
async function resolveActions(tx: OrgTx, principal: Principal, info: SpecsTargetInfo | null, findProject: FindProject = findLiveDocumentProject): Promise<ReadonlySet<Action> | null> {
  if (!info) return null
  const caller = callerOf(principal)
  if (!caller) return null
  const allowed = await specsActionsOn(tx, caller, info, findProject)
  if (!allowed) return null
  const scopes = scopesOf(principal)
  const actions = new Set<Action>()
  for (const a of allowed) {
    const name = specsAction(a)
    if (scopes && !scopesCover(scopes, name)) continue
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
 * The resolvers of this issue: a project by id or by key (`GET …/spec-projects/by-key/:key`), a spec, a document;
 * SPJ-2's project archived or not (`POST …/spec-projects/:projectId/restore`); EDT-7's `spec_document_shared`, the
 * same document where a share of it counts too (the routes of its own content); and DOC-3's design category.
 */
export function specsCoreResolvers(): ResourceGrantResolver[] {
  return [
    // KB-3: a project of people only (the organisation's knowledge project answers 404)
    specsResolver('spec_project', async (_tx, id) => ({ projectId: id }), UUID, findLiveProject),
    specsResolver('spec_project_any', async (_tx, id) => ({ projectId: id }), UUID, findAnyProject),
    // RPL-9: what whoever writes in a project reads of it, and reads still when its system was switched off; only routes that read name it
    specsResolver('spec_project_record', async (_tx, id) => ({ projectId: id, record: true }), UUID, findLiveProject),
    // KB-3: the project event stream's project, which may be the organisation's knowledge project: everyone who reads
    // its notes (`document.read`) hears their comments, versions and changes at once, like a project's documents
    specsResolver('spec_project_events', async (_tx, id) => ({ projectId: id }), UUID, findLiveDocumentProject),
    // SCP-7: the lists of demands of a project, and the organisation's own, which are in its knowledge project
    specsResolver('spec_project_demands', async (_tx, id) => ({ projectId: id }), UUID, findLiveDocumentProject),
    specsResolver(
      'spec_project_key',
      async (tx, key) => {
        const projectId = await projectIdOfKey(tx, key)
        return projectId === null ? null : { projectId }
      },
      SPEC_PROJECT_KEY_PATTERN,
      findLiveProject,
    ),
    // A soft-deleted spec still resolves (its restore route needs it); the handlers answer 404 for everything else.
    specsResolver('spec', async (tx, id) => {
      const rows = await tx.named('specs.authz.spec')<{ projectId: string }>`select project_id as "projectId" from specs where id = ${id} and org_id = ${tx.orgId}`
      return rows[0] ? { projectId: rows[0].projectId } : null
    }),
    documentResolver('spec_document', (target) => target),
    documentResolver('spec_document_shared', (target, id) => ({ ...target, sharedDocumentId: id })),
    // DOC-3: a design category, by its project
    specsResolver('spec_design_category', async (tx, id) => {
      const rows = await tx.named('specs.authz.design_category')<{ projectId: string }>`select project_id as "projectId" from spec_design_categories where id = ${id} and org_id = ${tx.orgId}`
      return rows[0] ? { projectId: rows[0].projectId } : null
    }),
  ]
}

/** KNW-3: a page of the project's knowledge that somebody is let to was opened: it cannot be kept private any more, unless it is they who added it. */
function documentResolver(type: string, infoOf: (target: SpecsTargetInfo, id: string) => SpecsTargetInfo): ResourceGrantResolver {
  return {
    type,
    async resolve(tx, principal, ref) {
      if (ref.orgId !== tx.orgId || !UUID.test(ref.id)) return null
      const target = await findDocumentTarget(tx, ref.id)
      const actions = await resolveActions(tx, principal, target && infoOf(target, ref.id))
      if (actions && target?.kind === 'knowledge') {
        const caller = callerOf(principal)
        await noteDocumentOpened(tx, caller && !caller.serviceRole ? caller.userId : null, ref.id)
      }
      return actions
    },
  }
}

/** A live document's project, kind and lock (the lookup of the resolvers of documents), or null. */
async function findDocumentTarget(tx: OrgTx, id: string): Promise<(SpecsTargetInfo & { kind: string }) | null> {
  const rows = await tx.named('specs.authz.document')<{ projectId: string; kind: string; lock: string; deleted: boolean; retired: boolean }>`
    select d.project_id as "projectId", d.kind, d.lock, d.retired_at is not null as retired, (d.deleted_at is not null or s.deleted_at is not null) as deleted
    from spec_documents d left join specs s on s.id = d.spec_id
    where d.id = ${id} and d.org_id = ${tx.orgId}`
  const row = rows[0]
  if (!row || row.deleted) return null
  return { projectId: row.projectId, kind: row.kind, locked: row.lock === 'approved', ...(row.retired ? { retired: true } : {}), documentId: id }
}

/**
 * The actions a caller has on a live document now, narrowed by their token's scopes: for a route whose own `authorize()`
 * asked for less than one of its cases needs (TRC-1: adding a source asks for `specs.document.suggest`, and for
 * `specs.document.edit` when it belongs to no suggestion). Null without any (404).
 */
export async function documentActionsOf(tx: OrgTx, principal: Principal, documentId: string): Promise<{ actions: ReadonlySet<Action>; locked: boolean } | null> {
  const target = await findDocumentTarget(tx, documentId)
  const actions = await resolveActions(tx, principal, target ? { ...target, sharedDocumentId: documentId } : null)
  return actions && target ? { actions, locked: target.locked === true } : null
}

/**
 * Whether a person may edit a document now (SPC-02's ticket `access`): `specs.document.edit` as the `spec_document`
 * resolver grants it (their role on its project, and not locked). False when the document is not there or the
 * person has no role on it. The route itself was authorized with `specs.document.read`.
 */
export async function mayEditDocument(tx: OrgTx, actor: Pick<SpecsActor, 'userId'>, documentId: string): Promise<boolean> {
  return (await documentAccess(tx, actor, documentId)) === 'write'
}

/** SCP-2, KNW-2: whether the note, or a page above it, is for named people and this person is not one of them; the transaction may be anybody's. */
async function isNoteClosedTo(tx: OrgTx, documentId: string, userId: string): Promise<boolean> {
  return (await tx.named('specs.authz.closed_note')`
    select 1 from knowledge_files f where f.org_id = ${tx.orgId} and f.document_id = ${documentId} and f.id = any((select hidden_knowledge_files_of(${userId}::uuid))::uuid[])`).length > 0
}

/**
 * A person's access to a live document now (SPC-02 step 10, the rights check of open connections): `write` with
 * `specs.document.edit`, `read` with `specs.document.read` only, `none` without either (no role on its project, an
 * archived project, a deleted document or spec). With `shares`, a share of the document counts too (EDT-7: the live
 * editing of a shared document, and who may be mentioned in its comments). A role for areas counts when the document is in
 * one of them (SGN-7), on any transaction: it is asked for this one document.
 */
export async function documentAccess(tx: OrgTx, actor: Pick<SpecsActor, 'userId'>, documentId: string, opts: { shares?: boolean } = {}): Promise<'write' | 'read' | 'none'> {
  if (!UUID.test(documentId)) return 'none'
  const principal = { kind: 'user', userId: actor.userId, sessionId: '' } as Principal
  const target = await findDocumentTarget(tx, documentId)
  if (target?.kind === 'knowledge' && (await isNoteClosedTo(tx, documentId, actor.userId))) return 'none'
  const actions = await resolveActions(areasOn(tx.orgId, actor.userId) ? { ...tx, areasOf: actor.userId } : tx, principal, target && opts.shares ? { ...target, sharedDocumentId: documentId } : target)
  if (!actions?.has(specsAction('document.read'))) return 'none'
  return actions.has(specsAction('document.edit')) ? 'write' : 'read'
}

/**
 * The specs actions a person has on a live document, a share of it counted (EDT-7): the `allowed` of a shared
 * document's answer. Empty when they have none (the document or its project is gone, or no role and no share).
 */
export async function documentActions(tx: OrgTx, actor: Pick<SpecsActor, 'userId' | 'scopes'>, documentId: string): Promise<SpecsAction[]> {
  if (!UUID.test(documentId)) return []
  const target = await findDocumentTarget(tx, documentId)
  const actions = target ? await specsActionsOn(tx, { userId: actor.userId }, { ...target, sharedDocumentId: documentId }) : null
  return (actions ?? []).filter((a) => !actor.scopes || actor.scopes.includes(specsAction(a)))
}

/** Register the resolvers of this issue in `registry` (each type once; a registry that has them is left as it is). */
export function registerSpecsResolvers(registry: ResourceGrantRegistry = defaultResourceGrants): void {
  for (const resolver of specsCoreResolvers()) if (!registry.get(resolver.type)) registry.register(resolver)
}

/** 403 from `authorizeSpecs` (PLT-01's `forbidden`). */
export class SpecsForbidden extends ApiError {
  /** `by`: what refused it, the person's role on the project (or the project itself: `isReadOnly`), or what the token was given. */
  constructor(readonly action: SpecsAction, readonly by: 'role' | 'read_only' | 'token' = 'role') {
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
  /** With `documentId`: a share of the document counts too (EDT-7, the `spec_document_shared` type). */
  shared?: boolean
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
  via: ResourceGrantRegistry | Pick<Authorizer, 'check' | 'checkGuest'> = defaultResourceGrants,
): Promise<void> {
  const resource: ResourceRef = target.documentId
    ? { type: target.shared ? 'spec_document_shared' : 'spec_document', id: target.documentId, orgId: tx.orgId }
    : target.specId
      ? { type: 'spec', id: target.specId, orgId: tx.orgId }
      : { type: 'spec_project', id: target.projectId, orgId: tx.orgId }
  const principal = { kind: 'user', userId: actor.userId, sessionId: '' } as Principal
  const on = { orgId: tx.orgId, resource }
  let decision = via instanceof ResourceGrantRegistry ? await decide(tx, principal, specsAction(action), on, via) : await via.check(tx, principal, specsAction(action), on)
  // SGN-2: a guest has no role, only the documents given to them; which routes let a guest in is the binder's to say
  if (!decision.allow && decision.reason === 'not_member' && resource.type === 'spec_document_shared' && actor.source === 'person') {
    decision = via instanceof ResourceGrantRegistry ? (await decideGuest(tx, actor.userId, specsAction(action), on, via)).decision : await via.checkGuest(tx, actor.userId, specsAction(action), on)
  }
  if (!decision.allow) {
    if (decision.status === 404) throw new SpecsNotFound()
    throw new SpecsForbidden(action)
  }
  if (actor.scopes && !actor.scopes.includes(specsAction(action))) throw new SpecsForbidden(action, 'token')
}

/** `authorizeSpecs` with its `via` fixed: the check that code outside this file is handed (SAG-01's job kinds). */
export type SpecsCheck = (tx: OrgTx, actor: SpecsActor, action: SpecsAction, target: SpecsTarget) => Promise<void>

/**
 * `authorizeSpecs` through the app's authorizer when `deps` has one (its registry, and its decisions counted as a
 * route's), else PLT-04's default registry. So only this file reads the authorizer.
 */
export function specsCheckOf(deps?: { authorizer?: Pick<Authorizer, 'check' | 'checkGuest'> }): SpecsCheck {
  const via = deps?.authorizer ?? defaultResourceGrants
  return (tx, actor, action, target) => authorizeSpecs(tx, actor, action, target, via)
}

/** For a route of a person that then works in one of their organisations (SWI-2): whether they may do `action` there; 403 with `message`, or 404, when not. */
export async function requireInOrg(deps: { authorizer: Pick<Authorizer, 'inOrg'> }, principal: Principal, action: Action, orgId: string, message: string): Promise<void> {
  const result = await deps.authorizer.inOrg(principal, action, { orgId }, async () => undefined, { name: 'specs.require_in_org' })
  if (!result.allowed) throw deniedError(result.decision, message)
}

/**
 * The actions `actor` has on a project (for `allowed` in the project's answer), sorted; empty when none. On the
 * organisation's knowledge project (KB-3), only those of `ORG_KNOWLEDGE_ACTIONS`, and in a private area `PRIVATE_AREA_ACTIONS`.
 */
export async function allowedSpecsActions(tx: OrgTx, actor: Caller & Pick<SpecsActor, 'scopes'>, project: SpecsProjectRef): Promise<{ role: SpecsRole | null; allowed: SpecsAction[]; areas?: true; guest?: true }> {
  const access = await effectiveAccess(tx, actor, project)
  const { role, areas, guest } = access
  if (!role) return { role: null, allowed: [] }
  const allowed = actionsOfAccess(access).filter(
    (a) => (!actor.scopes || actor.scopes.includes(specsAction(a))) && isActionOf(project, a) && (!areas || AREA_ACTIONS.has(a)) && (!guest || GUEST_PROJECT_ACTIONS.has(a)),
  )
  return { role, allowed, ...(areas ? { areas } : {}), ...(guest ? { guest } : {}) }
}

export interface ProjectPerson {
  id: string
  name: string | null
  role: SpecsRole
  /** What they may do on the project. */
  actions: ReadonlySet<SpecsAction>
}

/** Everybody with a role on the project, by id: whom somebody can choose for a task there. */
export async function projectPeople(tx: OrgTx, project: SpecsProjectRef): Promise<Map<string, ProjectPerson>> {
  // KNW-3: nobody is given anything to do in a private area
  if (project.kind === 'private') return new Map()
  const rows = await tx.named('specs.authz.people')<{ id: string; name: string | null; who: Standing; projectRole: string | null; readOnly: boolean }>`
    select m.user_id as id, left(u.display_name, 200) as name, ${standingOfEveryRow(tx)} as who, pm.role as "projectRole", ${READ_ONLY(tx, project.id)}
    from memberships m join users u on u.id = m.user_id left join spec_project_members pm on pm.org_id = m.org_id and pm.project_id = ${project.id} and pm.user_id = m.user_id
    where m.org_id = ${tx.orgId} and u.deleted_at is null`
  const out = new Map<string, ProjectPerson>()
  for (const r of rows) {
    const access = accessOf({ ...r, projectRole: isSpecsRole(r.projectRole) ? r.projectRole : null }, project)
    if (access.role) out.set(r.id, { id: r.id, name: r.name, role: access.role, actions: new Set(actionsOfAccess(access)) })
  }
  return out
}

/**
 * Whom a message to everybody who may do `action` on what the project has goes to: the people whose role gives it, and whoever has a role on a part of the
 * project, whichever part that is. Who is told is still asked for each of them (`Notifier`), for the one thing that it is about: with this that is asked about
 * a hundred people, and not about all ten thousand of the organisation.
 */
export async function peopleToTell(tx: OrgTx, projectId: string, action: SpecsAction): Promise<string[]> {
  // who hears of it does not depend on whom the person who did it sees
  return forNobody(tx, async () => {
    const project = await findLiveDocumentProject(tx, projectId)
    if (!project) return []
    if (project.area) return project.area.userId === null ? [] : [project.area.userId]
    const people = [...(await projectPeople(tx, project)).values()].filter((p) => p.actions.has(action)).map((p) => p.id)
    const ofParts = await tx.named('specs.authz.people_of_parts')<{ id: string }>`select distinct user_id as id from spec_project_area_members where org_id = ${tx.orgId} and project_id = ${projectId}`
    return [...new Set([...people, ...ofParts.map((p) => p.id)])]
  })
}
