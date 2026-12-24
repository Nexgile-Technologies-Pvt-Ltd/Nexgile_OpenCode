/**
 * WEB-16 step 3: `oauth:completeHosted` over core's real flow store and `completeOAuthFlow`, with a fake token exchange.
 * Only the source-oauth service acting for the person who started the flow completes it; every refusal is a typed
 * answer (`expired`, `state_mismatch`, `wrong_account`, `denied`, `token_exchange_failed` with the provider's standard
 * error code, never its body). The running-runner case is in `source-oauth.integration.test.ts`.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { completeOAuthFlow } from '@nexgile/server-core/handlers/rpc/oauth'
import type { HandlerFn, Principal, RequestContext } from '@nexgile/server-core/transport'
import { createPendingFlow, OAuthFlowStore } from '@nexgile/shared/auth'
import type { LoadedSource } from '@nexgile/shared/sources'
import { CompleteHostedResult } from '@nexgile/platform-client/internal'
import { onLogEvent, setLogWriters } from '../../log.ts'
import { completeHostedHandler, deniedMessage, SOURCE_OAUTH_SERVICE_SUB } from '../complete-hosted.ts'
import { SignInStarters } from '../oauth-start-guard.ts'

const WS = 'engine-ws'
const PROVIDER_BODY = 'provider-body-with-a-secret-xyz'

const platform = (actSub: string | null, sub = SOURCE_OAUTH_SERVICE_SUB): Principal => ({
  sub, orgId: 'o', workspaceId: 'w', role: 'platform', name: 'source-oauth', kind: 'platform', tokenId: 't', ...(actSub ? { actingFor: { sub: actSub } } : {}),
})
const ctx = (principal: Principal): RequestContext => ({ clientId: 'platform-1', workspaceId: null, webContentsId: null, principal })
const source = (slug: string): LoadedSource => ({
  config: { id: slug, slug, name: slug, enabled: true, provider: slug, type: 'mcp', mcp: { transport: 'http', url: 'https://mcp.example.com/mcp' } } as LoadedSource['config'],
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

describe('the words of a declined sign-in', () => {
  it('are those of the page the provider sends the person to; another refusal keeps the provider\'s code', () => {
    const en = JSON.parse(readFileSync(join(import.meta.dir, '../../../../../packages/shared/src/i18n/locales/en.json'), 'utf8')) as Record<string, string>
    expect(deniedMessage('access_denied')).toBe(en['web.sourceOAuth.done.denied'])
    expect(deniedMessage(undefined)).toBe(en['web.sourceOAuth.done.denied'])
    expect(deniedMessage('temporarily_unavailable')).toBe('The sign-in was refused (temporarily_unavailable).')
  })
})

describe('oauth:completeHosted (WEB-16)', () => {
  let store: OAuthFlowStore
  let starters: SignInStarters
  let exchanged: Array<{ code: string; redirectUri: string }>
  let exchange: (code: string) => Promise<{ success: boolean; error?: string; email?: string }>
  let pushed: string[]
  let answered: Array<{ workspaceId: string; slug: string }>
  let handler: HandlerFn
  let workspaceId: string | null

  /** A live flow for `slug`, started by `sub` (as oauth:start's wrapper remembers it). */
  function startFlow(slug: string, sub: string, opts: { workspace?: string; authRequest?: boolean } = {}) {
    const flow = createPendingFlow({
      flowId: randomUUID(),
      state: `state-${randomUUID()}`,
      codeVerifier: 'verifier',
      redirectUri: 'https://app.nexgile.example/api/v1/oauth/source-callback',
      source: source(slug),
      clientId: 'fake-client',
      tokenEndpoint: 'https://mcp.example.com/token',
      provider: 'mcp',
      ownerClientId: 'tab-1',
      workspaceId: opts.workspace ?? WS,
      sourceSlug: slug,
      ...(opts.authRequest ? { sessionId: 's-1', authRequestId: 'r-1' } : {}),
    })
    store.store(flow)
    starters.remember(flow.flowId, sub, flow.expiresAt)
    return flow
  }

  beforeEach(() => {
    events = []
    store = new OAuthFlowStore()
    starters = new SignInStarters()
    exchanged = []
    pushed = []
    answered = []
    workspaceId = WS
    exchange = async () => ({ success: true, email: 'person@example.com' })
    handler = completeHostedHandler({
      flowStore: store,
      starters,
      engineWorkspaceId: () => workspaceId,
      complete: ({ code, state, workspaceId: ws }) => completeOAuthFlow({
        code,
        state,
        flowStore: store,
        credManager: {
          exchangeAndStore: async (_source: unknown, _provider: unknown, params: { code: string; redirectUri: string }) => {
            exchanged.push({ code: params.code, redirectUri: params.redirectUri })
            return exchange(params.code)
          },
        },
        sessionManager: {
          completeAuthRequest: async () => {},
          completeAuthRequestsForSource: (w: string, slug: string) => {
            answered.push({ workspaceId: w, slug })
            return []
          },
        },
        pushSourcesChanged: id => pushed.push(id),
        logger: { info: () => {} },
        workspaceId: ws,
      }),
    })
  })
  afterEach(() => store.dispose())

  const call = async (principal: Principal, args: unknown) => CompleteHostedResult.parse(await handler(ctx(principal), args))

  it('completes the starter\'s flow: the code is exchanged, the source signed in for the workspace, sources:changed pushed', async () => {
    const sub = randomUUID()
    const flow = startFlow('docs', sub, { authRequest: true })
    expect(await call(platform(sub), { flowId: flow.flowId, state: flow.state, code: 'the-code' })).toEqual({ ok: true, sourceSlug: 'docs' })
    expect(exchanged).toEqual([{ code: 'the-code', redirectUri: flow.redirectUri }])
    expect(answered).toEqual([{ workspaceId: WS, slug: 'docs' }])
    expect(pushed).toEqual([WS])
    expect(store.getByState(flow.state)).toBeNull()
    expect(store.getStatus(flow.flowId, WS)).toEqual({ live: false, outcome: { success: true, error: undefined, email: 'person@example.com' } })
    expect(starters.starterOf(flow.flowId)).toBeUndefined()
    expect(events.filter(e => e.event === 'source.signin').map(e => e.fields)).toEqual([{ step: 'complete', sourceSlug: 'docs', flowId: flow.flowId, result: 'ok', actingFor: sub }])
    // The same callback again (a reload of the provider's redirect) finds no flow
    expect(await call(platform(sub), { flowId: flow.flowId, state: flow.state, code: 'the-code' })).toEqual({ ok: false, reason: 'expired' })
    expect(exchanged).toHaveLength(1)
  })

  it('answers expired for a state the runner does not know (expired, ended, or a restart since)', async () => {
    expect(await call(platform(randomUUID()), { flowId: randomUUID(), state: 'unknown', code: 'c' })).toEqual({ ok: false, reason: 'expired' })
    expect(exchanged).toEqual([])
  })

  it('answers state_mismatch for another flow\'s id or another workspace, and leaves the flow live', async () => {
    const sub = randomUUID()
    const flow = startFlow('docs', sub)
    expect(await call(platform(sub), { flowId: randomUUID(), state: flow.state, code: 'c' })).toEqual({ ok: false, reason: 'state_mismatch' })
    const other = startFlow('notes', sub, { workspace: 'other-ws' })
    expect(await call(platform(sub), { flowId: other.flowId, state: other.state, code: 'c' })).toEqual({ ok: false, reason: 'state_mismatch' })
    workspaceId = null
    expect(await call(platform(sub), { flowId: flow.flowId, state: flow.state, code: 'c' })).toEqual({ ok: false, reason: 'state_mismatch' })
    expect(exchanged).toEqual([])
    expect(store.getByState(flow.state)).not.toBeNull()
  })

  it('answers wrong_account when it acts for someone else, or the runner never saw who started it; the code is not used', async () => {
    const starter = randomUUID()
    const flow = startFlow('docs', starter)
    expect(await call(platform(randomUUID()), { flowId: flow.flowId, state: flow.state, code: 'c' })).toEqual({ ok: false, reason: 'wrong_account', sourceSlug: 'docs' })
    starters.forget(flow.flowId)
    expect(await call(platform(starter), { flowId: flow.flowId, state: flow.state, code: 'c' })).toEqual({ ok: false, reason: 'wrong_account', sourceSlug: 'docs' })
    expect(exchanged).toEqual([])
    expect(store.getByState(flow.state)).not.toBeNull()
    expect(events.filter(e => e.event === 'source.signin').map(e => e.fields.reason)).toEqual(['another_person', 'starter_unknown'])
  })

  it('an error from the provider ends the flow as denied, with its standard code only', async () => {
    const sub = randomUUID()
    const flow = startFlow('docs', sub)
    expect(await call(platform(sub), { flowId: flow.flowId, state: flow.state, error: 'access_denied' })).toEqual({ ok: false, reason: 'denied', sourceSlug: 'docs', providerError: 'access_denied' })
    expect(store.getStatus(flow.flowId, WS)).toEqual({ live: false, outcome: { success: false, error: deniedMessage('access_denied'), email: undefined } })
    const other = startFlow('notes', sub)
    expect(await call(platform(sub), { flowId: other.flowId, state: other.state, error: `custom_thing: ${PROVIDER_BODY}` })).toEqual({ ok: false, reason: 'denied', sourceSlug: 'notes' })
    expect(exchanged).toEqual([])
    expect(JSON.stringify(events)).not.toContain(PROVIDER_BODY)
  })

  it('a refused exchange is token_exchange_failed with the provider\'s OAuth code, never its body', async () => {
    const sub = randomUUID()
    exchange = async () => ({ success: false, error: `Token exchange failed: 400 {"error":"invalid_grant","error_description":"${PROVIDER_BODY}"}` })
    const flow = startFlow('docs', sub)
    const result = await call(platform(sub), { flowId: flow.flowId, state: flow.state, code: 'c' })
    expect(result).toEqual({ ok: false, reason: 'token_exchange_failed', sourceSlug: 'docs', providerError: 'invalid_grant' })
    expect(store.getByState(flow.state)).toBeNull()

    exchange = async () => { throw new Error(`fetch failed: ${PROVIDER_BODY}`) }
    const second = startFlow('notes', sub)
    expect(await call(platform(sub), { flowId: second.flowId, state: second.state, code: 'c' })).toEqual({ ok: false, reason: 'token_exchange_failed', sourceSlug: 'notes' })
    expect(JSON.stringify(events)).not.toContain(PROVIDER_BODY)
  })

  it('refuses any caller but the source-oauth service acting for a person, and arguments that are not one code or one error', async () => {
    const sub = randomUUID()
    const flow = startFlow('docs', sub)
    const person: Principal = { sub, orgId: 'o', workspaceId: 'w', role: 'owner', name: 'P', kind: 'person', tokenId: 't' }
    for (const principal of [person, platform(sub, 'platform:test'), platform(null)]) {
      await expect(Promise.resolve(handler(ctx(principal), { flowId: flow.flowId, state: flow.state, code: 'c' }))).rejects.toMatchObject({ code: 'NOT_OFFERED_IN_CLOUD' })
    }
    for (const args of [
      { flowId: flow.flowId, state: flow.state },
      { flowId: flow.flowId, state: flow.state, code: 'c', error: 'access_denied' },
      { flowId: flow.flowId, state: flow.state, code: 'c', extra: 1 },
      { flowId: '', state: flow.state, code: 'c' },
      null,
    ]) {
      await expect(Promise.resolve(handler(ctx(platform(sub)), args))).rejects.toMatchObject({ code: 'HANDLER_ERROR' })
    }
    expect(exchanged).toEqual([])
    expect(store.getByState(flow.state)).not.toBeNull()
  })
})
