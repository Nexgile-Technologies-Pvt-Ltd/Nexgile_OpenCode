/**
 * Who sees a security finding (IMP-10), in one place: the project's security contacts, the rule `visibleTo` in SQL, and
 * the reads for a person that go through it. `findings.ts` has the changes and the routes, and the rule in words.
 */
import type { OrgTx } from '@nexgile/db'
import { SECURITY_FINDING_LIMITS, type SecurityFindingEvidence, type SecurityFindingKind, type SecurityFindingSeverity, type SecurityFindingState } from '@nexgile/platform-client'
import { defaultResourceGrants, memberIdOf, type ResourceGrantRegistry, type ResourceGrantResolver } from '../authz/authorize.ts'
import { isOwnerRow, memberMay, type Standing, standingOfRow } from '../authz/own-roles.ts'
import { ApiError } from '../http/errors.ts'
import { combineRoles, effectiveAccess, findLiveProject, ownsProjectRow, specsActionsOf, specsResolver, type SpecsRole } from './authz.ts'
import { uuidArray } from './work-items/rules.ts'

const L = SECURITY_FINDING_LIMITS

// ── contacts ────────────────────────────────────────────────────────────────

export interface Person {
  userId: string
  displayName: string | null
}

export interface Contact extends Person {
  /** Their role lets them change a finding and its people (Commenter or above). */
  mayChange: boolean
}

export interface ContactSet {
  people: Contact[]
  /** `named`: a project Owner named them; `owners`: nobody named is there, so the Owners are the contacts. */
  source: 'named' | 'owners'
}

/** SQL: the membership `m` (with its project membership `pm`) has a role on the project `p`, as `combineRoles` says. */
const hasRole = (tx: OrgTx) => tx.fragment`(${memberMay(tx, 'specs.manage')} or p.visibility = 'organisation' or pm.role is not null)`

/** What decides the role of the membership `m` on the project `p`, for `mayChangeAs`. */
interface RoleRow {
  who: Standing
  projectRole: SpecsRole | null
  visibility: 'private' | 'organisation'
}
const roleColumns = (tx: OrgTx) => tx.fragment`${standingOfRow(tx)} as who, pm.role as "projectRole", p.visibility`

/** Whether somebody with these roles changes a finding on whose list they are: what `mayChange` of a finding says of its reader. */
function mayChangeAs(r: RoleRow): boolean {
  const role = combineRoles(r.who, r.projectRole, r.visibility)
  return role !== null && specsActionsOf(role, r.who).includes('document.comment')
}

/** The people new findings of the project go to now, oldest account first; empty only in an organisation without an Owner. */
export async function contactsOf(tx: OrgTx, projectId: string): Promise<ContactSet> {
  const rows = await tx.named('specs.findings.contacts')<Person & RoleRow & { named: boolean; projectOwner: boolean }>`
    select m.user_id as "userId", u.display_name as "displayName", ${roleColumns(tx)}, (sc.user_id is not null) as named, coalesce(${ownsProjectRow(tx)}, false) as "projectOwner"
    from memberships m
    join users u on u.id = m.user_id
    join spec_projects p on p.id = ${projectId} and p.org_id = m.org_id
    left join spec_project_members pm on pm.project_id = p.id and pm.user_id = m.user_id
    left join spec_security_contacts sc on sc.org_id = m.org_id and sc.project_id = p.id and sc.user_id = m.user_id
    where m.org_id = ${tx.orgId} and (sc.user_id is not null or ${ownsProjectRow(tx)} or ${isOwnerRow(tx)}) and ${hasRole(tx)}
    order by m.user_id`
  const person = (r: Person & RoleRow): Contact => ({ userId: r.userId, displayName: r.displayName, mayChange: mayChangeAs(r) })
  const named = rows.filter((r) => r.named)
  if (named.length > 0) return { people: named.map(person), source: 'named' }
  const owners = rows.filter((r) => r.projectOwner)
  return { people: (owners.length > 0 ? owners : rows).map(person), source: 'owners' }
}

export const isContact = (contacts: ContactSet, userId: string): boolean => contacts.people.some((c) => c.userId === userId)

// ── who sees a finding ──────────────────────────────────────────────────────

/** SQL: `fp`'s place on the list of `f` counts: added by somebody, or a contact who still is one. */
const counts = (tx: OrgTx, contacts: ContactSet) => tx.fragment`(fp.via = 'added' or fp.user_id = any(${uuidArray(contacts.people.map((c) => c.userId))}::uuid[]))`

/** SQL: somebody on the list of `f` who has a role on its project, and whose place counts. */
export const seenBySomebody = (tx: OrgTx, contacts: ContactSet) => tx.fragment`exists (
  select 1 from restricted_finding_people fp
  join spec_projects p on p.id = f.project_id and p.org_id = f.org_id
  join memberships m on m.org_id = f.org_id and m.user_id = fp.user_id
  left join spec_project_members pm on pm.project_id = p.id and pm.user_id = m.user_id
  where fp.org_id = f.org_id and fp.finding_id = f.id and ${counts(tx, contacts)} and ${hasRole(tx)})`

/** SQL: `userId`, who has a role on the project, may see the finding `f` (see the top of this file). */
export const visibleTo = (tx: OrgTx, userId: string, contacts: ContactSet) => tx.fragment`(
  exists (select 1 from restricted_finding_people fp where fp.org_id = f.org_id and fp.finding_id = f.id and fp.user_id = ${userId} and ${counts(tx, contacts)})
  or (${isContact(contacts, userId)} and not ${seenBySomebody(tx, contacts)}))`

export interface FindingRow {
  id: string
  projectId: string
  title: string
  description: string
  kind: SecurityFindingKind
  severity: SecurityFindingSeverity
  state: SecurityFindingState
  evidence: SecurityFindingEvidence[]
  reportedBy: string | null
  reporterName: string | null
  reports: number
  lastReportedAt: Date
  version: number
  createdAt: Date
  createdUs: string
  updatedAt: Date
  itemId: string | null
  itemNumber: number | null
  itemTitle: string | null
  itemStatus: string | null
  projectKey: string
}

export const FINDING_COLUMNS = (tx: OrgTx) => tx.fragment`
  f.id, f.project_id as "projectId", f.title, f.description, f.kind, f.severity, f.state, f.evidence, f.reported_by as "reportedBy", r.display_name as "reporterName",
  f.report_count as reports, f.last_reported_at as "lastReportedAt", f.version, f.created_at as "createdAt", f.updated_at as "updatedAt",
  (extract(epoch from f.created_at) * 1000000)::bigint::text as "createdUs",
  w.id as "itemId", w.number as "itemNumber", w.title as "itemTitle", w.status as "itemStatus", pr.key as "projectKey"`

export const FINDING_FROM = (tx: OrgTx) => tx.fragment`
  restricted_findings f
  join spec_projects pr on pr.id = f.project_id and pr.org_id = f.org_id
  left join users r on r.id = f.reported_by
  left join work_items w on w.id = f.work_item_id and w.org_id = f.org_id`

async function projectOfFinding(tx: OrgTx, findingId: string): Promise<string | null> {
  const rows = await tx.named('specs.findings.project')<{ projectId: string }>`select project_id as "projectId" from restricted_findings where id = ${findingId} and org_id = ${tx.orgId}`
  return rows[0]?.projectId ?? null
}

/** The finding as `userId` may see it, or null: there is none, or it is not theirs to see. */
async function readFinding(tx: OrgTx, findingId: string, userId: string): Promise<{ row: FindingRow; contacts: ContactSet } | null> {
  const projectId = await projectOfFinding(tx, findingId)
  const project = projectId ? await findLiveProject(tx, projectId) : null
  if (!project || !(await effectiveAccess(tx, { userId }, project)).role) return null
  const contacts = await contactsOf(tx, project.id)
  const rows = await tx.named('specs.findings.read')<FindingRow>`select ${FINDING_COLUMNS(tx)} from ${FINDING_FROM(tx)} where f.id = ${findingId} and f.org_id = ${tx.orgId} and ${visibleTo(tx, userId, contacts)}`
  return rows[0] ? { row: rows[0], contacts } : null
}

export async function requireFinding(tx: OrgTx, findingId: string, userId: string) {
  const found = await readFinding(tx, findingId, userId)
  if (!found) throw new ApiError('not_found')
  return found
}

/** The resolver of `spec_security_finding`: the project role's actions, for the finding's people only. */
export function findingResolver(): ResourceGrantResolver {
  const type = 'spec_security_finding'
  const ofProject = specsResolver(
    type,
    async (tx, id) => {
      const projectId = await projectOfFinding(tx, id)
      return projectId ? { projectId } : null
    },
    undefined,
    findLiveProject,
  )
  return {
    type,
    async resolve(tx, principal, ref) {
      const actions = await ofProject.resolve(tx, principal, ref)
      const userId = memberIdOf(principal)
      return actions && userId && (await readFinding(tx, ref.id, userId)) ? actions : null
    },
  }
}

/** Registers `findingResolver` once (main.ts, at startup). */
export function registerFindingResolver(registry: ResourceGrantRegistry = defaultResourceGrants): void {
  const resolver = findingResolver()
  if (!registry.get(resolver.type)) registry.register(resolver)
}

/** The people who see the finding now, in the order they came onto its list; its contacts when nobody on it can. */
export async function peopleOf(tx: OrgTx, row: Pick<FindingRow, 'id' | 'createdAt'>, contacts: ContactSet) {
  const rows = await tx.named('specs.findings.people')<Person & RoleRow & { via: 'contact' | 'added'; addedAt: Date }>`
    select fp.user_id as "userId", u.display_name as "displayName", ${roleColumns(tx)}, fp.via, fp.created_at as "addedAt"
    from restricted_finding_people fp
    join restricted_findings f on f.id = fp.finding_id and f.org_id = fp.org_id
    join spec_projects p on p.id = f.project_id and p.org_id = f.org_id
    join memberships m on m.org_id = f.org_id and m.user_id = fp.user_id
    join users u on u.id = fp.user_id
    left join spec_project_members pm on pm.project_id = p.id and pm.user_id = m.user_id
    where fp.org_id = ${tx.orgId} and fp.finding_id = ${row.id} and ${counts(tx, contacts)} and ${hasRole(tx)}
    order by fp.created_at, fp.user_id
    limit ${L.people}`
  return rows.length > 0 ? rows.map((r) => ({ userId: r.userId, displayName: r.displayName, mayChange: mayChangeAs(r), via: r.via, addedAt: r.addedAt })) : contacts.people.slice(0, L.people).map((c) => ({ ...c, via: 'contact' as const, addedAt: row.createdAt }))
}

/** True when the web app shows `userId` the project's security findings: a contact, or a person on a finding's list. */
export async function seesFindings(tx: OrgTx, projectId: string, userId: string): Promise<boolean> {
  const contacts = await contactsOf(tx, projectId)
  if (isContact(contacts, userId)) return true
  const rows = await tx.named('specs.findings.any')<{ ok: number }>`
    select 1 as ok from restricted_finding_people fp join restricted_findings f on f.id = fp.finding_id and f.org_id = fp.org_id
    where fp.org_id = ${tx.orgId} and fp.user_id = ${userId} and fp.via = 'added' and f.project_id = ${projectId} limit 1`
  return rows.length > 0
}

/** The finding the work item was made from, when `userId` may see it. */
export async function findingOfWorkItem(tx: OrgTx, workItemId: string, userId: string): Promise<{ id: string } | null> {
  const rows = await tx.named('specs.findings.of_work_item')<{ id: string }>`select id from restricted_findings where org_id = ${tx.orgId} and work_item_id = ${workItemId} limit 1`
  const id = rows[0]?.id
  return id && (await readFinding(tx, id, userId)) ? { id } : null
}

