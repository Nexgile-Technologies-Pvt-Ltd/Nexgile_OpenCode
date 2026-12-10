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
import { expect, test } from './support/fixtures.ts'
import { signInAs } from './support/people.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { allowFakeOAuth, CALLBACK, decide, engineWorkspace, grant, MCP_FOR_RUNNER, openRpc, resultOf, sourcesOf, type Started } from './support/sources.ts'
import { createReadyWorkspace, deleteWorkspaces, type ModelEndpoint } from './support/workspace.ts'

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
