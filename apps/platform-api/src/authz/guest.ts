/**
 * Guests (SGN-2, docs/adr/0025-guests.md): what a person who is not a member of an organisation may see of it now.
 *
 * The rule lives in one place, the database functions of migration `0211_guests.sql`: a stay counts while the
 * organisation is live, lets guests in (its setting, its list of mail domains, its enforced sign-in) and the person is
 * not a member; a document counts while a grant names it or its spec, has not ended, and the document, its spec and its
 * project are live. Row-level security of a guest's own transaction (`Db.withGuest`) asks the same functions.
 */
import type { OrgTx, Tx } from '@nexgile/db'
import type { GuestProjectRole, GuestRole, SpecDocumentGuestPerson, SpecProjectGuestPerson } from '@nexgile/platform-client'
import { lastDayOf } from '../modules/orgs/last-day.ts'

export interface GuestStay {
  guestId: string
  /** The mail domain they accepted with. */
  emailDomain: string
}

export interface GuestDocument extends GuestStay {
  documentId: string
  projectId: string
  specId: string | null
  kind: string
  role: GuestRole
  endsAt: Date
}

/** A person's stay as a guest of the transaction's organisation, or null. In a guest's transaction: their own only. */
export async function guestStay(tx: OrgTx, userId: string): Promise<GuestStay | null> {
  const rows = await tx.named('authz.guest.stay')<GuestStay>`select guest_id as "guestId", email_domain as "emailDomain" from guest_stay(${userId}::uuid)`
  return rows[0] ?? null
}

const COLUMNS = (tx: OrgTx) => tx.fragment`
  document_id as "documentId", project_id as "projectId", spec_id as "specId", kind, role, guest_id as "guestId", email_domain as "emailDomain", ends_at as "endsAt"`

/** What a guest may do with one document, or null when it is not one of theirs (whether it exists or not). */
export async function guestDocument(tx: OrgTx, userId: string, documentId: string): Promise<GuestDocument | null> {
  const rows = await tx.named('authz.guest.document')<GuestDocument>`select ${COLUMNS(tx)} from guest_documents(${userId}::uuid) where document_id = ${documentId}`
  return rows[0] ?? null
}

/** Every document a guest may see now. */
export async function guestDocuments(tx: OrgTx, userId: string): Promise<GuestDocument[]> {
  return tx.named('authz.guest.documents')<GuestDocument>`select ${COLUMNS(tx)} from guest_documents(${userId}::uuid)`
}

/** SGN-10: a role a guest has on a whole project (docs/adr/0028-guests-of-a-project.md). */
export interface GuestProject extends GuestStay {
  projectId: string
  role: GuestProjectRole
  endsAt: Date
}

/** The projects a guest has a role on now. In a guest's transaction: their own only. */
export async function guestProjects(tx: OrgTx, userId: string): Promise<GuestProject[]> {
  return tx.named('authz.guest.projects')<GuestProject>`
    select project_id as "projectId", role, guest_id as "guestId", email_domain as "emailDomain", ends_at as "endsAt" from guest_projects(${userId}::uuid)`
}

/** The guests with a role on the project now, by name: for its members, and for each other. */
export async function guestsWithRole(tx: OrgTx, projectId: string): Promise<SpecProjectGuestPerson[]> {
  return tx.named('authz.guest.of_project')<SpecProjectGuestPerson>`
    select g.user_id as "userId", left(u.display_name, 200) as "displayName", g.role, g.email_domain as domain
    from guests_of_project(${projectId}) g join users u on u.id = g.user_id order by lower(u.display_name) nulls last, g.user_id limit 500`
}

/** The guests who may open one document of the project now, by name: whom a comment on it can mention (SGN-2). */
export async function guestsOfDocument(tx: OrgTx, projectId: string, documentId: string): Promise<SpecDocumentGuestPerson[]> {
  // the grants that can reach the document first, so that `guest_documents` lists the documents of those guests only
  return tx.named('authz.guest.of_document')<SpecDocumentGuestPerson>`
    with candidates as (
      select distinct g.user_id
      from org_guest_grants gr join org_guests g on g.org_id = gr.org_id and g.id = gr.guest_id and g.ended_at is null
      where gr.org_id = ${tx.orgId} and gr.project_id = ${projectId} and gr.ended_at is null and gr.paused_at is null and gr.ends_at > now()
        and (gr.document_id = ${documentId} or gr.with_area or gr.spec_id = (select d.spec_id from spec_documents d where d.org_id = ${tx.orgId} and d.id = ${documentId})))
    select c.user_id as "userId", left(u.display_name, 200) as "displayName", v.email_domain as domain
    from candidates c join users u on u.id = c.user_id cross join lateral guest_documents(c.user_id) v
    where v.document_id = ${documentId} and v.project_id = ${projectId}
    order by lower(u.display_name) nulls last, c.user_id limit 500`
}

/**
 * Whether somebody from outside may open the document now, or was invited to it and has not come yet: who comments on it
 * is told so, and may write for members only (docs/specs/comments.md#only-for-members). False for a document that the person of
 * the transaction does not see.
 */
export async function guestsReach(tx: OrgTx, projectId: string, documentId: string): Promise<boolean> {
  const rows = await tx.named('authz.guest.reach')`
    select 1 from guests_reach(array[${documentId}]::uuid[]) r (id) join spec_documents d on d.org_id = ${tx.orgId} and d.id = r.id
    where d.project_id = ${projectId} and d.deleted_at is null`
  return rows.length > 0
}

/** Those of these people who are guests of the organisation now, whatever they were given. */
export async function guestsAmong(tx: OrgTx, userIds: readonly string[]): Promise<Set<string>> {
  if (userIds.length === 0) return new Set()
  const rows = await tx.named('authz.guest.among')<{ userId: string }>`
    select g.user_id as "userId" from org_guests g
    where g.org_id = ${tx.orgId} and g.user_id = any(${`{${userIds.join(',')}}`}::uuid[]) and g.ended_at is null
      and not exists (select 1 from memberships m where m.org_id = g.org_id and m.user_id = g.user_id)`
  return new Set(rows.map((r) => r.userId))
}

/** The role a guest has on the project, or null. */
export async function guestProjectRole(tx: OrgTx, userId: string, projectId: string): Promise<GuestProjectRole | null> {
  const [row] = await tx.named('authz.guest.project')<{ role: GuestProjectRole }>`select role from guest_projects(${userId}::uuid) where project_id = ${projectId}`
  return row?.role ?? null
}

/** The projects the person of a `Db.withUser` transaction has a role on as a guest now, in every organisation, by name. */
export async function guestRoleProjects(tx: Tx): Promise<Array<{ orgId: string; id: string; key: string; name: string; role: GuestProjectRole; endsOn: string }>> {
  const rows = await tx.named('authz.guest.role_projects')<{ orgId: string; id: string; key: string; name: string; role: GuestProjectRole; endsAt: Date }>`
    select org_id::text as "orgId", project_id::text as id, key, left(name, 200) as name, role, ends_at as "endsAt" from guest_role_projects() order by name, project_id limit 1000`
  return rows.map(({ endsAt, ...p }) => ({ ...p, endsOn: lastDayOf(endsAt) }))
}

/** The organisations the person of a `Db.withUser` transaction is a guest of now. */
export async function guestOrgIds(tx: Tx): Promise<string[]> {
  return (await tx.named('authz.guest.orgs')<{ orgId: string }>`select org_id as "orgId" from guest_orgs()`).map((r) => r.orgId)
}
