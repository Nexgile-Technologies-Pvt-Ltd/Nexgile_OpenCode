/**
 * HND-01 step 7: the grant's hourly limits. Every `tools/call` counts as a call, a write tool also as a write; past
 * either the request answers 429 with `Retry-After` and no tool runs. A batch counts each message.
 */
import { describe, expect, test } from 'bun:test'
import { testConfig } from '../../config.ts'
import { MemoryRateLimitStore } from '../../http/middleware/rate-limit.ts'
import { mcpTokenPrincipal } from '../actor.ts'
import { chargeGrant, chargeOf, limitKeyOf } from '../limits.ts'
import { SPECS_AGENT_CLIENT_ID } from '../client-tools.ts'
import { ORG, principal, setup, USER } from './helpers.ts'

const call = (name: string, id = 1) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: {} } })

describe('chargeOf', () => {
  test('calls are tools/call messages; writes are the write tools the client may call', () => {
    expect(chargeOf(call('whoami'), 'c')).toEqual({ calls: 1, writes: 0 })
    expect(chargeOf(call('add_comment'), 'c')).toEqual({ calls: 1, writes: 1 })
    expect(chargeOf([call('add_comment'), call('get_work_item', 2), { jsonrpc: '2.0', id: 3, method: 'ping' }], 'c')).toEqual({ calls: 2, writes: 1 })
    expect(chargeOf({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, 'c')).toEqual({ calls: 0, writes: 0 })
    // the allow-list refuses the agent client's writes without specs:write (the server answers them forbidden), so they
    // are calls only; a chat turn's token with specs:write (AGT-2) writes
    expect(chargeOf(call('add_comment'), SPECS_AGENT_CLIENT_ID, ['specs:read'])).toEqual({ calls: 1, writes: 0 })
    expect(chargeOf(call('add_comment'), SPECS_AGENT_CLIENT_ID, ['specs:read', 'specs:write'])).toEqual({ calls: 1, writes: 1 })
    expect(chargeOf(call('update_work_item_status'), SPECS_AGENT_CLIENT_ID, ['specs:read', 'specs:write'])).toEqual({ calls: 1, writes: 0 })
  })

  test("AGT-2.3: a turn's writes are calls only: its own limits (200 suggestions, 20 comments, 30 proposals) bound them, not 60 an hour", () => {
    const turn = { messageId: '0193a1b2-0000-7000-8000-00000000a115' }
    const scopes = ['specs:read', 'specs:write']
    expect(chargeOf(call('suggest_spec_change'), SPECS_AGENT_CLIENT_ID, scopes, turn)).toEqual({ calls: 1, writes: 0 })
    expect(chargeOf([call('add_comment'), call('comment_on_document', 2), call('propose_document', 3)], SPECS_AGENT_CLIENT_ID, scopes, turn)).toEqual({ calls: 3, writes: 0 })
    // without a turn, the writes count
    expect(chargeOf(call('suggest_spec_change'), SPECS_AGENT_CLIENT_ID, scopes, null)).toEqual({ calls: 1, writes: 1 })
  })
})

test('a write to a thread of Cowork (DOR-3) counts as one, for a sign-in that may write there', () => {
  const both = [call('start_code_thread'), call('get_code_thread', 2), call('stop_code_thread', 3), call('add_comment', 4)]
  expect(chargeOf(both, 'c', ['specs:write', 'cowork:read', 'cowork:write'])).toEqual({ calls: 4, writes: 3 })
  expect(chargeOf(both, 'c', ['cowork:read'])).toEqual({ calls: 4, writes: chargeOf(call('add_comment'), 'c', ['cowork:read']).writes })
})

describe('chargeGrant', () => {
  test('the 61st write of an hour is refused with the seconds until the window frees one', async () => {
    let now = 1_000_000
    const store = new MemoryRateLimitStore({ now: () => now })
    const limits = { callsPerHourPerGrant: 600, writesPerHourPerGrant: 60 }
    for (let i = 0; i < 60; i++) expect(await chargeGrant(store, limits, 'g', { calls: 1, writes: 1 }, now)).toBeNull()
    const over = await chargeGrant(store, limits, 'g', { calls: 1, writes: 1 }, now)
    expect(over?.limit).toBe('grant_writes')
    expect(over?.error.status).toBe(429)
    expect(over?.error.code).toBe('rate_limited')
    expect(Number(over?.error.headers['Retry-After'])).toBeGreaterThan(0)
    // reads still go on, and another grant is counted apart
    expect(await chargeGrant(store, limits, 'g', { calls: 1, writes: 0 }, now)).toBeNull()
    expect(await chargeGrant(store, limits, 'other', { calls: 1, writes: 1 }, now)).toBeNull()
    now += 2 * 3_600_000
    expect(await chargeGrant(store, limits, 'g', { calls: 1, writes: 1 }, now)).toBeNull()
  })
})

describe('limitKeyOf', () => {
  test('a grant and a personal API token (HND-04) each have limits of their own', () => {
    expect(limitKeyOf(principal())).toBe('grant:01900000-0000-7000-8000-0000000000bb')
    const token = mcpTokenPrincipal({ kind: 'api_token', tokenId: 'tok-1', orgId: ORG, tokenKind: 'personal', userId: USER, scopes: ['specs:read'], serviceRole: null }, 'Laptop')
    expect(limitKeyOf(token)).toBe('token:tok-1')
  })
})

describe('POST /mcp past the grant limits', () => {
  test('429 with Retry-After for the call past MCP_CALLS_PER_HOUR_PER_GRANT; nothing runs', async () => {
    const s = await setup({ mcp: { callsPerHourPerGrant: 2, writesPerHourPerGrant: 1 } })
    expect((await s.request({ body: call('whoami') })).status).toBe(200)
    expect((await s.request({ body: call('whoami', 2) })).status).toBe(200)
    const third = await s.request({ body: call('whoami', 3) })
    expect(third.status).toBe(429)
    expect(Number(third.headers.get('retry-after'))).toBeGreaterThan(0)
    expect(((await third.json()) as { error: { code: string } }).error.code).toBe('rate_limited')
    expect(s.store.whoamiCalls).toBe(2)
    // initialize and tools/list are not tool calls
    expect((await s.request({ body: { jsonrpc: '2.0', id: 4, method: 'tools/list' } })).status).toBe(200)
    expect(s.logs().some((l) => l.event === 'rate_limited' && l.reason === 'grant_calls')).toBe(true)
  })

  test('429 for the write past MCP_WRITES_PER_HOUR_PER_GRANT, counted in a batch too', async () => {
    const s = await setup({ mcp: { callsPerHourPerGrant: 100, writesPerHourPerGrant: 1 } })
    const batch = await s.request({ body: [call('add_comment'), call('suggest_spec_change', 2)] })
    expect(batch.status).toBe(429)
    expect(s.logs().some((l) => l.event === 'rate_limited' && l.reason === 'grant_writes')).toBe(true)
  })

  test("the product's own agents (WHL-3: up to six write at once) have a limit of their own for the person, and use up nothing of the person's apps", async () => {
    const mcp = { callsPerHourPerUser: 2, agentCallsPerHourPerUser: 4 }
    const app = await setup({ mcp })
    for (const status of [200, 200, 429]) expect((await app.request({ body: call('whoami') })).status).toBe(status)
    const agent = await setup({ mcp, clientId: SPECS_AGENT_CLIENT_ID, scopes: ['specs:read'] })
    for (const status of [200, 200, 200, 200, 429]) expect((await agent.request({ body: call('whoami') })).status).toBe(status)
    expect(agent.logs().some((l) => l.event === 'rate_limited' && l.reason === 'user')).toBe(true)
    // both by default: 12,000 beside 1,200
    const byDefault = testConfig().mcp
    expect([byDefault.callsPerHourPerUser, byDefault.agentCallsPerHourPerUser]).toEqual([1200, 12_000])
  })
})
