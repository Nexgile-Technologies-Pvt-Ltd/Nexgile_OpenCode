/**
 * Helpers for WEB-16's source suites (`source-callback.e2e.ts`, `sources.e2e.ts`) on the local stack with runner
 * containers and the stack's fake OAuth MCP server (`fake-oauth-mcp`, 4130):
 *
 * - `openRpc(page, target)`: a gateway connection of the page's person, kept open on the page (a sign-in belongs to
 *   the connection that started it), with the pushes it received; `engineWorkspace(rpc)` makes the runner's one
 *   engine workspace the connection's own.
 * - `createOAuthSource(rpc, engine)`: the fake's MCP server as a source that signs in with OAuth (the owner's call);
 *   `createOAuthApiSource(rpc, engine, name)`: the fake's API as an API source that signs in with OAuth.
 * - `fakeSignIn(state)`, `shortenFakeTokens(state, seconds)`: the fake's development view of one sign-in (counts of
 *   exchanges, refreshes, revocations and calls; never a token), and its tokens' lifetime set before Approve.
 * - `decide(context, authUrl)`: the provider's page in a new tab, Approve or Deny, and where the tab ended.
 * - `allowFakeOAuth(org)`, `grant(org, workspace, userId, role)`, `sourcesOf(page, org, workspace)`.
 */
import type { BrowserContext, Page } from '@playwright/test'
import type { Workspace } from '@nexgile/platform-client'
import type { TestOrg } from './fixtures.ts'
import { stack } from './stack.ts'
import { asOwner } from './workspace.ts'

/** The fake OAuth MCP server as a runner container reaches it (docs/cloud/local-stack.md). */
/** The host a runner container reaches this computer by. */
export const FAKE_OAUTH_HOST = 'host.docker.internal'
export const MCP_FOR_RUNNER = `http://host.docker.internal:${process.env.NEXGILE_DEV_OAUTH_MCP_PORT || '4130'}/mcp`
/** The fake's API for an API source that signs in with OAuth (discovered from this `baseUrl`), as a runner reaches it. */
export const API_FOR_RUNNER = `http://host.docker.internal:${process.env.NEXGILE_DEV_OAUTH_MCP_PORT || '4130'}/api/`
export const CALLBACK = `${new URL(stack.web).origin}/api/v1/oauth/source-callback`

export interface Rpc {
  call<T = unknown>(channel: string, ...args: unknown[]): Promise<T>
  /** The pushes received so far on `channel`. */
  events(channel: string): Promise<unknown[][]>
}

/**
 * A gateway connection of `page`'s person to the workspace, kept open on the page (a sign-in belongs to the
 * connection that started it, as the web host's would); the page must stay where it is while it is used.
 */
export async function openRpc(page: Page, target: { orgId: string; workspaceId: string }): Promise<Rpc> {
  await page.evaluate(({ orgId, workspaceId }) => new Promise<void>((resolve, reject) => {
    const scheme = location.protocol === 'https:' ? 'wss' : 'ws'
    const ws = new WebSocket(`${scheme}://${location.host}/api/v1/orgs/${orgId}/workspaces/${workspaceId}/rpc`)
    const pending = new Map<string, { resolve(value: unknown): void; reject(error: Error): void }>()
    const events: Array<{ channel: string; args: unknown[] }> = []
    const timer = setTimeout(() => reject(new Error('no handshake within 60 s')), 60_000)
    ws.onopen = () => ws.send(JSON.stringify({ id: crypto.randomUUID(), type: 'handshake', protocolVersion: '1.0' }))
    ws.onmessage = (event) => {
      const m = JSON.parse(String(event.data)) as { id?: string; type?: string; channel?: string; args?: unknown[]; result?: unknown; error?: { code?: string; message?: string } }
      if (m.type === 'handshake_ack') {
        clearTimeout(timer)
        ;(window as unknown as { __sourceRpc: unknown }).__sourceRpc = {
          call: (channel: string, args: unknown[]) =>
            new Promise((res, rej) => {
              const id = crypto.randomUUID()
              pending.set(id, { resolve: res, reject: rej })
              ws.send(JSON.stringify({ id, type: 'request', channel, args }))
            }),
          events: (channel: string) => events.filter((e) => e.channel === channel).map((e) => e.args),
        }
        resolve()
      } else if (m.type === 'event' && m.channel) events.push({ channel: m.channel, args: m.args ?? [] })
      else if (m.id && pending.has(m.id)) {
        const p = pending.get(m.id)!
        pending.delete(m.id)
        if (m.type === 'response' && !m.error) p.resolve(m.result)
        else p.reject(new Error(`${m.error?.code ?? 'error'}: ${m.error?.message ?? ''}`))
      } else if (m.type === 'error') reject(new Error(`${m.error?.code ?? 'error'}: ${m.error?.message ?? ''}`))
    }
    ws.onclose = (event) => {
      clearTimeout(timer)
      for (const p of pending.values()) p.reject(new Error(`connection closed ${event.code}`))
      reject(new Error(`connection closed ${event.code} ${event.reason}`))
    }
  }), target)
  type Handle = { __sourceRpc: { call(channel: string, args: unknown[]): Promise<unknown>; events(channel: string): unknown[][] } }
  return {
    call: <T>(channel: string, ...args: unknown[]) => page.evaluate(([c, a]) => (window as unknown as Handle).__sourceRpc.call(c as string, a as unknown[]), [channel, args] as const) as Promise<T>,
    events: (channel: string) => page.evaluate((c) => (window as unknown as Handle).__sourceRpc.events(c), channel),
  }
}

/** The runner's one engine workspace, made the connection's own. */
export async function engineWorkspace(rpc: Rpc): Promise<string> {
  const list = await rpc.call<Array<{ id: string }>>('workspaces:get')
  const id = list[0]?.id
  if (!id) throw new Error('the runner has no engine workspace')
  await rpc.call('window:switchWorkspace', id)
  return id
}

export interface Started {
  authUrl: string
  state: string
  flowId: string
}

/** Opens `authUrl` in a new tab of `context`, presses `decision` on the fake's page and returns where the tab ended. */
export async function decide(context: BrowserContext, authUrl: string, decision: 'Approve' | 'Deny' = 'Approve'): Promise<{ done: URL; callback: string }> {
  const tab = await context.newPage()
  try {
    let callback = ''
    tab.on('request', (r) => {
      if (r.url().startsWith(CALLBACK)) callback = r.url()
    })
    await tab.goto(authUrl)
    await tab.getByRole('button', { name: decision }).click()
    await tab.waitForURL((u) => u.pathname === '/oauth/done', { timeout: 120_000 })
    return { done: new URL(tab.url()), callback }
  } finally {
    await tab.close()
  }
}

export const resultOf = (done: URL) => Object.fromEntries(done.searchParams)

/** The organisation's network allow-list names the fake OAuth MCP server's host (before a workspace starts). */
export async function allowFakeOAuth(org: TestOrg, hosts: string[] = [FAKE_OAUTH_HOST]): Promise<void> {
  await asOwner(org, (c) => c.call('orgs.egress.set', { params: { orgId: org.id }, body: { allowedHosts: hosts } }))
}

export async function grant(org: TestOrg, workspace: Workspace, userId: string, role: 'editor' | 'viewer'): Promise<void> {
  await asOwner(org, (c) => c.call('workspaces.access.set', { params: { orgId: org.id, workspaceId: workspace.id, userId }, body: { role } }))
}

export async function sourcesOf(page: Page, org: TestOrg, workspace: Workspace): Promise<{ status: number; body: { sources: Array<{ slug: string; connectionStatus?: string }> | null } }> {
  const res = await page.request.get(`${stack.web}/api/v1/orgs/${org.id}/workspaces/${workspace.id}/sources`, { failOnStatusCode: false })
  return { status: res.status(), body: await res.json() }
}

/** The fake's MCP server added as a source that signs in with OAuth; resolves to its slug. */
export async function createOAuthSource(rpc: Rpc, engine: string, name = 'Docs', options: { provider?: string } = {}): Promise<string> {
  const created = await rpc.call<{ slug: string }>('sources:create', engine, { name, provider: options.provider ?? 'fake-docs', type: 'mcp', mcp: { transport: 'http', url: MCP_FOR_RUNNER, authType: 'oauth' } })
  return created.slug
}

/** The fake's API added as an API source that signs in with OAuth, discovered from its `baseUrl`; resolves to its slug. */
export async function createOAuthApiSource(rpc: Rpc, engine: string, name: string): Promise<string> {
  const created = await rpc.call<{ slug: string }>('sources:create', engine, { name, provider: 'fake-handbook', type: 'api', api: { baseUrl: API_FOR_RUNNER, authType: 'oauth' } })
  return created.slug
}

/** What the fake OAuth server saw of the sign-in started with `state` (its development view: counts, never a token). */
export interface FakeSignInView {
  status: 'pending' | 'active' | 'revoked'
  tokenLifetimeSeconds: number
  exchanges: number
  refreshes: number
  revocations: number
  toolCalls: number
  apiCalls: number
  refusedCalls: number
}

const fakeSignInUrl = (state: string) => `${stack.fakeOauthMcp}/_dev/sign-in?state=${encodeURIComponent(state)}`

export async function fakeSignIn(state: string): Promise<FakeSignInView> {
  const res = await fetch(fakeSignInUrl(state))
  if (!res.ok) throw new Error(`the fake OAuth server has no sign-in with that state (${res.status})`)
  return await res.json() as FakeSignInView
}

/** Gives the sign-in's tokens `seconds` of life at the fake; before Approve is pressed. */
export async function shortenFakeTokens(state: string, seconds: number): Promise<void> {
  const res = await fetch(fakeSignInUrl(state), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tokenLifetimeSeconds: seconds }) })
  if (res.status !== 204) throw new Error(`the fake OAuth server refused the lifetime (${res.status}): ${await res.text()}`)
}

/** A source's connection status on the runner (`cloud-workspace:list-sources`). */
export async function connectionOf(rpc: Rpc, slug: string): Promise<string | undefined> {
  const { sources } = await rpc.call<{ sources: Array<{ slug: string; connectionStatus?: string }> }>('cloud-workspace:list-sources')
  return sources.find((s) => s.slug === slug)?.connectionStatus
}
