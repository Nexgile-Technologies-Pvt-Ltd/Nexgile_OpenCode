/**
 * Signing an approval (SGN-11, docs/specs/signatures.md). Three steps, because the person leaves the page to sign in:
 *
 * 1. They choose a meaning. The approval is tried first (`rehearseApproval`), so nobody signs in for an approval that is
 *    refused, and then kept as a request (`storeRequest`) with the address of a new sign-in.
 * 2. They sign in, the way they did before: with the account, by a code, or at their organisation's identity provider,
 *    which is asked for a new sign-in (`prompt=login` with `max_age=0`, `ForceAuthn`).
 * 3. The same person, in a session made after the request, whose sign-in the provider says is not older than the request,
 *    signs it (`claimRequest`). The approval is made with every check again, and the signature with it.
 *
 * 21 CFR 11.200(a)(1) lets later signatures of one session use less than the first. Here each asks for a whole sign-in: a
 * session signs once (`approval_signatures.session_id` is unique). So there is no series to keep apart, and whoever finds
 * an open browser cannot sign with it.
 */
import type { OrgTx } from '@nexgile/db'
import { SIGNATURE_LIMITS, type ApproveContract, type SignatureRule, type SigningRequest, type SigningResult, type SpecPhase, type StartSigningBody } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { safeReturnTo } from '../../modules/identity/return-to.ts'
import type { SessionInfo } from '../../modules/identity/sessions.ts'
import { policyOf } from '../approval-policy.ts'
import type { SpecsChangeActor } from '../store.ts'
import { localMoment, type SealKeys } from './record.ts'
import type { Signing } from './store.ts'

const MINUTE = 60_000
/** A provider says when somebody signed in to the second. */
const ROUNDING_MS = 1_000

/** The approval as it was chosen before the sign-in: `approval_signing_requests.input`. */
export interface SigningInput {
  revision: number
  note?: string
  stepId?: string
  contracts?: ApproveContract[]
  /** SGN-8: whom the approval was for when it was tried, so the person reads it before they sign. */
  forUserId?: string
}

export interface RequestRow {
  id: string
  projectId: string
  specId: string
  phase: SpecPhase
  asGuest: boolean
  meaning: string
  input: SigningInput
  timeZone: string
  returnTo: string
  createdAt: Date
  expiresAt: Date
  closedAt: Date | null
  signed: boolean
  /** The sign-in of the person who asks gave a signature already. */
  spent: boolean
  printedName: string | null
  guestDomain: string | null
  signedFor: string | null
}

/** Their own request; undefined for anybody else's. `lock`: until the end of the transaction. */
export async function readRequest(tx: OrgTx, id: string, userId: string, sessionId: string, lock = false): Promise<RequestRow | undefined> {
  if (lock) await tx.named('specs.signing.lock')`select 1 from approval_signing_requests where org_id = ${tx.orgId} and id = ${id} and user_id = ${userId} for update`
  const [row] = await tx.named('specs.signing.read')<RequestRow>`
    select r.id, r.project_id as "projectId", r.spec_id as "specId", r.phase, r.as_guest as "asGuest", r.meaning, r.input, r.time_zone as "timeZone", r.return_to as "returnTo",
      r.created_at as "createdAt", r.expires_at as "expiresAt", r.closed_at as "closedAt",
      exists (select 1 from approval_signatures g where g.org_id = r.org_id and g.id = r.id) as signed,
      exists (select 1 from approval_signatures g where g.session_id = ${sessionId}) as spent,
      (select nullif(left(btrim(u.display_name), 200), '') from users u where u.id = r.user_id) as "printedName",
      case when r.as_guest then (select g.email_domain from org_guests g where g.org_id = r.org_id and g.user_id = r.user_id order by g.created_at desc limit 1) end as "guestDomain",
      (select nullif(left(btrim(u.display_name), 200), '') from users u where u.id = (r.input ->> 'forUserId')::uuid) as "signedFor"
    from approval_signing_requests r where r.org_id = ${tx.orgId} and r.id = ${id} and r.user_id = ${userId}`
  return row
}

type Proof = Pick<SessionInfo, 'sessionId' | 'createdAt' | 'provedAt' | 'signInWay'>

/** Where a request stands for the session that asks, and until when it can be signed. Pure. */
export function signingState(row: Pick<RequestRow, 'createdAt' | 'expiresAt' | 'closedAt' | 'signed' | 'spent'>, session: Proof, now: number): { state: SigningRequest['state']; signBy: Date | null } {
  const is = (state: SigningRequest['state']) => ({ state, signBy: null })
  if (row.signed) return is('signed')
  if (row.closedAt !== null || now >= row.expiresAt.getTime()) return is('ended')
  // the sign-in has to come after the choice, in a session of its own
  if (session.createdAt.getTime() <= row.createdAt.getTime() || row.spent || session.signInWay === null) return is('sign_in')
  if (session.provedAt === null || session.provedAt.getTime() + ROUNDING_MS < row.createdAt.getTime()) return is('old_sign_in')
  const signBy = Math.min(row.expiresAt.getTime(), session.provedAt.getTime() + SIGNATURE_LIMITS.confirmMinutes * MINUTE)
  return now >= signBy ? is('sign_in') : { state: 'ready', signBy: new Date(signBy) }
}

/** The address that asks the person to sign in again, the way they signed in to this session, and brings them back. */
export async function signInAgainUrl(tx: OrgTx, { identityProviderId, signInWay }: { identityProviderId: string | null; signInWay: SessionInfo['signInWay'] }, returnTo: string): Promise<string> {
  // our own page asks for a code, which is new each time
  if (signInWay === 'email_code') return `/sign-in?${new URLSearchParams({ returnTo, again: '1' }).toString()}`
  const query = new URLSearchParams({ prompt: 'login', maxAge: '0', returnTo })
  const [org] = identityProviderId
    ? await tx.named('specs.signing.provider')<{ slug: string }>`
        select o.slug from org_identity_providers p join organizations o on o.id = p.org_id where p.org_id = ${tx.orgId} and p.id = ${identityProviderId} and p.state = 'active'`
    : []
  return `${org ? `/api/v1/auth/sso/${encodeURIComponent(org.slug)}` : '/api/v1/auth/sign-in'}?${query.toString()}`
}

/** `returnTo` with `sign=<id>`, so the page opens the request when the person comes back. */
export function pageOf(returnTo: string | undefined, id: string): string {
  const url = new URL(safeReturnTo(returnTo), 'https://page.invalid')
  url.searchParams.set('sign', id)
  return `${url.pathname}${url.search}`
}

/** 409 `conflict` unless the policy asks for a signature and offers this meaning. */
export function requireMeaning(rule: SignatureRule | undefined, meaning: string): void {
  if (!rule) throw new ApiError('conflict', 'This approval is given without a signature.', { details: { reason: 'no_signature_asked' } })
  if (!rule.meanings.includes(meaning)) throw new ApiError('conflict', 'The approval policy does not offer this meaning any more. Choose another one.', { details: { reason: 'meaning_gone', meanings: rule.meanings } })
}

export function requireTimeZone(at: Date, timeZone: string): void {
  if (localMoment(at, timeZone) === null) throw new ApiError('validation_failed', undefined, { details: [{ path: 'timeZone', message: 'is no time zone' }] })
}

/** What approving with a signature needs besides the approval itself. */
export interface SigningNow {
  id: string
  session: Proof
  keys: SealKeys
}

const REFUSED: Record<Exclude<SigningRequest['state'], 'ready'>, string> = {
  sign_in: 'Sign in again to sign this approval.',
  old_sign_in: 'Your identity provider did not ask you to sign in again, or did not say when it did. A signature needs a new sign-in.',
  signed: 'This approval is signed already.',
  ended: 'This signature was cancelled, or it took too long. Start again.',
}

/** 409 `conflict` (`details.reason`: the state) unless the session can sign the request now. */
export function claimedBy(row: RequestRow, session: Proof, now: number): void {
  const { state } = signingState(row, session, now)
  if (state !== 'ready') throw new ApiError('conflict', REFUSED[state], { details: { reason: state } })
}

/** Takes the request, in the transaction of its approval: 404 when it is not theirs, 409 `conflict` (`details.reason`) unless it can be signed now. */
export async function claimRequest(tx: OrgTx, userId: string, { id, session, keys }: SigningNow, now: Date): Promise<Signing> {
  const row = await readRequest(tx, id, userId, session.sessionId, true)
  if (!row) throw new ApiError('not_found')
  claimedBy(row, session, now.getTime())
  await tx.named('specs.signing.close')`update approval_signing_requests set closed_at = ${now} where org_id = ${tx.orgId} and id = ${id}`
  return { requestId: id, meaning: row.meaning, timeZone: row.timeZone, provedAt: session.provedAt!, way: session.signInWay!, sessionId: session.sessionId, keys }
}

export const inputOf = (body: StartSigningBody): SigningInput => ({
  revision: body.revision,
  ...(body.note !== undefined ? { note: body.note } : {}),
  ...(body.stepId !== undefined ? { stepId: body.stepId } : {}),
  ...(body.contracts !== undefined ? { contracts: body.contracts } : {}),
})

/** Ends the person's other open requests for the phase and stores this one. */
export async function storeRequest(tx: OrgTx, actor: SpecsChangeActor, spec: { id: string; phase: SpecPhase }, body: StartSigningBody, { asGuest, forUserId }: { asGuest: boolean; forUserId: string | null }, now: Date): Promise<string> {
  const id = Bun.randomUUIDv7()
  await tx.named('specs.signing.supersede')`
    update approval_signing_requests set closed_at = ${now} where org_id = ${tx.orgId} and user_id = ${actor.userId} and spec_id = ${spec.id} and phase = ${spec.phase} and closed_at is null`
  const [policy] = await tx.named('specs.signing.policy')<{ base: unknown; steps: unknown }>`select approval_policy as base, approval_steps as steps from specs where org_id = ${tx.orgId} and id = ${spec.id} and deleted_at is null`
  if (!policy) throw new ApiError('not_found')
  requireMeaning(policyOf(policy.base, policy.steps).signature, body.meaning)
  requireTimeZone(now, body.timeZone)
  const stored = await tx.named('specs.signing.insert')<{ id: string }>`
    insert into approval_signing_requests (id, org_id, project_id, spec_id, phase, user_id, as_guest, meaning, input, time_zone, return_to, created_at, expires_at)
    select ${id}, ${tx.orgId}, s.project_id, s.id, ${spec.phase}, ${actor.userId}, ${asGuest}, ${body.meaning}, ${{ ...inputOf(body), ...(forUserId ? { forUserId } : {}) }}::jsonb, ${body.timeZone}, ${pageOf(body.returnTo, id)}, ${now},
      ${new Date(now.getTime() + SIGNATURE_LIMITS.requestMinutes * MINUTE)}
    from specs s where s.org_id = ${tx.orgId} and s.id = ${spec.id} and s.deleted_at is null
    returning id`
  if (stored.length === 0) throw new ApiError('not_found')
  return id
}

/** Ends a request that is still open; one that is signed or over stays as it is. */
export async function cancelRequest(tx: OrgTx, id: string, userId: string, now: Date): Promise<void> {
  await tx.named('specs.signing.cancel')`update approval_signing_requests set closed_at = ${now} where org_id = ${tx.orgId} and id = ${id} and user_id = ${userId} and closed_at is null`
}

export async function requestJson(tx: OrgTx, row: RequestRow, session: Proof & { identityProviderId: string | null }, now: number): Promise<SigningRequest> {
  const { state, signBy } = signingState(row, session, now)
  return {
    id: row.id,
    state,
    specId: row.specId,
    phase: row.phase,
    meaning: row.meaning,
    note: row.input.note ?? null,
    revision: row.input.revision,
    printedName: row.printedName,
    ...(row.guestDomain ? { guest: { domain: row.guestDomain } } : {}),
    ...(row.signedFor ? { signedFor: row.signedFor } : {}),
    timeZone: row.timeZone,
    signInUrl: await signInAgainUrl(tx, session, row.returnTo),
    expiresAt: row.expiresAt.toISOString(),
    signBy: signBy?.toISOString() ?? null,
  }
}

export const resultOf = (id: string, r: { phase: SpecPhase; count: number; required: number; approved: boolean }): SigningResult => ({ signatureId: id, phase: r.phase, count: r.count, required: r.required, approved: r.approved })
