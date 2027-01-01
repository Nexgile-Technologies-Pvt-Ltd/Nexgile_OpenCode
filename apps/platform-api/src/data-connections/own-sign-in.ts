/**
 * ACR-8 (#2463): a person signs in to a system that is no database on a page of that system, so that a question of theirs gets what they may see there (docs/cloud/data-apps.md). Nobody types a
 * secret here: the system sends the person back with a code, and the platform gets an access and a refresh token for it. They are kept as an account of their own is (own-accounts.ts).
 *
 * - **Beginning.** The state in the address is `ds.<organisation>.<random>`. Its SHA-256 and the secret of PKCE are kept for ten minutes, one try of a person at a connection at a time.
 * - **Coming back.** It works once, for whoever began, while they may ask the connection and it is at the same place. It is tried with a look at what there is, before it is kept.
 * - **Using it.** One program renews while the others wait, because a renewal often works once, and what came is written down before anybody uses it. When the system refuses to renew it, the
 *   sign-in is over: the row stays without its tokens, and the person reads that they have to sign in again.
 *
 * Every call goes the way of the questions (line.ts, or the relay of the company). No log line and no message has a code, a state or a token.
 */
import { randomBytes } from 'node:crypto'
import { ASKED_SYSTEMS, baseOf, entraOf, SqlFailure } from '@nexgile/agent-runtime/connectors/sql/alone'
import { isDbUnavailable, type OrgTx } from '@nexgile/db'
import { DATA_LIMITS, type DataSettings, type DataSystem, type OAuthDoneResult, ownAccountBy, SOURCE_CALLBACK_PATH, type SourceCallbackQuery } from '@nexgile/platform-client'
import { memberAllows } from '../authz/policy.ts'
import type { RequestContext } from '../http/context.ts'
import type { AppDeps } from '../http/deps.ts'
import { ConnectionProblem } from '../knowledge/connections/kinds.ts'
import { beginSignIn, endSignIn, giveBack, type OAuthRules, type PersonTokens, renewTokens, type SystemClient, type SystemSignIn } from '../knowledge/systems/oauth.ts'
import { cut } from '../modules/identity/store.ts'
import { packEncrypted, unpackEncrypted } from '../notifications/email-data.ts'
import { type DataEnv, isThere, openPlace } from './env.ts'
import * as own from './own-accounts.ts'
import type { OpenPlace } from './sessions.ts'
import * as store from './store.ts'
import { type HowItWas, NoTurn } from './turns.ts'
import { longestOf, whyNoTurn } from './turns-said.ts'

const TRY_LABEL = 'data-person-try'
/** The calls of one way back together: the person waits in a small window. */
const FINISH_MS = 45_000
const CALL_MS = 15_000
/** An access that ends this soon is renewed before it is used. */
const MARGIN_MS = 60_000
/** Whoever renews has this long, with writing it down; whoever waits looks again this often. */
const RENEW_MS = 40_000
const WAIT_MS = 150

const STATE = /^ds\.([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.[\w-]{43}$/
const hashOf = (state: string) => new Bun.CryptoHasher('sha256').update(state).digest()
/** Whether a sign-in that comes back to the platform is one of these. */
export const isOwnState = (state: string | undefined): boolean => STATE.test(state ?? '')

interface Page { page: string; token: string; revoke?: string; scope?: string; asks?: Record<string, string | null> }
/** Where the people of each system sign in, and what is asked for: to read over its interface, and to be renewed. */
const PAGES: Partial<Record<DataSystem, (at: { base: string; settings: DataSettings }) => Page>> = {
  // https://help.salesforce.com/s/articleView?id=xcloud.remoteaccess_oauth_web_server_flow.htm
  salesforce: ({ base }) => ({ page: `${base}/services/oauth2/authorize`, token: `${base}/services/oauth2/token`, revoke: `${base}/services/oauth2/revoke`, scope: 'api refresh_token id' }),
  // https://www.servicenow.com/docs/bundle/zurich-platform-security/page/administer/security/concept/c_OAuthAuthorizationCodeFlow.html
  servicenow: ({ base }) => ({ page: `${base}/oauth_auth.do`, token: `${base}/oauth_token.do` }),
  // https://learn.microsoft.com/entra/identity-platform/v2-oauth2-auth-code-flow
  dynamics: ({ settings: { host, tenant, sign_in_url: own } }) => {
    const at = `${String(own ?? entraOf(String(host)))}/${encodeURIComponent(String(tenant))}/oauth2/v2.0`
    // whoever agreed once is not asked each time
    return { page: `${at}/authorize`, token: `${at}/token`, scope: `https://${String(host)}/user_impersonation offline_access`, asks: { prompt: 'select_account' } }
  },
}

/** What stands in `data_person_accounts.secret_encrypted` for somebody who signed in on a page. */
interface Kept { access: string; refresh: string | null; expiresAt: string | null }
const keptOf = ({ access, refresh, expiresAt }: PersonTokens): Kept => ({ access, refresh, expiresAt: expiresAt?.toISOString() ?? null })
const sealed = async (env: Pick<DataEnv, 'encryptForOrg'>, tx: OrgTx, id: string, kept: Kept) => packEncrypted(await env.encryptForOrg(tx, { label: own.OWN_ACCOUNT_LABEL, id }, JSON.stringify(kept)))
const opened = async (env: Pick<DataEnv, 'decryptForOrg'>, tx: OrgTx, id: string, value: Uint8Array): Promise<Kept> =>
  JSON.parse(new TextDecoder().decode(await env.decryptForOrg(tx, { label: own.OWN_ACCOUNT_LABEL, id }, unpackEncrypted(value)))) as Kept

interface There { signIn: SystemSignIn; client: SystemClient; rules: OAuthRules }
/** How the connection is known there. Its program and the page for people are one client of the system. */
async function thereOf(env: DataEnv, orgId: string, row: store.ConnectionRow): Promise<There> {
  const { settings, secret, fetch } = await env.sessions.wayTo(openPlace(env, orgId, row))
  const at = settings as unknown as DataSettings & { host: string; client_id: string }
  const { page, token, revoke, scope, asks } = PAGES[row.system]!({ base: baseOf(at), settings: at })
  return {
    signIn: {
      server: page, ...(scope !== undefined && { scope }), ...(asks && { asks }),
      metadata: {
        issuer: new URL(page).origin, authorization_endpoint: page, token_endpoint: token, response_types_supported: ['code'], code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['client_secret_post'], ...(revoke !== undefined && { revocation_endpoint: revoke }),
      },
    },
    client: { clientId: at.client_id, clientSecret: secret, method: 'client_secret_post' },
    rules: { rules: { via: (url, init) => fetch(url, init) } },
  }
}
export const callbackOf = ({ publicUrl }: Pick<DataEnv, 'publicUrl'>): string => `${publicUrl.replace(/\/+$/, '')}${SOURCE_CALLBACK_PATH}`

// ── signing in ──

/** The address where this person signs in, for a window of their browser. */
export async function beginOwnSignIn(env: DataEnv, orgId: string, row: store.ConnectionRow, userId: string): Promise<string> {
  const { signIn, client } = await thereOf(env, orgId, row)
  const state = `ds.${orgId}.${randomBytes(32).toString('base64url')}`
  const { url, verifier } = await beginSignIn(signIn, client, { redirect: callbackOf(env), state })
  const id = Bun.randomUUIDv7()
  await env.db.withOrg(orgId, async (tx) => own.putTry(tx, {
    id, connectionId: row.id, userId, stateHash: hashOf(state), placeVersion: row.placeVersion, verifier: packEncrypted(await env.encryptForOrg(tx, { label: TRY_LABEL, id }, verifier)),
    now: new Date(env.now()), expiresAt: new Date(env.now() + DATA_LIMITS.signInMinutes * 60_000),
  }), { userId, name: 'data.own_try' })
  return url
}

export interface OwnSignInEnd {
  result: OAuthDoneResult
  /** The connection, once it is known to be the person's own sign-in. */
  system?: string
  /** For the log line: ids and words of ours only. */
  log: Record<string, string>
}
/** What came back from the page where the person signed in. */
export async function endOwnSignIn({ authorizer, auditSink }: Pick<AppDeps, 'authorizer' | 'auditSink'>, env: DataEnv, ctx: RequestContext, query: SourceCallbackQuery): Promise<OwnSignInEnd> {
  const { principal } = ctx
  if (principal.kind !== 'user') return { result: 'signed_out', log: {} }
  const { userId } = principal
  const orgId = STATE.exec(query.state ?? '')?.[1]
  const begun = orgId === undefined ? null : await env.db.withOrg(orgId, async (tx) => {
    const found = await own.takeTry(tx, hashOf(query.state!), new Date(env.now()))
    return found && { ...found, verifier: new TextDecoder().decode(await env.decryptForOrg(tx, { label: TRY_LABEL, id: found.id }, unpackEncrypted(found.verifier))) }
  }, { name: 'data.own_back' })
  if (orgId === undefined || !begun) return { result: 'expired', log: { user_id: userId } }
  const ids = { org_id: orgId, connection_id: begun.connectionId, user_id: userId }
  if (begun.userId !== userId) return { result: 'wrong_account', log: { ...ids, reason: 'not_who_began' } }
  const ended = (result: OAuthDoneResult, reason?: string): OwnSignInEnd => ({ result, system: begun.connectionId, log: { ...ids, ...(reason !== undefined && { reason }) } })
  if (query.error) return query.error === 'access_denied' ? ended('denied') : ended('error', 'refused_there')
  if (!query.code) return ended('error', 'no_code')
  /** The connection, while the person may ask it and signs in there with a page; locked for as long as `then` takes. */
  const here = async <T>(then: (tx: OrgTx, row: store.ConnectionRow) => Promise<T>): Promise<T | null> => {
    const found = await authorizer.inOrg(principal, 'data.ask', { orgId }, async ({ tx, standing }) => {
      await store.lockConnection(tx, begun.connectionId)
      const row = await store.connectionFor(tx, begun.connectionId, { userId, manages: memberAllows(standing, 'data.manage') })
      // the code is for the place at which it began
      return row && env.isOn(orgId) && isThere(env, orgId, row) && row.placeVersion === begun.placeVersion && !row.isPaused && isByPage(row) ? { value: await then(tx, row) } : null
    }, { name: 'data.own_signed_in' })
    return found.allowed ? (found.value?.value ?? null) : null
  }
  const row = await here((_, one) => Promise.resolve(one))
  if (row === null) return ended('forbidden', 'not_open')
  const signal = AbortSignal.timeout(FINISH_MS)
  try {
    const there = await thereOf(env, orgId, row)
    const tokens: PersonTokens = await endSignIn(there.signIn, there.client, { code: query.code, verifier: begun.verifier, redirect: callbackOf(env) }, env.now(), there.rules, signal)
    const account: own.OwnAccount = { id: Bun.randomUUIDv7(), userId, account: null, setAt: new Date(env.now()), isEnded: false }
    const name = await triedOut(env, { ...openWithOwn(env, orgId, row, account), access: () => Promise.resolve(tokens.access) }, row, userId, signal).finally(() => env.sessions.forgetPerson(orgId, row.id, userId))
    const before = await here(async (tx, now) => {
      const old = await own.lockedSecret(tx, { connectionId: now.id, userId })
      const kept = old?.value ? await opened(env, tx, old.id, old.value) : null
      await own.putOwnAccount(tx, now.id, { ...account, account: name }, await sealed(env, tx, account.id, keptOf(tokens)))
      await auditSink.record({
        action: 'data.person_account_set', orgId, actor: { type: 'user', id: userId }, target: { type: 'data_connection', id: now.id }, outcome: 'success', details: { connection: now.name },
        ip: ctx.clientIp, userAgent: cut(ctx.headers.get('user-agent'), 512), requestId: ctx.requestId,
      }, tx)
      return { kept }
    })
    if (before === null) {
      await hand(there, keptOf(tokens))
      return ended('forbidden', 'not_open')
    }
    // the same tokens can come again, and those are in use
    if (before.kept && before.kept.refresh !== tokens.refresh) await hand(there, before.kept)
    return ended('ok')
  } catch (error) {
    if (error instanceof ConnectionProblem || error instanceof SqlFailure) return ended('error', error.code)
    if (signal.aborted) return ended('error', 'timeout')
    throw error
  }
}
const isByPage = ({ rowRules, system, way }: Pick<store.ConnectionRow, 'rowRules' | 'system' | 'way'>): boolean => rowRules.by === 'own_account' && ownAccountBy(system, way) === 'page'
const hand = ({ signIn, client, rules }: There, { access, refresh }: Kept): Promise<boolean> => giveBack(signIn, client, { access, refresh, expiresAt: null }, rules, AbortSignal.timeout(CALL_MS)).catch(() => false)

/** What a person had is forgotten here with the row, and ended there where the system takes that. */
export async function dropOwnSignIn(env: DataEnv, orgId: string, row: store.ConnectionRow, kept: { id: string; value: Uint8Array } | null): Promise<void> {
  if (kept === null) return
  const tokens = await env.db.withOrg(orgId, (tx) => opened(env, tx, kept.id, kept.value), { name: 'data.own_given_back' })
  await hand(await thereOf(env, orgId, row), tokens)
}

/** Signs in once with what somebody has just entered. Rejects with a `SqlFailure`. It is a question to the source like any other one, so it takes a turn (ACR-9). */
export async function triedOut(env: DataEnv, open: OpenPlace, row: store.ConnectionRow, userId: string, signal: AbortSignal): Promise<string | null> {
  const turn = await env.turns.take({ orgId: open.orgId, connectionId: row.id, id: Bun.randomUUIDv7(), userId, isProgram: false, limitMs: longestOf(row), waitMs: TRY_WAITS_MS }, signal).catch((error: unknown) => {
    throw error instanceof NoTurn ? new SqlFailure('not_sent', 'busy', whyNoTurn(error).message, true) : error
  })
  let how: HowItWas = null
  try {
    const name = await env.sessions.tryOut({ ...open, turn }, signal)
    how = 'there'
    return name
  } catch (error) {
    // that it does not take this account says nothing about the source
    if (error instanceof SqlFailure && error.code === 'not_reachable') how = 'away'
    throw error
  } finally {
    turn.give(how)
  }
}
const TRY_WAITS_MS = 20_000

// ── using it ──

/** The person has to sign in there again. */
const isOver = (title: string): SqlFailure => new SqlFailure('refused', 'own_sign_in', `Your sign-in to ${title} is over, so nothing was asked. Sign in again under Settings, Databases.`, false)
const isGood = ({ expiresAt, refresh }: Kept, now: number): boolean => expiresAt === null || Date.parse(expiresAt) - now > (refresh === null ? 0 : MARGIN_MS)

/** The same place with the account of one person (ACR-5), or with what they have there since they signed in on its page. */
export function openWithOwn(env: DataEnv, orgId: string, row: store.ConnectionRow, { id, userId, account }: own.OwnAccount): OpenPlace {
  const open = openPlace(env, orgId, row)
  const theirs = { ...open, personId: userId, placeVersion: `${open.placeVersion}/${id}` }
  if (ownAccountBy(row.system, row.way) === 'page') return { ...theirs, access: accessOf(env, orgId, row, id) }
  return {
    ...theirs, place: { ...open.place, settings: { ...open.place.settings, user: account! } },
    secret: () => env.db.withOrg(orgId, async (tx: OrgTx) => {
      const value = await own.secretOfAccount(tx, id)
      return value === null ? '' : new TextDecoder().decode(await env.decryptForOrg(tx, { label: own.OWN_ACCOUNT_LABEL, id }, unpackEncrypted(value)))
    }, { name: 'data.own_secret' }),
  }
}

/** The access of one sign-in, for all the calls that are made with it. */
function accessOf(env: DataEnv, orgId: string, row: store.ConnectionRow, id: string): NonNullable<OpenPlace['access']> {
  let last: Kept | null = null
  return async (refused) => {
    if (last === null || last.access === refused || !isGood(last, env.now())) last = await found(env, orgId, row, id, refused)
    return last.access
  }
}
type Look = { kept: Kept } | 'over' | 'waits' | { renew: string }
async function found(env: DataEnv, orgId: string, row: store.ConnectionRow, id: string, refused: string | null): Promise<Kept> {
  const until = Date.now() + RENEW_MS
  for (;;) {
    const look = await env.db.withOrg(orgId, async (tx): Promise<Look> => {
      const at = await own.lockedSecret(tx, { id })
      if (!at?.value) return 'over'
      const kept = await opened(env, tx, id, at.value)
      if (kept.access !== refused && isGood(kept, env.now())) return { kept }
      if (kept.refresh === null) {
        await own.endOwnAccount(tx, id)
        return 'over'
      }
      if (at.renewingUntil !== null && at.renewingUntil.getTime() > env.now()) return 'waits'
      await own.beginRenewal(tx, id, new Date(env.now() + RENEW_MS))
      return { renew: kept.refresh }
    }, { name: 'data.own_access' })
    if (look === 'over') throw isOver(titleOf(row))
    if (look === 'waits') {
      if (Date.now() > until) throw new SqlFailure('not_sent', 'not_reachable', 'The sign-in was not renewed in time.', true)
      await Bun.sleep(WAIT_MS)
      continue
    }
    return 'kept' in look ? look.kept : renewed(env, orgId, row, id, look.renew)
  }
}
const titleOf = ({ system }: Pick<store.ConnectionRow, 'system'>): string => ASKED_SYSTEMS[system].title

/** Not with the signal of a question: a renewal that is under way is finished, also when nobody waits for it any more. */
async function renewed(env: DataEnv, orgId: string, row: store.ConnectionRow, id: string, refresh: string): Promise<Kept> {
  const until = Date.now() + RENEW_MS - 5_000
  try {
    const there = await thereOf(env, orgId, row)
    const kept = keptOf(await renewTokens(there.signIn, there.client, refresh, env.now(), there.rules, AbortSignal.timeout(CALL_MS)))
    const isKept = await insist(until, () => env.db.withOrg(orgId, async (tx) => own.putRenewed(tx, id, await sealed(env, tx, id, kept)), { name: 'data.own_renewed' }))
    if (isKept) return kept
    // it was removed meanwhile, and what came is of nobody any more
    await hand(there, kept)
    throw isOver(titleOf(row))
  } catch (error) {
    const isEnd = error instanceof ConnectionProblem && error.code === 'credential_expired'
    await env.db.withOrg(orgId, (tx) => (isEnd ? own.endOwnAccount(tx, id) : own.beginRenewal(tx, id, null)), { name: 'data.own_not_renewed' })
    if (isEnd) throw isOver(titleOf(row))
    // the program of the connection is not known there any more, which is for whoever looks after it
    if (error instanceof ConnectionProblem) throw error.code === 'credential_refused' ? new SqlFailure('refused', 'no_login', `${titleOf(row)} does not take the client of this connection.`, false) : new SqlFailure('not_sent', 'not_reachable', `${titleOf(row)} did not renew your sign-in.`, true)
    throw error
  }
}

/** What the system gave in the place of what it had is lost when it is not written down, so that is tried again while the database is away and there is time. */
async function insist<T>(until: number, work: () => Promise<T>): Promise<T> {
  for (let wait = 250; ; wait = Math.min(wait * 2, 4_000)) {
    try {
      return await work()
    } catch (error) {
      if (!isDbUnavailable(error) || Date.now() + wait > until) throw error
      await Bun.sleep(wait)
    }
  }
}
