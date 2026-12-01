/**
 * WEB-16's hosted source callback on the local stack, in a real browser, with a real runner container
 * (`NEXGILE_DEV_RUNNERS=provider`; the tests skip without it) and the stack's fake OAuth MCP server (`fake-oauth-mcp`,
 * 4130, which the runner reaches as `host.docker.internal:4130` once the organisation's egress allow-list names it).
 * The sign-in is started over the person's own gateway connection, as the web host's `performOAuth` does, and the
 * provider's page is opened in a tab of the person's browser:
 *
 * - an editor's sign-in: `oauth:start` with the app's own callback, Approve on the provider's page, its redirect through
 *   `/api/v1/oauth/source-callback` to `/oauth/done?result=ok&source=<slug>`; the runner lists the source connected
 *   and so does `GET …/sources` (`sourceSignIns.listSources`), with no URL in it; the same link again is `expired`;
 * - another member of the organisation opening an editor's link gets `wrong_account` and the source stays unconnected;
 *   an editor made a viewer before coming back gets `forbidden`; nobody signed in gets `signed_out`, and the link
 *   still works for its person afterwards;
 * - `@nightly`: with a real model (`realModel`), a chat with the signed-in source calls its tool.
 */
import type { BrowserContext, Page } from '@playwright/test'
import type { Workspace } from '@nexgile/platform-client'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { signInAs } from './support/people.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { stack } from './support/stack.ts'
import { asOwner, createReadyWorkspace, deleteWorkspaces, type ModelEndpoint } from './support/workspace.ts'

/** The fake OAuth MCP server as a runner container reaches it (docs/cloud/local-stack.md). */
const MCP_FOR_RUNNER = `http://host.docker.internal:${process.env.NEXGILE_DEV_OAUTH_MCP_PORT || '4130'}/mcp`
const CALLBACK = `${new URL(stack.web).origin}/api/v1/oauth/source-callback`

interface Rpc {
  call<T = unknown>(channel: string, ...args: unknown[]): Promise<T>
  /** The pushes received so far on `channel`. */
  events(channel: string): Promise<unknown[][]>
}

/**
 * A gateway connection of `page`'s person to the workspace, kept open on the page (a sign-in belongs to the
 * connection that started it, as the web host's would); the page must stay where it is while it is used.
 */
async function openRpc(page: Page, target: { orgId: string; workspaceId: string }): Promise<Rpc> {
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
async function engineWorkspace(rpc: Rpc): Promise<string> {
  const list = await rpc.call<Array<{ id: string }>>('workspaces:get')
  const id = list[0]?.id
  if (!id) throw new Error('the runner has no engine workspace')
  await rpc.call('window:switchWorkspace', id)
  return id
}

interface Started {
  authUrl: string
  state: string
  flowId: string
}

/** Opens `authUrl` in a new tab of `context`, presses `decision` on the fake's page and returns where the tab ended. */
async function decide(context: BrowserContext, authUrl: string, decision: 'Approve' | 'Deny' = 'Approve'): Promise<{ done: URL; callback: string }> {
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

const resultOf = (done: URL) => Object.fromEntries(done.searchParams)

async function allowFakeOAuth(org: TestOrg): Promise<void> {
  await asOwner(org, (c) => c.call('orgs.egress.set', { params: { orgId: org.id }, body: { allowedHosts: ['host.docker.internal'] } }))
}

async function grant(org: TestOrg, workspace: Workspace, userId: string, role: 'editor' | 'viewer'): Promise<void> {
  await asOwner(org, (c) => c.call('workspaces.access.set', { params: { orgId: org.id, workspaceId: workspace.id, userId }, body: { role } }))
}

async function sourcesOf(page: Page, org: TestOrg, workspace: Workspace): Promise<{ status: number; body: { sources: Array<{ slug: string; connectionStatus?: string }> | null } }> {
  const res = await page.request.get(`${stack.web}/api/v1/orgs/${org.id}/workspaces/${workspace.id}/sources`, { failOnStatusCode: false })
  return { status: res.status(), body: await res.json() }
}

test.describe('the hosted source callback (WEB-16)', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  test.afterEach(async ({ org }) => {
    await deleteWorkspaces(org)
  })

  test('an editor signs a source in through the callback; the link works once, only for them, and only while they may', async ({ page, browser, org, fakeGithub, fakeModel, addMember }) => {
    test.setTimeout(420_000)
    await allowFakeOAuth(org)
    const { workspace, route } = await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel })
    const target = { orgId: org.id, workspaceId: workspace.id }
    const editorId = await addMember(org, 'editor@acme.test', 'editor')
    const otherId = await addMember(org, 'member@acme.test', 'editor')
    await grant(org, workspace, editorId, 'editor')
    await grant(org, workspace, otherId, 'editor')

    const owner = await openRpc(page, target)
    const engine = await engineWorkspace(owner)
    const created = await owner.call<{ slug: string }>('sources:create', engine, { name: 'Docs', provider: 'fake-docs', type: 'mcp', mcp: { transport: 'http', url: MCP_FOR_RUNNER, authType: 'oauth' } })
    const slug = created.slug

    const editorContext = await browser.newContext()
    const otherContext = await browser.newContext()
    const nobody = await browser.newContext()
    try {
      const editorPage = await editorContext.newPage()
      await signInAs(editorPage, 'editor@acme.test', `/o/${org.slug}/agents/w/${workspace.id}?route=${encodeURIComponent(route)}`)
      const editor = await openRpc(editorPage, target)
      await engineWorkspace(editor)
      const otherPage = await otherContext.newPage()
      await signInAs(otherPage, 'member@acme.test', `/o/${org.slug}/agents`)

      // Another member of the organisation opens the editor's link: wrong_account, nothing connected, the link spent
      const first = await editor.call<Started>('oauth:start', { sourceSlug: slug, callbackUrl: CALLBACK, joinLive: true })
      expect(new URL(first.authUrl).searchParams.get('redirect_uri')).toBe(CALLBACK)
      expect(first.state.startsWith('ca1.')).toBe(false)
      const stolen = await decide(otherContext, first.authUrl)
      expect(resultOf(stolen.done)).toEqual({ result: 'wrong_account' })
      const afterStolen = await owner.call<{ sources: Array<{ slug: string; connectionStatus?: string }> }>('cloud-workspace:list-sources')
      expect(afterStolen.sources.find((s) => s.slug === slug)?.connectionStatus).not.toBe('connected')
      // The editor coming back with the same link: it was spent by the other person's visit
      const replayedByEditor = await editorPage.context().request.get(stolen.callback, { maxRedirects: 0 })
      expect([replayedByEditor.status(), replayedByEditor.headers().location]).toEqual([303, '/oauth/done?result=expired'])
      await editor.call('oauth:cancel', { flowId: first.flowId }).catch(() => {})

      // Nobody signed in: signed_out, and the link still works for its person
      const second = await editor.call<Started>('oauth:start', { sourceSlug: slug, callbackUrl: CALLBACK, joinLive: true, restart: true })
      const signedOut = await decide(nobody, second.authUrl)
      expect(resultOf(signedOut.done)).toEqual({ result: 'signed_out' })
      const ok = await editorPage.context().request.get(signedOut.callback, { maxRedirects: 0 })
      expect([ok.status(), ok.headers().location, ok.headers()['cache-control'], ok.headers()['referrer-policy']]).toEqual([303, `/oauth/done?result=ok&source=${slug}`, 'no-store', 'no-referrer'])

      // Connected: on the runner and through the platform's list, which carries no URL
      await expect.poll(async () => (await owner.call<{ sources: Array<{ slug: string; connectionStatus?: string }> }>('cloud-workspace:list-sources')).sources.find((s) => s.slug === slug)?.connectionStatus, { timeout: 15_000 }).toBe('connected')
      const listed = await sourcesOf(editorPage, org, workspace)
      expect(listed.status).toBe(200)
      expect(listed.body.sources?.find((s) => s.slug === slug)).toMatchObject({ slug, name: 'Docs', type: 'mcp', connectionStatus: 'connected' })
      expect(JSON.stringify(listed.body)).not.toContain('host.docker.internal')

      // The same link again: expired
      const replay = await editorPage.context().request.get(signedOut.callback, { maxRedirects: 0 })
      expect([replay.status(), replay.headers().location]).toEqual([303, '/oauth/done?result=expired'])

      // An editor made a viewer before coming back: forbidden
      const third = await editor.call<Started>('oauth:start', { sourceSlug: slug, callbackUrl: CALLBACK, joinLive: true, restart: true })
      await grant(org, workspace, editorId, 'viewer')
      const demoted = await decide(editorContext, third.authUrl)
      expect(resultOf(demoted.done)).toEqual({ result: 'forbidden' })
    } finally {
      await editorContext.close()
      await otherContext.close()
      await nobody.close()
    }
  })

  test('a chat with the signed-in source calls its tool @nightly', async ({ page, context, org, fakeGithub, realModel, requestGuard }) => {
    test.setTimeout(600_000)
    await allowFakeOAuth(org)
    const model: ModelEndpoint = { baseUrl: realModel.baseUrl, model: realModel.model }
    const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model })
    const rpc = await openRpc(page, { orgId: org.id, workspaceId: workspace.id })
    const engine = await engineWorkspace(rpc)
    const { slug } = await rpc.call<{ slug: string }>('sources:create', engine, { name: 'Docs', provider: 'fake-docs', type: 'mcp', mcp: { transport: 'http', url: MCP_FOR_RUNNER, authType: 'oauth' } })
    const started = await rpc.call<Started>('oauth:start', { sourceSlug: slug, callbackUrl: CALLBACK, joinLive: true })
    // The provider's page, opened in the person's own browser on purpose
    requestGuard.allow(new URL(started.authUrl).origin)
    expect(resultOf((await decide(context, started.authUrl)).done)).toEqual({ result: 'ok', source: slug })

    // The connection createReadyWorkspace added (addModelConnection's slug)
    const session = await rpc.call<{ id: string }>('sessions:create', engine, { permissionMode: 'allow-all', llmConnection: 'pi-api-key', workingDirectory: 'none', enabledSourceSlugs: [slug] })
    await rpc.call('sessions:sendMessage', session.id, 'Use the search tool of the "Docs" source to search for "hosted sign-in", then tell me in one sentence exactly what the tool answered.')
    await expect
      .poll(async () => (await rpc.events('session:event')).map((a) => a[0] as { sessionId?: string; type?: string }).some((e) => e?.sessionId === session.id && e.type === 'complete'), { timeout: 300_000, intervals: [1000] })
      .toBe(true)
    const messages = await rpc.call<{ messages?: Array<{ role?: string; type?: string; content?: string; toolName?: string }> }>('sessions:getMessages', session.id)
    const all = messages.messages ?? []
    expect(all.some((m) => String(m.toolName ?? '').includes('search'))).toBe(true)
    const reply = all.filter((m) => (m.role ?? m.type) === 'assistant').map((m) => String(m.content ?? '')).join(' ')
    expect(reply).toMatch(/no documents/i)
  })
})
