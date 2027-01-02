/**
 * The rows of an OAuth sign-in (HND-06 steps 6 to 10): authorization requests, grants, codes and tokens.
 *
 * - **Requests** are made by authorize before anyone is signed in (`Db.system('oauth.clients')`), then claimed by the
 *   first signed-in person who opens the consent page; the decision runs in that person's transaction
 *   (`Db.withUser`, row-level security), which also makes or extends the grant and inserts the code.
 * - **Codes and tokens** are found by the SHA-256 of the presented string, only through `Db.system('oauth.verify')`
 *   (token endpoint, revocation, `verifyAccessToken`). Token issuing is `issuePair`, the one function that makes
 *   tokens; `issueAccessOnly` makes SAG-09's internal agent tokens (an access token without a refresh token,
 *   internal-agent.ts).
 * - **Families**: each code exchange starts one (`family_id`, kept on the code too); a refresh rotates within it. A code
 *   used twice revokes its family; a rotated refresh token presented again more than 10 seconds later revokes the
 *   whole grant (`refresh_reuse`), within 10 seconds it is two requests of the client racing and is only refused.
 * - **Grants**: one live grant per person and client, the union of what they allowed. At most 50 live grants per
 *   person: making the 51st revokes the one used least recently (`grant_limit`).
 *
 * Every refusal of the token endpoint is an OAuth error code the handler answers; a refusal that changed something (a
 * reuse) is returned, not thrown, so its transaction commits.
 */
import { randomUUID } from 'node:crypto'
import type { OAuthClientKind, OAuthResourcePath, OAuthScope } from '@nexgile/platform-client'
import { OAUTH_MAX_LIVE_GRANTS, OAUTH_RESOURCE_PATHS, OAUTH_SCOPES, OAUTH_WEB_PATHS } from '@nexgile/platform-client'
import type { Db, ModelReader, Tx } from '@nexgile/db'
import type { AuditSink } from '../../audit/sink.ts'
import { COWORK_CLIENT_ID } from './cowork-client.ts'
import { INTERNAL_AGENT_CLIENT_ID } from './internal-agent-client.ts'
import { OWN_CLIENT_IDS } from './own-clients.ts'
import { textArray } from './clients.ts'
import { verifyPkce } from './pkce.ts'
import { isTurnedOn, type ToolScopes } from './tool-scopes.ts'
import { accessExpiry, CODE_TTL_SECONDS, familyEnd, hashCredential, newCredential, REFRESH_REUSE_GRACE_SECONDS, REQUEST_TTL_SECONDS, refreshExpiry, type TokenLifetimes } from './tokens.ts'

/** Where the answer of a sign-in with a code goes (device.ts): to no address, because the program comes and asks. No client can register this. */
export const DEVICE_REDIRECT = 'urn:nexgile:device'

/** At most this many live grants per person; a new one beyond revokes the one used least recently. */
export const MAX_LIVE_GRANTS = OAUTH_MAX_LIVE_GRANTS

/** The scopes of a list in registry order, each once. */
export function orderedScopes(scopes: readonly string[]): OAuthScope[] {
  return OAUTH_SCOPES.filter((s) => scopes.includes(s))
}

/**
 * Those that a newer release gave. An older one works beside it while an update is put in place, and after a step back: it gives nothing for them and keeps them, or the program
 * would have lost them for good when the newer one is back.
 */
export const ofNewer = (scopes: readonly string[]): string[] => scopes.filter((s) => !(OAUTH_SCOPES as readonly string[]).includes(s))

/** The resources of a list in registry order, each once. */
export function orderedResources(resources: readonly string[]): OAuthResourcePath[] {
  return OAUTH_RESOURCE_PATHS.filter((r) => resources.includes(r))
}

/** `uri` with `params` added to its query (a redirect URI never has a fragment). */
export function withQuery(uri: string, params: Record<string, string | null | undefined>): string {
  const query = new URLSearchParams()
  for (const [name, value] of Object.entries(params)) if (value !== null && value !== undefined) query.append(name, value)
  const text = query.toString()
  if (text.length === 0) return uri
  return `${uri}${uri.includes('?') ? (uri.endsWith('?') || uri.endsWith('&') ? '' : '&') : '?'}${text}`
}

// ----------------------------------------------------------------------------------------------- requests

export interface NewRequest {
  clientId: string
  redirectUri: string
  scopes: readonly OAuthScope[]
  resources: readonly OAuthResourcePath[]
  state: string | null
  codeChallenge: string
  now: Date
}

export async function insertRequest(tx: Tx, input: NewRequest): Promise<string> {
  const id = randomUUID()
  const expiresAt = new Date(input.now.getTime() + REQUEST_TTL_SECONDS * 1000)
  await tx.named('oauth.request.create')`
    insert into oauth_requests (id, client_id, redirect_uri, scopes, resources, state, code_challenge, created_at, expires_at)
    values (${id}, ${input.clientId}, ${input.redirectUri}, ${textArray(input.scopes)}::text[], ${textArray(input.resources)}::text[],
      ${input.state}, ${input.codeChallenge}, ${input.now}, ${expiresAt})`
  return id
}

/** Authorize: stores the request (10 minutes) and returns its id. */
export async function createRequest(db: Db, input: NewRequest): Promise<string> {
  return db.system('oauth.clients', (tx) => insertRequest(tx, input), { name: 'oauth.request.create' })
}

/** A client's `last_used_at`, the clock of `oauth.cleanup` (at most once an hour). Never fails the caller. */
export async function touchClient(db: Db, clientId: string, now: Date): Promise<void> {
  const hourAgo = new Date(now.getTime() - 3_600_000)
  await db.system(
    'oauth.clients',
    (tx) => tx.named('oauth.client.touch')`
      update oauth_clients set last_used_at = ${now}
      where id = ${clientId} and (last_used_at is null or last_used_at < ${hourAgo})`,
    { name: 'oauth.client.touch' },
  )
}

interface RequestRow {
  id: string
  client_id: string
  user_id: string | null
  redirect_uri: string
  scopes: string[]
  resources: string[]
  state: string | null
  expires_at: Date
  decided_at: Date | null
  decision: 'allow' | 'deny' | null
  client_name: string
  client_kind: OAuthClientKind
  client_uri: string | null
  redirect_uris: string[]
  client_disabled_at: Date | null
}

export interface ConsentRequest {
  id: string
  clientId: string
  clientName: string
  clientKind: OAuthClientKind
  clientUri: string | null
  clientRedirectUris: string[]
  redirectUri: string
  scopes: OAuthScope[]
  resources: OAuthResourcePath[]
  expiresAt: Date
  /** The person's live grant for this client, if any. */
  grant: { scopes: OAuthScope[]; resources: OAuthResourcePath[] } | null
}

/** The request with its client, locked: opening it may claim it, and a decision is made once. */
async function lockRequest(tx: Tx, requestId: string): Promise<RequestRow | undefined> {
  const [row] = await tx.named('oauth.request.find')<RequestRow>`
    select r.id, r.client_id, r.user_id, r.redirect_uri, r.scopes, r.resources, r.state, r.expires_at, r.decided_at, r.decision,
      c.client_name, c.kind as client_kind, c.client_uri, c.redirect_uris, c.disabled_at as client_disabled_at
    from oauth_requests r join oauth_clients c on c.id = r.client_id
    where r.id = ${requestId}
    for update of r`
  return row
}

/** Open: not decided, not expired, its client not turned off, and unclaimed or the person's own (RLS hides the rest). */
function isOpen(row: RequestRow | undefined, userId: string, now: Date): row is RequestRow {
  return !!row && row.decided_at === null && row.expires_at > now && row.client_disabled_at === null && (row.user_id === null || row.user_id === userId)
}

async function liveGrant(tx: Tx, userId: string, clientId: string, lock: boolean) {
  const forUpdate = lock ? tx.fragment`for update` : tx.fragment``
  const [row] = await tx.named('oauth.grant.live')<{ id: string; scopes: string[]; resources: string[] }>`
    select id, scopes, resources from oauth_grants
    where user_id = ${userId} and client_id = ${clientId} and revoked_at is null ${forUpdate}`
  return row
}

/**
 * The consent page's request for `userId`, claiming it for them when nobody has; null when it is expired, decided,
 * another person's or its client was turned off.
 */
export async function openRequest(db: Db, userId: string, requestId: string, now: Date): Promise<ConsentRequest | null> {
  return db.withUser(
    userId,
    async (tx) => {
      const row = await lockRequest(tx, requestId)
      if (!isOpen(row, userId, now)) return null
      if (row.user_id === null) await tx.named('oauth.request.claim')`update oauth_requests set user_id = ${userId} where id = ${requestId} and user_id is null`
      const grant = await liveGrant(tx, userId, row.client_id, false)
      return {
        id: row.id,
        clientId: row.client_id,
        clientName: row.client_name,
        clientKind: row.client_kind,
        clientUri: row.client_uri,
        clientRedirectUris: [...row.redirect_uris],
        redirectUri: row.redirect_uri,
        scopes: orderedScopes(row.scopes),
        resources: orderedResources(row.resources),
        expiresAt: row.expires_at,
        grant: grant ? { scopes: orderedScopes(grant.scopes), resources: orderedResources(grant.resources) } : null,
      }
    },
    { name: 'oauth.request.open' },
  )
}

export interface DecisionInput {
  allow: boolean
  /** Narrows what is granted (Allow read only); must be a subset of the requested scopes. */
  scopes?: readonly string[]
  /** DOR-3, USE-8: which scopes of other AI tools count in an organisation of the person. None of the others is granted. */
  turnedOn?: ToolScopes
  /** CLI-1: whether the person may allow a sign-in with a code (device.ts). */
  hasDevice?: boolean
  /** The issuer, sent as `iss` (RFC 9207). */
  issuer: string
  /** The person's session: what the grant remembers of a sign-in through their organisation's provider (PLT-18). */
  sessionId: string
  now: Date
  ip: string
  userAgent: string | null
  requestId: string
}

export type DecisionResult =
  | { kind: 'not_found' }
  | { kind: 'scope_not_requested' }
  | { kind: 'device_off' }
  | { kind: 'redirect'; redirectTo: string; clientId: string; grantId: string | null }

/** Where the browser goes after a sign-in with a code (CLI-1): the page says how it ended, and no code is in its address. */
export const devicePageAfter = (decision: 'allow' | 'deny'): string => `${OAUTH_WEB_PATHS.device}?done=${decision === 'allow' ? 'allowed' : 'refused'}`

/**
 * What `userId` has said about a sign-in with a code, until it expires: whoever presses the same button again, because the answer to the first press got
 * lost, hears what they decided. Null for a request of an app that gets a code of its own: that one is given once.
 */
export async function deviceDecision(db: Db, userId: string, requestId: string, now: Date): Promise<'allow' | 'deny' | null> {
  return db.withUser(
    userId,
    async (tx) => {
      const row = await lockRequest(tx, requestId)
      return row && row.redirect_uri === DEVICE_REDIRECT && row.user_id === userId && row.expires_at > now ? row.decision : null
    },
    { name: 'oauth.request.decision' },
  )
}

/**
 * The person's Allow or Cancel. Allow makes or extends their grant for the client (the union of what they allowed),
 * revokes their least recently used grant beyond 50, and issues a code (60 seconds) for the scopes allowed this time;
 * Cancel sends `access_denied`. For a sign-in with a code (CLI-1) the browser goes to a page that says so, with no code in its address. A request is decided once. Allowed in a session of an organisation's identity provider,
 * the grant counts as that sign-in until the session's end (PLT-18's enforcement); allowed in another session, it keeps
 * what it had.
 */
export async function decideRequest(db: Db, audit: AuditSink, userId: string, requestId: string, input: DecisionInput): Promise<DecisionResult> {
  return db.withUser(
    userId,
    async (tx): Promise<DecisionResult> => {
      const row = await lockRequest(tx, requestId)
      if (!isOpen(row, userId, input.now)) return { kind: 'not_found' }
      const requested = orderedScopes(row.scopes).filter((scope) => isTurnedOn(scope, input.turnedOn ?? { cowork: false, map: [] }))
      const resources = orderedResources(row.resources)
      const isDevice = row.redirect_uri === DEVICE_REDIRECT
      if (isDevice && input.allow && !input.hasDevice) return { kind: 'device_off' }
      if (input.allow && requested.length === 0) return { kind: 'scope_not_requested' }
      if (input.scopes && input.scopes.some((s) => !(requested as string[]).includes(s))) return { kind: 'scope_not_requested' }
      await tx.named('oauth.request.decide')`
        update oauth_requests set user_id = ${userId}, decided_at = ${input.now}, decision = ${input.allow ? 'allow' : 'deny'}
        where id = ${requestId}`
      const meta = { ip: input.ip, userAgent: input.userAgent, requestId: input.requestId }
      const actor = { type: 'user' as const, id: userId }
      if (!input.allow) {
        await audit.record(
          {
            action: 'oauth.consent_denied',
            orgId: null,
            actor,
            target: { type: 'oauth_client', id: row.client_id },
            outcome: 'success',
            ...meta,
            details: { client_id: row.client_id, client_kind: row.client_kind, scopes: orderedScopes(row.scopes), resources },
          },
          tx,
        )
        return {
          kind: 'redirect',
          redirectTo: isDevice ? devicePageAfter('deny') : withQuery(row.redirect_uri, { error: 'access_denied', error_description: 'The person cancelled the sign-in.', state: row.state, iss: input.issuer }),
          clientId: row.client_id,
          grantId: null,
        }
      }
      const allowed = input.scopes ? orderedScopes(input.scopes) : requested
      const grantId = await upsertGrant(tx, audit, { userId, clientId: row.client_id, clientKind: row.client_kind, scopes: allowed, resources, now: input.now, actor, meta })
      await tx.named('oauth.grant.sign_in')`
        update oauth_grants g set identity_provider_id = s.identity_provider_id, identity_provider_until = s.absolute_expires_at
        from user_sessions s
        where g.id = ${grantId} and s.id = ${input.sessionId} and s.user_id = ${userId} and s.identity_provider_id is not null`
      const code = newCredential('code')
      const expiresAt = new Date(input.now.getTime() + CODE_TTL_SECONDS * 1000)
      // The request role may insert a code and nothing else (no select, so no `returning`).
      await tx.named('oauth.code.insert')`
        insert into oauth_codes (code_hash, request_id, grant_id, scopes, created_at, expires_at)
        values (${hashCredential(code)}, ${requestId}, ${grantId}, ${textArray(allowed)}::text[], ${input.now}, ${expiresAt})`
      // of a sign-in with a code nobody hears this one: the row says what was allowed, and the program that waits asks for it with its own (device.ts)
      return { kind: 'redirect', redirectTo: isDevice ? devicePageAfter('allow') : withQuery(row.redirect_uri, { code, state: row.state, iss: input.issuer }), clientId: row.client_id, grantId }
    },
    { name: 'oauth.request.decide' },
  )
}

interface UpsertGrant {
  userId: string
  clientId: string
  clientKind: OAuthClientKind
  scopes: readonly OAuthScope[]
  resources: readonly OAuthResourcePath[]
  now: Date
  actor: { type: 'user'; id: string }
  meta: { ip: string; userAgent: string | null; requestId: string }
}

async function upsertGrant(tx: Tx, audit: AuditSink, g: UpsertGrant): Promise<string> {
  const existing = await liveGrant(tx, g.userId, g.clientId, true)
  if (existing) {
    const scopes = orderedScopes([...existing.scopes, ...g.scopes])
    const resources = orderedResources([...existing.resources, ...g.resources])
    const grew = scopes.length > orderedScopes(existing.scopes).length || resources.length > orderedResources(existing.resources).length
    await tx.named('oauth.grant.extend')`
      update oauth_grants set scopes = ${textArray([...scopes, ...ofNewer(existing.scopes)])}::text[], resources = ${textArray(resources)}::text[], last_used_at = ${g.now}
      where id = ${existing.id}`
    if (grew) {
      await audit.record(
        {
          action: 'oauth.grant_extended',
          orgId: null,
          actor: g.actor,
          target: { type: 'oauth_grant', id: existing.id },
          outcome: 'success',
          ...g.meta,
          details: { client_id: g.clientId, client_kind: g.clientKind, scopes, resources },
        },
        tx,
      )
    }
    return existing.id
  }
  await revokeBeyondLimit(tx, audit, g)
  const id = randomUUID()
  const inserted = await tx.named('oauth.grant.create')<{ id: string }>`
    insert into oauth_grants (id, user_id, client_id, scopes, resources, created_at, last_used_at)
    values (${id}, ${g.userId}, ${g.clientId}, ${textArray(g.scopes)}::text[], ${textArray(g.resources)}::text[], ${g.now}, ${g.now})
    on conflict (user_id, client_id) where revoked_at is null do nothing
    returning id`
  // Two decisions of the same person and client at once: the other one made the grant, so extend it.
  if (inserted.length === 0) return upsertGrant(tx, audit, g)
  await audit.record(
    {
      action: 'oauth.grant_created',
      orgId: null,
      actor: g.actor,
      target: { type: 'oauth_grant', id },
      outcome: 'success',
      ...g.meta,
      details: { client_id: g.clientId, client_kind: g.clientKind, scopes: [...g.scopes], resources: [...g.resources] },
    },
    tx,
  )
  return id
}

async function revokeBeyondLimit(tx: Tx, audit: AuditSink, g: UpsertGrant): Promise<void> {
  const over = await tx.named('oauth.grant.over_limit')<{ id: string; client_id: string; client_kind: OAuthClientKind }>`
    select g.id, g.client_id, c.kind as client_kind
    from oauth_grants g join oauth_clients c on c.id = g.client_id
    where g.user_id = ${g.userId} and g.revoked_at is null and g.client_id <> all (${textArray(OWN_CLIENT_IDS)}::text[])
    order by coalesce(g.last_used_at, g.created_at) desc, g.id
    offset ${MAX_LIVE_GRANTS - 1}`
  for (const old of over) {
    await tx.named('oauth.grant.revoke_limit')`
      update oauth_grants set revoked_at = ${g.now}, revoked_reason = 'grant_limit' where id = ${old.id} and revoked_at is null`
    await audit.record(
      {
        action: 'oauth.grant_revoked',
        orgId: null,
        actor: g.actor,
        target: { type: 'oauth_grant', id: old.id },
        outcome: 'success',
        ...g.meta,
        details: { client_id: old.client_id, client_kind: old.client_kind, reason: 'grant_limit' },
      },
      tx,
    )
  }
}

// ----------------------------------------------------------------------------------------------- tokens

export interface IssuedPair {
  accessToken: string
  refreshToken: string
  expiresIn: number
  scopes: OAuthScope[]
  resource: OAuthResourcePath
}

export interface IssueInput {
  grantId: string
  familyId: string
  resource: OAuthResourcePath
  scopes: readonly OAuthScope[]
  /** Scopes of a newer release that the token had: they stay with it, and the answer does not name them. */
  kept?: readonly string[]
  /** When the family ends (its code exchange plus OAUTH_REFRESH_ABSOLUTE_DAYS). */
  familyEnd: Date
  now: Date
  lifetimes: TokenLifetimes
}

/**
 * The one function that makes tokens: an access token for one resource and a refresh token, in one family. Exported
 * for the test helper `issueTestGrant` (test/helpers/oauth.ts), which writes a grant without the consent page.
 */
export async function issuePair(tx: Tx, i: IssueInput): Promise<IssuedPair> {
  const accessToken = newCredential('access')
  const refreshToken = newCredential('refresh')
  const scopes = textArray([...i.scopes, ...(i.kept ?? [])])
  await tx.named('oauth.token.issue')`
    insert into oauth_tokens (token_hash, grant_id, kind, resource, scopes, family_id, created_at, expires_at, absolute_expires_at) values
      (${hashCredential(accessToken)}, ${i.grantId}, 'access', ${i.resource}, ${scopes}::text[], ${i.familyId}, ${i.now}, ${accessExpiry(i.now, i.lifetimes)}, null),
      (${hashCredential(refreshToken)}, ${i.grantId}, 'refresh', ${i.resource}, ${scopes}::text[], ${i.familyId}, ${i.now}, ${refreshExpiry(i.now, i.familyEnd, i.lifetimes)}, ${i.familyEnd})`
  await tx.named('oauth.grant.used')`update oauth_grants set last_used_at = ${i.now} where id = ${i.grantId}`
  return { accessToken, refreshToken, expiresIn: i.lifetimes.accessTokenTtlSeconds, scopes: [...i.scopes], resource: i.resource }
}

/**
 * An access token alone, for one resource, in a family of its own (SAG-09's internal agent token: no refresh token,
 * so nothing can extend it). `expiresAt` is the caller's; the internal agent module keeps it within 15 minutes.
 */
export async function issueAccessOnly(
  tx: Tx,
  i: {
    grantId: string
    resource: OAuthResourcePath
    scopes: readonly OAuthScope[]
    now: Date
    expiresAt: Date
    agentChat?: { orgId: string; chatId: string; messageId: string; helper?: true }
    /** TST-4: a test agent turn's agent run and execution. */
    testAgent?: { orgId: string; agentRunId: string; executionId: string }
    /** TRC-8: the agent job it is for. */
    agentJob?: { orgId: string; jobId: string }
    /** SRC-15: the AI connection its session runs on. */
    model?: ModelReader
    /** CWK-1: the Cowork workspace whose sessions call with it. */
    cowork?: { orgId: string; workspaceId: string }
  },
): Promise<string> {
  const accessToken = newCredential('access')
  const turn = i.agentChat
  if (i.cowork) {
    if (turn || i.testAgent || i.agentJob) throw new RangeError('a token is for a Cowork workspace or for an agent of Specs, not both')
    await tx.named('oauth.token.issue_access_cowork')`
      insert into oauth_tokens (token_hash, grant_id, kind, resource, scopes, family_id, created_at, expires_at, absolute_expires_at, cowork_org_id, cowork_workspace_id)
      values (${hashCredential(accessToken)}, ${i.grantId}, 'access', ${i.resource}, ${textArray(i.scopes)}::text[], ${randomUUID()}, ${i.now}, ${i.expiresAt}, ${i.expiresAt},
              ${i.cowork.orgId}::uuid, ${i.cowork.workspaceId}::uuid)`
    return accessToken
  }
  if (i.testAgent) {
    if (turn) throw new RangeError('a token is bound to a chat turn or to a test agent turn, not both')
    const t = i.testAgent
    await tx.named('oauth.token.issue_access_test_turn')`
      insert into oauth_tokens (token_hash, grant_id, kind, resource, scopes, family_id, created_at, expires_at, absolute_expires_at, test_agent_org_id, test_agent_run_id, test_agent_execution_id)
      values (${hashCredential(accessToken)}, ${i.grantId}, 'access', ${i.resource}, ${textArray(i.scopes)}::text[], ${randomUUID()}, ${i.now}, ${i.expiresAt}, ${i.expiresAt},
              ${t.orgId}::uuid, ${t.agentRunId}::uuid, ${t.executionId}::uuid)`
    return accessToken
  }
  if (!turn) {
    await tx.named('oauth.token.issue_access')`
      insert into oauth_tokens (token_hash, grant_id, kind, resource, scopes, family_id, created_at, expires_at, absolute_expires_at, agent_job_org_id, agent_job_id, agent_model)
      values (${hashCredential(accessToken)}, ${i.grantId}, 'access', ${i.resource}, ${textArray(i.scopes)}::text[], ${randomUUID()}, ${i.now}, ${i.expiresAt}, ${i.expiresAt},
              ${i.agentJob?.orgId ?? null}::uuid, ${i.agentJob?.jobId ?? null}::uuid, ${i.model ?? null})`
    return accessToken
  }
  await tx.named('oauth.token.issue_access_turn')`
    insert into oauth_tokens (token_hash, grant_id, kind, resource, scopes, family_id, created_at, expires_at, absolute_expires_at, agent_chat_org_id, agent_chat_id, agent_chat_message_id, agent_chat_helper, agent_model)
    values (${hashCredential(accessToken)}, ${i.grantId}, 'access', ${i.resource}, ${textArray(i.scopes)}::text[], ${randomUUID()}, ${i.now}, ${i.expiresAt}, ${i.expiresAt},
            ${turn.orgId}::uuid, ${turn.chatId}::uuid, ${turn.messageId}::uuid, ${turn.helper === true}, ${i.model ?? null})`
  return accessToken
}

/** The chat turn an internal agent token was issued for (AGT-2), or null for any other token. `helper`: for the helpers of its answer (LIV-3). */
export async function agentChatTurnOfToken(db: Db, hash: Buffer): Promise<{ orgId: string; chatId: string; messageId: string; helper?: true; model?: ModelReader } | null> {
  const rows = await db.system(
    'oauth.verify',
    (tx) => tx.named('oauth.token.agent_chat')<{ orgId: string | null; chatId: string | null; messageId: string | null; helper: boolean; model: ModelReader | null }>`
      select t.agent_chat_org_id as "orgId", t.agent_chat_id as "chatId", t.agent_chat_message_id as "messageId", t.agent_chat_helper as helper, t.agent_model as model
      from oauth_tokens t join oauth_grants g on g.id = t.grant_id
      where t.token_hash = ${hash} and t.kind = 'access' and g.client_id = ${INTERNAL_AGENT_CLIENT_ID}`,
    { name: 'oauth.token.agent_chat' },
  )
  const r = rows[0]
  return r?.orgId && r.chatId && r.messageId ? { orgId: r.orgId, chatId: r.chatId, messageId: r.messageId, ...(r.helper ? { helper: true as const } : {}), ...(r.model ? { model: r.model } : {}) } : null
}

/** The test agent turn an internal agent token was issued for (TST-4), or null for any other token. */
export async function testAgentTurnOfToken(db: Db, hash: Buffer): Promise<{ orgId: string; agentRunId: string; executionId: string } | null> {
  const rows = await db.system(
    'oauth.verify',
    (tx) => tx.named('oauth.token.test_agent')<{ orgId: string | null; agentRunId: string | null; executionId: string | null }>`
      select t.test_agent_org_id as "orgId", t.test_agent_run_id as "agentRunId", t.test_agent_execution_id as "executionId"
      from oauth_tokens t join oauth_grants g on g.id = t.grant_id
      where t.token_hash = ${hash} and t.kind = 'access' and g.client_id = ${INTERNAL_AGENT_CLIENT_ID}`,
    { name: 'oauth.token.test_agent' },
  )
  const r = rows[0]
  return r?.orgId && r.agentRunId && r.executionId ? { orgId: r.orgId, agentRunId: r.agentRunId, executionId: r.executionId } : null
}

/** The agent job an internal agent token was issued for (TRC-8), or null for any other token. */
export async function agentJobOfToken(db: Db, hash: Buffer): Promise<{ orgId: string; jobId: string; model?: ModelReader } | null> {
  const rows = await db.system(
    'oauth.verify',
    (tx) => tx.named('oauth.token.agent_job')<{ orgId: string | null; jobId: string | null; model: ModelReader | null }>`
      select t.agent_job_org_id as "orgId", t.agent_job_id as "jobId", t.agent_model as model
      from oauth_tokens t join oauth_grants g on g.id = t.grant_id
      where t.token_hash = ${hash} and t.kind = 'access' and g.client_id = ${INTERNAL_AGENT_CLIENT_ID}`,
    { name: 'oauth.token.agent_job' },
  )
  const r = rows[0]
  return r?.orgId && r.jobId ? { orgId: r.orgId, jobId: r.jobId, ...(r.model ? { model: r.model } : {}) } : null
}

/** The Cowork workspace that a token was made for (CWK-1), or null for any other token. */
export async function coworkWorkspaceOf(db: Db, hash: Buffer): Promise<{ orgId: string; workspaceId: string } | null> {
  const rows = await db.system(
    'oauth.verify',
    (tx) => tx.named('oauth.token.cowork')<{ orgId: string | null; workspaceId: string | null }>`
      select t.cowork_org_id as "orgId", t.cowork_workspace_id as "workspaceId"
      from oauth_tokens t join oauth_grants g on g.id = t.grant_id
      where t.token_hash = ${hash} and t.kind = 'access' and g.client_id = ${COWORK_CLIENT_ID}`,
    { name: 'oauth.token.cowork' },
  )
  const r = rows[0]
  return r?.orgId && r.workspaceId ? { orgId: r.orgId, workspaceId: r.workspaceId } : null
}

/** The token endpoint's refusals (RFC 6749 §5.2, RFC 8707 `invalid_target`). */
export type TokenError = 'invalid_request' | 'invalid_grant' | 'invalid_scope' | 'invalid_target'

export type TokenResult =
  | { ok: true; pair: IssuedPair; grantId: string; clientKind: OAuthClientKind; userId: string }
  | { ok: false; error: TokenError; description: string; /** What the log says, never a token. */ reason: string }

const refuse = (error: TokenError, description: string, reason: string): TokenResult => ({ ok: false, error, description, reason })

export interface Holder {
  user_id: string
  grant_revoked_at: Date | null
  client_kind: OAuthClientKind
  client_disabled_at: Date | null
  user_inactive: boolean
}

/** Why a grant can no longer be used: revoked, its client turned off, or its person disabled, suspended or deleted. */
export function holderRefusal(h: Holder): string | null {
  if (h.grant_revoked_at) return 'grant_revoked'
  if (h.client_disabled_at) return 'client_disabled'
  if (h.user_inactive) return 'user_inactive'
  return null
}

export interface CodeExchange {
  code: string
  clientId: string
  redirectUri: string
  codeVerifier: string
  /** The resource the token is for, as a path of this server; null for the request's first. */
  resource: OAuthResourcePath | null
  now: Date
  lifetimes: TokenLifetimes
  /** The client's `User-Agent`, kept on the grant as what Connected apps shows (`last_client_info`). */
  userAgent: string | null
}

/**
 * The grant's `last_client_info`: the client's `User-Agent` (200 characters at most), written when it changed. Merged
 * into the object, so the MCP client's name and version that HND-01's `/mcp` keeps there (`mcpClient`) stay.
 */
export async function recordClientInfo(tx: Tx, grantId: string, userAgent: string | null): Promise<void> {
  const ua = userAgent?.trim().slice(0, 200)
  if (!ua) return
  const info = { userAgent: ua }
  await tx.named('oauth.grant.client_info')`
    update oauth_grants set last_client_info = coalesce(last_client_info, '{}'::jsonb) || ${info}::jsonb
    where id = ${grantId} and (last_client_info ->> 'userAgent') is distinct from ${ua}`
}

interface CodeRow extends Holder {
  request_id: string
  grant_id: string
  scopes: string[]
  expires_at: Date
  used_at: Date | null
  family_id: string | null
  client_id: string
  redirect_uri: string
  code_challenge: string
  resources: string[]
  allowed_resources: string[]
}

/** `grant_type=authorization_code`. A code used a second time revokes what the first use issued. */
export async function exchangeCode(db: Db, x: CodeExchange): Promise<TokenResult> {
  return db.system(
    'oauth.verify',
    async (tx): Promise<TokenResult> => {
      const [c] = await tx.named('oauth.code.find')<CodeRow>`
        select k.request_id, k.grant_id, k.scopes, k.expires_at, k.used_at, k.family_id,
          r.client_id, r.redirect_uri, r.code_challenge, r.resources,
          g.user_id, g.revoked_at as grant_revoked_at,
          cl.kind as client_kind, cl.disabled_at as client_disabled_at, cl.allowed_resources,
          (u.disabled_at is not null or u.suspended_at is not null or u.deleted_at is not null) as user_inactive
        from oauth_codes k
        join oauth_requests r on r.id = k.request_id
        join oauth_grants g on g.id = k.grant_id
        join oauth_clients cl on cl.id = r.client_id
        join users u on u.id = g.user_id
        where k.code_hash = ${hashCredential(x.code)}
        for update of k`
      if (!c) return refuse('invalid_grant', 'The code is not valid.', 'unknown_code')
      if (c.client_id !== x.clientId) return refuse('invalid_grant', 'The code was issued to another client.', 'client_mismatch')
      if (c.used_at) {
        if (c.family_id) {
          await tx.named('oauth.family.revoke')`
            update oauth_tokens set revoked_at = ${x.now} where family_id = ${c.family_id} and revoked_at is null`
        }
        return refuse('invalid_grant', 'The code was already used.', 'code_reused')
      }
      if (c.expires_at <= x.now) return refuse('invalid_grant', 'The code has expired.', 'code_expired')
      if (c.redirect_uri !== x.redirectUri) return refuse('invalid_grant', 'redirect_uri is not the one of the authorization request.', 'redirect_mismatch')
      if (!verifyPkce(x.codeVerifier, c.code_challenge)) return refuse('invalid_grant', 'The code verifier does not match the code challenge.', 'pkce_mismatch')
      const resources = orderedResources(c.resources.filter((r) => c.allowed_resources.includes(r)))
      // The request's resources in the order they were asked for: without `resource`, the first one.
      const firstAsked = c.resources.find((r) => resources.includes(r as OAuthResourcePath)) as OAuthResourcePath | undefined
      const resource = x.resource ?? firstAsked
      if (!resource || !resources.includes(resource)) return refuse('invalid_target', 'The resource was not authorized for this code.', 'resource_not_authorized')
      const held = holderRefusal(c)
      if (held) return refuse('invalid_grant', 'The grant can no longer be used.', held)
      const familyId = randomUUID()
      await tx.named('oauth.code.use')`update oauth_codes set used_at = ${x.now}, family_id = ${familyId} where code_hash = ${hashCredential(x.code)}`
      const pair = await issuePair(tx, {
        grantId: c.grant_id,
        familyId,
        resource,
        scopes: orderedScopes(c.scopes),
        kept: ofNewer(c.scopes),
        familyEnd: familyEnd(x.now, x.lifetimes),
        now: x.now,
        lifetimes: x.lifetimes,
      })
      await recordClientInfo(tx, c.grant_id, x.userAgent)
      return { ok: true, pair, grantId: c.grant_id, clientKind: c.client_kind, userId: c.user_id }
    },
    { name: 'oauth.token.code' },
  )
}

export interface RefreshInput {
  refreshToken: string
  clientId: string
  resource: OAuthResourcePath | null
  /** Only narrower than the token's; null keeps them. */
  scopes: readonly OAuthScope[] | null
  now: Date
  lifetimes: TokenLifetimes
  audit: AuditSink
  meta: { ip: string; userAgent: string | null; requestId: string }
}

interface RefreshRow extends Holder {
  grant_id: string
  resource: string | null
  scopes: string[]
  family_id: string
  expires_at: Date
  absolute_expires_at: Date | null
  rotated_at: Date | null
  revoked_at: Date | null
  client_id: string
  grant_resources: string[]
  allowed_resources: string[]
}

/** `grant_type=refresh_token`: rotates the token within its family; a reuse revokes the grant. */
export async function refreshTokens(db: Db, x: RefreshInput): Promise<TokenResult> {
  return db.system(
    'oauth.verify',
    async (tx): Promise<TokenResult> => {
      const hash = hashCredential(x.refreshToken)
      const [t] = await tx.named('oauth.refresh.find')<RefreshRow>`
        select t.grant_id, t.resource, t.scopes, t.family_id, t.expires_at, t.absolute_expires_at, t.rotated_at, t.revoked_at,
          g.user_id, g.client_id, g.resources as grant_resources, g.revoked_at as grant_revoked_at,
          cl.kind as client_kind, cl.disabled_at as client_disabled_at, cl.allowed_resources,
          (u.disabled_at is not null or u.suspended_at is not null or u.deleted_at is not null) as user_inactive
        from oauth_tokens t
        join oauth_grants g on g.id = t.grant_id
        join oauth_clients cl on cl.id = g.client_id
        join users u on u.id = g.user_id
        where t.token_hash = ${hash} and t.kind = 'refresh'
        for update of t, g`
      if (!t) return refuse('invalid_grant', 'The refresh token is not valid.', 'unknown_refresh_token')
      if (t.client_id !== x.clientId) return refuse('invalid_grant', 'The refresh token was issued to another client.', 'client_mismatch')
      if (t.revoked_at) return refuse('invalid_grant', 'The refresh token was revoked.', 'refresh_revoked')
      if (t.rotated_at) {
        if (x.now.getTime() - t.rotated_at.getTime() <= REFRESH_REUSE_GRACE_SECONDS * 1000) {
          return refuse('invalid_grant', 'The refresh token was already used.', 'refresh_race')
        }
        if (!t.grant_revoked_at) await revokeForReuse(tx, x, t)
        return refuse('invalid_grant', 'The refresh token was already used.', 'refresh_reused')
      }
      if (t.expires_at <= x.now) return refuse('invalid_grant', 'The refresh token has expired.', 'refresh_expired')
      const held = holderRefusal(t)
      if (held) return refuse('invalid_grant', 'The grant can no longer be used.', held)
      const had = orderedScopes(t.scopes)
      if (x.scopes && x.scopes.some((s) => !(had as string[]).includes(s))) return refuse('invalid_scope', 'A refresh may only ask for the scopes it has, or fewer.', 'scope_widened')
      const scopes = x.scopes ? orderedScopes(x.scopes) : had
      const usable = orderedResources(t.grant_resources.filter((r) => t.allowed_resources.includes(r)))
      const resource = x.resource ?? (t.resource as OAuthResourcePath | null) ?? usable[0] ?? null
      if (!resource || !usable.includes(resource)) return refuse('invalid_target', 'The grant does not cover this resource.', 'resource_not_granted')
      await tx.named('oauth.refresh.rotate')`update oauth_tokens set rotated_at = ${x.now} where token_hash = ${hash}`
      const end = t.absolute_expires_at ?? t.expires_at
      const pair = await issuePair(tx, { grantId: t.grant_id, familyId: t.family_id, resource, scopes, kept: x.scopes ? [] : ofNewer(t.scopes), familyEnd: end, now: x.now, lifetimes: x.lifetimes })
      await recordClientInfo(tx, t.grant_id, x.meta.userAgent)
      return { ok: true, pair, grantId: t.grant_id, clientKind: t.client_kind, userId: t.user_id }
    },
    { name: 'oauth.token.refresh' },
  )
}

async function revokeForReuse(tx: Tx, x: RefreshInput, t: RefreshRow): Promise<void> {
  await tx.named('oauth.grant.revoke')`
    update oauth_grants set revoked_at = ${x.now}, revoked_reason = 'refresh_reuse' where id = ${t.grant_id} and revoked_at is null`
  await tx.named('oauth.grant.revoke_tokens')`
    update oauth_tokens set revoked_at = ${x.now} where grant_id = ${t.grant_id} and revoked_at is null`
  const base = {
    orgId: null,
    actor: { type: 'system' as const, id: null },
    target: { type: 'oauth_grant', id: t.grant_id },
    outcome: 'success' as const,
    ...x.meta,
  }
  await x.audit.record({ ...base, action: 'oauth.refresh_reuse', details: { client_id: t.client_id, client_kind: t.client_kind } }, tx)
  await x.audit.record({ ...base, action: 'oauth.grant_revoked', details: { client_id: t.client_id, client_kind: t.client_kind, reason: 'refresh_reuse' } }, tx)
}

/**
 * RFC 7009: a refresh token revokes its family, an access token only itself. Nothing happens for an unknown token or
 * a token of another client (the endpoint answers 200 either way). True when something was revoked.
 */
export async function revokeToken(db: Db, token: string, clientId: string | null, now: Date): Promise<boolean> {
  return db.system(
    'oauth.verify',
    async (tx) => {
      const hash = hashCredential(token)
      const [t] = await tx.named('oauth.revoke.find')<{ kind: 'access' | 'refresh'; family_id: string; client_id: string }>`
        select t.kind, t.family_id, g.client_id from oauth_tokens t join oauth_grants g on g.id = t.grant_id
        where t.token_hash = ${hash}`
      if (!t || (clientId !== null && clientId !== t.client_id)) return false
      if (t.kind === 'access') {
        await tx.named('oauth.revoke.access')`update oauth_tokens set revoked_at = ${now} where token_hash = ${hash} and revoked_at is null`
      } else {
        await tx.named('oauth.revoke.family')`update oauth_tokens set revoked_at = ${now} where family_id = ${t.family_id} and revoked_at is null`
      }
      return true
    },
    { name: 'oauth.revoke' },
  )
}

// ----------------------------------------------------------------------------------------------- verify

export interface AccessLookup {
  kind: 'access' | 'refresh'
  resource: string | null
  scopes: string[]
  expiresAt: Date
  revokedAt: Date | null
  grantId: string
  familyId: string
  userId: string
  clientId: string
  clientName: string
  grantRevokedAt: Date | null
  grantLastUsedAt: Date | null
  clientDisabledAt: Date | null
  userInactive: boolean
  /** The identity provider's sign-in the app was allowed in, and that sign-in's end (PLT-18); both null for another. */
  identityProviderId: string | null
  identityProviderUntil: Date | null
}

/** Whether this sign-in of an app still holds: nobody signed out there, and it can still renew its tokens. */
export async function isFamilyAlive(db: Db, grantId: string, familyId: string, at: Date): Promise<boolean> {
  const rows = await db.system(
    'oauth.verify',
    (tx) => tx.named('oauth.family.alive')`
      select 1 from oauth_tokens where family_id = ${familyId} and grant_id = ${grantId} and kind = 'refresh' and rotated_at is null and revoked_at is null and expires_at > ${at}`,
    { name: 'oauth.family.alive' },
  )
  return rows.length > 0
}

/** `verifyAccessToken`'s one indexed lookup (by hash), with its grant, client and person. */
export async function lookupAccessToken(db: Db, hash: Buffer): Promise<AccessLookup | null> {
  const rows = await db.system(
    'oauth.verify',
    (tx) => tx.named('oauth.verify.lookup')<{
      kind: 'access' | 'refresh'
      resource: string | null
      scopes: string[]
      expires_at: Date
      revoked_at: Date | null
      grant_id: string
      family_id: string
      user_id: string
      client_id: string
      client_name: string
      grant_revoked_at: Date | null
      grant_last_used_at: Date | null
      client_disabled_at: Date | null
      user_inactive: boolean
      identity_provider_id: string | null
      identity_provider_until: Date | null
    }>`
      select t.kind, t.resource, t.scopes, t.expires_at, t.revoked_at, t.family_id, g.id as grant_id, g.user_id, g.client_id, cl.client_name,
        g.revoked_at as grant_revoked_at, g.last_used_at as grant_last_used_at, cl.disabled_at as client_disabled_at,
        g.identity_provider_id, g.identity_provider_until,
        (u.disabled_at is not null or u.suspended_at is not null or u.deleted_at is not null) as user_inactive
      from oauth_tokens t
      join oauth_grants g on g.id = t.grant_id
      join oauth_clients cl on cl.id = g.client_id
      join users u on u.id = g.user_id
      where t.token_hash = ${hash}`,
    { name: 'oauth.verify.lookup' },
  )
  const r = rows[0]
  if (!r) return null
  return {
    kind: r.kind,
    resource: r.resource,
    scopes: [...r.scopes],
    expiresAt: r.expires_at,
    revokedAt: r.revoked_at,
    grantId: r.grant_id,
    familyId: r.family_id,
    userId: r.user_id,
    clientId: r.client_id,
    clientName: r.client_name,
    grantRevokedAt: r.grant_revoked_at,
    grantLastUsedAt: r.grant_last_used_at,
    clientDisabledAt: r.client_disabled_at,
    userInactive: r.user_inactive,
    identityProviderId: r.identity_provider_id,
    identityProviderUntil: r.identity_provider_until,
  }
}

/** A grant's `last_used_at` (the caller writes it at most once per 5 minutes). */
export async function touchGrant(db: Db, grantId: string, now: Date): Promise<void> {
  await db.system('oauth.verify', (tx) => tx.named('oauth.grant.touch')`update oauth_grants set last_used_at = ${now} where id = ${grantId}`, { name: 'oauth.grant.touch' })
}
