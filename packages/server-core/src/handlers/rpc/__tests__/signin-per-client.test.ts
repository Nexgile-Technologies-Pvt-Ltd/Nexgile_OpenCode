/**
 * RUN-11 steps 5 to 7: each subscription sign-in belongs to the client that started it, so two people signing in
 * at once on one workspace server cannot complete, or cancel, each other's flow. The provider endpoints (Claude's
 * and ChatGPT's token URLs, GitHub's device flow and Copilot's token exchange) are stubbed in this process.
 *
 * - Claude: the pending state is kept per client (at most 50, 10 minutes); another client's exchange, an expired
 *   one and one after a restart answer "OAuth session expired. Please start again."
 * - ChatGPT: `chatgpt:completeOAuthFromUrl` completes from the pasted address with the right state, for the client
 *   that started it only.
 * - Copilot: two clients' device flows run at once and both complete; cancel and a disconnect end only the
 *   caller's.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, setSystemTime } from 'bun:test'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { CHATGPT_OAUTH_CONFIG, CLAUDE_OAUTH_CONFIG, clearOAuthState, MAX_PENDING_CLAUDE_OAUTH, parseChatGptCallbackUrl, pendingClaudeOAuthCount, prepareClaudeOAuth } from '@nexgile/shared/auth'
import { getCredentialManager } from '@nexgile/shared/credentials'
import { loadStoredConfig, saveConfig } from '@nexgile/shared/config/storage'
import { cleanupRpcClientResources } from '../index'
import { copilotOAuthFlowsInProgress, registerLlmConnectionsHandlers } from '../llm-connections'
import { registerOnboardingHandlers } from '../onboarding'

type Handler = (ctx: unknown, ...args: any[]) => Promise<any>
const handlers = new Map<string, Handler>()
const pushes: Array<{ channel: string; target: unknown; payload: unknown }> = []

/** What the stubbed provider endpoints received. */
const received: Array<{ url: string; body: string }> = []
const realFetch = globalThis.fetch
/** Device codes handed out, and those the person has "approved" on GitHub. */
const approved = new Set<string>()

function stubFetch(): void {
  let deviceCounter = 0
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const body = typeof init?.body === 'string' ? init.body : init?.body instanceof URLSearchParams ? init.body.toString() : ''
    received.push({ url, body })
    const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } })
    if (url === CLAUDE_OAUTH_CONFIG.TOKEN_URL) {
      const params = JSON.parse(body) as { code: string }
      if (params.code === 'bad-code') return json({ error: 'invalid_grant' }, 400)
      return json({ access_token: `claude-access-for-${params.code}`, refresh_token: 'claude-refresh', expires_in: 3600 })
    }
    if (url === CHATGPT_OAUTH_CONFIG.TOKEN_URL) {
      const code = new URLSearchParams(body).get('code')
      return json({ access_token: `chatgpt-access-for-${code}`, id_token: 'header.e30.sig', refresh_token: 'chatgpt-refresh', expires_in: 3600 })
    }
    if (url === 'https://github.com/login/device/code') {
      deviceCounter++
      return json({ device_code: `device-${deviceCounter}`, user_code: `CODE-${deviceCounter}`, verification_uri: 'https://github.com/login/device', interval: 1, expires_in: 60 })
    }
    if (url === 'https://github.com/login/oauth/access_token') {
      const device = new URLSearchParams(body).get('device_code')!
      return approved.has(device) ? json({ access_token: `github-token-${device}` }) : json({ error: 'authorization_pending' })
    }
    if (url === 'https://api.github.com/copilot_internal/v2/token') {
      const auth = (init?.headers as Record<string, string>).Authorization
      return json({ token: `copilot-token;for=${auth.replace('Bearer ', '')}`, expires_at: Math.floor(Date.now() / 1000) + 3600 })
    }
    if (url.includes('githubcopilot.com')) return json({ data: [] })
    throw new Error(`unexpected request to ${url}`)
  }) as typeof fetch
}

beforeAll(() => {
  if (!process.env.NEXGILE_CONFIG_DIR) throw new Error('Run from the repository root so the test preload sets NEXGILE_CONFIG_DIR')
  if (!loadStoredConfig()) saveConfig({ workspaces: [], activeWorkspaceId: null, activeSessionId: null } as never)
  const server = {
    handle: (channel: string, handler: Handler) => handlers.set(channel, handler),
    push: (channel: string, target: unknown, payload: unknown) => { pushes.push({ channel, target, payload }) },
    invokeClient: async () => undefined,
    hasClientCapability: () => false,
    findClientsWithCapability: () => [],
  }
  const deps = {
    sessionManager: { reinitializeAuth: async () => {} },
    platform: { logger: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} } },
    oauthFlowStore: {},
  }
  registerLlmConnectionsHandlers(server as never, deps as never)
  registerOnboardingHandlers(server as never, deps as never)
  stubFetch()
})

afterAll(() => {
  globalThis.fetch = realFetch
})

afterEach(() => {
  setSystemTime()
  received.length = 0
  pushes.length = 0
  for (let i = 0; i < 60; i++) clearOAuthState(`client-${i}`)
  for (const id of ['A', 'B', 'local']) clearOAuthState(id)
})

const as = (clientId: string) => ({ clientId, workspaceId: 'ws', webContentsId: null })
const call = (clientId: string, channel: string, ...args: unknown[]) => handlers.get(channel)!(as(clientId), ...args)
const EXPIRED = { success: false, error: 'OAuth session expired. Please start again.' }

describe('Claude sign-in: one pending code per client', () => {
  it('completes for the client that started it, and is refused for another client', async () => {
    const started = await call('A', RPC_CHANNELS.onboarding.START_CLAUDE_OAUTH)
    expect(started.success).toBe(true)
    const state = new URL(started.authUrl).searchParams.get('state')
    expect(await call('A', RPC_CHANNELS.onboarding.HAS_CLAUDE_OAUTH_STATE)).toBe(true)
    expect(await call('B', RPC_CHANNELS.onboarding.HAS_CLAUDE_OAUTH_STATE)).toBe(false)

    // Another client pasting a code finds no sign-in of its own: nothing is sent to Claude
    expect(await call('B', RPC_CHANNELS.onboarding.EXCHANGE_CLAUDE_CODE, 'code-from-B', 'claude-max')).toEqual(EXPIRED)
    expect(received).toEqual([])

    const done = await call('A', RPC_CHANNELS.onboarding.EXCHANGE_CLAUDE_CODE, 'code-from-A#ignored', 'claude-max')
    expect(done).toMatchObject({ success: true, token: 'claude-access-for-code-from-A' })
    expect(JSON.parse(received[0]!.body)).toMatchObject({ code: 'code-from-A', state })
    expect((await getCredentialManager().getLlmOAuth('claude-max'))?.accessToken).toBe('claude-access-for-code-from-A')
    // Used once
    expect(await call('A', RPC_CHANNELS.onboarding.HAS_CLAUDE_OAUTH_STATE)).toBe(false)
    expect(await call('A', RPC_CHANNELS.onboarding.EXCHANGE_CLAUDE_CODE, 'code-from-A', 'claude-max')).toEqual(EXPIRED)
  })

  it('keeps two clients\' sign-ins apart, each with its own verifier', async () => {
    const a = await call('A', RPC_CHANNELS.onboarding.START_CLAUDE_OAUTH)
    const b = await call('B', RPC_CHANNELS.onboarding.START_CLAUDE_OAUTH)
    expect(new URL(a.authUrl).searchParams.get('state')).not.toBe(new URL(b.authUrl).searchParams.get('state'))
    await call('B', RPC_CHANNELS.onboarding.EXCHANGE_CLAUDE_CODE, 'code-B', 'claude-max-2')
    await call('A', RPC_CHANNELS.onboarding.EXCHANGE_CLAUDE_CODE, 'code-A', 'claude-max-3')
    const [first, second] = received.map(r => JSON.parse(r.body) as { state: string; code_verifier: string })
    expect(first!.state).toBe(new URL(b.authUrl).searchParams.get('state')!)
    expect(second!.state).toBe(new URL(a.authUrl).searchParams.get('state')!)
    expect(first!.code_verifier).not.toBe(second!.code_verifier)
  })

  it('a failed exchange keeps the sign-in, and clear ends only the caller\'s', async () => {
    await call('A', RPC_CHANNELS.onboarding.START_CLAUDE_OAUTH)
    await call('B', RPC_CHANNELS.onboarding.START_CLAUDE_OAUTH)
    expect(await call('A', RPC_CHANNELS.onboarding.EXCHANGE_CLAUDE_CODE, 'bad-code', 'claude-max')).toMatchObject({ success: false, error: expect.stringContaining('invalid_grant') })
    expect(await call('A', RPC_CHANNELS.onboarding.HAS_CLAUDE_OAUTH_STATE)).toBe(true)
    await call('A', RPC_CHANNELS.onboarding.CLEAR_CLAUDE_OAUTH_STATE)
    expect(await call('A', RPC_CHANNELS.onboarding.HAS_CLAUDE_OAUTH_STATE)).toBe(false)
    expect(await call('B', RPC_CHANNELS.onboarding.HAS_CLAUDE_OAUTH_STATE)).toBe(true)
  })

  it('expires after 10 minutes', async () => {
    const start = new Date('2026-11-30T12:00:00Z')
    setSystemTime(start)
    await call('A', RPC_CHANNELS.onboarding.START_CLAUDE_OAUTH)
    setSystemTime(new Date(start.getTime() + 9 * 60_000))
    expect(await call('A', RPC_CHANNELS.onboarding.HAS_CLAUDE_OAUTH_STATE)).toBe(true)
    setSystemTime(new Date(start.getTime() + 10 * 60_000 + 1))
    expect(await call('A', RPC_CHANNELS.onboarding.EXCHANGE_CLAUDE_CODE, 'late', 'claude-max')).toEqual(EXPIRED)
    expect(received).toEqual([])
  })

  it('keeps at most 50 pending sign-ins, dropping the oldest', async () => {
    for (let i = 0; i <= MAX_PENDING_CLAUDE_OAUTH; i++) await call(`client-${i}`, RPC_CHANNELS.onboarding.START_CLAUDE_OAUTH)
    expect(pendingClaudeOAuthCount()).toBe(MAX_PENDING_CLAUDE_OAUTH)
    expect(await call('client-0', RPC_CHANNELS.onboarding.HAS_CLAUDE_OAUTH_STATE)).toBe(false)
    expect(await call('client-1', RPC_CHANNELS.onboarding.HAS_CLAUDE_OAUTH_STATE)).toBe(true)
    expect(await call(`client-${MAX_PENDING_CLAUDE_OAUTH}`, RPC_CHANNELS.onboarding.HAS_CLAUDE_OAUTH_STATE)).toBe(true)
  })

  it('callers that name no owner (the desktop\'s older module) share one sign-in, as before', () => {
    prepareClaudeOAuth()
    expect(pendingClaudeOAuthCount()).toBe(1)
    clearOAuthState()
    expect(pendingClaudeOAuthCount()).toBe(0)
  })
})

describe('ChatGPT sign-in: paste the address', () => {
  const callbackOf = (state: string, code = 'chatgpt-code') => `http://localhost:1455/auth/callback?code=${code}&scope=openid&state=${state}`

  it('completes from the pasted address with the right state, for the client that started it only', async () => {
    const started = await call('A', RPC_CHANNELS.chatgpt.START_OAUTH, 'chatgpt-plus')
    // (Fields read one by one: Bun's toMatchObject with asymmetric matchers writes the matchers into the object)
    expect(started.authUrl.startsWith('https://auth.openai.com/oauth/authorize?')).toBe(true)
    expect(typeof started.flowId).toBe('string')
    expect(new URL(started.authUrl).searchParams.get('state')).toBe(started.state)

    await expect(call('B', RPC_CHANNELS.chatgpt.COMPLETE_OAUTH_FROM_URL, started.flowId, callbackOf(started.state))).rejects.toThrow('OAuth flow owned by different client')
    await expect(call('A', RPC_CHANNELS.chatgpt.COMPLETE_OAUTH_FROM_URL, started.flowId, callbackOf('another-sign-ins-state'))).rejects.toThrow('state mismatch')
    await expect(call('A', RPC_CHANNELS.chatgpt.COMPLETE_OAUTH_FROM_URL, 'no-such-flow', callbackOf(started.state))).rejects.toThrow('Unknown or expired ChatGPT OAuth flow')
    expect(received).toEqual([])

    expect(await call('A', RPC_CHANNELS.chatgpt.COMPLETE_OAUTH_FROM_URL, started.flowId, `  ${callbackOf(started.state, 'the-code')}  `)).toEqual({ success: true })
    expect(new URLSearchParams(received[0]!.body).get('code')).toBe('the-code')
    expect(new URLSearchParams(received[0]!.body).get('redirect_uri')).toBe('http://localhost:1455/auth/callback')
    expect((await getCredentialManager().getLlmOAuth('chatgpt-plus'))?.accessToken).toBe('chatgpt-access-for-the-code')
    // A flow completes once
    await expect(call('A', RPC_CHANNELS.chatgpt.COMPLETE_OAUTH_FROM_URL, started.flowId, callbackOf(started.state))).rejects.toThrow('Unknown or expired ChatGPT OAuth flow')
  })

  it('answers what to paste when the address is not the callback, and that a refused sign-in must start again', async () => {
    const started = await call('A', RPC_CHANNELS.chatgpt.START_OAUTH, 'chatgpt-plus')
    for (const pasted of ['', 'the-code', 'https://evil.example/auth/callback?code=x&state=' + started.state, 'http://localhost:1456/auth/callback?code=x&state=' + started.state, 'http://localhost:1455/other?code=x&state=' + started.state, 'http://localhost:1455/auth/callback?state=' + started.state, 'x'.repeat(5000)]) {
      expect(await call('A', RPC_CHANNELS.chatgpt.COMPLETE_OAUTH_FROM_URL, started.flowId, pasted), pasted.slice(0, 60)).toEqual({ success: false, error: expect.stringContaining('Paste the whole address') })
    }
    expect(await call('A', RPC_CHANNELS.chatgpt.COMPLETE_OAUTH_FROM_URL, started.flowId, `http://localhost:1455/auth/callback?error=access_denied&state=${started.state}`)).toEqual({ success: false, error: 'The sign-in was cancelled or refused. Start again.' })
    expect(received).toEqual([])
    // The flow is still there for the right address
    expect(await call('A', RPC_CHANNELS.chatgpt.COMPLETE_OAUTH_FROM_URL, started.flowId, callbackOf(started.state))).toEqual({ success: true })
  })

  it('a flow expires after 5 minutes', async () => {
    const start = new Date('2026-11-30T12:00:00Z')
    setSystemTime(start)
    const started = await call('A', RPC_CHANNELS.chatgpt.START_OAUTH, 'chatgpt-plus')
    setSystemTime(new Date(start.getTime() + 10 * 60_000))
    await expect(call('A', RPC_CHANNELS.chatgpt.COMPLETE_OAUTH_FROM_URL, started.flowId, callbackOf(started.state))).rejects.toThrow('Unknown or expired ChatGPT OAuth flow')
  })

  it('parseChatGptCallbackUrl reads only the registered redirect', () => {
    expect(parseChatGptCallbackUrl('http://127.0.0.1:1455/auth/callback?code=c&state=s')).toEqual({ ok: true, code: 'c', state: 's' })
    expect(parseChatGptCallbackUrl('http://user:pw@localhost:1455/auth/callback?code=c&state=s')).toEqual({ ok: false, reason: 'not_callback' })
    expect(parseChatGptCallbackUrl('https://localhost:1455/auth/callback?code=c&state=s')).toEqual({ ok: false, reason: 'not_callback' })
    expect(parseChatGptCallbackUrl('http://localhost:1455/auth/callback?code=c')).toEqual({ ok: false, reason: 'no_code' })
    expect(parseChatGptCallbackUrl(undefined as unknown as string)).toEqual({ ok: false, reason: 'not_callback' })
  })
})

describe('GitHub Copilot sign-in: one device flow per client', () => {
  it('two clients\' device flows run at once and both complete, each code pushed only to its client', async () => {
    const a = call('A', RPC_CHANNELS.copilot.START_OAUTH, 'github-copilot')
    const b = call('B', RPC_CHANNELS.copilot.START_OAUTH, 'github-copilot-2')
    for (let i = 0; i < 200 && pushes.length < 2; i++) await new Promise(resolve => setTimeout(resolve, 5))
    expect(copilotOAuthFlowsInProgress()).toBe(2)
    const codes = pushes.filter(p => p.channel === RPC_CHANNELS.copilot.DEVICE_CODE)
    expect(codes.map(p => [(p.target as { clientId: string }).clientId, (p.payload as { userCode: string }).userCode]).sort()).toEqual([['A', expect.stringMatching(/^CODE-/)], ['B', expect.stringMatching(/^CODE-/)]])
    // The device codes of these two flows: the stub counts on from the flows of the tests before (DSK-13)
    for (const p of codes) approved.add(`device-${(p.payload as { userCode: string }).userCode.slice('CODE-'.length)}`)
    expect(await a).toEqual({ success: true })
    expect(await b).toEqual({ success: true })
    expect(copilotOAuthFlowsInProgress()).toBe(0)
    expect((await getCredentialManager().getLlmOAuth('github-copilot'))?.accessToken).toMatch(/^copilot-token;for=github-token-device-/)
    expect((await getCredentialManager().getLlmOAuth('github-copilot-2'))?.accessToken).toMatch(/^copilot-token;for=github-token-device-/)
  }, 20_000)

  it('cancel and a disconnect end only the caller\'s flow, and a new start replaces the caller\'s own', async () => {
    approved.clear()
    const a = call('A', RPC_CHANNELS.copilot.START_OAUTH, 'github-copilot')
    const b = call('B', RPC_CHANNELS.copilot.START_OAUTH, 'github-copilot-2')
    for (let i = 0; i < 200 && copilotOAuthFlowsInProgress() < 2; i++) await new Promise(resolve => setTimeout(resolve, 5))
    expect(await call('A', RPC_CHANNELS.copilot.CANCEL_OAUTH)).toEqual({ success: true })
    expect(await a).toEqual({ success: false, error: 'GitHub Copilot login cancelled' })
    expect(copilotOAuthFlowsInProgress()).toBe(1)

    // B starts again: its first flow is cancelled, the new one goes on
    const b2 = call('B', RPC_CHANNELS.copilot.START_OAUTH, 'github-copilot-2')
    expect(await b).toEqual({ success: false, error: 'GitHub Copilot login cancelled' })
    for (let i = 0; i < 200 && copilotOAuthFlowsInProgress() < 1; i++) await new Promise(resolve => setTimeout(resolve, 5))
    expect(copilotOAuthFlowsInProgress()).toBe(1)
    // B's connection leaves
    cleanupRpcClientResources('B')
    expect(await b2).toEqual({ success: false, error: 'GitHub Copilot login cancelled' })
    expect(copilotOAuthFlowsInProgress()).toBe(0)
    // Cancel with nothing in progress is fine
    expect(await call('A', RPC_CHANNELS.copilot.CANCEL_OAUTH)).toEqual({ success: true })
  }, 20_000)
})
