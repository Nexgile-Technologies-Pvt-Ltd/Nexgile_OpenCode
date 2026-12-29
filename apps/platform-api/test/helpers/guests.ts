/** Guests written straight into the database (SGN-2), for tests that are about something else than inviting them. */
import type { SQL } from 'bun'
import type { GuestProjectRole, GuestRole } from '@nexgile/platform-client'
import { INVITATION_TTL_MS, newInvitationToken } from '../../src/modules/orgs/invitation-token.ts'

export interface GuestRowsInput {
  orgId: string
  projectId: string
  /** The member who invites. */
  by: string
  /** The guest's account; a new one is made for `email` when there is none. */
  userId?: string
  email: string
  documentId?: string
  specId?: string
  /** `editor` with neither a spec nor a document (SGN-10). */
  role?: GuestRole | GuestProjectRole
  now: number
  /** Default: 90 days from `now`. */
  endsAt?: number
}

export interface GuestRows {
  userId: string
  guestId: string
  grantId: string
}

const grantRow = (admin: SQL, i: GuestRowsInput, of: { guestId: string | null; invitationId: string | null }, grantId: string) => admin`
  insert into org_guest_grants (id, org_id, guest_id, invitation_id, project_id, spec_id, document_id, role, ends_at, created_by, created_at)
  values (${grantId}, ${i.orgId}, ${of.guestId}, ${of.invitationId}, ${i.projectId}, ${i.specId ?? null}, ${i.documentId ?? null}, ${i.role ?? 'viewer'}, ${new Date(i.endsAt ?? i.now + 90 * 86_400_000)}, ${i.by}, ${new Date(i.now)})`

/** A guest of the organisation with one document or spec. */
export async function guestRows(admin: SQL, i: GuestRowsInput): Promise<GuestRows> {
  const at = new Date(i.now)
  const userId = i.userId ?? Bun.randomUUIDv7()
  // somebody is a guest of an organisation once, with a grant for each project
  const [open] = await admin<{ id: string }[]>`select id from org_guests where org_id = ${i.orgId} and user_id = ${userId} and ended_at is null`
  const [guestId, grantId] = [open?.id ?? Bun.randomUUIDv7(), Bun.randomUUIDv7()]
  if (!i.userId) await admin`insert into users (id, primary_email, email_verified, display_name) values (${userId}, ${i.email}, true, ${i.email.split('@')[0]!})`
  if (!open) await admin`insert into org_guests (id, org_id, user_id, email_domain, invited_by, created_at) values (${guestId}, ${i.orgId}, ${userId}, ${i.email.split('@')[1]!}, ${i.by}, ${at})`
  await grantRow(admin, i, { guestId, invitationId: null }, grantId)
  return { userId, guestId, grantId }
}

/** An open invitation of a guest, with its token. */
export async function guestInvitationRows(admin: SQL, i: Omit<GuestRowsInput, 'userId'>): Promise<{ invitationId: string; grantId: string; token: string }> {
  const [invitationId, grantId] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
  const { token, hash } = newInvitationToken()
  await admin`
    insert into guest_invitations (id, org_id, project_id, email, token_hash, invited_by, created_at, expires_at)
    values (${invitationId}, ${i.orgId}, ${i.projectId}, ${i.email}, ${Buffer.from(hash)}, ${i.by}, ${new Date(i.now)}, ${new Date(i.now + INVITATION_TTL_MS)})`
  await grantRow(admin, i, { guestId: null, invitationId }, grantId)
  return { invitationId, grantId, token }
}
