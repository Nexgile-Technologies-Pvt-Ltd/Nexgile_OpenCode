/**
 * SAG-09 step 5: the token the Ask the agent chat's runner session calls HND-01's `/mcp` with, as the person who asks.
 *
 * `issueInternalAgentToken({ userId, orgId, projectId, scopes, ttlSeconds, turn })` makes one access token for the
 * first-party client `nexgile-specs-agent`: audience `/mcp`, scope `specs:read`, at most 15 minutes, no refresh token.
 * It goes through the person's grant for that client (made on first use, never shown in Connected apps and never
 * counted in their 50 live grants), so HND-01 sees an ordinary token of that person and checks their rights as usual.
 * With AGT-2's `specs.agent_writes` on, a turn's token also carries `specs:write` and is bound to its turn (the chat and
 * the answer, stored with the token): HND-01's `CLIENT_TOOL_ALLOW_LIST` then gives the client the suggestions-only write
 * tools as well, and the MCP server records what they make with source `agent` and the turn. A `specs:write` token
 * without a turn is refused. `revokeInternalAgentToken` ends it when the chat turn ends. TST-4: a test agent turn's
 * token is bound to its agent run and its one execution instead (`testTurn`): the MCP server then lists only the test
 * agent's tools (`get_test_case`, `record_test_result`, `file_bug`), for that execution.
 *
 * The token is never logged: callers pass it on to the runner only (as the per-chat source's credential). The organisation
 * and project are the turn's; a token carries no organisation access of its own (PLT-04 checks each call).
 */
import { OAUTH_SCOPES, type OAuthResourcePath, type OAuthScope } from '@nexgile/platform-client'
import type { Db, ModelReader } from '@nexgile/db'
import { textArray } from './clients.ts'
import { INTERNAL_AGENT_CLIENT_ID, INTERNAL_AGENT_CLIENT_SEED } from './internal-agent-client.ts'
import { issueAccessOnly } from './store.ts'
import { hashCredential, isCredential } from './tokens.ts'

export { INTERNAL_AGENT_CLIENT_ID }

/** The longest life of an internal agent token. */
export const INTERNAL_AGENT_TOKEN_MAX_TTL_SECONDS = 15 * 60
/** The only scopes an internal agent token may carry (`specs:write` only with a turn, AGT-2). */
export const INTERNAL_AGENT_SCOPES: readonly OAuthScope[] = Object.freeze(['specs:read', 'specs:write'] as OAuthScope[])
const RESOURCE: OAuthResourcePath = '/mcp'

export interface InternalAgentTokenInput {
  userId: string
  orgId: string
  projectId: string
  /** `['specs:read']`, or `['specs:read', 'specs:write']` with `turn`; any other scope throws. */
  scopes: readonly string[]
  /** 1 to 900. */
  ttlSeconds: number
  now: Date
  /** The chat turn the token is for (AGT-2): needed for `specs:write`, stored with the token. */
  turn?: {
    chatId: string
    messageId: string
    /** LIV-3: it is for the helpers of the turn's answer: `specs:read` alone, and the MCP server gives it only what reads (mcp/agent-turn.ts). */
    helper?: true
  }
  /**
   * TST-4: the test agent turn the token is for instead (its agent run and the one execution it runs): `specs:write`
   * with it lets the turn record that execution's result (`record_test_result`) and file its bugs, nothing else.
   */
  testTurn?: { agentRunId: string; executionId: string }
  /** TRC-8: the agent job the token is for instead, so that what it reads is known as that job's. It reads only. */
  jobId?: string
  /** SRC-15: the AI connection the session runs on. Its tools read for that model; without it for one nobody knows. */
  model?: ModelReader
}

export interface InternalAgentToken {
  accessToken: string
  expiresAt: Date
  grantId: string
  scopes: OAuthScope[]
}

/** Puts the client back if it is missing (startup; true when it had to). A row that is there is left as it is. */
export async function ensureInternalAgentClient(db: Db): Promise<boolean> {
  const s = INTERNAL_AGENT_CLIENT_SEED
  const rows = await db.system(
    'oauth.clients',
    (tx) => tx.named('oauth.client.internal_agent')<{ id: string }>`
      insert into oauth_clients (id, kind, client_name, redirect_uris, allowed_resources)
      values (${s.id}, 'first_party', ${s.clientName}, ${textArray(s.redirectUris)}::text[], ${textArray(s.allowedResources)}::text[])
      on conflict (id) do nothing
      returning id`,
    { name: 'oauth.client.internal_agent' },
  )
  return rows.length > 0
}

export async function issueInternalAgentToken(db: Db, input: InternalAgentTokenInput): Promise<InternalAgentToken> {
  if (!Number.isInteger(input.ttlSeconds) || input.ttlSeconds < 1 || input.ttlSeconds > INTERNAL_AGENT_TOKEN_MAX_TTL_SECONDS) {
    throw new RangeError(`an internal agent token lives 1 to ${INTERNAL_AGENT_TOKEN_MAX_TTL_SECONDS} seconds`)
  }
  const scopes = OAUTH_SCOPES.filter((s) => input.scopes.includes(s))
  if (!scopes.includes('specs:read') || input.scopes.some((s) => !INTERNAL_AGENT_SCOPES.includes(s as OAuthScope))) {
    throw new RangeError('an internal agent token carries specs:read, and specs:write with a turn')
  }
  if (input.turn && input.testTurn) throw new RangeError('an internal agent token is bound to a chat turn or to a test agent turn, not both')
  if (scopes.includes('specs:write') && !input.turn && !input.testTurn) throw new RangeError('an internal agent token with specs:write needs its turn')
  if (input.turn?.helper && scopes.includes('specs:write')) throw new RangeError('the token of an answer\'s helpers only reads')
  if (input.jobId && (input.turn || input.testTurn)) throw new RangeError('an internal agent token is bound to a turn or to an agent job, not both')
  const expiresAt = new Date(input.now.getTime() + input.ttlSeconds * 1000)
  return db.system(
    'oauth.verify',
    async (tx) => {
      // The person's grant for the client: one live grant per person and client (made here, used for every turn); a
      // grant made before AGT-2 (specs:read) takes the client's scopes
      const [grant] = await tx.named('oauth.grant.internal_agent')<{ id: string }>`
        insert into oauth_grants (id, user_id, client_id, scopes, resources, created_at, last_used_at)
        values (${Bun.randomUUIDv7()}, ${input.userId}, ${INTERNAL_AGENT_CLIENT_ID}, ${textArray(INTERNAL_AGENT_SCOPES)}::text[], ${textArray([RESOURCE])}::text[], ${input.now}, ${input.now})
        on conflict (user_id, client_id) where revoked_at is null do update set last_used_at = excluded.last_used_at, scopes = excluded.scopes
        returning id`
      if (!grant) throw new Error('the internal agent grant could not be made')
      const turn = input.turn ? { orgId: input.orgId, chatId: input.turn.chatId, messageId: input.turn.messageId, ...(input.turn.helper ? { helper: true as const } : {}) } : undefined
      const testAgent = input.testTurn ? { orgId: input.orgId, agentRunId: input.testTurn.agentRunId, executionId: input.testTurn.executionId } : undefined
      const accessToken = await issueAccessOnly(tx, { grantId: grant.id, resource: RESOURCE, scopes, now: input.now, expiresAt, ...(input.model ? { model: input.model } : {}), ...(turn ? { agentChat: turn } : {}), ...(testAgent ? { testAgent } : {}), ...(input.jobId ? { agentJob: { orgId: input.orgId, jobId: input.jobId } } : {}) })
      return { accessToken, expiresAt, grantId: grant.id, scopes: [...scopes] }
    },
    { name: 'oauth.internal_agent.issue' },
  )
}

/** Revokes one internal agent token (the chat turn ended). True when it was live; an unknown string does nothing. */
export async function revokeInternalAgentToken(db: Db, accessToken: string, now: Date): Promise<boolean> {
  if (!isCredential(accessToken, 'access')) return false
  const rows = await db.system(
    'oauth.verify',
    (tx) => tx.named('oauth.internal_agent.revoke')<{ token_hash: Buffer }>`
      update oauth_tokens t set revoked_at = ${now}
      from oauth_grants g
      where t.token_hash = ${hashCredential(accessToken)} and t.revoked_at is null and g.id = t.grant_id and g.client_id = ${INTERNAL_AGENT_CLIENT_ID}
      returning t.token_hash`,
    { name: 'oauth.internal_agent.revoke' },
  )
  return rows.length > 0
}
