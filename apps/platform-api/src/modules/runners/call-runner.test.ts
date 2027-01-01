/**
 * PLT-15 step 8: `callRunner` and `subscribeRunner` against the test runner of step 6 (a real `WsRpcServer` on
 * 127.0.0.1), with a stub of PLT-07's `ensureRunning` and an Ed25519 key of the test's own. The database journey
 * (PLT-07's start, the platform's signing keys, the audit row) is in test/runner-control.integration.ts.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { generateKeyPair, jwtVerify, SignJWT, type CryptoKey } from 'jose'
import { WsRpcServer } from '@nexgile/server-core/transport'
import { PLATFORM_CALL_TOKEN_TYP, PlatformCallClaims } from '@nexgile/platform-client/internal'
import { createCapturingLogger } from '../../observability/logger.ts'
import { createHttpMetrics } from '../../observability/metrics.ts'
import { RunnerClock } from '../keys/runner-clock.ts'
import { claimsOf, never, startTestRunner, type TestRunner } from '../../../test/helpers/test-runner.ts'
import { makeTestAuthorities, type TestAuthority } from '../../../test/helpers/test-tls.ts'
import { createRunnerCalls, IDLE_CONNECTION_MS, RunnerCallError, runnerCallErrorOf, type RunnerCalls, type RunnerCallsOptions } from './call-runner.ts'
import { WorkspaceUnavailableError } from './errors.ts'
import type { RunningRunner } from './index.ts'

const ORG = '0192f3a4-0000-7000-8000-00000000a001'
const WS = '0192f3a4-0000-7000-8000-00000000b001'
const RID = '0192f3a4-0000-7000-8000-00000000c001'
const USER = '0192F3A4-0000-7000-8000-00000000D001'
const ISSUER = 'http://platform.test'
const target = { orgId: ORG, workspaceId: WS }
const asUser = { service: 'test', actingFor: { userId: USER } }

let keys: { privateKey: CryptoKey; publicKey: CryptoKey }
let runner: TestRunner
const made: RunnerCalls[] = []

beforeAll(async () => {
  keys = await generateKeyPair('EdDSA', { crv: 'Ed25519' })
  runner = await startTestRunner()
})

afterEach(() => {
  for (const c of made.splice(0)) c.close()
  runner.refuse = false
  runner.handle('test:echo', (...args) => args)
})

afterAll(() => runner.close())

interface Harness {
  calls: RunnerCalls
  ensured: Array<{ orgId: string; workspaceId: string; reason: string; actor: unknown; unlessStopped?: boolean }>
  looked: number
  log: ReturnType<typeof createCapturingLogger>
  metrics: ReturnType<typeof createHttpMetrics>
  lines(): Record<string, unknown>[]
}

function harness(opts: { running?: () => RunningRunner | null; ensure?: () => Promise<RunningRunner> } & Partial<RunnerCallsOptions> = {}): Harness {
  const log = createCapturingLogger({ env: 'test', version: 'test' })
  const metrics = createHttpMetrics()
  const running = opts.running ?? (() => ({ endpoint: runner.endpoint(), runnerInstanceId: RID, readyAt: null }))
  const h = { ensured: [], looked: 0, log, metrics } as unknown as Harness
  const { running: _r, ensure, ...rest } = opts
  h.calls = createRunnerCalls({
    runners: {
      async ensureRunning(orgId, workspaceId, reason, o) {
        h.ensured.push({ orgId, workspaceId, reason, actor: o?.actor, ...(o?.unlessStopped ? { unlessStopped: true } : {}) })
        if (ensure) return ensure()
        const r = running()
        if (!r) throw new WorkspaceUnavailableError('timeout')
        return r
      },
      async runningEndpoint() {
        h.looked++
        return running()
      },
    },
    sign: (payload, o) => new SignJWT(payload).setProtectedHeader({ alg: 'EdDSA', typ: o.typ, kid: 'test-kid' }).sign(keys.privateKey),
    issuer: ISSUER,
    tlsCaFile: null,
    logger: log.logger,
    metrics,
    ...rest,
  })
  h.lines = () => log.entries().filter((l) => l.event === 'runner.platform_call')
  made.push(h.calls)
  return h
}

const failure = async (p: Promise<unknown>): Promise<RunnerCallError> => {
  try {
    await p
  } catch (err) {
    expect(err).toBeInstanceOf(RunnerCallError)
    return err as RunnerCallError
  }
  throw new Error('expected the call to fail')
}

/** A port nothing listens on (a server was there a moment ago). */
const freePort = async (): Promise<number> => {
  const server = new WsRpcServer({ host: '127.0.0.1', port: 0, requireAuth: true, validateToken: async () => true })
  await server.listen()
  const port = server.port
  server.close()
  return port
}

const until = async (check: () => boolean, ms = 3000) => {
  const end = Date.now() + ms
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out waiting')
    await Bun.sleep(10)
  }
}

describe('callRunner', () => {
  it('answers test:echo with its arguments, with a platform-call token for the service and the person', async () => {
    const h = harness()
    const before = runner.tokens.length
    expect(await h.calls.callRunner(target, 'test:echo', ['hello', { n: 1 }], asUser)).toEqual(['hello', { n: 1 }])
    expect(h.ensured).toEqual([{ orgId: ORG, workspaceId: WS, reason: 'platform_call', actor: { type: 'system', id: 'platform:test' } }])

    const token = runner.tokens.at(-1)!
    expect(runner.tokens.length).toBe(before + 1)
    const { payload, protectedHeader } = await jwtVerify(token, keys.publicKey, { algorithms: ['EdDSA'], typ: PLATFORM_CALL_TOKEN_TYP, issuer: ISSUER, audience: `nexgile-runner:${WS}` })
    expect(protectedHeader.kid).toBe('test-kid')
    const claims = PlatformCallClaims.parse(payload)
    expect(claims.sub).toBe('platform:test')
    expect(claims.act).toEqual({ sub: USER.toLowerCase() })
    expect([claims.org, claims.ws, claims.rid, claims.scope]).toEqual([ORG, WS, RID, 'platform_call'])
    expect(claims.exp - claims.iat).toBeLessThanOrEqual(60)
    expect(claims.exp - claims.iat).toBeGreaterThan(0)

    const [line] = h.lines()
    expect(line).toMatchObject({ level: 'info', platform_service: 'test', channel: 'test:echo', org_id: ORG, workspace_id: WS, runner_instance_id: RID, acting_for: USER.toLowerCase(), outcome: 'ok' })
    expect(typeof line!.duration_ms).toBe('number')
    expect(JSON.stringify(h.log.lines)).not.toContain(token)
    expect(h.metrics.runnerPlatformCalls.get({ service: 'test', channel: 'test:echo', outcome: 'ok' })).toBe(1)
  })

  it('acts for an automation as automation:<id>', async () => {
    const h = harness()
    await h.calls.callRunner(target, 'test:echo', [], { service: 'test', actingFor: { automation: 'nightly-digest' } })
    expect((claimsOf(runner.tokens.at(-1)!).act as { sub: string }).sub).toBe('automation:nightly-digest')
  })

  it('refuses a channel outside the service entry before any connection or wake', async () => {
    const h = harness()
    const before = runner.tokens.length
    const e = await failure(h.calls.callRunner(target, 'sessions:list', [], asUser))
    expect([e.reason, e.detail]).toEqual(['refused', 'channel_not_allowed'])
    // A push of the entry is not a channel either.
    expect((await failure(h.calls.callRunner(target, 'test:tick', [], asUser))).detail).toBe('channel_not_allowed')
    expect(h.ensured).toEqual([])
    expect(runner.tokens.length).toBe(before)
    expect(h.lines()[0]).toMatchObject({ level: 'warn', outcome: 'refused', detail: 'channel_not_allowed', channel: 'sessions:list', runner_instance_id: null })
    expect(h.metrics.runnerPlatformCalls.get({ service: 'test', channel: 'other', outcome: 'refused' })).toBe(1)
    expect(h.metrics.runnerPlatformCalls.get({ service: 'test', channel: 'test:tick', outcome: 'refused' })).toBe(1)
  })

  it('refuses a service that is not in PLATFORM_SERVICES, including names inherited from Object', async () => {
    const h = harness()
    for (const service of ['no-such-service', 'constructor', '__proto__', 'toString', 'Test', '']) {
      const e = await failure(h.calls.callRunner(target, 'test:echo', [], { service, actingFor: { userId: USER } }))
      expect([e.reason, e.detail]).toEqual(['refused', 'service_unknown'])
    }
    expect(h.ensured).toEqual([])
    expect(h.metrics.runnerPlatformCalls.get({ service: 'unknown', channel: 'other', outcome: 'refused' })).toBe(6)
  })

  it('refuses an actingFor that is neither a user id nor an automation id, and a bad timeoutMs', async () => {
    const h = harness()
    for (const actingFor of [{ userId: 'not-a-uuid' }, { automation: '' }, { automation: '-x' }, { automation: 'a'.repeat(181) }, { automation: 'has space' }, {} as never]) {
      expect((await failure(h.calls.callRunner(target, 'test:echo', [], { service: 'test', actingFor }))).detail).toBe('acting_for_invalid')
    }
    for (const timeoutMs of [0, -1, 1.5, 600_001, Number.NaN]) {
      expect((await failure(h.calls.callRunner(target, 'test:echo', [], { ...asUser, timeoutMs }))).detail).toBe('timeout_invalid')
    }
    expect(h.ensured).toEqual([])
  })

  it('rejects with timeout when the runner does not answer within timeoutMs, and logs it', async () => {
    const h = harness()
    runner.handle('test:echo', never)
    const started = performance.now()
    const e = await failure(h.calls.callRunner(target, 'test:echo', [], { ...asUser, timeoutMs: 100 }))
    const took = performance.now() - started
    expect(e.reason).toBe('timeout')
    expect(took).toBeGreaterThanOrEqual(95)
    expect(took).toBeLessThan(2000)
    expect(h.lines()[0]).toMatchObject({ level: 'warn', outcome: 'timeout', channel: 'test:echo' })
    expect(h.metrics.runnerPlatformCalls.get({ service: 'test', channel: 'test:echo', outcome: 'timeout' })).toBe(1)
  })

  it('rejects with workspace_unavailable without a connection when the workspace cannot start', async () => {
    const h = harness({ ensure: async () => Promise.reject(new WorkspaceUnavailableError('failed')) })
    const before = runner.tokens.length
    const e = await failure(h.calls.callRunner(target, 'test:echo', [], asUser))
    expect([e.reason, e.detail]).toEqual(['workspace_unavailable', 'failed'])
    expect(runner.tokens.length).toBe(before)
    expect(h.calls.openConnections()).toBe(0)
    expect(h.lines()[0]).toMatchObject({ outcome: 'workspace_unavailable', detail: 'failed' })
    // Any other failure of the lookup is workspace_unavailable too (never an unexplained error).
    const h2 = harness({ ensure: async () => Promise.reject(new Error('database is down')) })
    expect((await failure(h2.calls.callRunner(target, 'test:echo', [], asUser))).reason).toBe('workspace_unavailable')
  })

  it('with wake: false only looks: a workspace that is not running is workspace_unavailable, a running one answers', async () => {
    let up: RunningRunner | null = null
    const h = harness({ running: () => up })
    const e = await failure(h.calls.callRunner(target, 'test:echo', [], { ...asUser, wake: false }))
    expect([e.reason, e.detail]).toEqual(['workspace_unavailable', 'not_running'])
    up = { endpoint: runner.endpoint(), runnerInstanceId: RID, readyAt: null }
    expect(await h.calls.callRunner(target, 'test:echo', [1], { ...asUser, wake: false })).toEqual([1])
    expect(h.ensured).toEqual([])
    expect(h.looked).toBe(2)
  })

  it("with wake: 'unless_stopped' the start itself leaves a workspace alone that a person stopped", async () => {
    const h = harness()
    await h.calls.callRunner(target, 'test:echo', [1], { ...asUser, wake: 'unless_stopped' })
    expect(h.ensured).toMatchObject([{ reason: 'platform_call', unlessStopped: true }])
    const stopped = harness({ ensure: async () => Promise.reject(new WorkspaceUnavailableError('not_running')) })
    const e = await failure(stopped.calls.callRunner(target, 'test:echo', [], { ...asUser, wake: 'unless_stopped' }))
    expect([e.reason, e.detail]).toEqual(['workspace_unavailable', 'not_running'])
  })

  it('maps what the runner answers: a refused handshake, an unknown channel, a handler error', async () => {
    const h = harness({ services: { test: { channels: ['test:echo', 'test:missing', 'test:fails'], pushes: [] } } })
    runner.refuse = true
    const refused = await failure(h.calls.callRunner(target, 'test:echo', [], asUser))
    expect([refused.reason, refused.detail]).toEqual(['refused', 'handshake_refused'])
    runner.refuse = false
    const missing = await failure(h.calls.callRunner(target, 'test:missing', [], asUser))
    expect([missing.reason, missing.detail]).toEqual(['refused', 'CHANNEL_NOT_FOUND'])
    runner.handle('test:fails', () => {
      throw new Error('the handler broke')
    })
    const broke = await failure(h.calls.callRunner(target, 'test:fails', [], asUser))
    expect(broke.reason).toBe('runner_error')
    expect(broke.message).toContain('the handler broke')
  })

  it('is disconnected when another start of the workspace refuses the handshake: that runner is no older one', async () => {
    const called: RunningRunner = { endpoint: runner.endpoint(), runnerInstanceId: RID, readyAt: null }
    let there: RunningRunner | null = { ...called, runnerInstanceId: '0199a000-0000-7000-8000-0000000000ff' }
    const h = harness({ ensure: async () => called, running: () => there })
    runner.refuse = true
    for (const now of [there, null]) {
      there = now
      const e = await failure(h.calls.callRunner(target, 'test:echo', [], asUser))
      expect([e.reason, e.detail]).toEqual(['disconnected', 'runner_replaced'])
    }
    // The one that was called refuses it, or nobody can say which one it is
    there = called
    expect((await failure(h.calls.callRunner(target, 'test:echo', [], asUser))).detail).toBe('handshake_refused')
    const h2 = harness({ ensure: async () => called, running: () => { throw new Error('database is down') } })
    expect((await failure(h2.calls.callRunner(target, 'test:echo', [], asUser))).detail).toBe('handshake_refused')
    runner.refuse = false
  })

  it('asks for the time and calls again when a runner refused it because the clock of this program is wrong (LST-4)', async () => {
    // as a runner does: half a minute of difference, and no word about the reason
    const strict = await startTestRunner({
      verify: async (token) => {
        const { iat, exp } = claimsOf(token) as { iat: number; exp: number }
        const now = Date.now() / 1000
        return iat > now + 30 || exp < now - 30 ? null : { sub: 'platform:test', orgId: ORG, workspaceId: WS, role: 'platform', name: 'test', kind: 'platform', tokenId: crypto.randomUUID() }
      },
    })
    try {
      strict.handle('test:echo', (...args) => args)
      const running = () => ({ endpoint: strict.endpoint(), runnerInstanceId: RID, readyAt: null })
      for (const offMs of [600_000, -300_000]) {
        let asked = 0
        const now = () => Date.now() + offMs
        const clock = new RunnerClock(now, async () => (asked++, new Date()))
        const h = harness({ running, now, clock })
        const before = strict.tokens.length
        expect(await h.calls.callRunner(target, 'test:echo', [1], asUser)).toEqual([1])
        expect([strict.tokens.length - before, asked]).toEqual([2, 1])
        // the next one has the right time at once
        expect(await h.calls.callRunner(target, 'test:echo', [2], { ...asUser, actingFor: { userId: '0192f3a4-0000-7000-8000-00000000d002' } })).toEqual([2])
        expect([strict.tokens.length - before, asked]).toEqual([3, 1])
      }
      // one that refuses for another reason is asked twice at most, and the refusal stands
      strict.refuse = true
      const clock = new RunnerClock(Date.now, async () => new Date())
      const before = strict.tokens.length
      expect((await failure(harness({ running, clock }).calls.callRunner(target, 'test:echo', [], asUser))).detail).toBe('handshake_refused')
      expect(strict.tokens.length - before).toBe(1)
    } finally {
      strict.close()
    }
  })

  it('is disconnected when the runner cannot be reached or the endpoint is not a WebSocket URL', async () => {
    const closed = new WsRpcServer({ host: '127.0.0.1', port: 0, requireAuth: true, validateToken: async () => true })
    await closed.listen()
    const port = closed.port
    closed.close()
    const h = harness({ running: () => ({ endpoint: { rpcUrl: `ws://127.0.0.1:${port}`, healthUrl: '' }, runnerInstanceId: RID, readyAt: null }), connectTimeoutMs: 2000 })
    expect((await failure(h.calls.callRunner(target, 'test:echo', [], asUser))).reason).toBe('disconnected')
    const h2 = harness({ running: () => ({ endpoint: { rpcUrl: 'http://127.0.0.1:1', healthUrl: '' }, runnerInstanceId: RID, readyAt: null }) })
    expect((await failure(h2.calls.callRunner(target, 'test:echo', [], asUser))).detail).toBe('endpoint_invalid')
  })

  it('opens the connection again while a runner that just became ready is not listening yet', async () => {
    const port = await freePort()
    const h = harness({ running: () => ({ endpoint: { rpcUrl: `ws://127.0.0.1:${port}`, healthUrl: '' }, runnerInstanceId: RID, readyAt: new Date() }) })
    const t0 = performance.now()
    const call = h.calls.callRunner(target, 'test:echo', ['late'], asUser)
    await Bun.sleep(400)
    const late = await startTestRunner({ port })
    try {
      expect(await call).toEqual(['late'])
      expect(performance.now() - t0).toBeGreaterThan(350)
      // Only the connection that reached it carried a token to the runner, and the call was sent once.
      expect(late.tokens).toHaveLength(1)
      expect(h.lines()).toMatchObject([{ outcome: 'ok', channel: 'test:echo' }])
    } finally {
      late.close()
    }
  })

  it('a runner ready for longer than the warm-up, or not ready, is disconnected at once', async () => {
    const port = await freePort()
    for (const readyAt of [new Date(Date.now() - 31_000), null]) {
      const h = harness({ running: () => ({ endpoint: { rpcUrl: `ws://127.0.0.1:${port}`, healthUrl: '' }, runnerInstanceId: RID, readyAt }) })
      const t0 = performance.now()
      expect(await failure(h.calls.callRunner(target, 'test:echo', [], asUser))).toMatchObject({ reason: 'disconnected', detail: 'network' })
      expect(performance.now() - t0).toBeLessThan(1000)
    }
  })

  describe('a runner that still clones its repositories', () => {
    /** Still starting and past the warm-up, on a port nothing listens on. */
    const cloning = async (over: () => Partial<RunningRunner> | null = () => ({})) => {
      const port = await freePort()
      const h = harness({
        running: () => {
          const now = over()
          return now && { endpoint: { rpcUrl: `ws://127.0.0.1:${port}`, healthUrl: '' }, runnerInstanceId: RID, readyAt: new Date(Date.now() - 31_000), starting: true, ...now }
        },
      })
      return { h, port }
    }

    it('is waited for as long as the caller says, and the time of the call counts from there', async () => {
      const { h, port } = await cloning()
      const call = h.calls.callRunner(target, 'test:echo', ['there'], { ...asUser, startingMs: 10_000, timeoutMs: 600 })
      await Bun.sleep(1200)
      const late = await startTestRunner({ port })
      try {
        expect(await call).toEqual(['there'])
        expect(late.tokens).toHaveLength(1)
        expect(h.lines()).toMatchObject([{ outcome: 'ok', channel: 'test:echo' }])
        // woken once; the looks after that wake nothing
        expect(h.ensured).toHaveLength(1)
        expect(h.looked).toBeGreaterThan(0)
      } finally {
        late.close()
      }
    })

    it('is disconnected at once for a caller that does not wait, and when the wait is over', async () => {
      const { h } = await cloning()
      expect(await failure(h.calls.callRunner(target, 'test:echo', [], asUser))).toMatchObject({ reason: 'disconnected', detail: 'starting' })
      const t0 = performance.now()
      expect(await failure(h.calls.callRunner(target, 'test:echo', [], { ...asUser, startingMs: 600 }))).toMatchObject({ reason: 'disconnected', detail: 'starting' })
      expect(performance.now() - t0).toBeGreaterThan(550)
      // and in its first seconds, when the time of the call is over before anything listens
      const early = await cloning(() => ({ readyAt: new Date() }))
      expect(await failure(early.h.calls.callRunner(target, 'test:echo', [], { ...asUser, timeoutMs: 300 }))).toMatchObject({ reason: 'timeout', detail: 'starting' })
    })

    it('is given up when the caller stops waiting, when the workspace stops, and when it has started and still does not listen', async () => {
      const stop = new AbortController()
      const { h } = await cloning()
      setTimeout(() => stop.abort(), 100)
      const t0 = performance.now()
      expect(await failure(h.calls.callRunner(target, 'test:echo', [], { ...asUser, startingMs: 10_000, signal: stop.signal }))).toMatchObject({ reason: 'disconnected', detail: 'stopped' })
      expect(performance.now() - t0).toBeLessThan(1000)

      let looks = 0
      const gone = await cloning(() => (looks++ === 0 ? {} : null))
      expect(await failure(gone.h.calls.callRunner(target, 'test:echo', [], { ...asUser, startingMs: 10_000 }))).toMatchObject({ reason: 'workspace_unavailable', detail: 'not_running' })

      looks = 0
      const broken = await cloning(() => ({ starting: looks++ === 0 }))
      expect(await failure(broken.h.calls.callRunner(target, 'test:echo', [], { ...asUser, startingMs: 10_000 }))).toMatchObject({ reason: 'disconnected', detail: 'network' })
    })
  })

  it('stops opening at the call timeout during the warm-up, and never sends the call late', async () => {
    const port = await freePort()
    const h = harness({ running: () => ({ endpoint: { rpcUrl: `ws://127.0.0.1:${port}`, healthUrl: '' }, runnerInstanceId: RID, readyAt: new Date() }) })
    const t0 = performance.now()
    expect((await failure(h.calls.callRunner(target, 'test:echo', [], { ...asUser, timeoutMs: 500 }))).reason).toBe('timeout')
    expect(performance.now() - t0).toBeLessThan(900)
    expect(h.lines()).toMatchObject([{ outcome: 'timeout' }])
    const late = await startTestRunner({ port })
    try {
      await Bun.sleep(1500)
      expect(late.tokens).toHaveLength(0)
    } finally {
      late.close()
    }
  })

  it('a subscription opened during the warm-up waits for the listener too', async () => {
    const port = await freePort()
    const h = harness({ running: () => ({ endpoint: { rpcUrl: `ws://127.0.0.1:${port}`, healthUrl: '' }, runnerInstanceId: RID, readyAt: new Date() }) })
    const abort = new AbortController()
    const iter = h.calls.subscribeRunner(target, 'test:tick', { ...asUser, signal: abort.signal })[Symbol.asyncIterator]()
    const first = iter.next()
    await Bun.sleep(300)
    const late = await startTestRunner({ port })
    try {
      await until(() => late.connected() === 1)
      // The subscription is open once the handshake is answered; a push then reaches it.
      await Bun.sleep(50)
      late.push('test:tick', { n: 1 })
      expect(await first).toEqual({ value: { n: 1 }, done: false })
    } finally {
      abort.abort()
      late.close()
    }
  })

  it('is disconnected when the connection is lost during a call, and never retries', async () => {
    const other = await startTestRunner()
    other.handle('test:echo', never)
    const h = harness({ running: () => ({ endpoint: other.endpoint(), runnerInstanceId: RID, readyAt: null }) })
    const call = failure(h.calls.callRunner(target, 'test:echo', [], asUser))
    await until(() => other.connected() === 1)
    other.close()
    expect((await call).reason).toBe('disconnected')
    expect(other.tokens.length).toBe(1)
    expect(h.calls.openConnections()).toBe(0)
  })

  it('reuses a connection for the same runner, service and person, and opens another for someone else', async () => {
    const h = harness()
    const before = runner.tokens.length
    await h.calls.callRunner(target, 'test:echo', [1], asUser)
    await Promise.all([h.calls.callRunner(target, 'test:echo', [2], asUser), h.calls.callRunner(target, 'test:echo', [3], asUser)])
    expect(runner.tokens.length).toBe(before + 1)
    await h.calls.callRunner(target, 'test:echo', [4], { service: 'test', actingFor: { automation: 'other' } })
    expect(runner.tokens.length).toBe(before + 2)
    expect(h.calls.openConnections()).toBe(2)
    h.calls.close()
    expect(h.calls.openConnections()).toBe(0)
  })

  it('a subscription and a call made at once share one connection, so a push answering the call reaches the subscription (SAG-01)', async () => {
    // signing takes a moment, as with the platform's key: both ask before the first connection exists
    const slowSign: RunnerCallsOptions['sign'] = async (payload, o) => {
      await Bun.sleep(30)
      return new SignJWT(payload).setProtectedHeader({ alg: 'EdDSA', typ: o.typ, kid: 'test-kid' }).sign(keys.privateKey)
    }
    const h = harness({ sign: slowSign })
    const before = runner.tokens.length
    const abort = new AbortController()
    const it = h.calls.subscribeRunner(target, 'test:tick', { ...asUser, signal: abort.signal })[Symbol.asyncIterator]()
    const first = it.next()
    const [a, b] = await Promise.all([h.calls.callRunner(target, 'test:echo', ['a'], asUser), h.calls.callRunner(target, 'test:echo', ['b'], asUser)])
    expect([a, b]).toEqual([['a'], ['b']])
    expect(runner.tokens.length).toBe(before + 1)
    expect(h.calls.openConnections()).toBe(1)
    await until(() => h.lines().some((l) => l.outcome === 'subscribed'))
    runner.push('test:tick', { n: 1 })
    expect(await first).toEqual({ done: false, value: { n: 1 } })
    abort.abort()
  })

  it('closes a connection after it has been idle (60 s by default)', async () => {
    expect(IDLE_CONNECTION_MS).toBe(60_000)
    const h = harness({ idleConnectionMs: 80 })
    const connectedBefore = runner.connected()
    await h.calls.callRunner(target, 'test:echo', [], asUser)
    expect(h.calls.openConnections()).toBe(1)
    await until(() => h.calls.openConnections() === 0)
    await until(() => runner.connected() <= connectedBefore)
    // The next call opens a new connection with a new token.
    const before = runner.tokens.length
    await h.calls.callRunner(target, 'test:echo', [], asUser)
    expect(runner.tokens.length).toBe(before + 1)
    expect(new Set(runner.tokens.slice(-2).map((t) => claimsOf(t).jti)).size).toBe(2)
  })

  it('checks a wss:// runner against RUNNER_TLS_CA_FILE and fails closed without it', async () => {
    const openssl = Bun.which('openssl')
    if (!openssl) return
    const dir = mkdtempSync(join(tmpdir(), 'plt15-tls-'))
    try {
      const run = (args: string[]) => {
        const r = Bun.spawnSync([openssl, ...args], { cwd: dir, stdout: 'ignore', stderr: 'pipe' })
        if (r.exitCode !== 0) throw new Error(r.stderr.toString())
      }
      // The test's own configuration, so every openssl makes the same certificates: with the system's and `-addext`,
      // the Intel macOS runner's OpenSSL 1.1.1 wrote basicConstraints twice, which Bun refuses (DSK-12, #560)
      writeFileSync(
        join(dir, 'test.cnf'),
        '[req]\ndistinguished_name = dn\n[dn]\n[authority]\nbasicConstraints = critical,CA:TRUE\nkeyUsage = critical,keyCertSign,cRLSign\nsubjectKeyIdentifier = hash\n' +
          '[server]\nsubjectAltName = IP:127.0.0.1\nbasicConstraints = CA:FALSE\nextendedKeyUsage = serverAuth\nauthorityKeyIdentifier = keyid\n',
      )
      run(['ecparam', '-name', 'prime256v1', '-genkey', '-noout', '-out', 'ca.key'])
      run(['req', '-config', 'test.cnf', '-x509', '-new', '-sha256', '-key', 'ca.key', '-subj', '/CN=plt15 test authority', '-days', '2', '-extensions', 'authority', '-out', 'ca.pem'])
      run(['ecparam', '-name', 'prime256v1', '-genkey', '-noout', '-out', 'srv.key'])
      run(['req', '-config', 'test.cnf', '-new', '-sha256', '-key', 'srv.key', '-subj', '/CN=127.0.0.1', '-out', 'srv.csr'])
      run(['x509', '-req', '-sha256', '-in', 'srv.csr', '-CA', 'ca.pem', '-CAkey', 'ca.key', '-CAcreateserial', '-days', '2', '-extfile', 'test.cnf', '-extensions', 'server', '-out', 'srv.pem'])
      const tlsRunner = new WsRpcServer({ host: '127.0.0.1', port: 0, requireAuth: true, validateToken: async () => true, tls: { cert: readFileSync(join(dir, 'srv.pem'), 'utf8'), key: readFileSync(join(dir, 'srv.key'), 'utf8') } })
      tlsRunner.handle('test:echo', (_ctx, ...args: unknown[]) => args)
      await tlsRunner.listen()
      try {
        const running = () => ({ endpoint: { rpcUrl: `wss://127.0.0.1:${tlsRunner.port}`, healthUrl: '' }, runnerInstanceId: RID, readyAt: null })
        expect(await harness({ running, tlsCaFile: join(dir, 'ca.pem') }).calls.callRunner(target, 'test:echo', ['tls'], asUser)).toEqual(['tls'])
        expect((await failure(harness({ running, connectTimeoutMs: 3000 }).calls.callRunner(target, 'test:echo', [], asUser))).reason).toBe('disconnected')
        const unreadable = await failure(harness({ running, tlsCaFile: join(dir, 'missing.pem') }).calls.callRunner(target, 'test:echo', [], asUser))
        expect([unreadable.reason, unreadable.detail]).toEqual(['disconnected', 'tls_ca_unreadable'])
      } finally {
        tlsRunner.close()
      }
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('trusts a rotated RUNNER_TLS_CA_FILE from the next connection on, without a restart (OPS-11)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ops11-ca-rotation-'))
    const servers: WsRpcServer[] = []
    try {
      const cas = makeTestAuthorities(dir, ['old', 'new'])
      if (!cas) return
      const serve = async (a: TestAuthority) => {
        const s = new WsRpcServer({ host: '127.0.0.1', port: 0, requireAuth: true, validateToken: async () => true, tls: { cert: a.serverCertPem, key: a.serverKeyPem } })
        s.handle('test:echo', (_ctx, ...args: unknown[]) => args)
        await s.listen()
        servers.push(s)
        return s
      }
      // Runners whose certificates the old CA signed (each reached once: a new connection reads the file again) and
      // one whose certificate the new CA signed.
      const [oldBefore, oldDuring, oldAfter, renewed] = [await serve(cas.old!), await serve(cas.old!), await serve(cas.old!), await serve(cas.new!)]
      let to = oldBefore
      const running = () => ({ endpoint: { rpcUrl: `wss://127.0.0.1:${to.port}`, healthUrl: '' }, runnerInstanceId: RID, readyAt: null })
      const caFile = join(dir, 'runner-ca.pem')
      writeFileSync(caFile, cas.old!.caPem)
      // One platform-api process throughout.
      const h = harness({ running, tlsCaFile: caFile, connectTimeoutMs: 3000 })
      const call = (runner: WsRpcServer) => {
        to = runner
        return h.calls.callRunner(target, 'test:echo', ['tls'], asUser)
      }

      expect(await call(oldBefore)).toEqual(['tls'])
      expect((await failure(call(renewed))).reason).toBe('disconnected')

      // The rotation: the new certificate joins the old one in the file (RunnerCaIssuer now signs with the new key).
      writeFileSync(caFile, cas.new!.caPem + cas.old!.caPem)
      expect(await call(renewed)).toEqual(['tls'])
      expect(await call(oldDuring)).toEqual(['tls'])

      // The old certificate leaves the file: its runners are no longer trusted on a new connection.
      writeFileSync(caFile, cas.new!.caPem)
      expect((await failure(call(oldAfter))).reason).toBe('disconnected')
      expect(await call(renewed)).toEqual(['tls'])

      // A file that cannot be read fails closed, as at the first read.
      rmSync(caFile)
      const gone = await failure(call(oldAfter))
      expect([gone.reason, gone.detail]).toEqual(['disconnected', 'tls_ca_unreadable'])
    } finally {
      for (const s of servers) s.close()
      rmSync(dir, { recursive: true, force: true })
    }
  }, 20_000)
})

describe('subscribeRunner', () => {
  it('yields the pushes of a channel of the service entry until the signal aborts', async () => {
    const h = harness()
    const abort = new AbortController()
    const seen: unknown[] = []
    const done = (async () => {
      for await (const value of h.calls.subscribeRunner(target, 'test:tick', { ...asUser, signal: abort.signal })) {
        seen.push(value)
        if (seen.length === 3) abort.abort()
      }
    })()
    await until(() => h.lines().some((l) => l.outcome === 'subscribed'))
    runner.push('test:tick', { n: 1 })
    runner.push('test:tick', 'two', 2)
    runner.push('test:other', 'not this one')
    runner.push('test:tick', { n: 3 })
    await done
    expect(seen).toEqual([{ n: 1 }, ['two', 2], { n: 3 }])
    expect(h.ensured.map((e) => e.reason)).toEqual(['platform_call'])
    expect(h.lines().map((l) => l.outcome)).toEqual(['subscribed', 'closed'])
    expect(h.metrics.runnerPlatformCalls.get({ service: 'test', channel: 'test:tick', outcome: 'subscribed' })).toBe(1)
  })

  it('refuses a push outside the entry at once, before any connection', () => {
    const h = harness()
    expect(() => h.calls.subscribeRunner(target, 'test:echo', asUser)).toThrow(RunnerCallError)
    try {
      h.calls.subscribeRunner(target, 'sessions:changed', asUser)
    } catch (err) {
      expect((err as RunnerCallError).detail).toBe('push_not_allowed')
    }
    expect(h.ensured).toEqual([])
  })

  it('ends with disconnected when the runner goes away, and return() ends it quietly', async () => {
    const other = await startTestRunner()
    const h = harness({ running: () => ({ endpoint: other.endpoint(), runnerInstanceId: RID, readyAt: null }) })
    const it1 = h.calls.subscribeRunner(target, 'test:tick', asUser)[Symbol.asyncIterator]()
    const first = it1.next()
    await until(() => other.connected() === 1)
    other.push('test:tick', 'a')
    expect(await first).toEqual({ value: 'a', done: false })
    const second = it1.next()
    other.close()
    const e = await failure(second)
    expect(e.reason).toBe('disconnected')

    const h2 = harness()
    const it2 = h2.calls.subscribeRunner(target, 'test:tick', asUser)[Symbol.asyncIterator]()
    const pending = it2.next()
    await until(() => h2.calls.openConnections() === 1 && h2.lines().some((l) => l.outcome === 'subscribed'))
    await it2.return!()
    expect(await pending).toEqual({ value: undefined, done: true })
  })

  it('a connection that is lost while the reader is busy with the push before it ends no process: they hear it at their next look (#2287)', async () => {
    const other = await startTestRunner()
    const h = harness({ running: () => ({ endpoint: other.endpoint(), runnerInstanceId: RID, readyAt: null }) })
    const unheard: unknown[] = []
    const hears = (reason: unknown) => void unheard.push(reason)
    process.on('unhandledRejection', hears)
    try {
      const it = h.calls.subscribeRunner(target, 'test:tick', asUser)[Symbol.asyncIterator]()
      const first = it.next()
      await until(() => other.connected() === 1)
      other.push('test:tick', 'a')
      expect(await first).toEqual({ value: 'a', done: false })
      // as an agent's answer does it: the next push is asked for, then this one is written down
      const next = it.next()
      other.close()
      await until(() => h.calls.openConnections() === 0)
      await Bun.sleep(20)
      expect(unheard).toEqual([])
      expect((await failure(next)).reason).toBe('disconnected')
      expect((await failure(it.next())).reason).toBe('disconnected')
    } finally {
      process.off('unhandledRejection', hears)
    }
  })

  it('listens before the call that follows it is sent, also when looking up the runner takes longer for the subscription', async () => {
    let asked = 0
    const h = harness({
      ensure: async () => {
        if (++asked === 1) await Bun.sleep(150)
        return { endpoint: runner.endpoint(), runnerInstanceId: RID, readyAt: null }
      },
    })
    // a runner that has the answer already pushes it in the moment it answers the call
    runner.handle('test:echo', (...args) => {
      setTimeout(() => runner.push('test:tick', { answer: args[0] }), 0)
      return args
    })
    const abort = new AbortController()
    try {
      const first = h.calls.subscribeRunner(target, 'test:tick', { ...asUser, signal: abort.signal })[Symbol.asyncIterator]().next()
      expect(await h.calls.callRunner(target, 'test:echo', ['job 1'], asUser)).toEqual(['job 1'])
      expect(await Promise.race([first, Bun.sleep(1_000).then(() => 'the answer was lost')])).toEqual({ value: { answer: 'job 1' }, done: false })
      expect(h.lines().map((l) => l.outcome)).toEqual(['subscribed', 'ok'])
      expect(h.calls.openConnections()).toBe(1)
      // the next call waits for nothing
      expect(await h.calls.callRunner(target, 'test:echo', ['job 2'], asUser)).toEqual(['job 2'])
    } finally {
      abort.abort()
      runner.handle('test:echo', (...args) => args)
    }
  })

  it('that cannot be opened does not hold the call, and one that hangs holds it no longer than its own time', async () => {
    let asked = 0
    const instance = () => ({ endpoint: runner.endpoint(), runnerInstanceId: RID, readyAt: null })
    const h = harness({
      ensure: async () => {
        if (++asked !== 1) return instance()
        await Bun.sleep(50)
        throw new WorkspaceUnavailableError('timeout')
      },
    })
    const lost = failure(h.calls.subscribeRunner(target, 'test:tick', asUser)[Symbol.asyncIterator]().next())
    expect(await h.calls.callRunner(target, 'test:echo', ['sent'], asUser)).toEqual(['sent'])
    expect((await lost).reason).toBe('workspace_unavailable')

    let heard = 0
    let free = () => {}
    asked = 0
    const h2 = harness({ ensure: () => (++asked === 1 ? new Promise((resolve) => (free = () => resolve(instance()))) : Promise.resolve(instance())) })
    runner.handle('test:echo', (...args) => (heard++, args))
    try {
      const abort = new AbortController()
      const pending = h2.calls.subscribeRunner(target, 'test:tick', { ...asUser, signal: abort.signal })[Symbol.asyncIterator]().next()
      const started = Date.now()
      expect((await failure(h2.calls.callRunner(target, 'test:echo', ['late'], { ...asUser, timeoutMs: 120 }))).reason).toBe('timeout')
      expect(Date.now() - started).toBeLessThan(1_000)
      // another person's call, and another workspace's, do not wait for it
      expect(await h2.calls.callRunner(target, 'test:echo', ['other person'], { ...asUser, actingFor: { userId: crypto.randomUUID() } })).toEqual(['other person'])
      free()
      await until(() => h2.lines().some((l) => l.outcome === 'subscribed'))
      expect(await h2.calls.callRunner(target, 'test:echo', ['again'], asUser)).toEqual(['again'])
      // the call whose time was up was never sent
      expect(heard).toBe(2)
      abort.abort()
      expect(await pending).toEqual({ value: undefined, done: true })
    } finally {
      runner.handle('test:echo', (...args) => args)
    }
  })

  it('keeps a subscribed connection open past the idle time', async () => {
    const h = harness({ idleConnectionMs: 50 })
    const abort = new AbortController()
    const iter = h.calls.subscribeRunner(target, 'test:tick', { ...asUser, signal: abort.signal })[Symbol.asyncIterator]()
    const next = iter.next()
    await until(() => h.lines().some((l) => l.outcome === 'subscribed'))
    await Bun.sleep(150)
    expect(h.calls.openConnections()).toBe(1)
    runner.push('test:tick', 'still here')
    expect(await next).toEqual({ value: 'still here', done: false })
    abort.abort()
    await until(() => h.calls.openConnections() === 0)
  })
})

describe('runnerCallErrorOf', () => {
  it('maps transport errors to a reason', () => {
    const coded = (code: string) => Object.assign(new Error(code), { code })
    expect(runnerCallErrorOf(Object.assign(new Error('x'), { kind: 'auth' }), 'c').reason).toBe('refused')
    expect(runnerCallErrorOf(Object.assign(new Error('x'), { kind: 'protocol' }), 'c').detail).toBe('protocol')
    expect(runnerCallErrorOf(Object.assign(new Error('x'), { kind: 'network' }), 'c').reason).toBe('disconnected')
    expect(runnerCallErrorOf(coded('NOT_OFFERED_IN_CLOUD'), 'c').reason).toBe('refused')
    expect(runnerCallErrorOf(coded('FORBIDDEN_ROLE'), 'c').reason).toBe('refused')
    expect(runnerCallErrorOf(coded('REQUEST_TIMEOUT'), 'c').reason).toBe('timeout')
    expect(runnerCallErrorOf(coded('DISK_FULL'), 'c')).toMatchObject({ reason: 'runner_error', detail: 'DISK_FULL' })
    expect(runnerCallErrorOf(new Error('Request timeout: c'), 'c').reason).toBe('timeout')
    expect(runnerCallErrorOf(new Error('Connection lost'), 'c').reason).toBe('disconnected')
    expect(runnerCallErrorOf('a string', 'c').reason).toBe('disconnected')
    const same = new RunnerCallError('timeout', 'x')
    expect(runnerCallErrorOf(same, 'c')).toBe(same)
    expect(same.code).toBe('runner_call_failed')
  })
})
