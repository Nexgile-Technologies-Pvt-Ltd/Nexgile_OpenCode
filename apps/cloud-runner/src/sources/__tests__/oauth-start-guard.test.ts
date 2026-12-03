/**
 * WEB-16 step 3: the runner's `oauth:start` wrapper over core's real starter and flow store, without a runner.
 * Only the hosted callback is accepted, a new flow is recorded with platform-api (the state's hash, never the state)
 * before the answer, a failed record ends the flow, and a joined answer records nothing. The running-runner case is
 * in `source-oauth.integration.test.ts`.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { createHash, randomUUID } from 'node:crypto'
import { createOAuthFlowStarter } from '@nexgile/server-core/handlers/rpc/oauth'
import type { HandlerFn, Principal, RequestContext } from '@nexgile/server-core/transport'
import { OAuthFlowStore, type PreparedOAuthFlow } from '@nexgile/shared/auth'
import type { LoadedSource } from '@nexgile/shared/sources'
import { SOURCE_SIGN_IN_MAX_LIFETIME_SECONDS, SourceSignInRecordRequest } from '@nexgile/platform-client/internal'
import { onLogEvent, setLogWriters } from '../../log.ts'
import { COULD_NOT_START, MAX_REMEMBERED_SIGN_INS, oauthStartOverride, SignInStarters, stateHash, UNSUPPORTED_CALLBACK } from '../oauth-start-guard.ts'

const HOSTED = 'https://app.nexgile.example/api/v1/oauth/source-callback'
const WS = 'engine-ws'

const person = (sub: string = randomUUID()): Principal => ({ sub, orgId: 'o', workspaceId: 'w', role: 'editor', name: 'P', kind: 'person', tokenId: 't' })
const ctx = (principal: Principal, clientId = 'tab-1'): RequestContext => ({ clientId, workspaceId: WS, webContentsId: null, principal })
const source = (slug = 'docs'): LoadedSource => ({
  config: { id: slug, slug, name: 'Docs', enabled: true, provider: 'docs', type: 'mcp', mcp: { transport: 'http', url: 'https://mcp.example.com/mcp' } } as LoadedSource['config'],
  guide: null,
  folderPath: `/tmp/ws/sources/${slug}`,
  workspaceRootPath: '/tmp/ws',
  workspaceId: WS,
})

let events: Array<{ event: string; fields: Record<string, unknown> }> = []
let stop: () => void
let restoreLog: () => void
beforeAll(() => {
  stop = onLogEvent((event, fields) => events.push({ event, fields }))
  restoreLog = setLogWriters({ info: () => {}, warn: () => {}, error: () => {} })
})
afterAll(() => {
  stop()
  restoreLog()
})

describe('oauth:start on a runner (WEB-16)', () => {
  let store: OAuthFlowStore
  let prepared: Array<{ callbackUrl?: string; callbackPort?: number }>
  let recorded: SourceSignInRecordRequest[]
  let recordFails: Error | null
  let starters: SignInStarters
  let handler: HandlerFn

  beforeEach(() => {
    events = []
    store = new OAuthFlowStore()
    prepared = []
    recorded = []
    recordFails = null
    starters = new SignInStarters()
    const start = createOAuthFlowStarter({
      flowStore: store,
      prepare: async (_source, options): Promise<PreparedOAuthFlow> => {
        prepared.push(options)
        const state = `state-${randomUUID()}`
        return { authUrl: `https://mcp.example.com/authorize?state=${state}&redirect_uri=${encodeURIComponent(options.callbackUrl ?? '')}`, state, codeVerifier: 'v', tokenEndpoint: 'https://mcp.example.com/token', clientId: 'fake-client', redirectUri: options.callbackUrl ?? '', provider: 'mcp' }
      },
      logger: { info: () => {} },
    })
    // Core's handler, as registerOAuthHandlers builds it (the source loaded by slug)
    const core: HandlerFn = (c, args: { sourceSlug: string }) => start({ ...(args as object), workspaceId: c.workspaceId!, clientId: c.clientId, source: source(args.sourceSlug), sourceSlug: args.sourceSlug })
    handler = oauthStartOverride({
      callbackUrl: () => HOSTED,
      record: async (body) => {
        if (recordFails) throw recordFails
        recorded.push(body)
      },
      flowStore: store,
      starters,
    })(core)
  })
  afterEach(() => store.dispose())

  it('starts with the hosted callback and records the state\'s hash, the flow, the source, the person and the expiry first', async () => {
    const sub = randomUUID()
    const before = Date.now()
    const answer = await handler(ctx(person(sub)), { sourceSlug: 'docs', callbackUrl: HOSTED, joinLive: true }) as { authUrl: string; state: string; flowId: string; expiresInMs: number }
    expect(prepared).toEqual([{ callbackUrl: HOSTED, callbackPort: undefined }])
    expect(recorded).toHaveLength(1)
    const body = recorded[0]!
    expect(SourceSignInRecordRequest.parse(body)).toEqual(body)
    expect(body).toMatchObject({ flowId: answer.flowId, sourceSlug: 'docs', userId: sub })
    expect(body.stateHash).toBe(createHash('sha256').update(answer.state).digest('base64url'))
    expect(body.stateHash).toHaveLength(43)
    expect(JSON.stringify(body)).not.toContain(answer.state)
    const expiresAt = Date.parse(body.expiresAt)
    expect(expiresAt).toBeGreaterThanOrEqual(before + answer.expiresInMs - 1000)
    expect(expiresAt).toBeLessThanOrEqual(Date.now() + SOURCE_SIGN_IN_MAX_LIFETIME_SECONDS * 1000)
    expect(starters.starterOf(answer.flowId)).toBe(sub)
    expect(store.getByState(answer.state)).not.toBeNull()
    expect(events.filter(e => e.event === 'source.signin')).toEqual([{ event: 'source.signin', fields: { step: 'start', sourceSlug: 'docs', flowId: answer.flowId, result: 'recorded', sub } }])
    expect(JSON.stringify(events)).not.toContain(answer.state)
  })

  it('refuses any other callback, a loopback port, and no callback at all, before core prepares anything', async () => {
    const p = person()
    for (const args of [
      { sourceSlug: 'docs', callbackUrl: 'https://evil.example/api/v1/oauth/source-callback' },
      { sourceSlug: 'docs', callbackUrl: `${HOSTED}/` },
      { sourceSlug: 'docs', callbackUrl: `${HOSTED}?x=1` },
      { sourceSlug: 'docs', callbackUrl: HOSTED.replace('https:', 'http:') },
      { sourceSlug: 'docs', callbackUrl: HOSTED, callbackPort: 8914 },
      { sourceSlug: 'docs', callbackPort: 8914 },
      { sourceSlug: 'docs' },
    ]) {
      const error = await Promise.resolve(handler(ctx(p), args)).then(() => null, (e: { code?: string; message: string }) => e)
      expect({ args, code: error?.code, message: error?.message }).toEqual({ args, code: 'HANDLER_ERROR', message: UNSUPPORTED_CALLBACK })
    }
    expect(prepared).toEqual([])
    expect(recorded).toEqual([])
    expect(events.filter(e => e.event === 'source.signin').map(e => e.fields.result)).toEqual(Array(7).fill('refused'))
  })

  it('refuses every start when the runner has no hosted callback or no platform to record with', async () => {
    const core: HandlerFn = () => { throw new Error('core must not run') }
    const noCallback = oauthStartOverride({ callbackUrl: () => null, record: async () => {}, flowStore: store, starters })(core)
    const noPlatform = oauthStartOverride({ callbackUrl: () => HOSTED, record: null, flowStore: store, starters })(core)
    await expect(Promise.resolve(noCallback(ctx(person()), { sourceSlug: 'docs', callbackUrl: HOSTED }))).rejects.toThrow(UNSUPPORTED_CALLBACK)
    await expect(Promise.resolve(noPlatform(ctx(person()), { sourceSlug: 'docs', callbackUrl: HOSTED }))).rejects.toThrow(UNSUPPORTED_CALLBACK)
  })

  it('ends the flow and answers "Could not start the sign-in. Try again." when platform-api refuses the record', async () => {
    recordFails = Object.assign(new Error('POST source-sign-ins answered 429'), { status: 429 })
    const sub = randomUUID()
    const error = await Promise.resolve(handler(ctx(person(sub)), { sourceSlug: 'docs', callbackUrl: HOSTED, joinLive: true })).then(() => null, (e: { code?: string; message: string }) => e)
    expect(error).toMatchObject({ code: 'HANDLER_ERROR', message: COULD_NOT_START })
    expect(store.getLiveForSource(WS, 'docs')).toBeNull()
    expect(starters.size).toBe(0)
    expect(events.find(e => e.event === 'source.signin')?.fields).toMatchObject({ step: 'start', result: 'record_failed', status: 429, sub })
    // A second tab that arrives now starts its own flow (none is left to join)
    recordFails = null
    const again = await handler(ctx(person()), { sourceSlug: 'docs', callbackUrl: HOSTED, joinLive: true }) as { joined?: boolean }
    expect(again.joined).toBeUndefined()
    expect(recorded).toHaveLength(1)
  })

  it('a person whose sub is not a user id cannot start one (the record would not parse): nothing is left behind', async () => {
    const error = await Promise.resolve(handler(ctx(person('dev')), { sourceSlug: 'docs', callbackUrl: HOSTED })).then(() => null, (e: { message: string }) => e)
    expect(error?.message).toBe(COULD_NOT_START)
    expect(recorded).toEqual([])
    expect(store.getLiveForSource(WS, 'docs')).toBeNull()
  })

  it('a joined answer records nothing new and keeps the starter of the live flow', async () => {
    const first = randomUUID()
    const started = await handler(ctx(person(first), 'tab-1'), { sourceSlug: 'docs', callbackUrl: HOSTED, joinLive: true }) as { flowId: string }
    const joined = await handler(ctx(person(), 'tab-2'), { sourceSlug: 'docs', callbackUrl: HOSTED, joinLive: true }) as { joined: boolean; flowId: string }
    expect(joined).toMatchObject({ joined: true, flowId: started.flowId })
    expect(recorded).toHaveLength(1)
    expect(starters.starterOf(started.flowId)).toBe(first)
    expect(events.filter(e => e.event === 'source.signin').map(e => e.fields.result)).toEqual(['recorded', 'joined'])
  })

  it('a restart records the new flow for the person who restarted it', async () => {
    const first = randomUUID()
    const second = randomUUID()
    const a = await handler(ctx(person(first), 'tab-1'), { sourceSlug: 'docs', callbackUrl: HOSTED, joinLive: true }) as { flowId: string; state: string }
    const b = await handler(ctx(person(second), 'tab-2'), { sourceSlug: 'docs', callbackUrl: HOSTED, joinLive: true, restart: true }) as { flowId: string; state: string }
    expect(b.flowId).not.toBe(a.flowId)
    expect(recorded.map(r => [r.flowId, r.userId])).toEqual([[a.flowId, first], [b.flowId, second]])
    expect(store.getByState(a.state)).toBeNull()
    expect(starters.starterOf(b.flowId)).toBe(second)
  })
})

describe('SignInStarters', () => {
  it('forgets a sign-in at its expiry, on forget, and the oldest past the limit', () => {
    let now = 1_000
    const starters = new SignInStarters(() => now, 3)
    starters.remember('a', 'u1', 2_000)
    starters.remember('b', 'u2', 5_000)
    expect(starters.starterOf('a')).toBe('u1')
    now = 2_000
    expect(starters.starterOf('a')).toBeUndefined()
    starters.remember('c', 'u3', 9_000)
    starters.remember('d', 'u4', 9_000)
    starters.remember('e', 'u5', 9_000)
    expect(starters.size).toBe(3)
    expect(starters.starterOf('b')).toBeUndefined()
    starters.forget('e')
    expect(starters.starterOf('e')).toBeUndefined()
    expect(starters.starterOf('d')).toBe('u4')
    expect(MAX_REMEMBERED_SIGN_INS).toBe(1000)
  })

  it('hashes a state as base64url SHA-256 without padding', () => {
    expect(stateHash('abc')).toBe('ungWv48Bz-pBQUDeXa4iI7ADYaOWF3qctBD_YfIAFa0')
  })
})
