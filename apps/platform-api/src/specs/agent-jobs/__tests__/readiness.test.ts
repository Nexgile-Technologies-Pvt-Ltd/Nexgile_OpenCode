/**
 * ACC-2: `decideReadiness`, the order of the reasons and what each person sees of the connection. The route, the
 * refusals of jobs and chats and the dispatcher are covered on PostgreSQL in readiness.integration.ts,
 * jobs.integration.ts and chat.integration.ts.
 */
import { describe, expect, test } from 'bun:test'
import { AGENT_BLOCKING_CONNECTION_ERRORS, AgentReadiness, AI_CONNECTION_ERROR_CODES } from '@nexgile/platform-client'
import { AGENT_CONNECTION_RETRY_MS, decideReadiness, type ReadinessFacts } from '../readiness.ts'

const shared = (over: Partial<NonNullable<ReadinessFacts['connection']>> = {}): NonNullable<ReadinessFacts['connection']> => ({
  name: 'Team DeepSeek',
  reachesWorkspace: true,
  lastError: null,
  ...over,
})
const reported = { at: '2026-12-18T10:00:00.000Z', ageMs: 60_000, byAgent: true }
const failing = { code: 'rate_limited' as const, ...reported }

describe('decideReadiness', () => {
  test('a default connection that reaches the workspace: ready, with its name', () => {
    expect(decideReadiness({ flagOn: true, connection: shared() }, false)).toEqual({
      ready: true,
      reason: null,
      canFix: false,
      connection: { name: 'Team DeepSeek', lastError: null },
    })
  })

  test('no default connection: no_default_connection, and no connection to name', () => {
    expect(decideReadiness({ flagOn: true, connection: null }, true)).toEqual({ ready: false, reason: 'no_default_connection', canFix: true, connection: null })
  })

  test('a default connection shared with other workspaces only: connection_not_shared, with its name', () => {
    expect(decideReadiness({ flagOn: true, connection: shared({ reachesWorkspace: false }) }, true)).toEqual({
      ready: false,
      reason: 'connection_not_shared',
      canFix: true,
      connection: { name: 'Team DeepSeek', lastError: null },
    })
  })

  test('the kill switch off comes last: what a person can fix is named first (Ask the agent has a kill switch of its own)', () => {
    expect(decideReadiness({ flagOn: false, connection: shared() }, true)).toMatchObject({ ready: false, reason: 'feature_disabled', connection: { name: 'Team DeepSeek' } })
    expect(decideReadiness({ flagOn: false, connection: null }, true)).toMatchObject({ ready: false, reason: 'no_default_connection' })
    expect(decideReadiness({ flagOn: false, connection: shared({ reachesWorkspace: false }) }, true)).toMatchObject({ ready: false, reason: 'connection_not_shared' })
    expect(decideReadiness({ flagOn: false, connection: shared({ lastError: { code: 'invalid_api_key', ...reported } }) }, true)).toMatchObject({ ready: false, reason: 'connection_failing' })
  })

  test("an error that may pass by itself (a rate limit, an outage, billing) leaves it ready; the error only for those who may fix it", () => {
    for (const code of ['rate_limited', 'service_error', 'service_unavailable', 'provider_error', 'network_error', 'proxy_error', 'billing_error', 'data_policy_error'] as const) {
      const error = { code, at: reported.at }
      const facts = { flagOn: true, connection: shared({ lastError: { code, ...reported } }) }
      expect(decideReadiness(facts, true)).toMatchObject({ ready: true, reason: null, connection: { lastError: error } })
      expect(decideReadiness(facts, false)).toMatchObject({ ready: true, reason: null, connection: { lastError: null } })
    }
  })

  test('an error that lasts until a person changes the connection (a refused or expired key, a missing model): connection_failing', () => {
    expect([...AGENT_BLOCKING_CONNECTION_ERRORS].sort()).toEqual(['expired_oauth_token', 'invalid_api_key', 'invalid_credentials', 'invalid_model', 'model_no_tool_support', 'token_expired'])
    for (const code of AGENT_BLOCKING_CONNECTION_ERRORS) {
      const error = { code, at: reported.at }
      const facts = { flagOn: true, connection: shared({ lastError: { code, ...reported } }) }
      expect(decideReadiness(facts, true)).toEqual({ ready: false, reason: 'connection_failing', canFix: true, connection: { name: 'Team DeepSeek', lastError: error } })
      expect(decideReadiness(facts, false)).toEqual({ ready: false, reason: 'connection_failing', canFix: false, connection: { name: 'Team DeepSeek', lastError: null } })
    }
    // not shared comes before failing
    expect(decideReadiness({ flagOn: true, connection: shared({ reachesWorkspace: false, lastError: { code: 'invalid_api_key', ...reported } }) }, true).reason).toBe('connection_not_shared')
  })

  test('a refused key stops the agent for a while only: then the next question is a try, and the error stays to be read (#1300)', () => {
    const at = (ageMs: number) => decideReadiness({ flagOn: true, connection: shared({ lastError: { code: 'invalid_api_key', ...reported, ageMs } }) }, true)
    expect(at(AGENT_CONNECTION_RETRY_MS - 1)).toMatchObject({ ready: false, reason: 'connection_failing' })
    expect(at(AGENT_CONNECTION_RETRY_MS)).toMatchObject({ ready: true, reason: null, connection: { lastError: { code: 'invalid_api_key', at: reported.at } } })
  })

  test("a key refused in anybody's workspace stops the agent; a model that is not offered only when the agent itself asked for it (#1300)", () => {
    const from = (code: (typeof AGENT_BLOCKING_CONNECTION_ERRORS)[number], byAgent: boolean) =>
      decideReadiness({ flagOn: true, connection: shared({ lastError: { code, ...reported, byAgent } }) }, false).reason
    for (const code of ['invalid_api_key', 'invalid_credentials', 'expired_oauth_token', 'token_expired'] as const) expect(from(code, false)).toBe('connection_failing')
    for (const code of ['invalid_model', 'model_no_tool_support'] as const) {
      expect(from(code, false)).toBeNull()
      expect(from(code, true)).toBe('connection_failing')
    }
  })

  test('every blocking error is a connection error the runner reports', () => {
    for (const code of AGENT_BLOCKING_CONNECTION_ERRORS) expect(AI_CONNECTION_ERROR_CODES as readonly string[]).toContain(code)
  })

  test('every answer fits the route schema (strict: nothing else, such as a key or its last four characters)', () => {
    const cases: ReadinessFacts[] = [
      { flagOn: true, connection: null },
      { flagOn: true, connection: shared({ lastError: failing }) },
      { flagOn: true, connection: shared({ reachesWorkspace: false }) },
      { flagOn: true, connection: shared({ lastError: { code: 'invalid_api_key', ...reported } }) },
      { flagOn: false, connection: shared() },
    ]
    for (const facts of cases) for (const canFix of [true, false]) expect(AgentReadiness.safeParse(decideReadiness(facts, canFix)).success).toBe(true)
  })
})
