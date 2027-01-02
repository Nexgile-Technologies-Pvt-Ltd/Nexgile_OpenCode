/**
 * Every SQL statement of the sign-in (PLT-03), in one place.
 *
 * Access rule (step 4): what happens before the person is known runs as the system task `identity.lookup` (the
 * attempt by its state hash, the identity by provider and subject, the user and session made by the callback, the
 * session by its token hash, the active-session count); what happens after runs through `Db.withUser(userId)`, where
 * row-level security on `app.user_id` shows only that person's rows (/me, the session list and revocations,
 * `last_seen_at`). The `identity.cleanup` job deletes old rows as the system task `retention.sweep`.
 *
 * ADR 0013: the codes of the sign-in by email (`email_sign_in_codes`) are made, checked and used through
 * `identity.lookup` too: a code belongs to an address, not yet to a person.
 *
 * Audit rows are written in the same transaction as the change (a rolled-back change leaves none), and the
 * `session_revoked` notification is sent with `pg_notify` inside it, so it goes out only on commit (PLT-08 listens).
 */
import { isIP } from 'node:net'
import { type AppLanguageCode, EMAIL_SIGN_IN_CODE_ATTEMPTS, EMAIL_SIGN_IN_CODE_MINUTES, type SignInWay, type WorkArea } from '@nexgile/platform-client'
import { sqlState, type Db, type Tx } from '@nexgile/db'
import { createAuditSink, type AuditEventInput, type AuditSink } from '../../audit/sink.ts'
import type { SignupGate } from '../../beta/allowlist.ts'
import type { IdentityConfig } from '../../config.ts'
import { knownLanguage } from '../../languages/index.ts'
import type { Logger } from '../../observability/logger.ts'
import { wayBackGoesOn } from '../address-lists/store.ts'
import { type Holder, holderOf, isOwnNumber, noteNumbers, ownNumbers, setNumberAside } from './own-sign-in.ts'
import { queueRenamed } from '../../privacy/renamed.ts'
import { EMAIL_PROVIDER_ID, type VerifiedIdentity } from './provider.ts'
import { newSessionLimits, type SessionTimes } from './session-expiry.ts'
import { csrfTokenFor, isTokenShape, randomToken, sameHash, sha256 } from './tokens.ts'
import { runUserDisabledHooks } from './hooks.ts'
import { accountOfDirectory, type CompanyWord, hasNumber, isSomebodyElse, onlySaid, othersWith, takeAddress } from './whose-address.ts'

/** PLT-08 listens on this channel and closes the gateway connections of a revoked session. */
export const SESSION_REVOKED_CHANNEL = 'session_revoked'

export const SIGN_IN_ATTEMPT_TTL_MS = 10 * 60_000
/** ADR 0013: how long a code sent by email is good. */
export const EMAIL_CODE_TTL_MS = EMAIL_SIGN_IN_CODE_MINUTES * 60_000
export const ATTEMPT_RETENTION_MS = 86_400_000
export const SESSION_RETENTION_MS = 30 * 86_400_000
/** Most sessions the session list shows. */
export const SESSION_LIST_LIMIT = 100

export type RevokeReason = 'sign_out' | 'user' | 'others' | 'reauth' | 'replaced' | 'user_disabled' | 'user_suspended' | 'sso_provider_disabled' | 'directory_off' | 'seats_full'

/** Cut a provider or browser value to `max` UTF-16 units without splitting a character. */
export function cut(value: string | null | undefined, max: number): string | null {
  if (value === null || value === undefined) return null
  const trimmed = value.trim()
  if (trimmed.length === 0) return null
  if (trimmed.length <= max) return trimmed
  let end = max
  const code = trimmed.charCodeAt(end - 1)
  if (code >= 0xd800 && code <= 0xdbff) end -= 1
  return trimmed.slice(0, end)
}

/** A storable inet value, or null. IPv4-mapped IPv6 addresses are stored as IPv4. */
export function inetValue(ip: string | null | undefined): string | null {
  if (!ip || ip.length > 64) return null
  let bare = ip.includes(':') ? ip.replace(/%[0-9A-Za-z._-]+$/, '') : ip
  if (bare.toLowerCase().startsWith('::ffff:') && isIP(bare.slice(7)) === 4) bare = bare.slice(7)
  return isIP(bare) ? bare : null
}

/** The domain of an email address, lower case, or null. */
export function emailDomain(email: string | null): string | null {
  if (!email) return null
  const at = email.lastIndexOf('@')
  return at > 0 && at < email.length - 1 ? email.slice(at + 1).toLowerCase() : null
}

export interface AttemptRow {
  id: string
  nonce: string
  codeVerifier: string
  returnTo: string
  /** PLT-18: an attempt for an organisation's own provider (null: the default provider). */
  org: OrgAttempt | null
}

/** What an attempt for an organisation's provider records (PLT-18). */
export interface OrgAttempt {
  orgId: string
  providerId: string
  /** `test`: an owner's test of the provider, which changes no session. */
  purpose: 'sign_in' | 'test'
  testUserId: string | null
  providerConfigVersion: number | null
}

export type ConsumeResult = { kind: 'ok'; attempt: AttemptRow } | { kind: 'state_invalid' } | { kind: 'binding_mismatch' }

/**
 * ADR 0013: what a typed code came to. `no_request`: this browser asked for no code (no binding cookie, or none that
 * matches a row); `expired`: the code's 10 minutes are over or it was used; `attempts`: the fifth wrong code ended it
 * (this try or an earlier one); `wrong`: not the code, with the tries that remain.
 */
export type EmailCodeResult =
  | { kind: 'ok'; id: string; email: string; returnTo: string }
  | { kind: 'no_request' }
  | { kind: 'expired' }
  | { kind: 'attempts' }
  | { kind: 'wrong'; attemptsLeft: number }

/**
 * The stored hash of a code sent by email: SHA-256 of the browser binding token, a colon and the code. The binding
 * token (32 random bytes) is only in the browser's cookie, so the table cannot be searched for the 8 digits.
 */
export function emailCodeHash(binding: string, code: string): Uint8Array {
  return sha256(`${binding}:${code}`)
}

export interface SessionRow extends SessionTimes {
  id: string
  /** It ended because this browser brought it along to a new sign-in, so the browser has the cookie of the new one. */
  isReplaced: boolean
  userId: string
  csrfTokenHash: Uint8Array
  createdAt: Date
  authenticatedAt: Date
  /** When the person proved who they are for this session, by our clock; null when the way they signed in does not say (SGN-11). */
  provedAt: Date | null
  /** That way; null in a session from before SGN-11. */
  signInWay: SignInWay | null
  /** The organisation provider the session came from (PLT-18); null: the default provider. */
  identityProviderId: string | null
  /** The URL name of that provider's organisation while the provider is active, else null: where to sign in again. */
  signInOrgSlug: string | null
}

/** PLT-18: a sign-in through an organisation's own provider. */
export interface OrgSignIn {
  orgId: string
  providerId: string
  /** The settings under which the provider gives its numbers (`user_identities.issued_by`). */
  issuedBy: string
  /**
   * Link the identity to an existing person with the same email (only when the email's domain is verified by the
   * provider's organisation and the provider asserts it); otherwise PLT-03's `account_exists` stands. Never to the
   * account of somebody who is known to be another person (whose-address.ts).
   */
  linkByEmail: boolean
  /** The session ends this many hours after sign-in at the latest. */
  sessionMaxHours: number
}

export interface FinishInput {
  identity: VerifiedIdentity
  /** PLT-18: the organisation provider the person signed in through. */
  org?: OrgSignIn
  ip: string
  userAgent: string | null
  requestId: string
  /** The session cookie the browser still sent, if any: that session is replaced (revoked) by the new one. */
  previousTokenHash: Uint8Array | null
  /**
   * OPS-13: asked just before a new account is made (never for a sign-in to an existing one); false refuses it with
   * `signup_limited` (the handler counts new accounts per address).
   */
  mayCreateAccount?: (tx: Tx) => Promise<boolean>
  /**
   * ADR 0013: this service itself proved the mailbox (the code by email), so a new identity joins the person whose
   * verified primary email it is. A person whose email was never verified is not joined (`account_exists`): someone
   * else may have made that account with this address before its owner came.
   */
  linkVerifiedEmail?: boolean
}

/** What the company says, where its word counts: an address at a domain that it has confirmed. */
const companyWord = ({ provider, subject, email }: Pick<VerifiedIdentity, 'provider' | 'subject' | 'email'>, org: OrgSignIn | null | undefined): CompanyWord | null => {
  const address = cut(email, 320)
  return org?.linkByEmail && address ? { orgId: org.orgId, provider, subject, issuedBy: org.issuedBy, email: address } : null
}

/** The `user_identities.provider` of the numbers that the directory of an organisation gives people. Nobody signs in with one. */
const directoryOf = (orgId: string): string => `directory:${orgId}`

export type FinishResult =
  | { kind: 'ok'; userId: string; sessionId: string; token: string; created: boolean; linked: boolean; /** Who had the address before, and is somebody else (whose-address.ts). */ addressFrom: string | null; absoluteExpiresAt: Date }
  | { kind: 'account_exists' | 'user_disabled' | 'account_suspended' | 'domain_not_allowed' | 'not_in_beta' | 'signup_closed' | 'signup_limited'; userId: string | null }

export interface MeRow {
  id: string
  email: string | null
  emailVerified: boolean
  displayName: string | null
  workArea: WorkArea | null
  acceptsAtOnce: boolean
  quietUseSign: boolean
  /** EVR-5 */
  language: AppLanguageCode | null
  browserLanguage: AppLanguageCode | null
}

export interface SessionListRow {
  id: string
  createdAt: Date
  lastSeenAt: Date
  userAgent: string | null
  ipPrefix: string | null
}

interface RevokedRow {
  id: string
  user_id: string
}

/** Sessions ended by one transaction, logged (`session_revoked`) once it has committed. */
type Ended = Array<{ id: string; reason: RevokeReason }>

function bytes(value: Uint8Array): Buffer {
  return Buffer.from(value.buffer, value.byteOffset, value.byteLength)
}

/** A concurrent first sign-in of the same identity committed during ours: the transaction is rolled back and run again. */
class SignInRaced extends Error {}

/** Who an audit row names (PLT-10 `AuditEventInput`). */
type AuditWho = Pick<AuditEventInput, 'orgId' | 'actor' | 'ip' | 'userAgent' | 'requestId'>

export class IdentityStore {
  readonly audit: AuditSink

  constructor(
    private readonly db: Db,
    private readonly config: IdentityConfig,
    private readonly now: () => number,
    private readonly log?: Logger,
    /** PLT-10's sink (`deps.auditSink`); a strict one of its own when absent (tests). */
    audit?: AuditSink,
    /**
     * OPS-16: whether a first sign-in may make an account (`cloud.signup`, and the beta allow-list while
     * `cloud.beta_allowlist` is on); every new account is allowed when absent.
     */
    private readonly signupGate?: SignupGate,
  ) {
    this.audit = audit ?? createAuditSink({ db, env: 'development' })
  }

  private logEnded(ended: Ended): void {
    for (const e of ended) this.log?.info('Session revoked', { event: 'session_revoked', session_id: e.id, reason: e.reason })
  }

  // ---- before the person is known: the system task identity.lookup ----

  async createAttempt(input: { state: string; binding: string; nonce: string; codeVerifier: string; returnTo: string; org?: OrgAttempt }): Promise<void> {
    const now = this.now()
    const org = input.org ?? null
    await this.db.system(
      'identity.lookup',
      (tx) => tx.sql`
        insert into sign_in_attempts (id, state_hash, browser_binding_hash, nonce, code_verifier, return_to, created_at, expires_at,
          identity_provider_id, provider_org_id, purpose, test_user_id, provider_config_version)
        values (${Bun.randomUUIDv7()}, ${bytes(sha256(input.state))}, ${bytes(sha256(input.binding))}, ${input.nonce}, ${input.codeVerifier},
          ${input.returnTo}, ${new Date(now)}, ${new Date(now + SIGN_IN_ATTEMPT_TTL_MS)},
          ${org?.providerId ?? null}, ${org?.orgId ?? null}, ${org?.purpose ?? 'sign_in'}, ${org?.testUserId ?? null}, ${org?.providerConfigVersion ?? null})`,
      { name: 'identity.attempt_create' },
    )
  }

  /**
   * Check and use a sign-in attempt: it exists by its state hash, is unexpired and unused, and its binding matches the
   * browser's binding cookie; then it is marked used, in the same transaction (the row lock makes two callbacks with
   * one state end with exactly one `ok`). A binding mismatch leaves the attempt unused. An attempt is for one callback:
   * the default provider's (`for: 'default'`) or an organisation provider's (`for: 'org'`, PLT-18); at the other one
   * it is `state_invalid` and stays unused.
   */
  async consumeAttempt(state: string, binding: string | null, kind: 'default' | 'org' = 'default'): Promise<ConsumeResult> {
    const now = new Date(this.now())
    return this.db.system(
      'identity.lookup',
      async (tx) => {
        const rows = await tx.sql<{
          id: string
          browser_binding_hash: Uint8Array
          nonce: string
          code_verifier: string
          return_to: string
          expires_at: Date
          consumed_at: Date | null
          identity_provider_id: string | null
          provider_org_id: string | null
          purpose: 'sign_in' | 'test'
          test_user_id: string | null
          provider_config_version: number | null
        }>`
          select id, browser_binding_hash, nonce, code_verifier, return_to, expires_at, consumed_at, identity_provider_id, provider_org_id, purpose, test_user_id,
            provider_config_version
          from sign_in_attempts where state_hash = ${bytes(sha256(state))} for update`
        const row = rows[0]
        if (!row || row.consumed_at !== null || row.expires_at.getTime() <= now.getTime()) return { kind: 'state_invalid' } as ConsumeResult
        if ((row.identity_provider_id !== null) !== (kind === 'org')) return { kind: 'state_invalid' } as ConsumeResult
        if (binding === null || !sameHash(sha256(binding), new Uint8Array(row.browser_binding_hash))) return { kind: 'binding_mismatch' } as ConsumeResult
        await tx.sql`update sign_in_attempts set consumed_at = ${now} where id = ${row.id}`
        const org: OrgAttempt | null =
          row.identity_provider_id && row.provider_org_id
            ? {
                orgId: row.provider_org_id,
                providerId: row.identity_provider_id,
                purpose: row.purpose,
                testUserId: row.test_user_id,
                providerConfigVersion: row.provider_config_version === null ? null : Number(row.provider_config_version),
              }
            : null
        return { kind: 'ok', attempt: { id: row.id, nonce: row.nonce, codeVerifier: row.code_verifier, returnTo: row.return_to, org } } as ConsumeResult
      },
      { name: 'identity.attempt_consume' },
    )
  }

  // ---- ADR 0013: the codes of the sign-in by email ----

  /** One code for `email`, asked from the browser that holds `binding` (new with every request, so that browser's earlier code stops working). */
  async createEmailCode(input: { id: string; email: string; binding: string; code: string; returnTo: string; ip: string }): Promise<void> {
    const now = this.now()
    await this.db.system(
      'identity.lookup',
      (tx) => tx.sql`
        insert into email_sign_in_codes (id, email, browser_binding_hash, code_hash, return_to, created_at, expires_at, created_ip)
        values (${input.id}, ${input.email}, ${bytes(sha256(input.binding))}, ${bytes(emailCodeHash(input.binding, input.code))}, ${input.returnTo},
          ${new Date(now)}, ${new Date(now + EMAIL_CODE_TTL_MS)}, ${inetValue(input.ip)}::inet)`,
      { name: 'identity.email_code_create' },
    )
  }

  /** The email of a code could not be sent: the row goes, so nothing waits for a code nobody got. */
  async deleteEmailCode(id: string): Promise<void> {
    await this.db.system('identity.lookup', (tx) => tx.sql`delete from email_sign_in_codes where id = ${id}`, { name: 'identity.email_code_delete' })
  }

  /**
   * Check a typed code against the row of this browser's binding cookie and use it, in one transaction (the row lock
   * makes two requests with one code end with exactly one `ok`). A wrong code counts; the fifth ends the row.
   */
  async consumeEmailCode(binding: string | null, code: string): Promise<EmailCodeResult> {
    if (!isTokenShape(binding)) return { kind: 'no_request' }
    const now = new Date(this.now())
    return this.db.system(
      'identity.lookup',
      async (tx) => {
        const rows = await tx.sql<{ id: string; email: string; code_hash: Uint8Array; return_to: string; expires_at: Date; consumed_at: Date | null; failed_attempts: number }>`
          select id, email::text as email, code_hash, return_to, expires_at, consumed_at, failed_attempts
          from email_sign_in_codes where browser_binding_hash = ${bytes(sha256(binding))} for update`
        const row = rows[0]
        if (!row) return { kind: 'no_request' } as EmailCodeResult
        if (row.consumed_at !== null || row.expires_at.getTime() <= now.getTime()) return { kind: 'expired' } as EmailCodeResult
        if (row.failed_attempts >= EMAIL_SIGN_IN_CODE_ATTEMPTS) return { kind: 'attempts' } as EmailCodeResult
        if (!sameHash(emailCodeHash(binding, code), new Uint8Array(row.code_hash))) {
          const failed = Number(row.failed_attempts) + 1
          await tx.sql`update email_sign_in_codes set failed_attempts = ${failed} where id = ${row.id}`
          return (failed >= EMAIL_SIGN_IN_CODE_ATTEMPTS ? { kind: 'attempts' } : { kind: 'wrong', attemptsLeft: EMAIL_SIGN_IN_CODE_ATTEMPTS - failed }) as EmailCodeResult
        }
        await tx.sql`update email_sign_in_codes set consumed_at = ${now} where id = ${row.id}`
        return { kind: 'ok', id: row.id, email: row.email, returnTo: row.return_to } as EmailCodeResult
      },
      { name: 'identity.email_code_consume' },
    )
  }

  /**
   * PLT-18 SAML: the organisation and provider an attempt was made for, found by its state whether used, expired or
   * not, without the binding check. It only says whose certificates a SAML response is checked with: the attempt is
   * then used by `consumeAttempt`, once every check of the response has passed. Null for no attempt, or one for the
   * default provider.
   */
  async peekOrgAttempt(state: string): Promise<Pick<OrgAttempt, 'orgId' | 'providerId' | 'purpose'> | null> {
    const rows = await this.db.system(
      'identity.lookup',
      (tx) => tx.sql<{ provider_org_id: string | null; identity_provider_id: string | null; purpose: OrgAttempt['purpose'] }>`
        select provider_org_id, identity_provider_id, purpose from sign_in_attempts where state_hash = ${bytes(sha256(state))}`,
      { name: 'identity.attempt_peek' },
    )
    const r = rows[0]
    return r?.provider_org_id && r.identity_provider_id ? { orgId: r.provider_org_id, providerId: r.identity_provider_id, purpose: r.purpose } : null
  }

  /** At the start of an installation for one organisation: from which sign-in the numbers are that nobody has written it beside yet (own-sign-in.ts). */
  async noteOwnSignIn(): Promise<void> {
    const own = this.config.ownSignIn
    if (!own) return
    const { noted, fromBefore } = await this.db.system('identity.lookup', (tx) => noteNumbers(tx, own), { name: 'identity.note_numbers' })
    if (noted > 0 || fromBefore > 0) this.log?.info(`The company's own sign-in: ${fromBefore} people are known through the one of before, and are found by their address`, { event: 'own_sign_in', noted, people_from_before: fromBefore })
  }

  /** After a verified identity: find or create the person, apply the refusals, create a new session. */
  async finishSignIn(input: FinishInput): Promise<FinishResult> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.finishOnce(input)
      } catch (err) {
        // Two first sign-ins of one identity (or of one email) at the same moment: the one that loses (a unique
        // violation, or its email check seeing the other's new user) starts over and finds the other's rows.
        if (attempt < 3 && (err instanceof SignInRaced || sqlState(err) === '23505')) continue
        throw err
      }
    }
  }

  private async finishOnce(input: FinishInput): Promise<FinishResult> {
    const { identity } = input
    const nowMs = this.now()
    const now = new Date(nowMs)
    const email = cut(identity.email, 320)
    const displayName = cut(identity.name, 200)
    const domains = this.config.allowedEmailDomains
    const domainAllowed = domains.length === 0 || (identity.emailVerified && domains.includes(emailDomain(email) ?? ''))
    const actor = (userId: string | null): AuditWho => ({
      orgId: null,
      actor: { type: userId ? 'user' : 'anonymous', id: userId },
      ip: input.ip,
      userAgent: input.userAgent,
      requestId: input.requestId,
    })

    // the company's own sign-in, in an installation for one organisation
    const own = !input.org && identity.provider === 'nexgile' && this.config.ownSignIn ? this.config.ownSignIn : null
    const issuedBy = input.org?.issuedBy ?? (own && ownNumbers(own))
    const ended: Ended = []
    const result = await this.db.system(
      'identity.lookup',
      async (tx) => {
        const found = await tx.sql<{ issued_by: string | null; has_this_address: boolean; user_id: string; identity_id: string; disabled_at: Date | null; deleted_at: Date | null; suspended_at: Date | null; domain_moved: boolean }>`
          select i.issued_by, coalesce(u.email_verified and u.primary_email = ${identity.emailVerified ? email : null}, false) as has_this_address, i.user_id, i.id as identity_id, u.disabled_at, u.deleted_at, u.suspended_at,
            u.email_verified and exists (select 1 from org_domains d where d.domain = split_part(u.primary_email::text, '@', 2)::citext and d.state = 'verified' and d.org_id <> ${input.org?.orgId ?? null}::uuid) as domain_moved
          from user_identities i join users u on u.id = i.user_id
          where i.provider = ${identity.provider} and i.subject = ${identity.subject}`
        let userId: string
        let created = false
        let linked = false
        let addressFrom: string | null = null
        let existing: (typeof found)[number] | undefined = found[0]
        const word = companyWord(input.identity, input.org)
        if (own && existing && !isOwnNumber(own, identity.subject, { issuedBy: existing.issued_by, hasThisAddress: existing.has_this_address })) {
          await setNumberAside(tx, existing.identity_id, existing.issued_by!)
          existing = undefined
        }
        const holder: Holder = own && email && identity.emailVerified && !existing?.has_this_address ? await holderOf(tx, own, email) : { kind: 'none' }
        /** The address is not theirs any more. Only once it is certain that whoever comes now is let in. */
        const takeFrom = async (one: Holder) => {
          if (one.kind !== 'another') return
          addressFrom = one.userId
          await takeAddress(tx, one.userId, { orgId: one.orgId, provider: identity.provider, subject: identity.subject, issuedBy: issuedBy!, email: email! })
        }
        if (word) {
          // the address is the number of the person, and the company's directory has it with somebody else by now
          if (existing && !hasNumber(word) && (await isSomebodyElse(tx, existing.user_id, word))) {
            addressFrom = existing.user_id
            await takeAddress(tx, existing.user_id, word)
            existing = undefined
          }
          for (const other of await othersWith(tx, word, existing?.user_id ?? null)) {
            addressFrom = other
            await takeAddress(tx, other, word)
          }
        }
        const join = async (person: { id: string; disabled_at: Date | null; deleted_at: Date | null; suspended_at: Date | null }) => {
          // two people whom the company knows by one address can come at the same moment: the second one waits, and looks again
          // (`no key`: a large write that names them, as an import, holds their account against `for update` until it is done)
          await tx.sql`select 1 from users where id = ${person.id} for no key update`
          if (word && (await isSomebodyElse(tx, person.id, word))) throw new SignInRaced()
          const identityId = Bun.randomUUIDv7()
          await tx.sql`
            insert into user_identities (id, user_id, provider, subject, email, issued_by, created_at)
            values (${identityId}, ${person.id}, ${identity.provider}, ${identity.subject}, ${email}, ${issuedBy}, ${now})`
          existing = { issued_by: issuedBy, has_this_address: true, user_id: person.id, identity_id: identityId, disabled_at: person.disabled_at, deleted_at: person.deleted_at, suspended_at: person.suspended_at, domain_moved: false }
          linked = true
        }
        if (!existing && word) {
          // somebody has another address now, which is all that this provider says of them, and the company's directory knows whose it is
          const known = await accountOfDirectory(tx, word)
          const [person] = known ? await tx.sql<{ id: string; disabled_at: Date | null; deleted_at: Date | null; suspended_at: Date | null }>`select id, disabled_at, deleted_at, suspended_at from users where id = ${known} and deleted_at is null` : []
          if (person) await join(person)
        }
        if (!existing && holder.kind === 'same') {
          const [person] = await tx.sql<{ id: string; disabled_at: Date | null; deleted_at: Date | null; suspended_at: Date | null }>`select id, disabled_at, deleted_at, suspended_at from users where id = ${holder.userId}`
          if (person) await join(person)
        }
        if (!existing && email && (input.org?.linkByEmail || input.linkVerifiedEmail)) {
          // PLT-18: the organisation verified the email's domain and its provider asserts this email, so the identity
          // joins the person who has it (step 6). ADR 0013: a code sent to the mailbox proves it too, and joins the
          // person only when their email was verified before. Never for the account server.
          const owner = await tx.sql<{ id: string; email_verified: boolean; disabled_at: Date | null; deleted_at: Date | null; suspended_at: Date | null }>`
            select id, email_verified, disabled_at, deleted_at, suspended_at from users where primary_email = ${email} and deleted_at is null limit 1`
          const person = owner[0]
          if (person && (input.org?.linkByEmail || person.email_verified)) await join(person)
        }
        if (existing) {
          userId = existing.user_id
          if (existing.disabled_at || existing.deleted_at) return { kind: 'user_disabled', userId } as FinishResult
          // OPS-13: an operator suspended the account; no session is made until `unsuspend`.
          if (existing.suspended_at) return { kind: 'account_suspended', userId } as FinishResult
          if (!domainAllowed) return { kind: 'domain_not_allowed', userId } as FinishResult
          // Another organisation has proved the domain of their address since: this one's provider speaks for it no longer.
          if (existing.domain_moved) return { kind: 'domain_not_allowed', userId } as FinishResult
          const [before] = await tx.sql<{ name: string | null }>`
            with b as (select id, display_name from users where id = ${userId} for no key update)
            update users u set last_sign_in_at = ${now}, display_name = coalesce(${displayName}, u.display_name) from b where u.id = b.id returning b.display_name as name`
          await queueRenamed(this.db, tx, { userId, was: before?.name ?? null, now: displayName }, now)
          await tx.sql`update user_identities set email = ${email}, issued_by = ${issuedBy} where id = ${existing.identity_id}`
          if (holder.kind !== 'same' || holder.userId !== userId) await takeFrom(holder)
          // The email follows the provider unless another person already has it. What was proved once stays proved where the provider of an
          // organisation says the same address without a domain that counts, as after a mistake in the DNS.
          if (email) {
            await tx.sql`
              update users set primary_email = ${email}, email_verified = ${identity.emailVerified}
              where id = ${userId} and (primary_email is distinct from ${email} or email_verified <> ${identity.emailVerified} and (${identity.emailVerified} or ${!input.org}))
                and not exists (select 1 from users o where o.primary_email = ${email} and o.id <> ${userId} and o.deleted_at is null)`
          }
        } else {
          if (!domainAllowed) return { kind: 'domain_not_allowed', userId: null } as FinishResult
          if (email) {
            // Never linked by email: an email that another person already has is refused (no account takeover
            // through an identity whose email the provider did not verify).
            const taken = await tx.sql<{ same: boolean }>`
              select exists (select 1 from user_identities i where i.user_id = u.id and i.provider = ${identity.provider} and i.subject = ${identity.subject}) as same
              from users u where u.primary_email = ${email} and u.deleted_at is null limit 1`
            // The user with this email holds this very identity: its first sign-in committed after our lookup above. Where the
            // company's word counts, whoever had the address before was joined or has lost it: another first sign-in committed.
            if (taken[0] && (word || taken[0].same)) throw new SignInRaced()
            if (taken.length > 0 && holder.kind !== 'another') {
              if (holder.kind === 'unsure') this.log?.warn('Somebody has the address of an account, and nobody can say whether they are its person', { event: 'sign_in_number_unknown', user_id: holder.userId })
              return { kind: 'account_exists', userId: null } as FinishResult
            }
          }
          // OPS-16: new accounts can be switched off, and during the beta only listed people get one.
          const decision = this.signupGate ? await this.signupGate.decide(tx, { email, emailVerified: identity.emailVerified }, now) : 'allow'
          if (decision !== 'allow') return { kind: decision, userId: null } as FinishResult
          if (input.mayCreateAccount && !(await input.mayCreateAccount(tx))) return { kind: 'signup_limited', userId: null } as FinishResult
          await takeFrom(holder)
          userId = Bun.randomUUIDv7()
          created = true
          await tx.sql`
            insert into users (id, primary_email, email_verified, display_name, created_at, last_sign_in_at)
            values (${userId}, ${email}, ${identity.emailVerified && email !== null}, ${displayName}, ${now}, ${now})`
          await tx.sql`
            insert into user_identities (id, user_id, provider, subject, email, issued_by, created_at)
            values (${Bun.randomUUIDv7()}, ${userId}, ${identity.provider}, ${identity.subject}, ${email}, ${issuedBy}, ${now})`
          await this.audit.record({ ...actor(userId), action: 'user.created', outcome: 'success', target: { type: 'user', id: userId }, details: { provider: identity.provider } }, tx)
        }

        let before: string | undefined
        if (input.previousTokenHash) {
          const replaced = await tx.sql<RevokedRow & { revoked_reason: string }>`
            update user_sessions set revoked_at = ${now}, revoked_reason = case when user_id = ${userId} then 'reauth' else 'replaced' end
            where token_hash = ${bytes(input.previousTokenHash)} and revoked_at is null
            returning id, user_id, revoked_reason`
          for (const row of replaced) await this.revoked(tx, row, row.revoked_reason as RevokeReason, { ...actor(userId) }, ended)
          before = replaced.find((row) => row.user_id === userId)?.id
        }

        const token = randomToken()
        const sessionId = Bun.randomUUIDv7()
        const limits = newSessionLimits(this.config, nowMs)
        if (input.org) {
          // PLT-18: a single sign-on session ends `session_max_hours` after sign-in at the latest.
          const cap = new Date(nowMs + input.org.sessionMaxHours * 3_600_000)
          if (cap < limits.absoluteExpiresAt) limits.absoluteExpiresAt = cap
          if (cap < limits.idleExpiresAt) limits.idleExpiresAt = cap
        }
        // auth_time from the provider, never later than now (a provider clock ahead of ours).
        const authenticatedAt = identity.authenticatedAt && identity.authenticatedAt.getTime() < nowMs ? identity.authenticatedAt : now
        const provedAt = typeof identity.provedAgoMs === 'number' ? new Date(nowMs - identity.provedAgoMs) : null
        const way: SignInWay = input.org ? 'single_sign_on' : identity.provider === EMAIL_PROVIDER_ID ? 'email_code' : 'account'
        await tx.sql`
          insert into user_sessions (id, user_id, token_hash, csrf_token_hash, created_at, last_seen_at, idle_expires_at, absolute_expires_at,
            created_ip, user_agent, authenticated_at, identity_provider_id, proved_at, sign_in_method)
          values (${sessionId}, ${userId}, ${bytes(sha256(token))}, ${bytes(sha256(csrfTokenFor(token)))}, ${now}, ${now}, ${limits.idleExpiresAt},
            ${limits.absoluteExpiresAt}, ${inetValue(input.ip)}::inet, ${cut(input.userAgent, 512)}, ${authenticatedAt}, ${input.org?.providerId ?? null}, ${provedAt}, ${way})`
        // CTL-4: an Owner who came back from another address, and proves again who they are before they repair the list
        if (before) await wayBackGoesOn(tx, before, sessionId, now)
        await this.audit.record(
          { ...actor(userId), action: 'auth.sign_in.succeeded', outcome: 'success', target: { type: 'session', id: sessionId }, details: { provider: identity.provider, user_id: userId } },
          tx,
        )
        return { kind: 'ok', userId, sessionId, token, created, linked, addressFrom, absoluteExpiresAt: limits.absoluteExpiresAt } as FinishResult
      },
      { name: 'identity.sign_in' },
    )
    this.logEnded(ended)
    return result
  }

  /** A failed sign-in, as its own audit row (no change to roll back with). */
  async recordFailure(reason: string, input: { ip: string; userAgent: string | null; requestId: string; userId: string | null; details?: Record<string, unknown> }): Promise<void> {
    await this.audit.record({
      orgId: null,
      actor: { type: input.userId ? 'user' : 'anonymous', id: input.userId },
      action: 'auth.sign_in.failed',
      outcome: 'failure',
      target: input.userId ? { type: 'user', id: input.userId } : undefined,
      ip: input.ip,
      userAgent: input.userAgent,
      requestId: input.requestId,
      // Checked against the catalogue's schema by the sink.
      details: { reason, ...input.details } as AuditEventInput<'auth.sign_in.failed'>['details'],
    })
  }

  /** The session of a cookie token hash, with its person's state; null when there is none. */
  async findSession(tokenHash: Uint8Array): Promise<SessionRow | null> {
    const rows = await this.db.system(
      'identity.lookup',
      (tx) => tx.sql<{
        id: string
        user_id: string
        csrf_token_hash: Uint8Array
        created_at: Date
        last_seen_at: Date
        idle_expires_at: Date
        absolute_expires_at: Date
        revoked_at: Date | null
        revoked_reason: RevokeReason | null
        authenticated_at: Date
        disabled_at: Date | null
        deleted_at: Date | null
        identity_provider_id: string | null
        proved_at: Date | null
        sign_in_method: SignInWay | null
        provider_org_slug: string | null
      }>`
        select s.id, s.user_id, s.csrf_token_hash, s.created_at, s.last_seen_at, s.idle_expires_at, s.absolute_expires_at, s.revoked_at, s.revoked_reason,
          s.authenticated_at, coalesce(u.disabled_at, u.suspended_at) as disabled_at, u.deleted_at, s.identity_provider_id, s.proved_at, s.sign_in_method,
          (select o.slug from org_identity_providers p join organizations o on o.id = p.org_id where p.id = s.identity_provider_id and p.state = 'active') as provider_org_slug
        from user_sessions s join users u on u.id = s.user_id
        where s.token_hash = ${bytes(tokenHash)}`,
      { name: 'identity.session_lookup', isOneQuestion: true },
    )
    const r = rows[0]
    if (!r) return null
    return {
      id: r.id,
      userId: r.user_id,
      csrfTokenHash: new Uint8Array(r.csrf_token_hash),
      createdAt: r.created_at,
      lastSeenAt: r.last_seen_at,
      idleExpiresAt: r.idle_expires_at,
      absoluteExpiresAt: r.absolute_expires_at,
      revokedAt: r.revoked_at,
      isReplaced: r.revoked_reason === 'reauth' || r.revoked_reason === 'replaced',
      authenticatedAt: r.authenticated_at,
      userDisabledAt: r.disabled_at,
      userDeletedAt: r.deleted_at,
      identityProviderId: r.identity_provider_id,
      signInOrgSlug: r.provider_org_slug,
      provedAt: r.proved_at,
      signInWay: r.sign_in_method,
    }
  }

  /** Active sessions of every person (the sampled `auth_sessions_active` gauge). */
  async countActiveSessions(): Promise<number> {
    const now = new Date(this.now())
    const rows = await this.db.system(
      'identity.lookup',
      (tx) => tx.sql<{ n: number | string }>`
        select count(*)::int as n from user_sessions where revoked_at is null and idle_expires_at > ${now} and absolute_expires_at > ${now}`,
      { name: 'identity.sessions_count' },
    )
    return Number(rows[0]?.n ?? 0)
  }

  // ---- after: Db.withUser(userId) ----

  /** Move last_seen_at and the idle limit (at most once every 5 minutes, decided by the caller). */
  async touchSession(userId: string, sessionId: string, idleExpiresAt: Date): Promise<void> {
    const now = new Date(this.now())
    await this.db.withUser(userId, (tx) => tx.sql`update user_sessions set last_seen_at = ${now}, idle_expires_at = ${idleExpiresAt} where id = ${sessionId} and revoked_at is null`, {
      name: 'identity.session_touch',
    })
  }

  async me(userId: string): Promise<MeRow | null> {
    const rows = await this.db.withUser(
      userId,
      (tx) => tx.sql<{ id: string; primary_email: string | null; email_verified: boolean; display_name: string | null; work_area: WorkArea | null; accepts_at_once: boolean; quiet_use_sign: boolean; language: string | null; browser_language: string | null }>`
        select id, primary_email, email_verified, display_name, work_area, accepts_at_once, quiet_use_sign, language, browser_language from users where id = ${userId} and deleted_at is null`,
      { name: 'identity.me' },
    )
    const r = rows[0]
    return r ? { id: r.id, email: r.primary_email, emailVerified: r.email_verified, displayName: r.display_name, workArea: r.work_area, acceptsAtOnce: r.accepts_at_once, quietUseSign: r.quiet_use_sign, language: knownLanguage(r.language), browserLanguage: knownLanguage(r.browser_language) } : null
  }

  async listSessions(userId: string): Promise<SessionListRow[]> {
    const now = new Date(this.now())
    const rows = await this.db.withUser(
      userId,
      (tx) => tx.sql<{ id: string; created_at: Date; last_seen_at: Date; user_agent: string | null; ip_prefix: string | null }>`
        select id, created_at, last_seen_at, user_agent,
          case when created_ip is null then null
               when family(created_ip) = 4 then network(set_masklen(created_ip, 24))::text
               else network(set_masklen(created_ip, 48))::text end as ip_prefix
        from user_sessions
        where revoked_at is null and idle_expires_at > ${now} and absolute_expires_at > ${now}
        order by last_seen_at desc, id desc
        limit ${SESSION_LIST_LIMIT}`,
      { name: 'identity.sessions_list' },
    )
    return rows.map((r) => ({ id: r.id, createdAt: r.created_at, lastSeenAt: r.last_seen_at, userAgent: r.user_agent, ipPrefix: r.ip_prefix }))
  }

  /**
   * Revoke one of the person's own sessions. `not_found` when the id is not theirs (row-level security hides other
   * people's sessions); `ok` also when it was already revoked.
   */
  async revokeSession(userId: string, sessionId: string, reason: RevokeReason, ctx: { ip: string; userAgent: string | null; requestId: string }): Promise<'ok' | 'not_found'> {
    const now = new Date(this.now())
    const ended: Ended = []
    const result = await this.db.withUser(
      userId,
      async (tx): Promise<'ok' | 'not_found'> => {
        const rows = await tx.sql<RevokedRow>`
          update user_sessions set revoked_at = ${now}, revoked_reason = ${reason} where id = ${sessionId} and revoked_at is null returning id, user_id`
        if (rows.length === 0) {
          const exists = await tx.sql`select 1 from user_sessions where id = ${sessionId}`
          return exists.length > 0 ? 'ok' : 'not_found'
        }
        for (const row of rows) {
          await this.revoked(tx, row, reason, { orgId: null, actor: { type: 'user', id: userId }, ip: ctx.ip, userAgent: ctx.userAgent, requestId: ctx.requestId }, ended)
        }
        return 'ok'
      },
      { name: 'identity.session_revoke' },
    )
    this.logEnded(ended)
    return result
  }

  /**
   * What the person says about themselves (`PATCH /api/v1/me`): their name, as the people of their organisations see it,
   * what they mostly do, whether they accept offered changes at once (RVW-4), and whether the sign of their use is there only near the end of a budget (CTL-12). What is left out stays. A name the account server gives at a later sign-in replaces it
   * (finishSignIn); the sign-in by email gives none. All as they are afterwards; null when the person no longer exists.
   */
  async updateProfile(
    userId: string,
    change: { displayName?: string | undefined; workArea?: WorkArea | null | undefined; acceptsAtOnce?: boolean | undefined; quietUseSign?: boolean | undefined; language?: AppLanguageCode | null | undefined; browserLanguage?: AppLanguageCode | undefined },
    ctx: { ip: string; userAgent: string | null; requestId: string },
  ): Promise<{ displayName: string | null; workArea: WorkArea | null; acceptsAtOnce: boolean; quietUseSign: boolean; language: AppLanguageCode | null } | null> {
    let was: string | null = null
    const profile = await this.db.withUser(
      userId,
      async (tx) => {
        const rows = await tx.named('identity.update_profile')<{ was: string | null; display_name: string | null; work_area: WorkArea | null; accepts_at_once: boolean; quiet_use_sign: boolean; language: string | null }>`
          with b as (select id, display_name from users where id = ${userId} for no key update)
          update users u
          set display_name = coalesce(${change.displayName ?? null}, u.display_name),
              work_area = case when ${change.workArea !== undefined} then ${change.workArea ?? null} else work_area end,
              accepts_at_once = coalesce(${change.acceptsAtOnce ?? null}, accepts_at_once),
              quiet_use_sign = coalesce(${change.quietUseSign ?? null}, quiet_use_sign),
              language = case when ${change.language !== undefined} then ${change.language ?? null} else language end,
              browser_language = coalesce(${change.browserLanguage ?? null}, browser_language)
          from b where u.id = b.id and u.deleted_at is null
          returning b.display_name as was, u.display_name, work_area, accepts_at_once, quiet_use_sign, language`
        const row = rows[0]
        if (!row) return null
        // The others give no rights and are shown to nobody else, so only a name leaves an event.
        if (change.displayName !== undefined) {
          await this.audit.record(
            { orgId: null, actor: { type: 'user', id: userId }, ip: ctx.ip, userAgent: ctx.userAgent, requestId: ctx.requestId, action: 'user.name_changed', outcome: 'success', target: { type: 'user', id: userId }, details: {} },
            tx,
          )
        }
        was = row.was
        return { displayName: row.display_name, workArea: row.work_area, acceptsAtOnce: row.accepts_at_once, quietUseSign: row.quiet_use_sign, language: knownLanguage(row.language) }
      },
      { name: 'identity.update_profile' },
    )
    // a transaction of its own: in the person's, row security lets nobody queue a job
    if (profile && change.displayName !== undefined) await this.db.system('identity.lookup', (tx) => queueRenamed(this.db, tx, { userId, was, now: profile.displayName }, new Date(this.now())), { name: 'identity.renamed' })
    return profile
  }

  /** Revoke every active session of the person except `keepSessionId`; returns how many. */
  async revokeOthers(userId: string, keepSessionId: string, ctx: { ip: string; userAgent: string | null; requestId: string }): Promise<number> {
    const now = new Date(this.now())
    const ended: Ended = []
    const count = await this.db.withUser(
      userId,
      async (tx) => {
        const rows = await tx.sql<RevokedRow>`
          update user_sessions set revoked_at = ${now}, revoked_reason = 'others'
          where id <> ${keepSessionId} and revoked_at is null and idle_expires_at > ${now} and absolute_expires_at > ${now}
          returning id, user_id`
        for (const row of rows) {
          await this.revoked(tx, row, 'others', { orgId: null, actor: { type: 'user', id: userId }, ip: ctx.ip, userAgent: ctx.userAgent, requestId: ctx.requestId }, ended)
        }
        return rows.length
      },
      { name: 'identity.sessions_revoke_others' },
    )
    this.logEnded(ended)
    return count
  }

  /** Sign-out: revoke the current session and record `auth.sign_out`. */
  async signOut(userId: string, sessionId: string, ctx: { ip: string; userAgent: string | null; requestId: string }): Promise<void> {
    const now = new Date(this.now())
    const ended: Ended = []
    await this.db.withUser(
      userId,
      async (tx) => {
        const rows = await tx.sql<RevokedRow>`
          update user_sessions set revoked_at = ${now}, revoked_reason = 'sign_out' where id = ${sessionId} and revoked_at is null returning id, user_id`
        for (const row of rows) {
          await this.notifyRevoked(tx, row, 'sign_out')
          ended.push({ id: row.id, reason: 'sign_out' })
        }
        await this.audit.record(
          { orgId: null, actor: { type: 'user', id: userId }, action: 'auth.sign_out', outcome: 'success', target: { type: 'session', id: sessionId }, details: {}, ip: ctx.ip, userAgent: ctx.userAgent, requestId: ctx.requestId },
          tx,
        )
      },
      { name: 'identity.sign_out' },
    )
    this.logEnded(ended)
  }

  /**
   * Disable a person (OPS-13 abuse, OPS-07 account deletion): `disabled_at` is set and every open session is revoked
   * with `user_disabled` in one transaction, with one `session_revoked` notification each. Returns the sessions ended.
   */
  async disableUser(userId: string, reason: string): Promise<number> {
    const now = new Date(this.now())
    const ended: Ended = []
    let after: Array<() => Promise<void>> = []
    const count = await this.db.withUser(
      userId,
      async (tx) => {
        await tx.sql`update users set disabled_at = coalesce(disabled_at, ${now}) where id = ${userId}`
        const rows = await tx.sql<RevokedRow>`
          update user_sessions set revoked_at = ${now}, revoked_reason = 'user_disabled' where user_id = ${userId} and revoked_at is null returning id, user_id`
        const who: AuditWho = { orgId: null, actor: { type: 'system', id: null }, ip: null, userAgent: null, requestId: null }
        await this.audit.record({ ...who, action: 'user.disabled', outcome: 'success', target: { type: 'user', id: userId }, details: { reason: cut(reason, 200) ?? '' } }, tx)
        for (const row of rows) await this.revoked(tx, row, 'user_disabled', who, ended)
        // PLT-14 revokes the person's personal API tokens in the same transaction (hooks.ts).
        after = await runUserDisabledHooks(tx, { userId, at: now })
        return rows.length
      },
      { name: 'identity.user_disable' },
    )
    this.logEnded(ended)
    for (const then of after) await then()
    return count
  }

  /**
   * Suspend or unsuspend a person (OPS-13, `bun run admin suspend --user`), in one transaction with the operator's
   * audit row (`audit`). Suspending sets `suspended_*` and revokes every open session with `user_suspended`, each with
   * its `auth.session.revoked` row and `session_revoked` notification (PLT-08 closes that session's gateway
   * connections); their next sign-in ends at `/sign-in?error=account_suspended`. Unsuspending clears the columns; the
   * ended sessions stay ended. Asking for the state the person is already in changes and writes nothing
   * (`changed: false`). Null when there is no such person.
   */
  async setSuspended(
    userId: string,
    change: { suspend: boolean; reason: string; operator: string },
    audit: (tx: Tx, sessionsEnded: number) => Promise<void>,
  ): Promise<{ changed: boolean; sessionsEnded: number } | null> {
    const now = new Date(this.now())
    const ended: Ended = []
    const result = await this.db.withUser(
      userId,
      async (tx) => {
        const rows = await tx.named('identity.suspension_lock')<{ suspended: boolean }>`
          select suspended_at is not null as suspended from users where id = ${userId} and deleted_at is null for update`
        const row = rows[0]
        if (!row) return null
        if (row.suspended === change.suspend) return { changed: false, sessionsEnded: 0 }
        if (!change.suspend) {
          await tx.named('identity.unsuspend')`update users set suspended_at = null, suspended_reason = null, suspended_by = null where id = ${userId}`
          await audit(tx, 0)
          return { changed: true, sessionsEnded: 0 }
        }
        await tx.named('identity.suspend')`
          update users set suspended_at = ${now}, suspended_reason = ${cut(change.reason, 500)}, suspended_by = ${change.operator} where id = ${userId}`
        const revoked = await tx.named('identity.suspend_sessions')<RevokedRow>`
          update user_sessions set revoked_at = ${now}, revoked_reason = 'user_suspended' where user_id = ${userId} and revoked_at is null returning id, user_id`
        const who: AuditWho = { orgId: null, actor: { type: 'operator', id: change.operator }, ip: null, userAgent: null, requestId: null }
        for (const r of revoked) await this.revoked(tx, r, 'user_suspended', who, ended)
        await audit(tx, revoked.length)
        return { changed: true, sessionsEnded: revoked.length }
      },
      { name: change.suspend ? 'identity.user_suspend' : 'identity.user_unsuspend' },
    )
    this.logEnded(ended)
    return result
  }

  /**
   * PLT-18: revoke every live session an organisation provider made (the provider was disabled or removed), each with
   * its `auth.session.revoked` row (actor the owner) and `session_revoked` notification. As the system task
   * `sso.sessions`, since the sessions belong to many people. Returns how many.
   */
  async revokeProviderSessions(providerId: string, reason: RevokeReason, by: { userId: string | null; ip: string | null; userAgent: string | null; requestId: string | null }, only: string | null = null): Promise<number> {
    const now = new Date(this.now())
    const ended: Ended = []
    const count = await this.db.system(
      'sso.sessions',
      async (tx) => {
        const rows = await tx.named('sso.sessions.revoke')<RevokedRow>`
          update user_sessions set revoked_at = ${now}, revoked_reason = ${reason}
          where identity_provider_id = ${providerId} and revoked_at is null and (${only}::uuid is null or user_id = ${only}::uuid) returning id, user_id`
        const who: AuditWho = { orgId: null, actor: by.userId ? { type: 'user', id: by.userId } : { type: 'system', id: null }, ip: by.ip, userAgent: by.userAgent, requestId: by.requestId }
        for (const row of rows) await this.revoked(tx, row, reason, who, ended)
        return rows.length
      },
      { name: 'sso.sessions_revoke' },
    )
    this.logEnded(ended)
    return count
  }

  /** PLT-18: the person an identity or (for linking) an email already belongs to, before the sign-in finishes; `org`: the one they sign in through. */
  async personFor(identity: Pick<VerifiedIdentity, 'provider' | 'subject' | 'email'>, org: OrgSignIn | null): Promise<string | null> {
    return this.db.system(
      'identity.lookup',
      async (tx) => {
        const word = companyWord(identity, org)
        const [own] = await tx.sql<{ user_id: string }>`select user_id from user_identities where provider = ${identity.provider} and subject = ${identity.subject}`
        if (own && !(word && !hasNumber(word) && (await isSomebodyElse(tx, own.user_id, word)))) return own.user_id
        if (!word) return null
        const known = await accountOfDirectory(tx, word)
        if (known) return known
        const [person] = await tx.sql<{ id: string }>`select id from users where primary_email = ${word.email} and deleted_at is null limit 1`
        return person && !(await isSomebodyElse(tx, person.id, word)) ? person.id : null
      },
      { name: 'identity.person_lookup' },
    )
  }

  /**
   * The account of somebody whom the directory of an organisation sends: under the number that it gave them before, or with this address. Not one that
   * the directory had under another number: the address is somebody else's now. Nor one whose address was only said (`onlySaid`).
   */
  async personOfDirectory(orgId: string, { number, address }: { number: string | null; address: string | null }): Promise<string | null> {
    const directory = directoryOf(orgId)
    return this.db.system(
      'identity.lookup',
      async (tx) => {
        const [person] = address === null
          ? await tx.sql<{ id: string }>`select u.id from user_identities i join users u on u.id = i.user_id where i.provider = ${directory} and i.subject = ${number} and u.deleted_at is null`
          : await tx.sql<{ id: string }>`
            select u.id from users u where u.primary_email = ${address} and u.deleted_at is null
              and not exists (select 1 from user_identities i where i.user_id = u.id and i.provider = ${directory} and i.subject <> ${number}) and not ${onlySaid(tx, orgId)} limit 1`
        return person?.id ?? null
      },
      { name: 'identity.person_lookup' },
    )
  }

  /** Whether the address of a member or guest of the organisation was only said, by somebody whom it does not know (`onlySaid`). */
  async isAddressOnlySaid(orgId: string, userId: string): Promise<boolean> {
    return this.db.system('identity.lookup', async (tx) => (await tx.sql`select 1 from users u where u.id = ${userId} and ${onlySaid(tx, orgId)}`).length > 0, { name: 'identity.person_lookup' })
  }

  /** The directory deletes somebody, and its entry goes. Under which number it had them stays: their address can come again, with them or with somebody else. */
  async rememberDirectoryNumber(orgId: string, number: string, userId: string): Promise<void> {
    await this.db.system(
      'identity.lookup',
      (tx) => tx.sql`
        insert into user_identities (id, user_id, provider, subject, created_at) values (${Bun.randomUUIDv7()}, ${userId}, ${directoryOf(orgId)}, ${number}, ${new Date(this.now())})
        on conflict (provider, subject) do update set user_id = excluded.user_id`,
      { name: 'identity.directory_number' },
    )
  }

  /** The `identity.cleanup` job (see `cleanupIdentity`). */
  cleanup(): Promise<{ attempts: number; emailCodes: number; sessions: number }> {
    return cleanupIdentity(this.db, this.now())
  }

  private async notifyRevoked(tx: Tx, row: RevokedRow, reason: RevokeReason): Promise<void> {
    const payload = JSON.stringify({ session_id: row.id, user_id: row.user_id, reason })
    await tx.sql`select pg_notify(${SESSION_REVOKED_CHANNEL}, ${payload})`
  }

  private async revoked(
    tx: Tx,
    row: RevokedRow,
    reason: RevokeReason,
    who: AuditWho,
    ended: Ended,
  ): Promise<void> {
    await this.notifyRevoked(tx, row, reason)
    ended.push({ id: row.id, reason })
    await this.audit.record(
      { ...who, action: 'auth.session.revoked', outcome: 'success', target: { type: 'session', id: row.id }, details: { reason, user_id: row.user_id, by: cut(who.actor.id, 200) ?? 'system' } },
      tx,
    )
  }
}

/**
 * The daily `identity.cleanup` job: sign-in attempts and codes sent by email (ADR 0013) older than a day, and sessions
 * revoked or expired more than 30 days ago (OPS-07 may change both periods). A session revoked 29 days ago is kept.
 */
export function cleanupIdentity(db: Db, nowMs: number): Promise<{ attempts: number; emailCodes: number; sessions: number }> {
  return db.system(
    'retention.sweep',
    async (tx) => {
      const attempts = await tx.sql`delete from sign_in_attempts where created_at < ${new Date(nowMs - ATTEMPT_RETENTION_MS)}`
      const emailCodes = await tx.sql`delete from email_sign_in_codes where created_at < ${new Date(nowMs - ATTEMPT_RETENTION_MS)}`
      const before = new Date(nowMs - SESSION_RETENTION_MS)
      const sessions = await tx.sql`
        delete from user_sessions
        where (revoked_at is not null and revoked_at < ${before}) or absolute_expires_at < ${before} or idle_expires_at < ${before}`
      // the numbers of a directory go with the people that it sent, once it is disconnected or its organisation deleted
      await tx.sql`
        delete from user_identities i using (select id, case when provider like 'directory:%' then substr(provider, 11)::uuid end as org_id from user_identities where provider like 'directory:%') d
        where i.id = d.id and not exists (select 1 from org_directory_people p where p.org_id = d.org_id)
          and not exists (select 1 from api_tokens t where t.org_id = d.org_id and t.revoked_at is null and 'directory:sync' = any(t.scopes))`
      return { attempts: attempts.count ?? 0, emailCodes: emailCodes.count ?? 0, sessions: sessions.count ?? 0 }
    },
    { name: 'identity.cleanup' },
  )
}
