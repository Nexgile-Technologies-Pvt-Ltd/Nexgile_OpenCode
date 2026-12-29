/**
 * What people hear about guests (SGN-2): the invited address gets the link (`guest.invitation_received`, an email only),
 * a guest that they were given more (`guest.document_added`), and who invited them that they came
 * (`guest.invitation_accepted`). A guest who was given a role on a whole project (SGN-10) hears it with the project's name
 * (`guest.project_added`): they are a guest already, and it is theirs. What is asked before an access ends is in review.ts. Ids, names and dates; never a document's title, nor the words of an invitation: the
 * address may belong to somebody else, and the page behind the link shows both to the invited person only.
 */
import type { OrgTx } from '@nexgile/db'
import type { GuestGrantRole, GuestProjectRole, GuestRole } from '@nexgile/platform-client'
import type { Notifier } from '../../notifications/notify.ts'
import { invitationTokenHash } from '../../modules/orgs/invitation-token.ts'
import { lastDayOf } from './store.ts'

export interface GuestNotices {
  notifier: Notifier
  publicUrl: string
}

/** The link an invited person opens: the token after `#`, so no server and no `Referer` header sees it. */
export function guestAcceptUrl(publicUrl: string, token: string): string {
  return `${publicUrl.replace(/\/+$/, '')}/guest-invite#token=${token}`
}

async function nameOf(tx: OrgTx, userId: string | null): Promise<string | null> {
  if (!userId) return null
  const [row] = await tx.named('guests.person_name')<{ name: string | null }>`select nullif(btrim(display_name), '') as name from users where id = ${userId}`
  return row?.name?.slice(0, 200) ?? null
}

/** The email with the link: one for each link, so a link that was sent again is sent again. */
export async function sendInvitation(env: GuestNotices, tx: OrgTx, invitation: { id: string; token: string; expiresAt: Date }): Promise<void> {
  const [row] = await tx.named('guests.invitation_mail')<{ email: string; orgName: string; invitedBy: string | null; role: GuestGrantRole; endsAt: Date; whole: boolean; area: boolean; questions: number }>`
    select i.email::text as email, o.name as "orgName", i.invited_by::text as "invitedBy", gr.role, gr.ends_at as "endsAt", gr.whole, gr.area,
      (select count(*)::int from question_asks a where a.org_id = i.org_id and a.person_id = gr.question_person_id and a.state = 'waiting') as questions
    from guest_invitations i join organizations o on o.id = i.org_id
    join lateral (select role, ends_at, spec_id is null and document_id is null and question_person_id is null as whole, with_area as area, question_person_id from org_guest_grants where org_id = i.org_id and invitation_id = i.id and guest_id is null and ended_at is null order by created_at, id limit 1) gr on true
    where i.org_id = ${tx.orgId} and i.id = ${invitation.id}`
  if (!row) throw new Error('guests: the invitation was not written')
  const hash = invitationTokenHash(invitation.token)
  await env.notifier.notify(tx, {
    type: 'guest.invitation_received',
    orgId: tx.orgId,
    recipients: { email: row.email },
    payload: {
      invitationId: invitation.id,
      orgName: row.orgName.slice(0, 200),
      inviterName: await nameOf(tx, row.invitedBy),
      ...(row.whole ? { wholeProject: true as const } : {}),
      ...(row.area ? { withArea: true as const } : {}),
      role: row.role,
      endsOn: lastDayOf(row.endsAt),
      acceptUrl: guestAcceptUrl(env.publicUrl, invitation.token),
      // a link to an access that ends earlier is worth nothing after that
      expiresAt: new Date(Math.min(invitation.expiresAt.getTime(), row.endsAt.getTime() - 1)).toISOString(),
      ...(row.questions > 0 ? { questions: row.questions } : {}),
    },
    ...(row.invitedBy ? { actorId: row.invitedBy } : {}),
    dedupeKey: `guest_invitation:${invitation.id}:${Buffer.from(hash ?? new Uint8Array()).toString('hex').slice(0, 32)}`,
  })
}

/** A guest was given another document or spec: they hear which organisation, and the link opens it. */
export async function tellGuest(env: GuestNotices, tx: OrgTx, e: { guestUserId: string; by: string; projectId: string; specId: string | null; documentIds: readonly string[]; wholeProject: boolean; role: GuestGrantRole; at: Date }): Promise<void> {
  if (e.wholeProject) {
    const [project] = await tx.named('guests.added_project')<{ key: string; name: string; endsAt: Date }>`
      select p.key, left(p.name, 200) as name, g.ends_at as "endsAt" from guest_projects(${e.guestUserId}::uuid) g join spec_projects p on p.org_id = ${tx.orgId} and p.id = g.project_id where g.project_id = ${e.projectId}`
    if (!project) return
    await env.notifier.notify(tx, {
      type: 'guest.project_added',
      orgId: tx.orgId,
      recipients: [e.guestUserId],
      payload: { projectId: e.projectId, projectKey: project.key, projectName: project.name, role: e.role as GuestProjectRole, inviterName: await nameOf(tx, e.by), endsOn: lastDayOf(project.endsAt) },
      actorId: e.by,
      dedupeKey: `guest.project_added:${e.projectId}:${e.at.getTime()}`,
    })
    return
  }
  const [first] = await tx.named('guests.added_document')<{ id: string; documents: number }>`
    select (array_agg(v.document_id order by array_position(array['requirements', 'bugfix', 'design', 'tasks'], v.kind) nulls last, v.document_id))[1] as id, count(*)::int as documents
    from guest_documents(${e.guestUserId}::uuid) v
    where v.project_id = ${e.projectId} and (v.spec_id = ${e.specId}::uuid or v.document_id = any(${`{${e.documentIds.join(',')}}`}::uuid[]))`
  if (!first?.id) return
  await env.notifier.notify(tx, {
    type: 'guest.document_added',
    orgId: tx.orgId,
    recipients: [e.guestUserId],
    payload: { documentId: first.id, documents: first.documents, role: e.role as GuestRole, inviterName: await nameOf(tx, e.by) },
    actorId: e.by,
    dedupeKey: `guest.document_added:${first.id}:${e.at.getTime()}`,
  })
}

/** Who invited somebody hears once that they came. */
export async function tellInviter(env: GuestNotices, tx: OrgTx, e: { guestId: string; guestUserId: string; invitedBy: string | null; invitationId: string }): Promise<void> {
  if (!e.invitedBy) return
  const [guest] = await tx.named('guests.accepted_by')<{ domain: string; projectId: string; projectKey: string }>`
    select g.email_domain as domain, p.id as "projectId", p.key as "projectKey" from org_guests g
    join guest_invitations i on i.org_id = g.org_id and i.id = ${e.invitationId} join spec_projects p on p.org_id = i.org_id and p.id = i.project_id
    where g.org_id = ${tx.orgId} and g.id = ${e.guestId}`
  if (!guest) return
  await env.notifier.notify(tx, {
    type: 'guest.invitation_accepted',
    orgId: tx.orgId,
    recipients: [e.invitedBy],
    payload: { guestId: e.guestId, guestName: await nameOf(tx, e.guestUserId), domain: guest.domain, projectId: guest.projectId, projectKey: guest.projectKey },
    actorId: e.guestUserId,
    dedupeKey: `guest.invitation_accepted:${e.invitationId}`,
  })
}
