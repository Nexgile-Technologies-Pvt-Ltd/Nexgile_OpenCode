/**
 * The first owner of an installation for one customer (CTL-10, docs/cloud/single-customer.md). With PLATFORM_SINGLE_ORG=1 there is one
 * organisation and nobody can sign up, so somebody has to come in first: whoever sets the installation up runs
 * `bun run admin installation first-owner`, which prints one link for one address, and gives it to that person. They sign in with the
 * company's own sign-in, open it, and are the Owner of the organisation that it makes.
 *
 * - The link works once: the organisation is made in the transaction that takes the link away. It ends after 7 days by itself.
 * - It is for one address. Somebody else who has it reads the organisation's name and can do nothing with it.
 * - There is one link at most. Another run makes a new one, and the one before stops working. Once there is an organisation there is none.
 * - Only the SHA-256 of the token is stored, as with an invitation, and the link is the invitation's (`/invite#token=…`): the page, the sign-in
 *   in between and the limits are the same.
 * - The command and who used the link stand in the audit log, without the address.
 */
import type { Db, OrgTx, Tx } from '@nexgile/db'
import { Email, OrgName, OrgSlug } from '@nexgile/platform-client'
import type { AuditSink } from '../../audit/sink.ts'
import { ApiError } from '../../http/errors.ts'
import { acceptUrl, emailHash, INVITATION_TTL_MS, newInvitationToken } from '../orgs/invitation-token.ts'

/** What the command refuses, in words for whoever runs it. */
export class FirstOwnerError extends Error {
  override readonly name = 'FirstOwnerError'
}

export interface FirstOwnerLink {
  id: string
  orgName: string
  orgSlug: string
  email: string
  expiresAt: Date
}

export interface FirstOwnerInput {
  name: string
  slug: string
  email: string
}

export type FirstOwnerMade = { made: true; url: string; expiresAt: Date; replaced: boolean } | { made: false; slug: string }

function checked({ name, slug, email }: FirstOwnerInput): FirstOwnerInput {
  const wrong = (option: string, message: string | undefined) => new FirstOwnerError(`${option} ${message ?? 'is not valid'}`)
  const n = OrgName.safeParse(name)
  if (!n.success) throw wrong('--name', n.error.issues[0]?.message)
  const s = OrgSlug.safeParse(slug.trim().toLowerCase())
  if (!s.success) throw wrong('--slug', s.error.issues[0]?.message)
  const e = Email.safeParse(email.trim())
  if (!e.success) throw wrong('--email', 'must be an email address')
  return { name: n.data, slug: s.data, email: e.data }
}

/**
 * A new link for the first owner, in the place of the one before; `made: false` when the installation has its organisation already (nothing is
 * changed then). Two runs at the same moment leave one link: the one that came last.
 */
export async function makeFirstOwnerLink(
  db: Db,
  input: FirstOwnerInput,
  o: { audit: AuditSink; operator: string; publicUrl: string; now?: () => Date },
): Promise<FirstOwnerMade> {
  const { name, slug, email } = checked(input)
  const at = (o.now ?? (() => new Date()))()
  const expiresAt = new Date(at.getTime() + INVITATION_TTL_MS)
  const { token, hash } = newInvitationToken()
  return db.system(
    'installation',
    async (tx): Promise<FirstOwnerMade> => {
      await tx.named('installation.first_owner_lock')`select pg_advisory_xact_lock(hashtextextended('installation.first_owner', 0))`
      // somebody who uses the link at this moment is waited for, so that what follows sees their organisation
      const before = await tx.named('installation.first_owner_hold')`select id from first_owner_links for update`
      const there = await tx.named('installation.org_there')<{ slug: string }>`select slug from organizations where deleted_at is null and not personal order by created_at, id limit 1`
      if (there[0]) return { made: false, slug: there[0].slug }
      const held = await tx.named('installation.slug_held')`select 1 from org_slugs where slug = ${slug}`
      if (held.length > 0) throw new FirstOwnerError(`--slug ${slug} still belongs to an organisation that was deleted; choose another one`)
      await tx.named('installation.first_owner_drop')`delete from first_owner_links`
      const id = Bun.randomUUIDv7()
      await tx.named('installation.first_owner_make')`
        insert into first_owner_links (id, org_name, org_slug, email, token_hash, made_by, created_at, expires_at)
        values (${id}, ${name}, ${slug}, ${email}, ${Buffer.from(hash)}, ${o.operator}, ${at}, ${expiresAt})`
      const replaced = before.length > 0
      await o.audit.record(
        {
          action: 'installation.first_owner_link_made',
          orgId: null,
          actor: { type: 'operator', id: o.operator },
          target: { type: 'first_owner_link', id },
          outcome: 'success',
          details: { email_sha256: emailHash(email), ...(replaced ? { replaced: true as const } : {}) },
        },
        tx,
      )
      return { made: true, url: acceptUrl(o.publicUrl, token), expiresAt, replaced }
    },
    { name: 'installation.first_owner_make' },
  )
}

/** The link that a token opens, while it is good; null for any other token. */
export async function findFirstOwnerLink(db: Db, hash: Uint8Array, nowMs: number): Promise<FirstOwnerLink | null> {
  const rows = await db.system(
    'installation',
    (tx) => tx.named('installation.first_owner_by_token')<{ id: string; org_name: string; org_slug: string; email: string; expires_at: Date }>`
      select id, org_name, org_slug, email::text as email, expires_at from first_owner_links where token_hash = ${Buffer.from(hash)} and expires_at > ${new Date(nowMs)}`,
    { name: 'installation.first_owner_by_token' },
  )
  const row = rows[0]
  return row ? { id: row.id, orgName: row.org_name, orgSlug: row.org_slug, email: row.email, expiresAt: row.expires_at } : null
}

/** Whether a link waits for this address: its first sign-in may make an account then (in the caller's transaction). */
export async function hasFirstOwnerLink(tx: Tx, email: string, now: Date): Promise<boolean> {
  const rows = await tx.named('installation.first_owner_for')<{ waits: boolean }>`
    select exists (select 1 from first_owner_links where email = ${email.trim().toLowerCase()}::citext and expires_at > ${now}) as waits`
  return rows[0]?.waits === true
}

/** Takes the link away in the transaction that makes the organisation: whoever comes second finds none, and their organisation is not made. */
export async function useUpFirstOwnerLink(tx: OrgTx, linkId: string, now: Date): Promise<void> {
  const rows = await tx.named('installation.first_owner_use')`delete from first_owner_links where id = ${linkId} and expires_at > ${now} returning id`
  if (rows.length === 0) throw new ApiError('not_found')
}

/** Links that nobody used in time hold an address: they go with the invitations that ended (`invitations.cleanup`). */
export async function cleanupFirstOwnerLinks(db: Db, cutoff: Date): Promise<number> {
  const rows = await db.system('retention.sweep', (tx) => tx.named('installation.first_owner_cleanup')`delete from first_owner_links where expires_at <= ${cutoff} returning id`, {
    name: 'installation.first_owner_cleanup',
  })
  return rows.length
}
