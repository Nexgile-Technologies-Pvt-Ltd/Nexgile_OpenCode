/**
 * The beta allow-list and the waitlist (OPS-16 step 5).
 *
 * At the first sign-in (PLT-03, `IdentityStore.finishSignIn`), before an account is made, `betaSignupGate` decides:
 * - `cloud.signup` off: no new accounts (`signup_closed`); people who have an account still sign in;
 * - `cloud.beta_allowlist` on: an account is made only when the provider verified the email and the email, or its
 *   domain, is on the allow-list, or the email has an open invitation into an organisation on the allow-list (so beta
 *   organisations add their own members); otherwise `not_in_beta`, and the web app shows the waitlist form.
 * The check runs in the sign-in's own `identity.lookup` transaction (no person or organisation is known yet).
 *
 * `POST /api/v1/waitlist` stores an entry through `Db.system('beta')`; an address already listed is left as it is and
 * answered the same way. Operators add entries and invite people from the waitlist with `bun run admin beta …`
 * (admin/cli.ts), each change with its `admin.beta_allowlist_changed` audit event in the same transaction.
 */
import type { Db, Tx } from '@nexgile/db'
import type { AuditSink } from '../audit/sink.ts'
import type { FlagService } from '../flags/flags.ts'
import { hasFirstOwnerLink } from '../modules/installation/first-owner.ts'

export type SignupDecision = 'allow' | 'signup_closed' | 'not_in_beta'

export interface SignupCheckInput {
  email: string | null
  emailVerified: boolean
}

/** Decides whether a first sign-in may make an account; runs in the caller's transaction. */
export interface SignupGate {
  decide(tx: Tx, input: SignupCheckInput, now: Date): Promise<SignupDecision>
}

export type AllowlistKind = 'email' | 'domain' | 'org'

/** The domain of an address, lower case; null when it has none. */
export function emailDomain(email: string): string | null {
  const at = email.lastIndexOf('@')
  if (at <= 0 || at === email.length - 1) return null
  return email.slice(at + 1).toLowerCase()
}

const DOMAIN = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,253}$/

/** The stored form of an entry: lower case; a domain without a leading `@`. Throws on a value that is not one. */
export function normaliseAllowlistValue(kind: Exclude<AllowlistKind, 'org'>, value: string): string {
  const v = value.trim().toLowerCase()
  if (kind === 'email') {
    if (!EMAIL.test(v) || v.length > 254 || !DOMAIN.test(emailDomain(v) ?? '')) throw new BetaChangeError(`"${value.slice(0, 80)}" is not an email address`)
    return v
  }
  const d = v.startsWith('@') ? v.slice(1) : v
  if (!DOMAIN.test(d)) throw new BetaChangeError(`"${value.slice(0, 80)}" is not a domain`)
  return d
}

export class BetaChangeError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'BetaChangeError'
  }
}

/** Whether a verified email may make an account while the allow-list is on (in the caller's transaction). */
export async function isAllowlisted(tx: Tx, email: string, now: Date): Promise<boolean> {
  const address = email.trim().toLowerCase()
  const domain = emailDomain(address)
  const rows = await tx.named('beta.allowlist_check')<{ allowed: boolean }>`
    select exists (select 1 from beta_allowlist where kind = 'email' and value = ${address})
      or exists (select 1 from beta_allowlist where kind = 'domain' and value = ${domain ?? ''})
      or exists (
        select 1 from invitations i
        join beta_allowlist b on b.kind = 'org' and b.value = i.org_id::text
        join organizations o on o.id = i.org_id and o.deleted_at is null
        where i.email = ${address} and i.accepted_at is null and i.revoked_at is null and i.expires_at > ${now}
      ) as allowed`
  return rows[0]?.allowed === true
}

/** The gate of the first sign-in over the flag service. */
export function betaSignupGate(flags: Pick<FlagService, 'isEnabled'>): SignupGate {
  return {
    async decide(tx, input, now) {
      if (!flags.isEnabled('cloud.signup')) return 'signup_closed'
      if (!flags.isEnabled('cloud.beta_allowlist')) return 'allow'
      // An address the provider did not verify proves nothing: it could be anyone's.
      if (!input.email || !input.emailVerified) return 'not_in_beta'
      return (await isAllowlisted(tx, input.email, now)) ? 'allow' : 'not_in_beta'
    },
  }
}

/** Whether a verified email has an open invitation into some organisation (in the caller's transaction). */
export async function hasOpenInvitation(tx: Tx, email: string, now: Date): Promise<boolean> {
  const address = email.trim().toLowerCase()
  const rows = await tx.named('single_org.open_invitation')<{ invited: boolean }>`
    select exists (
      select 1 from invitations i
      join organizations o on o.id = i.org_id and o.deleted_at is null
      where i.email = ${address} and i.accepted_at is null and i.revoked_at is null and i.expires_at > ${now}
    ) as invited`
  return rows[0]?.invited === true
}

/**
 * CTL-10: single-organisation mode. The first owner comes in by the link that the installation made for them
 * (modules/installation/first-owner.ts), and everybody else by an invitation of the organisation, so a first sign-in
 * makes an account only for an address that one of the two waits for; everyone else is
 * `signup_closed`. The flags `cloud.signup` and `cloud.beta_allowlist` do not loosen this. An address the provider did
 * not verify proves nothing, so it is refused.
 */
export function singleOrgSignupGate(): SignupGate {
  return {
    async decide(tx, input, now) {
      if (!input.email || !input.emailVerified) return 'signup_closed'
      return (await hasOpenInvitation(tx, input.email, now)) || (await hasFirstOwnerLink(tx, input.email, now)) ? 'allow' : 'signup_closed'
    },
  }
}

/** The gate for the deployment: single-organisation mode (CTL-10) or the hosted beta gate (OPS-16). */
export function signupGateFor(flags: Pick<FlagService, 'isEnabled'>, singleOrg: boolean): SignupGate {
  return singleOrg ? singleOrgSignupGate() : betaSignupGate(flags)
}

export interface WaitlistEntryInput {
  email: string
  name?: string | undefined
  company?: string | undefined
  useCase?: string | undefined
}

/** Stores a waitlist entry; an address already listed keeps its entry. True when a new one was made. */
export async function joinWaitlist(db: Db, input: WaitlistEntryInput, now: Date): Promise<boolean> {
  const rows = await db.system(
    'beta',
    (tx) => tx.named('beta.waitlist_join')<{ id: string }>`
      insert into waitlist (id, email, name, company, use_case, created_at)
      values (${Bun.randomUUIDv7()}, ${input.email.trim()}, ${input.name ?? null}, ${input.company ?? null}, ${input.useCase ?? null}, ${now})
      on conflict (email) do nothing
      returning id`,
    { name: 'beta.waitlist_join' },
  )
  return rows.length > 0
}

export interface AllowlistEntry {
  id: string
  kind: AllowlistKind
  value: string
  note: string
  addedBy: string
  addedAt: Date
}

export interface WaitlistEntry {
  id: string
  email: string
  name: string | null
  company: string | null
  useCase: string | null
  createdAt: Date
  invitedAt: Date | null
}

export interface BetaChangeOptions {
  audit: AuditSink
  operator: string
  now?: () => Date
}

function checkOperator(operator: string): string {
  const o = operator.trim()
  if (!o || o.length > 320) throw new BetaChangeError('a change needs the operator (--operator <email>)')
  return o
}

function checkNote(note: string): string {
  const n = note.trim()
  if (!n) throw new BetaChangeError('an allow-list entry needs a note (--note "<text>")')
  if (n.length > 1000) throw new BetaChangeError('the note is longer than 1000 characters')
  return n
}

/** The organisation a slug names now (not released by a rename, not deleted), or null. */
export async function orgIdForSlug(tx: Tx, slug: string): Promise<string | null> {
  const rows = await tx.named('beta.org_slug')<{ org_id: string }>`
    select s.org_id from org_slugs s join organizations o on o.id = s.org_id and o.deleted_at is null
    where s.slug = ${slug.trim().toLowerCase()} and s.released_at is null`
  return rows[0]?.org_id ?? null
}

async function insertEntry(tx: Tx, kind: AllowlistKind, value: string, note: string, operator: string, at: Date): Promise<{ id: string; added: boolean }> {
  const inserted = await tx.named('beta.allowlist_add')<{ id: string }>`
    insert into beta_allowlist (id, kind, value, note, added_by, added_at) values (${Bun.randomUUIDv7()}, ${kind}, ${value}, ${note}, ${operator}, ${at})
    on conflict (kind, value) do nothing returning id`
  if (inserted[0]) return { id: inserted[0].id, added: true }
  const existing = await tx.named('beta.allowlist_get')<{ id: string }>`select id from beta_allowlist where kind = ${kind} and value = ${value}`
  return { id: existing[0]!.id, added: false }
}

/**
 * Add an allow-list entry: an email, a domain, or an organisation by its slug (stored by id). An entry that exists
 * already is left as it is (`added: false`, no audit row).
 */
export async function addAllowlistEntry(db: Db, kind: AllowlistKind, value: string, note: string, o: BetaChangeOptions): Promise<{ id: string; added: boolean; value: string }> {
  const operator = checkOperator(o.operator)
  const text = checkNote(note)
  const at = (o.now ?? (() => new Date()))()
  const normal = kind === 'org' ? null : normaliseAllowlistValue(kind, value)
  return db.system(
    'beta',
    async (tx) => {
      let stored = normal
      if (kind === 'org') {
        stored = await orgIdForSlug(tx, value)
        if (!stored) throw new BetaChangeError(`no organisation has the slug "${value.slice(0, 40)}"`)
      }
      const entry = await insertEntry(tx, kind, stored as string, text, operator, at)
      if (entry.added) {
        await o.audit.record(
          {
            action: 'admin.beta_allowlist_changed',
            orgId: null,
            actor: { type: 'operator', id: operator },
            target: { type: 'beta_allowlist_entry', id: entry.id },
            outcome: 'success',
            details: { change: 'added', kind, entry_id: entry.id, ...(kind === 'org' ? { org_id: stored as string } : {}) },
          },
          tx,
        )
      }
      return { ...entry, value: stored as string }
    },
    { name: 'beta.allowlist_add' },
  )
}

/** Remove an allow-list entry by id; false when there was none. */
export async function removeAllowlistEntry(db: Db, id: string, o: BetaChangeOptions): Promise<boolean> {
  const operator = checkOperator(o.operator)
  return db.system(
    'beta',
    async (tx) => {
      const rows = await tx.named('beta.allowlist_remove')<{ id: string; kind: AllowlistKind; value: string }>`delete from beta_allowlist where id = ${id} returning id, kind, value`
      const row = rows[0]
      if (!row) return false
      await o.audit.record(
        {
          action: 'admin.beta_allowlist_changed',
          orgId: null,
          actor: { type: 'operator', id: operator },
          target: { type: 'beta_allowlist_entry', id: row.id },
          outcome: 'success',
          details: { change: 'removed', kind: row.kind, entry_id: row.id, ...(row.kind === 'org' ? { org_id: row.value } : {}) },
        },
        tx,
      )
      return true
    },
    { name: 'beta.allowlist_remove' },
  )
}

/**
 * Invite a waitlist entry: its email goes on the allow-list (note "invited from the waitlist"), and `invited_at` is
 * set. Returns the email for the invitation message. Throws when there is no such entry.
 */
export async function inviteFromWaitlist(db: Db, waitlistId: string, o: BetaChangeOptions): Promise<{ email: string; entryId: string; alreadyInvited: boolean }> {
  const operator = checkOperator(o.operator)
  const at = (o.now ?? (() => new Date()))()
  return db.system(
    'beta',
    async (tx) => {
      const rows = await tx.named('beta.waitlist_get')<{ email: string; invited_at: Date | null }>`select email, invited_at from waitlist where id = ${waitlistId} for update`
      const row = rows[0]
      if (!row) throw new BetaChangeError(`no waitlist entry has the id ${waitlistId.slice(0, 64)}`)
      const email = normaliseAllowlistValue('email', row.email)
      const entry = await insertEntry(tx, 'email', email, 'invited from the waitlist', operator, at)
      if (!row.invited_at) await tx.named('beta.waitlist_invited')`update waitlist set invited_at = ${at} where id = ${waitlistId}`
      await o.audit.record(
        {
          action: 'admin.beta_allowlist_changed',
          orgId: null,
          actor: { type: 'operator', id: operator },
          target: { type: 'beta_allowlist_entry', id: entry.id },
          outcome: 'success',
          details: { change: 'invited', kind: 'email', entry_id: entry.id, waitlist_id: waitlistId },
        },
        tx,
      )
      return { email, entryId: entry.id, alreadyInvited: row.invited_at !== null }
    },
    { name: 'beta.waitlist_invite' },
  )
}

/** The allow-list, newest first. */
export async function listAllowlist(db: Db, limit = 200): Promise<AllowlistEntry[]> {
  const rows = await db.system(
    'beta',
    (tx) => tx.named('beta.allowlist_list')<{ id: string; kind: AllowlistKind; value: string; note: string; added_by: string; added_at: Date }>`
      select id, kind, value, note, added_by, added_at from beta_allowlist order by added_at desc, id desc limit ${Math.max(1, Math.min(1000, limit))}`,
    { name: 'beta.allowlist_list' },
  )
  return rows.map((r) => ({ id: r.id, kind: r.kind, value: r.value, note: r.note, addedBy: r.added_by, addedAt: new Date(r.added_at) }))
}

/** The waitlist, oldest first; `pending` leaves out people already invited. */
export async function listWaitlist(db: Db, o: { pending?: boolean; limit?: number } = {}): Promise<WaitlistEntry[]> {
  const n = Math.max(1, Math.min(1000, o.limit ?? 200))
  const rows = await db.system(
    'beta',
    (tx) =>
      o.pending
        ? tx.named('beta.waitlist_list')<WaitlistRow>`select id, email, name, company, use_case, created_at, invited_at from waitlist where invited_at is null order by created_at, id limit ${n}`
        : tx.named('beta.waitlist_list')<WaitlistRow>`select id, email, name, company, use_case, created_at, invited_at from waitlist order by created_at, id limit ${n}`,
    { name: 'beta.waitlist_list' },
  )
  return rows.map((r) => ({ id: r.id, email: r.email, name: r.name, company: r.company, useCase: r.use_case, createdAt: new Date(r.created_at), invitedAt: r.invited_at ? new Date(r.invited_at) : null }))
}

interface WaitlistRow {
  id: string
  email: string
  name: string | null
  company: string | null
  use_case: string | null
  created_at: Date
  invited_at: Date | null
}
