/**
 * CTL-7 (#2387): the sign-in of one person at one source: beginning it, coming back, renewing it, and its end. How a service speaks is
 * in ways.ts and ../../knowledge/systems/oauth.ts.
 *
 * - **Beginning.** The state in the address is `ps.<organisation>.<random>`, so that the way back finds the row without looking in other
 *   organisations, and is told apart from a sign-in of a workspace, which has the same address to come back to. Its SHA-256 is kept with
 *   the person for 10 minutes, and one sign-in of a person at a source at a time.
 * - **Coming back.** Whoever began is the only one it works for, once. What the source gives is encrypted with the organisation's key,
 *   and bound to the row: each sign-in is a row of its own, so that nothing that began with one account goes on with the next.
 * - **Using it.** An access that ends is renewed by one request while others wait for it, in this process and in the other ones, because
 *   a renewal often works once. What was renewed is written down before anybody uses it, and that is tried again while the database is
 *   away. A renewal that the source refuses ends the sign-in: the row stays without its tokens, and the person signs in again.
 */
import { randomBytes } from 'node:crypto'
import { isDbUnavailable, type OrgTx } from '@nexgile/db'
import { type OAuthDoneResult, PERSON_SOURCES_LIMITS, type SourceCallbackQuery } from '@nexgile/platform-client'
import { packEncrypted, unpackEncrypted } from '../../notifications/email-data.ts'
import { ConnectionProblem } from '../../knowledge/connections/kinds.ts'
import { beginSignIn, ClientRefused, clientOfTokens, endSignIn, giveBack, type PersonTokens, registerAgain, registerThere, renewTokens, type SystemClient } from '../../knowledge/systems/oauth.ts'
import { accountOf } from './account.ts'
import type { Meta, PersonSources, Who } from './service.ts'
import { slackGivesBack } from './slack.ts'
import { findSource, setClient, type SourceRow } from './store.ts'
import type { KeptWay, Secret } from './ways.ts'

export const PERSON_SOURCE_LABEL = 'person-source-sign-in'
const VERIFIER_LABEL = 'person-source-try'

/** The calls of one way back together: the person waits in a small window. */
const FINISH_MS = 25_000
export const GIVE_BACK_MS = 5_000
/** An access that ends this soon is renewed before it is used. */
const MARGIN_MS = 60_000
/** Whoever renews has this long, with writing it down; whoever waits for them looks again this often. */
const RENEW_MS = 60_000
const RENEW_CALL_MS = 15_000
const WAIT_MS = 150

/** The person has to sign in at the source (again). */
export class SignInNeeded extends Error {
  override readonly name = 'SignInNeeded'
  constructor(readonly state: 'needed' | 'ended') {
    super(state === 'needed' ? 'The person has not signed in there.' : "The person's sign-in there has ended.")
  }
}

const hashOf = (state: string) => new Bun.CryptoHasher('sha256').update(state).digest()
const STATE = /^ps\.([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.[\w-]{43}$/

/** Whether a sign-in that comes back is one of a person, and not one of a workspace. */
export const isPersonState = (state: string | undefined): boolean => state !== undefined && STATE.test(state)

// ── signing in ───────────────────────────────────────────────────────────────

/** How Nexgile is known at the service; where it registers itself and is not known yet, it does so now. */
async function clientOf(s: PersonSources, orgId: string, source: SourceRow, way: Extract<KeptWay, { by: 'page' }>, signal: AbortSignal): Promise<SystemClient> {
  const known = await s.clientOf(orgId, source)
  if (known && !way.registers) return known
  if (!way.registers) throw new ConnectionProblem('client_needed', 'The service does not know Nexgile.')
  const made = known ? await registerAgain(way.signIn, known, s.callbackUrl, s.oauthRules(way), signal) : await registerThere(way.signIn, s.callbackUrl, s.oauthRules(way), signal)
  if (!made) return known!
  return s.deps.db.withOrg(
    orgId,
    async (tx) => {
      const now = await findSource(tx, source.id, 'change')
      if (!now) throw new ConnectionProblem('client_needed', 'The source is gone.')
      // two people who begin at the same moment: the first one's registration holds
      const there = now.client && (await s.openClient(tx, now))
      if (there && there.clientId !== known?.clientId) return there
      await setClient(tx, source.id, await s.sealClient(tx, source.id, made))
      return made
    },
    { name: 'person_sources.registered' },
  )
}

/** The address where the person signs in, for a window of their browser. */
export async function begin(s: PersonSources, who: Who, source: SourceRow): Promise<string> {
  const { way } = source
  if (way.by !== 'page') throw new Error('a source with a key has no page')
  const client = await clientOf(s, who.orgId, source, way, AbortSignal.timeout(FINISH_MS))
  const state = `ps.${who.orgId}.${randomBytes(32).toString('base64url')}`
  const { url, verifier } = await beginSignIn(way.signIn, client, { redirect: s.callbackUrl, state })
  const id = Bun.randomUUIDv7()
  const now = s.deps.now()
  await s.deps.db.withOrg(
    who.orgId,
    async (tx) => {
      await tx.named('person_sources.tries_clean')`
        delete from person_source_tries where org_id = ${who.orgId} and (expires_at <= ${new Date(now)} or (source_id = ${source.id} and user_id = ${who.userId}))`
      await tx.named('person_sources.try_begin')`
        insert into person_source_tries (org_id, id, state_hash, source_id, user_id, verifier_encrypted, expires_at)
        values (${who.orgId}, ${id}, ${hashOf(state)}, ${source.id}, ${who.userId}, ${packEncrypted(await s.deps.encryptForOrg(tx, { label: VERIFIER_LABEL, id }, verifier))},
          ${new Date(now + PERSON_SOURCES_LIMITS.signInMinutes * 60_000)})`
    },
    { userId: who.userId, name: 'person_sources.begin' },
  )
  return url
}

export interface SignInEnd {
  result: OAuthDoneResult
  /** The source, once it is known to be the person's own sign-in. */
  source?: string
  /** For the log line: ids and words of ours only. */
  log: Record<string, string>
}

/** What came back from the page where the person signed in. `userId` null: nobody is signed in to Nexgile in this browser. */
export async function finish(s: PersonSources, userId: string | null, query: SourceCallbackQuery & { iss?: string | undefined }, meta: Meta): Promise<SignInEnd> {
  if (!userId) return { result: 'signed_out', log: {} }
  const orgId = STATE.exec(query.state ?? '')?.[1]
  const begun = orgId ? await s.deps.db.withOrg(orgId, (tx) => takeTry(tx, s, query.state!), { name: 'person_sources.back' }) : null
  if (!orgId || !begun) return { result: 'expired', log: { user_id: userId } }
  const ids = { org_id: orgId, source_id: begun.sourceId, user_id: userId }
  if (begun.userId !== userId) return { result: 'wrong_account', log: { ...ids, reason: 'not_who_began' } }
  const ended = (result: OAuthDoneResult, reason?: string): SignInEnd => ({ result, source: begun.sourceId, log: { ...ids, ...(reason ? { reason } : {}) } })
  if (query.error) return query.error === 'access_denied' ? ended('denied') : ended('error', 'refused_there')
  const who: Who = { orgId, userId, meta }
  const source = await s.deps.db.withOrg(orgId, (tx) => s.mineOrNull(tx, userId, begun.sourceId), { userId, name: 'person_sources.back_source' })
  if (!source || source.way.by !== 'page') return ended('error', 'no_source')
  const { way } = source
  // RFC 9207: a code of another place than the one the person was sent to
  if (!query.code || (query.iss !== undefined && query.iss !== way.signIn.metadata.issuer)) return ended('error', query.code ? 'other_issuer' : 'no_code')
  const signal = AbortSignal.timeout(FINISH_MS)
  const client = await s.clientOf(orgId, source)
  if (!client) return ended('error', 'no_client')
  const rules = s.oauthRules(way)
  try {
    const { scope: _scope, idToken, ...tokens } = await endSignIn(way.signIn, client, { code: query.code, verifier: begun.verifier, redirect: s.callbackUrl }, s.deps.now(), rules, signal)
    const account = await accountOf(way, { access: tokens.access, idToken }, rules, signal)
    await keep(s, who, source, secretOf(tokens), { account, expiresAt: tokens.expiresAt, renews: tokens.refresh !== null })
  } catch (err) {
    if (!(err instanceof ConnectionProblem)) throw err
    await noteClient(s, orgId, source, err)
    return ended('error', err.code)
  }
  return ended('ok')
}

/** A person who typed a key; it was tried already. */
export async function keepKey(s: PersonSources, who: Who, source: SourceRow, parts: Record<string, string>, account: string | null): Promise<void> {
  await keep(s, who, source, { by: 'key', parts }, { account, expiresAt: null, renews: false })
}

const secretOf = (tokens: PersonTokens): Secret => ({ by: 'tokens', access: tokens.access, refresh: tokens.refresh, expiresAt: tokens.expiresAt?.toISOString() ?? null, ...(tokens.client !== undefined && { client: tokens.client }) })

/** Where Nexgile registered itself and is not known any more, it does so again with the next sign-in. A client that somebody entered is theirs to mend. */
async function noteClient(s: PersonSources, orgId: string, source: SourceRow, err: unknown): Promise<void> {
  if (err instanceof ClientRefused && source.way.by === 'page' && source.way.registers) await s.deps.db.withOrg(orgId, (tx) => setClient(tx, source.id, null), { name: 'person_sources.client_forgotten' })
}

async function takeTry(tx: OrgTx, s: PersonSources, state: string): Promise<{ sourceId: string; userId: string; verifier: string } | null> {
  const [row] = await tx.named('person_sources.try_take')<{ id: string; sourceId: string; userId: string; verifier: Uint8Array; live: boolean }>`
    delete from person_source_tries where org_id = ${tx.orgId} and state_hash = ${hashOf(state)}
    returning id, source_id as "sourceId", user_id as "userId", verifier_encrypted as verifier, expires_at > ${new Date(s.deps.now())} as live`
  if (!row?.live) return null
  const verifier = new TextDecoder().decode(await s.deps.decryptForOrg(tx, { label: VERIFIER_LABEL, id: row.id }, unpackEncrypted(new Uint8Array(row.verifier))))
  return { sourceId: row.sourceId, userId: row.userId, verifier }
}

interface Kept {
  account: string | null
  expiresAt: Date | null
  renews: boolean
}

/** A new sign-in takes the place of the one before, which is given back at the source. */
async function keep(s: PersonSources, who: Who, source: SourceRow, secret: Secret, kept: Kept): Promise<void> {
  const before = await s.deps.db.withOrg(
    who.orgId,
    async (tx) => {
      // the choice may have gone while the person was on the page
      const now = await findSource(tx, source.id, 'change')
      if (!now) throw new ConnectionProblem('credential_refused', 'The source is gone.')
      const old = await readRow(tx, s, source.id, who.userId)
      if (old) await tx.named('person_sources.sign_in_replaced')`delete from person_source_sign_ins where org_id = ${who.orgId} and id = ${old.id}`
      const id = Bun.randomUUIDv7()
      await tx.named('person_sources.sign_in')`
        insert into person_source_sign_ins (org_id, id, source_id, user_id, tokens_encrypted, account, expires_at, renews, signed_in_at)
        values (${who.orgId}, ${id}, ${source.id}, ${who.userId}, ${await seal(tx, s, id, secret)}, ${kept.account}, ${kept.expiresAt}, ${kept.renews}, ${new Date(s.deps.now())})`
      await s.record(tx, who, 'person_source.signed_in', source.id, { kind: source.kind, renews: kept.renews, again: old !== null })
      return old?.secret ?? null
    },
    { userId: who.userId, name: 'person_sources.signed_in' },
  )
  if (before) s.giveAllBack([{ orgId: who.orgId, source, secrets: [before] }])
}

const seal = async (tx: OrgTx, s: PersonSources, id: string, secret: Secret): Promise<Uint8Array> => packEncrypted(await s.deps.encryptForOrg(tx, { label: PERSON_SOURCE_LABEL, id }, JSON.stringify(secret)))

interface SignInRow {
  id: string
  /** Null: the source does not take it any more. */
  secret: Secret | null
  expiresAt: Date | null
  isRenewed: boolean
  usedAt: Date | null
}

async function readRow(tx: OrgTx, s: PersonSources, sourceId: string, userId: string): Promise<SignInRow | null> {
  const [row] = await tx.named('person_sources.sign_in_row')<{ id: string; sealed: Uint8Array | null; expiresAt: Date | null; isRenewed: boolean; usedAt: Date | null }>`
    select id, tokens_encrypted as sealed, expires_at as "expiresAt", coalesce(renewing_until > ${new Date(s.deps.now())}, false) as "isRenewed", used_at as "usedAt" from person_source_sign_ins
    where org_id = ${tx.orgId} and source_id = ${sourceId} and user_id = ${userId} for update`
  if (!row) return null
  const { sealed, ...rest } = row
  return { ...rest, secret: sealed ? await openSecret(tx, s, row.id, sealed) : null }
}

export const openSecret = async (tx: OrgTx, s: PersonSources, id: string, sealed: Uint8Array): Promise<Secret> =>
  JSON.parse(new TextDecoder().decode(await s.deps.decryptForOrg(tx, { label: PERSON_SOURCE_LABEL, id }, unpackEncrypted(new Uint8Array(sealed))))) as Secret

/** What was had at a source, given back there as far as it takes that. */
export async function handBack(way: KeptWay, client: SystemClient | null, secrets: readonly Secret[], rules: Parameters<typeof giveBack>[3]): Promise<void> {
  if (way.by !== 'page' || !client) return
  await Promise.all(
    secrets.map(async (secret) => {
      if (secret.by !== 'tokens') return
      if (way.service === 'slack') return void (await slackGivesBack(secret.access, rules, AbortSignal.timeout(GIVE_BACK_MS)))
      await giveBack(way.signIn, clientOfTokens(client, secret.client), { access: secret.access, refresh: secret.refresh, expiresAt: null }, rules, AbortSignal.timeout(GIVE_BACK_MS)).catch(() => false)
    }),
  )
}

// ── using it ─────────────────────────────────────────────────────────────────

/** What the person has at a source now. `signIn`: the row, for whatever goes on with it. */
export interface Access {
  signIn: string
  secret: Secret
}

type Look = { access: Access } | { needs: 'needed' | 'ended' } | { waits: true } | { renew: string; of: string | undefined; id: string; source: SourceRow }

/** `refused`: the access that the source did not take. */
export async function accessOf(s: PersonSources, who: { orgId: string; userId: string }, source: SourceRow, signal: AbortSignal, refused: string | null = null): Promise<Access> {
  for (;;) {
    const found = await s.deps.db.withOrg(who.orgId, (tx) => lookFor(tx, s, source, who.userId, refused), { userId: who.userId, name: 'person_sources.access' })
    if ('access' in found) return found.access
    if ('needs' in found) throw new SignInNeeded(found.needs)
    if ('renew' in found) return renewed(s, who, found, signal)
    await Bun.sleep(WAIT_MS)
    if (signal.aborted) throw new ConnectionProblem('unreachable', 'The sign-in was not renewed in time.')
  }
}

async function lookFor(tx: OrgTx, s: PersonSources, source: SourceRow, userId: string, refused: string | null): Promise<Look> {
  const row = await readRow(tx, s, source.id, userId)
  if (!row) return { needs: 'needed' }
  const { id, secret } = row
  if (!secret) return { needs: 'ended' }
  await noteUse(tx, id, row.usedAt, s.deps.now())
  if (secret.by === 'key') return { access: { signIn: id, secret } }
  const left = row.expiresAt === null ? Infinity : row.expiresAt.getTime() - s.deps.now()
  if (secret.access !== refused && left > (secret.refresh === null ? 0 : MARGIN_MS)) return { access: { signIn: id, secret } }
  if (secret.refresh === null) {
    await endRow(tx, s, source, id)
    return { needs: 'ended' }
  }
  if (row.isRenewed) return { waits: true }
  await tx.named('person_sources.renews')`update person_source_sign_ins set renewing_until = ${new Date(s.deps.now() + RENEW_MS)} where org_id = ${tx.orgId} and id = ${id}`
  return { renew: secret.refresh, of: secret.client, id, source }
}

async function renewed(s: PersonSources, who: { orgId: string; userId: string }, { renew, of, id, source }: { renew: string; of: string | undefined; id: string; source: SourceRow }, signal: AbortSignal): Promise<Access> {
  const { way } = source
  const until = s.deps.now() + RENEW_MS - 5_000
  let isOfBefore = false
  try {
    const known = way.by === 'page' ? await s.clientOf(who.orgId, source) : null
    if (way.by !== 'page' || !known) throw new ClientRefused()
    const client = clientOfTokens(known, of)
    isOfBefore = client !== known
    // not the caller's signal: a renewal that is under way is finished, also when nobody waits for it any more
    const tokens = await renewTokens(way.signIn, client, renew, s.deps.now(), s.oauthRules(way), AbortSignal.timeout(RENEW_CALL_MS))
    const secret = secretOf(tokens)
    const isKept = await insist(s, until, () =>
      s.deps.db.withOrg(
        who.orgId,
        async (tx) => {
          const rows = await tx.named('person_sources.renewed')`
            update person_source_sign_ins set tokens_encrypted = ${await seal(tx, s, id, secret)}, expires_at = ${tokens.expiresAt}, renews = ${tokens.refresh !== null}, renewing_until = null
            where org_id = ${who.orgId} and id = ${id} and ended_at is null returning 1`
          return rows.length > 0
        },
        { userId: who.userId, name: 'person_sources.renewed' },
      ),
    )
    if (!isKept) {
      // it was ended meanwhile, and what came is of nobody any more
      await handBack(way, client, [secret], s.oauthRules(way))
      throw new SignInNeeded('needed')
    }
    return { signIn: id, secret }
  } catch (err) {
    if (!(err instanceof ConnectionProblem)) throw err
    const isOver = err.code === 'credential_expired' || err instanceof ClientRefused
    await s.deps.db.withOrg(
      who.orgId,
      async (tx) => {
        if (isOver) await endRow(tx, s, source, id)
        else await tx.named('person_sources.not_renewed')`update person_source_sign_ins set renewing_until = null where org_id = ${who.orgId} and id = ${id}`
      },
      { userId: who.userId, name: 'person_sources.not_renewed' },
    )
    // with what Nexgile is known as today nothing is wrong when the place forgot what it was before
    if (!isOfBefore) await noteClient(s, who.orgId, source, err)
    if (isOver) throw new SignInNeeded('ended')
    if (signal.aborted) throw new ConnectionProblem('unreachable', 'The sign-in was not renewed in time.')
    throw err
  }
}

/** What a source gave in the place of what it had is lost when it is not written down, so that is tried again while the database is away and there is time. */
async function insist<T>(s: PersonSources, until: number, work: () => Promise<T>): Promise<T> {
  for (let wait = 250; ; wait = Math.min(wait * 2, 4_000)) {
    try {
      return await work()
    } catch (err) {
      if (!isDbUnavailable(err) || s.deps.now() + wait > until) throw err
      await Bun.sleep(wait)
    }
  }
}

/** The source does not take it any more. The row stays, so that the person reads that they have to sign in again. */
async function endRow(tx: OrgTx, s: PersonSources, source: SourceRow, id: string): Promise<void> {
  const [row] = await tx.named('person_sources.ended')<{ userId: string }>`
    update person_source_sign_ins set tokens_encrypted = null, expires_at = null, renews = false, renewing_until = null, ended_at = ${new Date(s.deps.now())}
    where org_id = ${tx.orgId} and id = ${id} and ended_at is null returning user_id as "userId"`
  if (row) await s.record(tx, { orgId: tx.orgId, userId: null, meta: null }, 'person_source.ended', source.id, { kind: source.kind, user_id: row.userId })
}

/** The source refused what was good a moment ago. Unless the person signed in again meanwhile. */
export async function endThere(s: PersonSources, orgId: string, source: SourceRow, signIn: string): Promise<void> {
  await s.deps.db.withOrg(orgId, (tx) => endRow(tx, s, source, signIn), { name: 'person_sources.refused' })
}

/** Written once a minute at most. */
async function noteUse(tx: OrgTx, signIn: string, usedAt: Date | null, now: number): Promise<void> {
  if (usedAt && now - usedAt.getTime() < 60_000) return
  await tx.named('person_sources.used')`update person_source_sign_ins set used_at = ${new Date(now)} where org_id = ${tx.orgId} and id = ${signIn}`
}
