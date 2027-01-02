/**
 * SCP-3 with SGN-2: a change request decided by one person from outside, a guest of the organisation who approves at
 * least one document of the project now. They see the request they were asked to decide, its cost and its effect: the
 * documents they were given by name and with what changes in them, the others as a number, because a guest never learns of
 * a document that was not given to them (docs/adr/0025-guests.md). Once their access ends they see nothing of it any more; what they decided
 * stays with the name and the mail domain it was given with. While the project can only be read (RPL-9) they read it as
 * before and decide nothing.
 */
import type { OrgTx } from '@nexgile/db'
import { changeRequestKey, type DecideChangeRequestBody, type GuestChangeRequest, type GuestChangeRequestList } from '@nexgile/platform-client'
import { guestDocuments } from '../../authz/guest.ts'
import { ApiError } from '../../http/errors.ts'
import { readOnlyRow, refuseReadOnly } from '../authz.ts'
import { guestSigner } from '../guests/approvers.ts'
import type { SpecsChangeActor } from '../store.ts'
import { decideLocked, requireChangeRequests, type ChangeRequestsEnv } from './service.ts'
import { keptEffect, requestsWhere, suggestionsFor, verdictsOf, type ChangeRequestRow } from './store.ts'
import { nameOrder } from '../../text-search/name-order.ts'

export interface OutsidePerson {
  id: string
  name: string | null
  domain: string
}

/** The guests who may approve a document of the project now. */
export async function outsideDeciders(tx: OrgTx, projectId: string): Promise<OutsidePerson[]> {
  return tx.named('specs.change_requests.outside')<OutsidePerson>`
    with candidates as (
      select distinct g.user_id from org_guest_grants gr join org_guests g on g.org_id = gr.org_id and g.id = gr.guest_id and g.ended_at is null
      where gr.org_id = ${tx.orgId} and gr.project_id = ${projectId} and gr.role = 'approver' and gr.ended_at is null and gr.ends_at > now())
    select c.user_id::text as id, left(u.display_name, 200) as name, min(v.email_domain) as domain
    from candidates c join users u on u.id = c.user_id cross join lateral guest_documents(c.user_id) v
    where v.project_id = ${projectId} and v.role = 'approver' group by c.user_id, u.display_name order by ${nameOrder(tx, tx.fragment`u.display_name`)}, c.user_id`
}

interface Given {
  documents: ReadonlySet<string>
  /** The projects they approve something in, now or once the project's system is opened again. */
  projects: string[]
  /** Those of them that can only be read: what they were given there says Viewer for the time being. */
  readOnly: ReadonlySet<string>
}

async function givenTo(tx: OrgTx, userId: string): Promise<Given> {
  const documents = await guestDocuments(tx, userId)
  const approves = new Set(documents.filter((d) => d.role === 'approver').map((d) => d.projectId))
  const readOnly = await approvesAgain(tx, userId, [...new Set(documents.map((d) => d.projectId))].filter((id) => !approves.has(id)))
  return { documents: new Set(documents.map((d) => d.documentId)), projects: [...approves, ...readOnly], readOnly }
}

/** RPL-9: of these projects, the ones that can only be read and where they were given something to approve. */
async function approvesAgain(tx: OrgTx, userId: string, projectIds: readonly string[]): Promise<ReadonlySet<string>> {
  if (projectIds.length === 0) return new Set()
  const rows = await tx.named('specs.change_requests.approves_again')<{ id: string }>`
    select distinct gr.project_id::text as id from org_guest_grants gr join org_guests g on g.org_id = gr.org_id and g.id = gr.guest_id and g.ended_at is null
      join spec_projects p on p.org_id = gr.org_id and p.id = gr.project_id and ${readOnlyRow(tx)}
    where gr.org_id = ${tx.orgId} and g.user_id = ${userId} and gr.project_id = any(${`{${projectIds.join(',')}}`}::uuid[]) and gr.role = 'approver'
      and gr.ended_at is null and gr.paused_at is null and gr.ends_at > now()`
  return new Set(rows.map((r) => r.id))
}

const restsIn = (given: Given, projectId: string) => (given.readOnly.has(projectId) ? { readOnly: true as const } : {})

/** The requests this guest is to decide, or decided, of the projects they still approve something in. */
const asked = (tx: OrgTx, userId: string, given: Given, requestId: string | null) => tx.fragment`
  r.outside_user_id = ${userId} and r.state <> 'draft' and r.project_id = any(${`{${given.projects.join(',')}}`}::uuid[]) and (${requestId}::uuid is null or r.id = ${requestId}::uuid)`

async function projectNames(tx: OrgTx, ids: readonly string[]): Promise<Map<string, string>> {
  const rows = await tx.named('specs.change_requests.project_names')<{ id: string; name: string }>`
    select id, name from spec_projects where org_id = ${tx.orgId} and id = any(${`{${ids.join(',')}}`}::uuid[]) and archived_at is null`
  return new Map(rows.map((r) => [r.id, r.name]))
}

export async function listForGuest(tx: OrgTx, userId: string): Promise<GuestChangeRequestList> {
  const given = await givenTo(tx, userId)
  const rows = await requestsWhere(tx, tx.fragment`${asked(tx, userId, given, null)} order by r.state = 'in_review' desc, r.sent_at desc, r.id limit 200`, { effect: false })
  const names = await projectNames(tx, given.projects)
  return {
    items: rows.flatMap((r) => {
      const projectName = names.get(r.projectId)
      return projectName === undefined ? [] : [{ id: r.id, key: changeRequestKey(r.number), projectName, title: r.title, state: r.state as GuestChangeRequest['state'], decision: r.decision, sentAt: new Date(r.sentAt!).toISOString(), ...restsIn(given, r.projectId) }]
    }),
  }
}

/** Whether this guest can read what should change: in words, or in a suggestion on a document they were given. */
export async function canReadTheChange(tx: OrgTx, userId: string, r: ChangeRequestRow): Promise<boolean> {
  if (r.what) return true
  const { documents } = await givenTo(tx, userId)
  return (await suggestionsFor(tx, r.suggestionIds)).some((s) => documents.has(s.documentId))
}

async function guestJson(tx: OrgTx, userId: string, r: ChangeRequestRow, given: Given): Promise<GuestChangeRequest> {
  const effect = keptEffect(r)
  const projectName = (await projectNames(tx, [r.projectId])).get(r.projectId)
  if (!effect || projectName === undefined) throw new ApiError('not_found')
  const documents = effect.documents.filter((d) => given.documents.has(d.document.id))
  // a guest reads the suggestions on a document they were given (guests.md), so they may read these here
  const changes = { places: r.places.filter((p) => p.words), suggestions: await suggestionsFor(tx, r.suggestionIds) }
  const places = changes.places.filter((p) => given.documents.has(p.documentId))
  const suggestions = changes.suggestions.filter((s) => given.documents.has(s.documentId))
  const own = ((await verdictsOf(tx, [r.id])).get(r.id) ?? []).find((v) => v.userId === userId)
  return {
    id: r.id,
    key: changeRequestKey(r.number),
    projectName,
    title: r.title,
    state: r.state as GuestChangeRequest['state'],
    decision: r.decision,
    sentAt: new Date(r.sentAt!).toISOString(),
    askedBy: r.askedBy,
    why: r.why,
    what: r.what,
    effortDays: r.effortDays === null ? null : Number(r.effortDays),
    cost: r.cost !== null && r.currency !== null ? { amount: Number(r.cost), currency: r.currency } : null,
    newDate: r.newDate,
    dateStays: r.dateStays,
    risk: r.risk,
    releaseName: r.releaseName,
    places,
    suggestions,
    hiddenChanges: changes.places.length - places.length + changes.suggestions.length - suggestions.length,
    documents,
    hiddenDocuments: effect.documents.length - documents.length,
    totals: effect.totals,
    version: r.version,
    verdict: own ? { decision: own.decision, reason: own.reason, at: new Date(own.createdAt).toISOString() } : null,
    ...restsIn(given, r.projectId),
  }
}

async function readAsked(tx: OrgTx, userId: string, requestId: string): Promise<{ r: ChangeRequestRow; given: Given }> {
  const given = await givenTo(tx, userId)
  const [r] = await requestsWhere(tx, asked(tx, userId, given, requestId))
  if (!r) throw new ApiError('not_found')
  return { r, given }
}

export async function getForGuest(tx: OrgTx, userId: string, requestId: string): Promise<GuestChangeRequest> {
  const { r, given } = await readAsked(tx, userId, requestId)
  return guestJson(tx, userId, r, given)
}

export async function decideAsGuest(tx: OrgTx, env: ChangeRequestsEnv, actor: SpecsChangeActor, requestId: string, body: DecideChangeRequestBody): Promise<GuestChangeRequest> {
  requireChangeRequests(env, tx.orgId, actor.userId)
  await tx.named('specs.change_requests.lock_asked')`select 1 from change_requests where org_id = ${tx.orgId} and id = ${requestId} and outside_user_id = ${actor.userId} for update`
  const { r, given } = await readAsked(tx, actor.userId, requestId)
  await refuseReadOnly(tx, r.projectId)
  const signer = await guestSigner(tx, actor.userId)
  return guestJson(tx, actor.userId, await decideLocked(tx, env, actor, r, { role: 'guest', signer }, body), given)
}
