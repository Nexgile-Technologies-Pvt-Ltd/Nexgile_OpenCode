/**
 * Each person's own sign-in at a system with an MCP server (docs/specs/other-systems.md): the agent then sees there what the person
 * who asks it may see. And where their meetings are (KNW-6, ../meetings): from there come the ones that they chose. How it is spoken is oauth.ts; here is who began, who came back, and what of it is kept.
 *
 * - **Beginning.** The state in the address is `<organisation>.<random>`, so that the way back finds the row without looking in other
 *   organisations. Its SHA-256 is kept with the person for 10 minutes, and one sign-in of a person at a system at a time.
 * - **Coming back.** The person who began is the only one it works for, once. The tokens are encrypted with the organisation's key;
 *   no answer, log line or audit row has one. The first person also brings the list of what the system can do.
 * - **Using it.** An access that ends is renewed by one request, and others wait for it: a renewal token often works once. One that the
 *   system takes back is renewed once too; when that fails, the person signs in again.
 */
import type { OrgTx } from '@nexgile/db'
import { isMeetingKind, type KnowledgeConnection, type KnowledgeConnectionKind, type OAuthDoneResult, SYSTEM_SIGN_IN_MINUTES, type SystemCallbackQuery } from '@nexgile/platform-client'
import type { AuditDetailsOf } from '../../audit/catalogue.ts'
import { ApiError } from '../../http/errors.ts'
import { packEncrypted, unpackEncrypted } from '../../notifications/email-data.ts'
import { ConnectionProblem } from '../connections/kinds.ts'
import type { ConnectionSession } from '../connections/session.ts'
import { type ConnectionCaller, type ConnectionDeps, getConnection, noteConnection, openConnectionWith } from '../connections/service.ts'
import { type ConnectionRow, credentialOf, findConnection, lockConnection, storeCredential } from '../connections/store.ts'
import { lookSoon } from '../meetings/store.ts'
import { meetingSignIn, rightsNotGiven } from '../meetings/systems.ts'
import { toolsOf } from './client.ts'
import { beginSignIn, ClientRefused, clientOfTokens, endSignIn, giveBack, type OAuthRules, type PersonTokens, registerAgain, renewTokens, type SystemClient, type SystemSignIn } from './oauth.ts'
import { storeTools } from './store.ts'

export const PERSON_TOKENS_LABEL = 'connected-system-person'
const VERIFIER_LABEL = 'connected-system-sign-in'
/** The calls of one way back together: the person waits in a small window. */
const FINISH_MS = 25_000
const GIVE_BACK_MS = 5_000
/** An access that ends this soon is renewed before it is used. */
const MARGIN_MS = 60_000
/** Whoever renews has this long, and whoever waits for them looks again this often. */
const RENEW_MS = 15_000
const WAIT_MS = 200

/** The person has to sign in at the system (again) before the agent can ask it for them. */
export class SignInNeeded extends Error {
  override readonly name = 'SignInNeeded'
  constructor(readonly state: 'needed' | 'ended') {
    super(state === 'needed' ? 'The person has not signed in there.' : "The person's sign-in there has ended.")
  }
}

interface Place {
  kind: KnowledgeConnectionKind
  signIn: SystemSignIn
  client: SystemClient
}

/** The system with how people sign in there; null when it is not there, paused, or signed in to in another way. */
async function placeOf(tx: OrgTx, deps: ConnectionDeps, connectionId: string): Promise<Place | null> {
  const row = await findConnection(tx, connectionId)
  const signIn = row && signInOf(deps, row)
  if (!row || row.state === 'paused' || !signIn) return null
  const stored = await credentialOf(tx, deps.decryptForOrg, connectionId)
  if (!stored || !('people' in stored.credential) || !stored.credential.people.clientId) return null
  return { kind: row.kind, signIn, client: stored.credential.people as SystemClient }
}

const oauthOf = (deps: ConnectionDeps): OAuthRules => ({ ...(deps.fetchRules ? { rules: deps.fetchRules } : {}), development: deps.signIn?.development })
const signInOf = (deps: ConnectionDeps, { kind, config }: Pick<ConnectionRow, 'kind' | 'config'>): SystemSignIn | null => (isMeetingKind(kind) ? meetingSignIn(kind, config, deps.signIn?.development) : kind === 'mcp' ? (config.signIn ?? null) : null)
/** Whether nobody can sign in there now, by the switch of what it is for. */
const isOff = (deps: ConnectionDeps, orgId: string, kind: KnowledgeConnectionKind) => !deps.enabled(orgId) || !deps.signIn || (isMeetingKind(kind) ? deps.meetings?.(orgId, kind) !== true : deps.systems?.(orgId) === false)

type Verb = 'specs.systems.signed_in' | 'specs.systems.signed_out'
async function record<V extends Verb>(deps: Pick<ConnectionDeps, 'auditSink'>, tx: OrgTx, caller: ConnectionCaller, action: V, connectionId: string, details: AuditDetailsOf<V>): Promise<void> {
  await deps.auditSink.record(
    {
      action,
      orgId: caller.orgId,
      actor: { type: 'user', id: caller.userId },
      target: { type: 'knowledge_connection', id: connectionId },
      outcome: 'success',
      details: details as never,
      requestId: caller.meta?.requestId ?? null,
      ip: caller.meta?.ip ?? null,
      userAgent: caller.meta?.userAgent ?? null,
    },
    tx,
  )
}

// ── signing in ───────────────────────────────────────────────────────────────

/** The person said no, or may not say yes: Microsoft has a word of its own for a company whose administrator has to agree first. */
const NOT_ALLOWED: ReadonlySet<string> = new Set(['access_denied', 'consent_required'])
const hashOf = (state: string) => new Bun.CryptoHasher('sha256').update(state).digest()
const STATE = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.[\w-]{43}$/

/** How long a person waits for it when the window opens. */
const REGISTER_MS = 10_000
/** How Nexgile is known there. Where it registered itself when it had another address, it does so once more: the place sends nobody back to an address that it does not know. */
async function clientNow(deps: ConnectionDeps, orgId: string, connectionId: string, { kind, signIn, client }: Place, redirect: string): Promise<SystemClient> {
  // a client that somebody entered has neither of the two, and is theirs to change there
  if (kind !== 'mcp' || (client.redirect === undefined && client.method === undefined)) return client
  const made = await registerAgain(signIn, client, redirect, oauthOf(deps), AbortSignal.timeout(REGISTER_MS))
  if (!made) return client
  // in a transaction of its own: whatever becomes of the request, the place knows it now
  return deps.db.withOrg(
    orgId,
    async (tx) => {
      const row = await lockConnection(tx, connectionId)
      if (!row) return client
      const stored = await credentialOf(tx, deps.decryptForOrg, connectionId)
      const now = stored && 'people' in stored.credential ? (stored.credential.people as SystemClient) : null
      // two people at the same moment: the first one's registration holds
      if (now?.clientId !== client.clientId) return now?.clientId ? now : client
      await storeCredential(tx, deps.encryptForOrg, connectionId, { people: made }, row.credentialExpiresAt)
      return made
    },
    { name: 'knowledge.systems.registered_again' },
  )
}

/** The address where the person signs in, for a window of their browser. */
export async function startSignIn(tx: OrgTx, deps: ConnectionDeps, caller: ConnectionCaller, connectionId: string): Promise<string> {
  const place = await placeOf(tx, deps, connectionId)
  if (!place) throw new ApiError('not_found')
  if (isOff(deps, caller.orgId, place.kind) || !deps.signIn) {
    if (isMeetingKind(place.kind)) throw new ApiError('feature_disabled', 'Meetings do not arrive by themselves for now.', { details: { flag: 'specs.arriving_meetings' } })
    throw new ApiError('feature_disabled', 'Other systems over MCP are turned off for now.', { details: { flag: 'specs.connected_systems' } })
  }
  const state = `${caller.orgId}.${Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url')}`
  const client = await clientNow(deps, caller.orgId, connectionId, place, deps.signIn.redirect).catch((err: unknown) => {
    if (err instanceof ConnectionProblem) throw new ApiError('conflict', err.message, { details: { reason: err.code } })
    throw err
  })
  const { url, verifier } = await beginSignIn(place.signIn, client, { redirect: deps.signIn.redirect, state })
  const id = Bun.randomUUIDv7()
  const now = deps.now()
  await tx.named('knowledge.systems.sign_ins_clean')`
    delete from connected_system_sign_ins where org_id = ${caller.orgId} and (expires_at <= ${new Date(now)} or (connection_id = ${connectionId} and user_id = ${caller.userId}))`
  await tx.named('knowledge.systems.sign_in_begin')`
    insert into connected_system_sign_ins (org_id, id, state_hash, connection_id, user_id, verifier_encrypted, expires_at)
    values (${caller.orgId}, ${id}, ${hashOf(state)}, ${connectionId}, ${caller.userId}, ${packEncrypted(await deps.encryptForOrg(tx, { label: VERIFIER_LABEL, id }, verifier))},
      ${new Date(now + SYSTEM_SIGN_IN_MINUTES * 60_000)})`
  return url
}

export interface SignInEnd {
  result: OAuthDoneResult
  /** The connection, once it is known to be the person's own sign-in. */
  system?: string
  /** For the log line: ids and words of ours only. */
  log: Record<string, string>
}

/** What came back from the place where the person signed in. */
export async function finishSignIn(deps: ConnectionDeps, caller: Omit<ConnectionCaller, 'orgId'> | null, query: SystemCallbackQuery): Promise<SignInEnd> {
  if (!caller) return { result: 'signed_out', log: {} }
  const orgId = STATE.exec(query.state ?? '')?.[1]
  const begun = orgId ? await deps.db.withOrg(orgId, (tx) => takeSignIn(tx, deps, query.state!), { name: 'knowledge.systems.sign_in_back' }) : null
  if (!orgId || !begun) return { result: 'expired', log: { user_id: caller.userId } }
  const ids = { org_id: orgId, connection_id: begun.connectionId, user_id: caller.userId }
  if (begun.userId !== caller.userId) return { result: 'wrong_account', log: { ...ids, reason: 'not_who_began' } }
  const ended = (result: OAuthDoneResult, reason?: string): SignInEnd => ({ result, system: begun.connectionId, log: { ...ids, ...(reason ? { reason } : {}) } })
  if (query.error) return NOT_ALLOWED.has(query.error) ? ended('denied') : ended('error', 'refused_there')
  const place = await deps.db.withOrg(orgId, (tx) => placeOf(tx, deps, begun.connectionId), { name: 'knowledge.systems.sign_in_place' })
  if (!place) return ended('error', 'no_connection')
  if (isOff(deps, orgId, place.kind) || !deps.signIn) return ended('error', 'turned_off')
  // RFC 9207: a code of another place than the one the person was sent to
  if (!query.code || (query.iss !== undefined && query.iss !== place.signIn.metadata.issuer)) return ended('error', query.code ? 'other_issuer' : 'no_code')

  const signal = AbortSignal.timeout(FINISH_MS)
  const who = { ...caller, orgId }
  try {
    const { scope, idToken: _whose, ...tokens } = await endSignIn(place.signIn, place.client, { code: query.code, verifier: begun.verifier, redirect: deps.signIn.redirect }, deps.now(), oauthOf(deps), signal)
    if (isMeetingKind(place.kind)) {
      // without one of them no meeting would ever come, and nobody would know why
      if (rightsNotGiven(place.kind, scope).length > 0) {
        await giveBack(place.signIn, place.client, tokens, oauthOf(deps), AbortSignal.timeout(GIVE_BACK_MS))
        return ended('denied', 'rights_missing')
      }
      await deps.db.withOrg(
        orgId,
        async (tx) => {
          if (!(await lockConnection(tx, begun.connectionId))) throw new ConnectionProblem('credential_refused', 'The connection is gone.')
          await storeTokens(tx, deps, begun.connectionId, caller.userId, tokens)
          await lookSoon(tx, begun.connectionId, caller.userId, new Date(deps.now()))
          await record(deps, tx, who, 'specs.systems.signed_in', begun.connectionId, { renews: tokens.refresh !== null })
        },
        { name: 'knowledge.systems.signed_in' },
      )
      await noteConnection(deps, orgId, begun.connectionId, null, ['credential_refused', 'unreachable'])
      return ended('ok')
    }
    const tools = await openConnectionWith(deps, orgId, begun.connectionId, { credential: { token: tokens.access }, expiresAt: null }, signal).then((session) => toolsOf(session, signal))
    await deps.db.withOrg(
      orgId,
      async (tx) => {
        const row = await lockConnection(tx, begun.connectionId)
        if (!row) throw new ConnectionProblem('credential_refused', 'The connection is gone.')
        await storeTokens(tx, deps, begun.connectionId, caller.userId, tokens)
        await storeTools(tx, begun.connectionId, tools, (row.tools ?? []).length === 0)
        await record(deps, tx, who, 'specs.systems.signed_in', begun.connectionId, { renews: tokens.refresh !== null })
      },
      { name: 'knowledge.systems.signed_in' },
    )
  } catch (err) {
    if (!(err instanceof ConnectionProblem)) throw err
    await noteClient(deps, orgId, begun.connectionId, err)
    return ended('error', err.code)
  }
  await noteConnection(deps, orgId, begun.connectionId, null, ['credential_refused', 'unreachable'])
  return ended('ok')
}

/** A place that does not know Nexgile any more is a matter of the connection, and an Admin's to mend; everything else is the person's. */
async function noteClient(deps: ConnectionDeps, orgId: string, connectionId: string, err: ConnectionProblem): Promise<void> {
  if (err instanceof ClientRefused) await noteConnection(deps, orgId, connectionId, 'credential_refused')
}

async function takeSignIn(tx: OrgTx, deps: ConnectionDeps, state: string): Promise<{ connectionId: string; userId: string; verifier: string } | null> {
  const [row] = await tx.named('knowledge.systems.sign_in_take')<{ id: string; connectionId: string; userId: string; verifier: Uint8Array; live: boolean }>`
    delete from connected_system_sign_ins where org_id = ${tx.orgId} and state_hash = ${hashOf(state)}
    returning id, connection_id as "connectionId", user_id as "userId", verifier_encrypted as verifier, expires_at > ${new Date(deps.now())} as live`
  if (!row?.live) return null
  const verifier = new TextDecoder().decode(await deps.decryptForOrg(tx, { label: VERIFIER_LABEL, id: row.id }, unpackEncrypted(new Uint8Array(row.verifier))))
  return { connectionId: row.connectionId, userId: row.userId, verifier }
}

async function storeTokens(tx: OrgTx, deps: ConnectionDeps, connectionId: string, userId: string, tokens: PersonTokens, isRenewal = false): Promise<void> {
  // the id is in what the value is encrypted with, so the two are written together
  const [row] = await tx.named('knowledge.systems.person_id')<{ id: string }>`
    select id from connected_system_people where org_id = ${tx.orgId} and connection_id = ${connectionId} and user_id = ${userId} for update`
  const id = row?.id ?? Bun.randomUUIDv7()
  const sealed = packEncrypted(await deps.encryptForOrg(tx, { label: PERSON_TOKENS_LABEL, id }, JSON.stringify(tokens)))
  await tx.named('knowledge.systems.person_store')`
    insert into connected_system_people as p (org_id, id, connection_id, user_id, tokens_encrypted, expires_at, renews, signed_in_at)
    values (${tx.orgId}, ${id}, ${connectionId}, ${userId}, ${sealed}, ${tokens.expiresAt}, ${tokens.refresh !== null}, ${new Date(deps.now())})
    on conflict (org_id, connection_id, user_id) do update set id = excluded.id, tokens_encrypted = excluded.tokens_encrypted, expires_at = excluded.expires_at,
      renews = excluded.renews, renewing_until = null, signed_in_at = case when ${isRenewal} then p.signed_in_at else excluded.signed_in_at end`
}

interface PersonRow {
  id: string
  tokens: PersonTokens | null
  isRenewed: boolean
}

async function personRow(tx: OrgTx, deps: ConnectionDeps, connectionId: string, userId: string): Promise<PersonRow | null> {
  const [row] = await tx.named('knowledge.systems.person')<{ id: string; sealed: Uint8Array | null; isRenewed: boolean }>`
    select id, tokens_encrypted as sealed, coalesce(renewing_until > ${new Date(deps.now())}, false) as "isRenewed" from connected_system_people
    where org_id = ${tx.orgId} and connection_id = ${connectionId} and user_id = ${userId} for update`
  if (!row) return null
  if (!row.sealed) return { id: row.id, tokens: null, isRenewed: false }
  const { expiresAt, ...rest } = JSON.parse(new TextDecoder().decode(await deps.decryptForOrg(tx, { label: PERSON_TOKENS_LABEL, id: row.id }, unpackEncrypted(new Uint8Array(row.sealed))))) as Omit<PersonTokens, 'expiresAt'> & { expiresAt: string | null }
  return { id: row.id, tokens: { ...rest, expiresAt: expiresAt === null ? null : new Date(expiresAt) }, isRenewed: row.isRenewed }
}

/** The person signs out: what we have is forgotten, and given back there. */
export async function endOwnSignIn(deps: ConnectionDeps, caller: ConnectionCaller, connectionId: string): Promise<void> {
  const had = await deps.db.withOrg(
    caller.orgId,
    async (tx) => {
      const row = await personRow(tx, deps, connectionId, caller.userId)
      if (!row) return null
      await tx.named('knowledge.systems.person_gone')`delete from connected_system_people where org_id = ${caller.orgId} and id = ${row.id}`
      await record(deps, tx, caller, 'specs.systems.signed_out', connectionId, {})
      return row.tokens && { tokens: row.tokens, place: await placeOf(tx, deps, connectionId) }
    },
    { name: 'knowledge.systems.sign_out' },
  )
  if (had?.place && !isOff(deps, caller.orgId, had.place.kind)) await giveBack(had.place.signIn, clientOfTokens(had.place.client, had.tokens.client), had.tokens, oauthOf(deps), AbortSignal.timeout(GIVE_BACK_MS))
}

// ── using it ─────────────────────────────────────────────────────────────────

/** Works there as the person. `SignInNeeded` when they have to sign in; any other `ConnectionProblem` is the system's or the connection's. */
export async function asPerson<T>(deps: ConnectionDeps, orgId: string, connectionId: string, userId: string, signal: AbortSignal, work: (session: ConnectionSession) => Promise<T>): Promise<T> {
  const attempt = async (access: string) => work(await openConnectionWith(deps, orgId, connectionId, { credential: { token: access }, expiresAt: null }, signal))
  const isRefused = (err: unknown) => err instanceof ConnectionProblem && err.code === 'credential_refused'
  const first = await accessOf(deps, orgId, connectionId, userId, signal, null)
  try {
    return await attempt(first)
  } catch (err) {
    if (!isRefused(err)) throw err
  }
  // the system may end an access before its time
  const second = await accessOf(deps, orgId, connectionId, userId, signal, first)
  try {
    return await attempt(second)
  } catch (err) {
    if (!isRefused(err)) throw err
    await endThere(deps, orgId, connectionId, userId, second)
    throw new SignInNeeded('ended')
  }
}

/** A check asks with nobody's account. Whoever asked for it and is signed in brings what the system can do now. */
export async function lookAgainAs(deps: ConnectionDeps, caller: ConnectionCaller, connection: KnowledgeConnection): Promise<KnowledgeConnection> {
  const signal = AbortSignal.timeout(FINISH_MS)
  try {
    const tools = await asPerson(deps, caller.orgId, connection.id, caller.userId, signal, (session) => toolsOf(session, signal))
    return await deps.db.withOrg(
      caller.orgId,
      async (tx) => {
        await storeTools(tx, connection.id, tools, false)
        return getConnection(tx, connection.id, deps.now())
      },
      { name: 'knowledge.systems.look_again' },
    )
  } catch (err) {
    // the sign-in is the person's to renew, and what is wrong with the connection is noted there
    if (err instanceof SignInNeeded || err instanceof ConnectionProblem) return connection
    throw err
  }
}

type Look = { access: string } | { needs: 'needed' | 'ended' } | { waits: true } | { renew: string; of: string | undefined; place: Place }

/** The person's access as it is good now. `refused`: the one that the system did not take. */
async function accessOf(deps: ConnectionDeps, orgId: string, connectionId: string, userId: string, signal: AbortSignal, refused: string | null): Promise<string> {
  for (;;) {
    const found = await deps.db.withOrg(orgId, (tx) => lookFor(tx, deps, connectionId, userId, refused), { name: 'knowledge.systems.person_access' })
    if ('access' in found) return found.access
    if ('needs' in found) throw new SignInNeeded(found.needs)
    if ('renew' in found) return renewed(deps, orgId, connectionId, userId, found.renew, found.of, found.place, signal)
    await Bun.sleep(WAIT_MS)
    if (signal.aborted) throw new ConnectionProblem('unreachable', 'The sign-in was not renewed in time.')
  }
}

async function lookFor(tx: OrgTx, deps: ConnectionDeps, connectionId: string, userId: string, refused: string | null): Promise<Look> {
  const row = await personRow(tx, deps, connectionId, userId)
  if (!row) return { needs: 'needed' }
  if (!row.tokens) return { needs: 'ended' }
  const { access, refresh, expiresAt, client } = row.tokens
  const left = expiresAt === null ? Infinity : expiresAt.getTime() - deps.now()
  if (access !== refused && left > (refresh === null ? 0 : MARGIN_MS)) return { access }
  const place = refresh === null ? null : await placeOf(tx, deps, connectionId)
  if (refresh === null || !place) {
    await endRow(tx, row.id)
    return { needs: 'ended' }
  }
  if (row.isRenewed) return { waits: true }
  await tx.named('knowledge.systems.person_renews')`
    update connected_system_people set renewing_until = ${new Date(deps.now() + RENEW_MS)} where org_id = ${tx.orgId} and id = ${row.id}`
  return { renew: refresh, of: client, place }
}

async function renewed(deps: ConnectionDeps, orgId: string, connectionId: string, userId: string, refresh: string, of: string | undefined, place: Place, signal: AbortSignal): Promise<string> {
  const client = clientOfTokens(place.client, of)
  const isMine = async (tx: OrgTx) => (await personRow(tx, deps, connectionId, userId))?.tokens?.refresh === refresh
  try {
    const tokens = await renewTokens(place.signIn, client, refresh, deps.now(), oauthOf(deps), AbortSignal.any([signal, AbortSignal.timeout(RENEW_MS)]))
    await deps.db.withOrg(orgId, async (tx) => void ((await isMine(tx)) && (await storeTokens(tx, deps, connectionId, userId, tokens, true))), { name: 'knowledge.systems.person_renewed' })
    return tokens.access
  } catch (err) {
    if (!(err instanceof ConnectionProblem)) throw err
    // what Nexgile was known as before is forgotten there: the person signs in again, and the connection is good
    const isOver = err.code === 'credential_expired' || (err instanceof ClientRefused && client !== place.client)
    await deps.db.withOrg(
      orgId,
      async (tx) => {
        const row = await personRow(tx, deps, connectionId, userId)
        if (row?.tokens?.refresh !== refresh) return
        if (isOver) await endRow(tx, row.id)
        else await tx.named('knowledge.systems.person_not_renewed')`update connected_system_people set renewing_until = null where org_id = ${tx.orgId} and id = ${row.id}`
      },
      { name: 'knowledge.systems.person_not_renewed' },
    )
    if (isOver) throw new SignInNeeded('ended')
    await noteClient(deps, orgId, connectionId, err)
    throw err
  }
}

const endRow = (tx: OrgTx, id: string) => tx.named('knowledge.systems.person_ended')`
  update connected_system_people set tokens_encrypted = null, expires_at = null, renews = false, renewing_until = null where org_id = ${tx.orgId} and id = ${id}`

/** Unless the person signed in again meanwhile. */
async function endThere(deps: ConnectionDeps, orgId: string, connectionId: string, userId: string, access: string): Promise<void> {
  await deps.db.withOrg(
    orgId,
    async (tx) => {
      const row = await personRow(tx, deps, connectionId, userId)
      if (row?.tokens?.access === access) await endRow(tx, row.id)
    },
    { name: 'knowledge.systems.person_refused' },
  )
}
