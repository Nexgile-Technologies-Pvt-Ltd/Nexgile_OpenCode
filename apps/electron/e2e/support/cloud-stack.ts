/**
 * The local cloud stack with runner containers, for tests of the real app against it (`NEXGILE_DEV_STACK_TESTS=1`, see
 * `cloud-workspace.e2e.ts`): its owner's session, a call to a workspace's runner, and a checkout that is ready and trusted.
 */
import { expect, request as playwrightRequest, type APIRequestContext, type Page } from '@playwright/test'

export const hasCloudStack = process.env.NEXGILE_DEV_STACK_TESTS === '1'
export const STACK = (process.env.NEXGILE_E2E_STAGING_URL ?? 'http://localhost:5180').replace(/\/+$/, '')
export const OWNER_EMAIL = 'owner@acme.test'

/** The owner's web session on the stack (the development identity provider signs `OWNER_EMAIL` in at once). */
export async function ownerSession(): Promise<{ api: APIRequestContext; orgId: string; csrf: string }> {
  const api = await playwrightRequest.newContext({ baseURL: STACK })
  await api.get(`/api/v1/auth/sign-in?loginHint=${encodeURIComponent(OWNER_EMAIL)}&returnTo=%2F`)
  let me = await api.get('/api/v1/me')
  if (me.status() === 403) {
    const legal = (await (await api.get('/api/v1/legal/required')).json()) as { csrfToken: string; required: Array<{ document: string; version: string }> }
    await api.post('/api/v1/legal/accept', { headers: { origin: STACK, 'x-csrf-token': legal.csrfToken }, data: legal.required.map(d => ({ document: d.document, version: d.version })) })
    me = await api.get('/api/v1/me')
  }
  expect(me.status(), 'the owner signs in on the stack').toBe(200)
  const body = (await me.json()) as { csrfToken: string; memberships: Array<{ orgId: string; slug: string }> }
  const org = body.memberships.find(m => m.slug === 'acme-dev')
  if (!org) throw new Error(`${OWNER_EMAIL} is not a member of acme-dev: is the stack seeded?`)
  return { api, orgId: org.orgId, csrf: body.csrfToken }
}

/** One runner call over the gateway from a signed-in page of the web app (as WEB-05's tests do). */
export async function runnerCall(page: Page, orgId: string, workspaceId: string, channel: string, args: unknown[] = []): Promise<any> {
  const outcome = await page.evaluate(({ orgId, workspaceId, channel, args }) => new Promise<{ ok: boolean; result?: unknown; error?: string }>((done) => {
    const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/v1/orgs/${orgId}/workspaces/${workspaceId}/rpc`)
    const id = crypto.randomUUID()
    const timer = setTimeout(() => done({ ok: false, error: 'no answer within 30 s' }), 30_000)
    const finish = (value: { ok: boolean; result?: unknown; error?: string }) => { clearTimeout(timer); try { ws.close(1000) } catch {} done(value) }
    ws.onopen = () => ws.send(JSON.stringify({ id: crypto.randomUUID(), type: 'handshake', protocolVersion: '1.0' }))
    ws.onmessage = (event) => {
      const message = JSON.parse(String(event.data)) as { id?: string; type?: string; result?: unknown; error?: { code?: string; message?: string } }
      if (message.type === 'handshake_ack') ws.send(JSON.stringify({ id, type: 'request', channel, args }))
      else if (message.id === id) finish(message.type === 'response' && !message.error ? { ok: true, result: message.result } : { ok: false, error: `${message.error?.code}: ${message.error?.message}` })
    }
    ws.onclose = event => finish({ ok: false, error: `closed ${event.code} ${event.reason}` })
  }), { orgId, workspaceId, channel, args })
  if (!outcome.ok) throw new Error(`${channel}: ${outcome.error}`)
  return outcome.result
}

/** Waits for the workspace's first repository and trusts it, as the web app's start-up view does. Its path there. */
export async function trustedCheckout(page: Page, orgId: string, workspaceId: string): Promise<string> {
  let checkout = ''
  await expect.poll(async () => {
    const status = await runnerCall(page, orgId, workspaceId, 'cloud-workspace:get-status').catch(() => null) as { repositories?: Array<{ path: string; state: string; trusted?: unknown }> } | null
    const repo = status?.repositories?.[0]
    if (!repo || repo.state !== 'ready') return repo?.state ?? 'no status'
    checkout = repo.path
    if (!repo.trusted) {
      const summary = await runnerCall(page, orgId, workspaceId, 'cloud-workspace:get-trust-summary', [repo.path]) as { headSha: string }
      await runnerCall(page, orgId, workspaceId, 'cloud-workspace:trust-repository', [repo.path, summary.headSha]).catch(() => null)
      return 'trusting'
    }
    return 'trusted'
  }, { timeout: 180_000, intervals: [2_000], message: 'the repository is ready and trusted' }).toBe('trusted')
  return checkout
}
