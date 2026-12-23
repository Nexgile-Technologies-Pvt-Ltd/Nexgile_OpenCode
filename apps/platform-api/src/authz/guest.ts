/**
 * Guests (SGN-2, docs/adr/0025-guests.md): what a person who is not a member of an organisation may see of it now.
 *
 * The rule lives in one place, the database functions of migration `0211_guests.sql`: a stay counts while the
 * organisation is live, lets guests in (its setting, its list of mail domains, its enforced sign-in) and the person is
 * not a member; a document counts while a grant names it or its spec, has not ended, and the document, its spec and its
 * project are live. Row-level security of a guest's own transaction (`Db.withGuest`) asks the same functions.
 */
import type { OrgTx, Tx } from '@nexgile/db'
import type { GuestRole } from '@nexgile/platform-client'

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

/** The organisations the person of a `Db.withUser` transaction is a guest of now. */
export async function guestOrgIds(tx: Tx): Promise<string[]> {
  return (await tx.named('authz.guest.orgs')<{ orgId: string }>`select org_id as "orgId" from guest_orgs()`).map((r) => r.orgId)
}
