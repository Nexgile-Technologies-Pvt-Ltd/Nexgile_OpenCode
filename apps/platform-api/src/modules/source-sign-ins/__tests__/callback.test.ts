/**
 * WEB-16: the hosted source callback's steps (callback.ts) with fake ports: each `/oauth/done` result, a link used
 * once, who gets which audit row, what the runner is sent, and that the code, the state and the provider's
 * description stay out of the outcome, the log fields and the audit rows.
 */
import { beforeEach, describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { placeIn, type WorkspaceRole } from '@nexgile/platform-client'
import type { AuditEventInput } from '../../../audit/sink.ts'
import { RunnerCallError } from '../../runners/call-runner.ts'
import { WorkspaceUnavailableError } from '../../runners/errors.ts'
import { createFakeRunnerCalls, type FakeRunnerCalls } from '../../../../test/helpers/fake-runner-calls.ts'
import { COMPLETE_TIMEOUT_MS, runSourceCallback, SOURCE_OAUTH_SERVICE, type CallbackPorts } from '../callback.ts'
import type { SignInRow } from '../store.ts'

const ORG = '0195d8a4-6c1e-7a00-8000-0000000000a1'
const OTHER_ORG = '0195d8a4-6c1e-7a00-8000-0000000000b1'
const WS = '0195d8a4-6c1e-7a00-8000-0000000000a2'
const EDITOR = '0195d8a4-6c1e-7a00-8000-0000000000e1'
const COLLEAGUE = '0195d8a4-6c1e-7a00-8000-0000000000e2'
const OUTSIDER = '0195d8a4-6c1e-7a00-8000-0000000000e3'
const NOW = Date.parse('2026-12-01T10:00:00.000Z')
const REQUEST = { ip: '203.0.113.9', userAgent: 'test-browser', requestId: 'req-1' }
const CODE = 'provider-code-must-not-leak'
const STATE = 'engine-state-must-not-leak'
const DESCRIPTION = 'secret description must not leak'

interface World {
  ports: CallbackPorts
  runner: FakeRunnerCalls
  audits: AuditEventInput[]
  consumed: string[]
  members: Map<string, Set<string>>
  roles: Map<string, WorkspaceRole>
  rows: Map<string, SignInRow & { consumedAt: Date | null }>
  ensure: { fn: (row: SignInRow) => Promise<unknown>; calls: number }
  add(state: string, over?: Partial<SignInRow>): void
}

const hex = (b: Buffer) => b.toString('hex')
const hashOf = (state: string) => createHash('sha256').update(state).digest()
let w: World

function world(): World {
  const runner = createFakeRunnerCalls()
  const audits: AuditEventInput[] = []
  const consumed: string[] = []
  const members = new Map<string, Set<string>>([[ORG, new Set([EDITOR, COLLEAGUE])], [OTHER_ORG, new Set([OUTSIDER])]])
  const roles = new Map<string, WorkspaceRole>([[EDITOR, 'editor'], [COLLEAGUE, 'editor']])
  const rows = new Map<string, SignInRow & { consumedAt: Date | null }>()
  const ensure = { fn: async (_row: SignInRow): Promise<unknown> => undefined, calls: 0 }
  const ports: CallbackPorts = {
    now: () => new Date(NOW),
    async consume(hash, at) {
      consumed.push(hex(hash))
      const r = rows.get(hex(hash))
      if (!r || r.consumedAt || r.expiresAt.getTime() <= at.getTime()) return null
      r.consumedAt = at
      return { orgId: r.orgId, workspaceId: r.workspaceId, userId: r.userId, flowId: r.flowId, sourceSlug: r.sourceSlug, expiresAt: r.expiresAt }
    },
    isMember: async (orgId, userId) => members.get(orgId)?.has(userId) ?? false,
    async access(row, userId) {
      if (!members.get(row.orgId)?.has(userId)) return { allowed: false, reason: 'not_member', member: false }
      const role = roles.get(userId) ?? null
      // As the workspace resolver: a member not on the access list has no grant.
      if (!role) return { allowed: false, reason: 'resource', member: true }
      return { allowed: true, place: placeIn(role, { role: 'editor' }) }
    },
    ensureRunning: (row) => {
      ensure.calls++
      return ensure.fn(row)
    },
    callRunner: runner.deps.callRunner,
    audit: async (event) => {
      audits.push(event as AuditEventInput)
    },
    startTimeoutMs: 50,
  }
  const add = (state: string, over: Partial<SignInRow> = {}) =>
    rows.set(hex(hashOf(state)), { orgId: ORG, workspaceId: WS, userId: EDITOR, flowId: 'flow-1', sourceSlug: 'fake-docs', expiresAt: new Date(NOW + 300_000), consumedAt: null, ...over })
  runner.onCall('oauth:completeHosted', () => ({ ok: true, sourceSlug: 'fake-docs' }))
  return { ports, runner, audits, consumed, members, roles, rows, ensure, add }
}

const asEditor = { kind: 'user' as const, userId: EDITOR }
const run = (query: Record<string, string>, caller: Parameters<typeof runSourceCallback>[0] = asEditor) => runSourceCallback(caller, query, REQUEST, w.ports)

/** Everything the callback produced that could carry a secret: outcomes, log fields, audit rows, runner calls' targets. */
function noLeak(...outcomes: unknown[]): void {
  const text = JSON.stringify([outcomes, w.audits])
  for (const secret of [CODE, STATE, DESCRIPTION]) expect(text).not.toContain(secret)
}

beforeEach(() => {
  w = world()
})

describe('results', () => {
  test('signed_out: nobody signed in; nothing is looked up, used or audited', async () => {
    w.add(STATE)
    const out = await run({ code: CODE, state: STATE }, { kind: 'other' })
    expect(out).toEqual({ result: 'signed_out', log: {} })
    expect([w.consumed, w.runner.calls, w.audits]).toEqual([[], [], []])
    expect(w.rows.get(hex(hashOf(STATE)))?.consumedAt).toBeNull()
  })

  test('ok: the code goes to the runner that recorded it, as the person, once; source.signed_in with the slug', async () => {
    w.add(STATE)
    const out = await run({ code: CODE, state: STATE, scope: 'openid' })
    expect(out.result).toBe('ok')
    expect(out.source).toBe('fake-docs')
    expect(out.log).toEqual({ org_id: ORG, workspace_id: WS, flow_id: 'flow-1', user_id: EDITOR })
    expect(w.consumed).toEqual([hex(hashOf(STATE))])
    expect(w.ensure.calls).toBe(1)
    expect(w.runner.calls).toHaveLength(1)
    const call = w.runner.calls[0]!
    expect(call).toMatchObject({ kind: 'call', target: { orgId: ORG, workspaceId: WS }, service: SOURCE_OAUTH_SERVICE, channel: 'oauth:completeHosted', actingFor: { userId: EDITOR }, wake: false, timeoutMs: COMPLETE_TIMEOUT_MS })
    expect(call.args).toEqual([{ flowId: 'flow-1', state: STATE, code: CODE }])
    expect(w.audits).toEqual([
      {
        action: 'source.signed_in',
        orgId: ORG,
        actor: { type: 'user', id: EDITOR },
        target: { type: 'workspace', id: WS },
        outcome: 'success',
        details: { source_slug: 'fake-docs', result: 'ok' },
        ...REQUEST,
      },
    ])
    noLeak(out)
  })

  test('expired: the same link a second time, a link past its time, an unknown state, no state', async () => {
    w.add(STATE)
    expect((await run({ code: CODE, state: STATE })).result).toBe('ok')
    const again = await run({ code: CODE, state: STATE })
    expect(again).toEqual({ result: 'expired', log: { user_id: EDITOR, reason: 'not_found' } })
    w.add('old-state', { expiresAt: new Date(NOW - 1) })
    expect((await run({ code: CODE, state: 'old-state' })).result).toBe('expired')
    expect((await run({ code: CODE, state: 'never-recorded' })).result).toBe('expired')
    expect(await run({ code: CODE })).toEqual({ result: 'expired', log: { user_id: EDITOR, reason: 'no_state' } })
    // Only the first reached the runner; no audit row without a sign-in
    expect(w.runner.calls).toHaveLength(1)
    expect(w.audits.map((a) => a.action)).toEqual(['source.signed_in'])
    noLeak(again)
  })

  test("wrong_account: a colleague opening the editor's link never uses the code; authz.denied in the organisation's log", async () => {
    w.add(STATE)
    const out = await run({ code: CODE, state: STATE }, { kind: 'user', userId: COLLEAGUE })
    expect(out).toEqual({ result: 'wrong_account', log: { org_id: ORG, workspace_id: WS, flow_id: 'flow-1', user_id: COLLEAGUE, reason: 'not_sign_in_starter' } })
    expect(out.source).toBeUndefined()
    expect(w.runner.calls).toEqual([])
    expect(w.ensure.calls).toBe(0)
    expect(w.audits).toEqual([
      { action: 'authz.denied', orgId: ORG, actor: { type: 'user', id: COLLEAGUE }, target: { type: 'workspace', id: WS }, outcome: 'denied', details: { action: 'workspace.connect', reason: 'not_sign_in_starter' }, ...REQUEST },
    ])
    // The link is used up: the editor gets expired too
    expect((await run({ code: CODE, state: STATE })).result).toBe('expired')
    noLeak(out)
  })

  test('wrong_account for someone of another organisation: a platform row, nothing in the organisation', async () => {
    w.add(STATE)
    const out = await run({ code: CODE, state: STATE }, { kind: 'user', userId: OUTSIDER })
    expect(out.result).toBe('wrong_account')
    expect(w.audits).toEqual([
      { action: 'authz.denied', orgId: null, actor: { type: 'user', id: OUTSIDER }, target: { type: 'organization', id: ORG }, outcome: 'denied', details: { action: 'workspace.connect', reason: 'not_sign_in_starter' }, ...REQUEST },
    ])
    expect(w.runner.calls).toEqual([])
  })

  test('forbidden: the person became a viewer, left the workspace or left the organisation since they started', async () => {
    const cases: Array<[string, () => void, string, string | null]> = [
      ['viewer', () => w.roles.set(EDITOR, 'viewer'), 'workspace_viewer', ORG],
      ['off the access list', () => w.roles.delete(EDITOR), 'resource', ORG],
      ['out of the organisation', () => w.members.get(ORG)!.delete(EDITOR), 'not_member', null],
    ]
    for (const [label, change, reason, orgId] of cases) {
      w = world()
      w.add(STATE)
      change()
      const out = await run({ code: CODE, state: STATE })
      expect([label, out.result, out.log.reason, out.source]).toEqual([label, 'forbidden', reason, undefined])
      expect([label, w.runner.calls.length, w.ensure.calls]).toEqual([label, 0, 0])
      expect(w.audits).toHaveLength(1)
      expect([label, w.audits[0]!.action, w.audits[0]!.orgId, w.audits[0]!.details as unknown]).toEqual([label, 'authz.denied', orgId, { action: 'workspace.connect', reason }])
    }
  })

  test('the owner of the workspace may sign in as well as an editor', async () => {
    w.roles.set(EDITOR, 'owner')
    w.add(STATE)
    expect((await run({ code: CODE, state: STATE })).result).toBe('ok')
  })

  test('workspace_unavailable: the start fails, or takes longer than the route allows; the runner is not called', async () => {
    w.add(STATE)
    w.ensure.fn = async () => {
      throw new WorkspaceUnavailableError('failed')
    }
    const failed = await run({ code: CODE, state: STATE })
    expect([failed.result, failed.source]).toEqual(['workspace_unavailable', 'fake-docs'])
    w = world()
    w.add(STATE)
    w.ensure.fn = () => new Promise(() => {})
    const started = performance.now()
    const slow = await run({ code: CODE, state: STATE })
    expect(slow.result).toBe('workspace_unavailable')
    expect(slow.log.reason).toBe('workspace_unavailable:start_timeout')
    expect(performance.now() - started).toBeLessThan(2_000)
    expect(w.runner.calls).toEqual([])
    expect(w.audits.map((a) => [a.action, a.outcome, (a.details as { result: string }).result])).toEqual([['source.signed_in', 'failure', 'workspace_unavailable']])
  })
})

describe("the runner's answer", () => {
  test("denied: the provider's error goes instead of a code, its description never", async () => {
    w.add(STATE)
    w.runner.onCall('oauth:completeHosted', () => ({ ok: false, reason: 'denied', sourceSlug: 'fake-docs', providerError: 'access_denied' }))
    const out = await run({ error: 'access_denied', error_description: DESCRIPTION, state: STATE })
    expect(out.result).toBe('denied')
    expect(w.runner.calls[0]!.args).toEqual([{ flowId: 'flow-1', state: STATE, error: 'access_denied' }])
    expect(w.audits[0]).toMatchObject({ action: 'source.signed_in', outcome: 'failure', details: { source_slug: 'fake-docs', result: 'denied', provider_error: 'access_denied' } })
    expect(out.log).toMatchObject({ reason: 'denied', provider_error: 'access_denied' })
    noLeak(out)
  })

  test('a provider error wins over a code sent with it, and is cut to 200 characters', async () => {
    w.add(STATE)
    await run({ code: CODE, error: `server_error${'x'.repeat(300)}`, state: STATE })
    const args = w.runner.calls[0]!.args[0] as Record<string, string>
    expect(args.code).toBeUndefined()
    expect(args.error).toHaveLength(200)
  })

  test('neither a code nor an error: the runner ends the flow as invalid_request and the person gets error', async () => {
    w.add(STATE)
    w.runner.onCall('oauth:completeHosted', () => ({ ok: false, reason: 'denied', sourceSlug: 'fake-docs', providerError: 'invalid_request' }))
    const out = await run({ state: STATE })
    expect(w.runner.calls[0]!.args).toEqual([{ flowId: 'flow-1', state: STATE, error: 'invalid_request' }])
    expect([out.result, out.log.reason]).toEqual(['error', 'no_code'])
  })

  test('each failure the runner names, and answers that do not parse', async () => {
    const answers: Array<[unknown, string, string | undefined]> = [
      [{ ok: false, reason: 'token_exchange_failed', sourceSlug: 'fake-docs', providerError: 'invalid_grant' }, 'error', 'invalid_grant'],
      [{ ok: false, reason: 'state_mismatch' }, 'error', undefined],
      [{ ok: false, reason: 'expired' }, 'expired', undefined],
      [{ ok: false, reason: 'wrong_account' }, 'wrong_account', undefined],
      [{ ok: true }, 'error', undefined],
      [{ ok: false, reason: 'unknown' }, 'error', undefined],
      ['ok', 'error', undefined],
    ]
    for (const [answer, result, providerError] of answers) {
      w = world()
      w.add(STATE)
      w.runner.onCall('oauth:completeHosted', () => answer)
      const out = await run({ code: CODE, state: STATE })
      expect([answer, out.result, out.log.provider_error]).toEqual([answer, result, providerError])
      expect([answer, (w.audits[0]!.details as { result: string }).result]).toEqual([answer, result])
      noLeak(out)
    }
  })

  test('a runner that refuses, times out or is lost is error; one that stopped is workspace_unavailable', async () => {
    const failures: Array<[RunnerCallError, string]> = [
      [new RunnerCallError('timeout', 'no answer'), 'error'],
      [new RunnerCallError('disconnected', 'lost'), 'error'],
      [new RunnerCallError('refused', 'refused', 'channel_not_allowed'), 'error'],
      [new RunnerCallError('runner_error', 'HANDLER_ERROR', 'HANDLER_ERROR'), 'error'],
      [new RunnerCallError('workspace_unavailable', 'stopped', 'not_running'), 'workspace_unavailable'],
    ]
    for (const [error, result] of failures) {
      w = world()
      w.add(STATE)
      w.runner.onCall('oauth:completeHosted', () => {
        throw error
      })
      const out = await run({ code: CODE, state: STATE })
      expect([error.reason, out.result, out.log.reason]).toEqual([error.reason, result, error.detail ? `${error.reason}:${error.detail}` : error.reason])
    }
  })

  test('another error of the runner call is not hidden', async () => {
    w.add(STATE)
    w.ports.callRunner = async () => {
      throw new TypeError('a bug')
    }
    await expect(run({ code: CODE, state: STATE })).rejects.toThrow('a bug')
  })
})
