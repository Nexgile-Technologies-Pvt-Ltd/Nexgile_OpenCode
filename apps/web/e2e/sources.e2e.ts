/**
 * WEB-16's Sources in the browser on the local stack, in Chromium, Firefox and WebKit: signing a source in from its
 * page, the in-chat sign-in card, `/oauth/done`, and Settings > Network access.
 *
 * With runner containers (`NEXGILE_DEV_RUNNERS=provider`; those tests skip without them) and the stack's fake OAuth MCP
 * server (`fake-oauth-mcp`, 4130, reached by the runner as `host.docker.internal:4130` once the organisation's network
 * allow-list names it):
 *
 * - an editor signs the source in from its page: the popup opens on the fake's authorize page, Approve closes it and
 *   the page shows Connected within 3 s; a chat then calls the source's tool; the owner-only actions are not offered
 *   to the editor, and a hand-sent `sources:delete` or `catalog:install` answers `FORBIDDEN_ROLE`;
 * - an MCP server and an API source (discovered from its `baseUrl`), each signed in from its page: the provider's page
 *   gets the hosted callback and a state without the relay envelope; with its tokens a minute from expiry, a chat's call
 *   is made with a refreshed token; the editor's `oauth:revoke` answers `FORBIDDEN_ROLE`, the owner's revokes the grant
 *   at the provider (RFC 7009), and the page shows the source signed out (WEB-16's replacement checks, #580);
 * - the browser blocks the popup (`window.open` returns null): the page shows "Continue sign-in", the link opens the
 *   provider's page in a new tab, Approve ends at `/oauth/done?result=ok`, and the page shows Connected;
 * - the in-chat sign-in card (the model calls `source_oauth_trigger`) completes the same way, with its Continue
 *   sign-in link, and the waiting session continues;
 * - the source's host not on the allow-list: the page says "Not reachable from the cloud" and names the host; once an
 *   admin adds it on Settings > Network access and the workspace restarts, the source signs in and connects;
 * - a stdio MCP server from the catalog (`catalog:install` as the owner) runs inside the sandbox and lists its tools;
 * - `@nightly`: a real model calls the tool of the source signed in from the page; a real MCP server without OAuth
 *   (DeepWiki, `mcp.deepwiki.com` on Network access) is used by a chat on the real model in the runner.
 *
 * Without runner containers: `/oauth/done` for each result, and Network access (each wrong entry's words before
 * saving, Save only after a change, the server's 400 under the entry it names, an editor's 403, editors and viewers
 * kept out, `org.egress_changed` in the audit log).
 *
 * axe at 1280 and 390 px: the source's page signed out, waiting with its Continue sign-in link, failed, connected and
 * not reachable; the add-source dialog; the in-chat card with its link; `/oauth/done` for each result; Network access.
 */
import type { BrowserContext, Page } from '@playwright/test'
import { EGRESS_MAX_HOSTS, OAUTH_DONE_RESULTS, type Workspace } from '@nexgile/platform-client'
import { lastMessageRole, lastUserText, messageText, offeredToolName } from '../../electron/e2e/support/fake-llm-server.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { rescueCutLoads } from './support/load.ts'
import { signedInRequestContext, signInAs } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { routeRunnerSockets } from './support/runner-sockets.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { CONNECTION_LOST, en } from './support/session-checks.ts'
import { allowFakeOAuth, connectionOf, createOAuthApiSource, createOAuthSource, engineWorkspace, FAKE_OAUTH_HOST, fakeSignIn, grant, openRpc, shortenFakeTokens, type Rpc } from './support/sources.ts'
import { stack } from './support/stack.ts'
import { holds, steady } from './support/waits.ts'
import { asOwner, createReadyWorkspace, deleteWorkspaces, runnerCall } from './support/workspace.ts'

/** Not "Docs": a source of that name gets Google Docs' icon from Google's servers. */
const SOURCE_NAME = 'Handbook'
/** A call of the handbook's tool, with the reason that the app asks the model for. */
const SEARCH = { query: 'hosted sign-in', _intent: 'Search the handbook for the hosted sign-in.' }
/** The fake's authorize page as a browser on this computer opens it (`--browser-url`, `http://localhost:4130`). */
const PROVIDER_PAGE = new URL(stack.fakeOauthMcp).origin.replace('127.0.0.1', 'localhost')
const WIDE = { width: 1280, height: 900 }
const NARROW = { width: 390, height: 844 }
/** The acceptance criterion: from Approve to Connected on the page. */
const CONNECTED_WITHIN_MS = 3_000

interface ServerDetail {
  tools: Array<{ name: string }>
  logs: Array<{ text?: string; message?: string }>
}

/** A stdio MCP server with one tool and no dependency, for the registry test (written into the workspace). */
const NOTES_SERVER = `import readline from 'node:readline'
const send = (message) => process.stdout.write(JSON.stringify(message) + '\\n')
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  let request
  try { request = JSON.parse(line) } catch { return }
  if (request.method === 'initialize') return send({ jsonrpc: '2.0', id: request.id, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'acme-notes', version: '1.0.0' } } })
  if (request.method === 'tools/list') return send({ jsonrpc: '2.0', id: request.id, result: { tools: [{ name: 'search_notes', description: 'Search the notes', inputSchema: { type: 'object', properties: { query: { type: 'string' } } } }] } })
  if (request.method === 'tools/call') return send({ jsonrpc: '2.0', id: request.id, result: { content: [{ type: 'text', text: 'No notes yet' }] } })
  if (request.id !== undefined) send({ jsonrpc: '2.0', id: request.id, error: { code: -32601, message: 'Method not found' } })
})
`

const workspaceAddress = (org: TestOrg, workspace: Pick<Workspace, 'id'>, route: string) => `/o/${org.slug}/agents/w/${workspace.id}?route=${encodeURIComponent(route)}`
const sourceRoute = (slug: string) => `sources/source/${slug}`
const sessionRoute = (sessionId: string) => `allSessions/session/${sessionId}`
const networkPage = (org: TestOrg) => `/o/${org.slug}/settings/network`

/** Every `window.open` of the context answers null, as a browser that blocks the popup does. */
async function blockPopups(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    window.open = () => null
  })
}

/**
 * The shared Sources screens show an MCP server's icon from Google's favicon service for the server's domain (the
 * desktop's own behaviour, kept in the browser); for the fake's `docker.internal` it answers 404.
 */
function allowSourceIcons(guards: { requestGuard: { allow(origin: string): void }; consoleGuard: { allow(pattern: RegExp): void } }): void {
  guards.requestGuard.allow('https://t2.gstatic.com')
  guards.consoleGuard.allow(/t2\.gstatic\.com\/faviconV2/)
}

/** axe at 1280 and 390 px on the page as it is (`include`: only that part), then back to 1280. */
async function axeAtBothWidths(page: Page, include?: string): Promise<void> {
  for (const size of [WIDE, NARROW]) {
    await page.setViewportSize(size)
    await expectNoSeriousViolations(page, include ? { include } : {})
  }
  await page.setViewportSize(WIDE)
}

/** The provider's page in `tab` (a popup or a new tab): Approve, and the time it was pressed. */
async function approve(tab: Page): Promise<number> {
  await tab.waitForURL(url => url.pathname === '/authorize', { timeout: 60_000 })
  const button = tab.getByRole('button', { name: 'Approve' })
  await expect(button).toBeVisible()
  const at = Date.now()
  await button.click()
  return at
}

/** A person of the organisation in their own browser context, on `returnTo`. */
async function personPage(browserContext: () => Promise<BrowserContext>, email: string, returnTo: string, options: { blockPopups?: boolean } = {}): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browserContext()
  if (options.blockPopups) await blockPopups(context)
  const page = await context.newPage()
  rescueCutLoads(page)
  await page.setViewportSize(WIDE)
  await signInAs(page, email, returnTo)
  return { context, page }
}

/** A workspace with the fake's OAuth source (made by the owner), an editor on it, and the owner's connection. */
async function workspaceWithSource(page: Page, org: TestOrg, deps: Parameters<typeof createReadyWorkspace>[2], addMember: (org: TestOrg, email: string, role: 'editor' | 'viewer' | 'admin') => Promise<string>, options: { allow?: boolean } = {}) {
  if (options.allow !== false) await allowFakeOAuth(org)
  const ready = await createReadyWorkspace(page, org, deps)
  const target = { orgId: org.id, workspaceId: ready.workspace.id }
  const editorId = await addMember(org, 'editor@acme.test', 'editor')
  await grant(org, ready.workspace, editorId, 'editor')
  const owner = await openRpc(page, target)
  const engine = await engineWorkspace(owner)
  const slug = await createOAuthSource(owner, engine, SOURCE_NAME, { provider: 'fake-handbook' })
  return { ...ready, target, owner, engine, slug }
}

const signIn = (page: Page) => page.getByTestId('source-sign-in')

test.describe('signing a source in from the browser (WEB-16)', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  test.afterEach(async ({ org }) => {
    await deleteWorkspaces(org)
  })

  test('an editor signs the source in from its page: the popup, Approve, Connected within 3 s; a chat calls its tool; owner-only actions are refused', async ({ page, browser, org, fakeGithub, scriptedModel, addMember, requestGuard, consoleGuard }) => {
    test.setTimeout(480_000)
    allowSourceIcons({ requestGuard, consoleGuard })
    // The chat's model: the source's search tool on "SEARCH-THE-DOCS", then the tool's answer as the reply
    let searchTool = ''
    let offered: string[] = []
    const model = await scriptedModel((body) => {
      if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
      offered = body.tools.map((tool: { function?: { name?: string }; name?: string }) => tool.function?.name ?? tool.name ?? '')
      const tool = offeredToolName(body, /handbook.*search$/i)
      if (!tool) return undefined
      searchTool = tool
      const last = lastMessageRole(body)
      if (last === 'user' && lastUserText(body).includes('SEARCH-THE-DOCS')) return { toolCalls: [{ name: tool, arguments: SEARCH }] }
      if (last !== 'tool') return undefined
      const answer = messageText(body.messages.at(-1))
      // The app asks for the source's guide to be read before its first call, as a model does
      const guide = /Read (\S+) first/.exec(answer)?.[1]
      if (guide) return { toolCalls: [{ name: offeredToolName(body, /^read$/i) ?? 'read', arguments: { path: guide } }, { name: tool, arguments: SEARCH }] }
      return { content: `The tool answered: ${answer.slice(0, 200)}` }
    })
    const { workspace, target, owner, engine, slug } = await workspaceWithSource(page, org, { fakeGithub, model }, addMember)

    const { context, page: editor } = await personPage(() => browser.newContext(), 'editor@acme.test', workspaceAddress(org, workspace, sourceRoute(slug)))
    try {
      const panel = signIn(editor)
      await expect(panel).toHaveAttribute('data-state', 'signed-out', { timeout: 120_000 })
      await expect(panel.getByTestId('source-sign-in-shared')).toHaveText(en('web.sourceOAuth.sharedNotice'))
      // Adding a source is the owner's: no Add source for an editor
      await expect(editor.locator('[data-tutorial="add-source-button"]')).toHaveCount(0)
      await axeAtBothWidths(editor)

      // Sign in: the popup opens on the fake's authorize page; Approve closes it and the page shows Connected
      const popupOpened = editor.waitForEvent('popup')
      await panel.getByTestId('source-sign-in-button').click()
      const popup = await popupOpened
      await expect(panel.getByTestId('source-sign-in-waiting')).toBeVisible()
      await expect(panel.getByTestId('source-sign-in-blocked')).toHaveCount(0)
      const approvedAt = await approve(popup)
      await expect(panel).toHaveAttribute('data-state', 'connected', { timeout: CONNECTED_WITHIN_MS })
      const tookMs = Date.now() - approvedAt
      test.info().annotations.push({ type: 'approve-to-connected-ms', description: String(tookMs) })
      expect(tookMs).toBeLessThan(CONNECTED_WITHIN_MS)
      await expect.poll(() => popup.isClosed(), { timeout: 10_000 }).toBe(true)
      expect(await connectionOf(owner, slug)).toBe('connected')
      await axeAtBothWidths(editor)

      // Owner-only: no delete in the editor's screens, and the runner refuses it and a catalog install by hand
      await expect(editor.getByRole('menuitem', { name: /delete/i })).toHaveCount(0)
      const deleted = await runnerCall(editor, target, 'sources:delete', [engine, slug])
      expect(deleted).toMatchObject({ kind: 'error', code: 'FORBIDDEN_ROLE' })
      const installed = await runnerCall(editor, target, 'catalog:install', [engine, 'nexgile', 'memory'])
      expect(installed).toMatchObject({ kind: 'error', code: 'FORBIDDEN_ROLE' })
      expect(await connectionOf(owner, slug)).toBe('connected')
    } finally {
      await context.close()
    }

    // A chat with the signed-in source calls its tool
    const session = await owner.call<{ id: string }>('sessions:create', engine, { permissionMode: 'allow-all', llmConnection: 'pi-api-key', workingDirectory: 'none', enabledSourceSlugs: [slug] })
    await owner.call('sessions:sendMessage', session.id, `SEARCH-THE-DOCS: use the search tool of the "${SOURCE_NAME}" source.`)
    await expect
      .poll(async () => (await owner.events('session:event')).map(a => a[0] as { sessionId?: string; type?: string }).some(e => e?.sessionId === session.id && e.type === 'complete'), { timeout: 180_000, intervals: [1000] })
      .toBe(true)
    expect(searchTool, `the model was offered: ${offered.join(', ')}`).not.toBe('')
    await page.goto(workspaceAddress(org, workspace, sessionRoute(session.id)))
    await expect(page.getByText(/The tool answered: .*no documents/i).first()).toBeVisible({ timeout: 60_000 })
  })

  // WEB-16's replacement checks (#442, Aryan's update of 9 Dec): the hosted flow through the browser for an MCP server and an
  // API source, then the token's refresh and the owner's revoke at the fake OAuth server
  for (const kind of ['mcp', 'api'] as const) {
    test(`the ${kind === 'mcp' ? 'MCP server' : 'API source'} signed in from its page: its token is refreshed before a chat's call, and the owner's sign-out revokes it at the server`, async ({ page, browser, org, fakeGithub, scriptedModel, addMember, requestGuard, consoleGuard }) => {
      test.setTimeout(480_000)
      allowSourceIcons({ requestGuard, consoleGuard })
      const name = kind === 'mcp' ? SOURCE_NAME : `${SOURCE_NAME} API`
      const toolPattern = kind === 'mcp' ? /handbook.*search$/i : /api_handbook/i
      const args = kind === 'mcp' ? SEARCH : { path: '/search', method: 'GET', params: { query: 'hosted sign-in' }, _intent: SEARCH._intent }
      // The chat's model: the source's tool on "CALL-THE-SOURCE" (its guide read first when the app asks), then the answer
      const model = await scriptedModel((body) => {
        if (!Array.isArray(body?.tools) || body.tools.length === 0 || !lastUserText(body).includes('CALL-THE-SOURCE')) return undefined
        const tool = offeredToolName(body, toolPattern)
        const last = lastMessageRole(body)
        if (last === 'user') return tool ? { toolCalls: [{ name: tool, arguments: args }] } : { content: 'NO TOOL for the handbook.' }
        if (last !== 'tool' || !tool) return undefined
        const answer = messageText(body.messages.at(-1))
        const guide = /Read (\S+) first/.exec(answer)?.[1]
        if (guide) return { toolCalls: [{ name: offeredToolName(body, /^read$/i) ?? 'read', arguments: { path: guide } }, { name: tool, arguments: args }] }
        return { content: `The tool answered: ${answer.slice(0, 200)}` }
      })
      await allowFakeOAuth(org)
      const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model })
      const target = { orgId: org.id, workspaceId: workspace.id }
      const editorId = await addMember(org, 'editor@acme.test', 'editor')
      await grant(org, workspace, editorId, 'editor')
      const owner = await openRpc(page, target)
      const engine = await engineWorkspace(owner)
      const slug = kind === 'mcp' ? await createOAuthSource(owner, engine, name, { provider: 'fake-handbook' }) : await createOAuthApiSource(owner, engine, name)

      const chat = async () => {
        const session = await owner.call<{ id: string }>('sessions:create', engine, { permissionMode: 'allow-all', llmConnection: 'pi-api-key', workingDirectory: 'none', enabledSourceSlugs: [slug] })
        await owner.call('sessions:sendMessage', session.id, `CALL-THE-SOURCE: use the "${name}" source.`)
        await expect
          .poll(async () => (await owner.events('session:event')).map(a => a[0] as { sessionId?: string; type?: string }).some(e => e?.sessionId === session.id && e.type === 'complete'), { timeout: 180_000, intervals: [1000] })
          .toBe(true)
        return session.id
      }
      const callsOf = (view: Awaited<ReturnType<typeof fakeSignIn>>) => kind === 'mcp' ? view.toolCalls : view.apiCalls

      const { context, page: editor } = await personPage(() => browser.newContext(), 'editor@acme.test', workspaceAddress(org, workspace, sourceRoute(slug)))
      try {
        // The editor signs in through the popup; its tokens get a minute of life at the provider, so the runner
        // refreshes them before each use
        const panel = signIn(editor)
        await expect(panel).toHaveAttribute('data-state', 'signed-out', { timeout: 120_000 })
        const popupOpened = editor.waitForEvent('popup')
        await panel.getByTestId('source-sign-in-button').click()
        const popup = await popupOpened
        await popup.waitForURL(url => url.pathname === '/authorize', { timeout: 60_000 })
        const providerPage = new URL(popup.url())
        const state = providerPage.searchParams.get('state') ?? ''
        expect(state).not.toBe('')
        expect(state).not.toContain('ca1.')
        expect(providerPage.searchParams.get('redirect_uri')).toBe(`${new URL(stack.web).origin}/api/v1/oauth/source-callback`)
        await shortenFakeTokens(state, 60)
        await approve(popup)
        await expect(panel).toHaveAttribute('data-state', 'connected', { timeout: CONNECTED_WITHIN_MS })
        expect(await fakeSignIn(state)).toMatchObject({ status: 'active', tokenLifetimeSeconds: 60, exchanges: 1 })
        // The open page asks the source once or twice (its tools, its health), each time with a fresh token; it must not
        // go on asking, which a page that reloads its source after each refresh does
        const settled = await steady(async () => (await fakeSignIn(state)).refreshes, 10_000, { timeout: 40_000, what: 'how often the page renewed the token' })
        expect(settled).toBeLessThanOrEqual(3)

        // A chat calls the source's tool: the token was refreshed first, and nothing was refused
        const first = await chat()
        const used = await fakeSignIn(state)
        expect(used.refreshes).toBeGreaterThanOrEqual(1)
        expect(callsOf(used)).toBe(1)
        expect(used.refusedCalls).toBe(0)
        // (in another tab of the owner's: this one holds the owner's connection)
        const view = await page.context().newPage()
        await view.goto(workspaceAddress(org, workspace, sessionRoute(first)))
        await expect(view.getByText(kind === 'mcp' ? /The tool answered: .*no documents match in the fake MCP server/i : /The tool answered: .*no documents match in the fake API/i).first()).toBeVisible({ timeout: 60_000 })
        await view.close()

        // Signing out is the owner's: the editor's call is refused and the provider hears nothing
        expect(await runnerCall(editor, target, 'oauth:revoke', [{ sourceSlug: slug }])).toMatchObject({ kind: 'error', code: 'FORBIDDEN_ROLE' })
        expect((await fakeSignIn(state)).revocations).toBe(0)

        // The owner's Sign out (the editor has no such button) revokes the grant at the provider; the editor's page shows
        // the source signed out, not as an error
        await expect(editor.getByTestId('source-sign-out-button')).toHaveCount(0)
        const ownersPage = await page.context().newPage()
        await ownersPage.goto(workspaceAddress(org, workspace, sourceRoute(slug)))
        await ownersPage.getByTestId('source-sign-out-button').click({ timeout: 60_000 })
        await ownersPage.getByRole('dialog').getByRole('button', { name: en('web.sourceOAuth.signOut'), exact: true }).click()
        await expect(signIn(ownersPage)).toHaveAttribute('data-state', 'signed-out', { timeout: 30_000 })
        await expect(ownersPage.getByText(en('sourceInfo.connectionErrorTitle', { name }))).toHaveCount(0)
        await ownersPage.close()
        expect(await fakeSignIn(state)).toMatchObject({ status: 'revoked', revocations: 1 })
        expect(await connectionOf(owner, slug)).toBe('needs_auth')
        await expect(panel).toHaveAttribute('data-state', 'signed-out', { timeout: 30_000 })

        // A chat after it has no tool of the source, and no old token reaches the provider
        await chat()
        const after = await fakeSignIn(state)
        expect(callsOf(after)).toBe(1)
        expect(after.refusedCalls).toBe(0)
      } finally {
        await context.close()
      }
    })
  }

  test('from Approve to Connected under 3 s at p95 over 20 sign-ins (Chromium)', async ({ page, browser, browserName, org, fakeGithub, fakeModel, addMember }) => {
    test.skip(browserName !== 'chromium', 'the timing is measured once, in Chromium')
    test.setTimeout(600_000)
    const { workspace, slug } = await workspaceWithSource(page, org, { fakeGithub, model: fakeModel }, addMember)
    const { context, page: editor } = await personPage(() => browser.newContext(), 'editor@acme.test', workspaceAddress(org, workspace, sourceRoute(slug)))
    try {
      const panel = signIn(editor)
      await expect(panel).toHaveAttribute('data-state', 'signed-out', { timeout: 120_000 })
      const times: number[] = []
      for (let run = 0; run < 20; run++) {
        const popupOpened = editor.waitForEvent('popup')
        await panel.getByTestId('source-sign-in-button').click()
        await expect(panel).toHaveAttribute('data-state', 'running')
        const approvedAt = await approve(await popupOpened)
        await expect(panel).toHaveAttribute('data-state', 'connected', { timeout: 15_000 })
        times.push(Date.now() - approvedAt)
      }
      const sorted = [...times].sort((a, b) => a - b)
      const p95 = sorted[Math.ceil(0.95 * sorted.length) - 1]!
      test.info().annotations.push({ type: 'approve-to-connected-ms', description: `p50 ${sorted[9]} ms, p95 ${p95} ms, max ${sorted.at(-1)} ms (${times.join(', ')})` })
      console.log(`approve to Connected over 20 sign-ins: p50 ${sorted[9]} ms, p95 ${p95} ms, max ${sorted.at(-1)} ms`)
      expect(p95).toBeLessThan(CONNECTED_WITHIN_MS)
    } finally {
      await context.close()
    }
  })

  test('the popup is blocked: "Continue sign-in" opens the provider in a new tab, Approve ends at /oauth/done?result=ok, and the page shows Connected', async ({ page, browser, org, fakeGithub, fakeModel, addMember }) => {
    test.setTimeout(420_000)
    const { workspace, owner, slug } = await workspaceWithSource(page, org, { fakeGithub, model: fakeModel }, addMember)
    const { context, page: editor } = await personPage(() => browser.newContext(), 'editor@acme.test', workspaceAddress(org, workspace, sourceRoute(slug)), { blockPopups: true })
    try {
      const panel = signIn(editor)
      await expect(panel).toHaveAttribute('data-state', 'signed-out', { timeout: 120_000 })
      await panel.getByTestId('source-sign-in-button').click()
      const link = panel.getByTestId('source-sign-in-continue')
      await expect(link).toBeVisible({ timeout: 30_000 })
      await expect(panel.getByTestId('source-sign-in-blocked')).toContainText(en('web.sourceOAuth.popupBlocked'))
      await expect(panel.getByTestId('source-sign-in-waiting')).toHaveCount(0) // no window opened to finish in
      await expect(link).toHaveText(en('web.sourceOAuth.continue'))
      await expect(link).toHaveAttribute('rel', 'noopener noreferrer')
      await expect(link).toHaveAttribute('target', '_blank')
      // No error while it waits
      await expect(panel.getByTestId('source-sign-in-error')).toHaveCount(0)
      await axeAtBothWidths(editor)
      // The wait and its link survive the narrower layout
      await expect(panel).toHaveAttribute('data-state', 'running')
      await expect(link).toBeVisible()

      const tabOpened = context.waitForEvent('page')
      await link.click()
      const tab = await tabOpened
      await approve(tab)
      await tab.waitForURL(url => url.pathname === '/oauth/done', { timeout: 60_000 })
      expect(Object.fromEntries(new URL(tab.url()).searchParams)).toEqual({ result: 'ok', source: slug })
      await expect(panel).toHaveAttribute('data-state', 'connected', { timeout: 15_000 })
      expect(await connectionOf(owner, slug)).toBe('connected')
      // The tab closes itself where the browser lets it (Chromium does for a tab a link opened); otherwise it says so
      const closedOrSaysSo = async () => tab.isClosed() || await tab.locator('[data-oauth-done-close]').textContent({ timeout: 1_000 }).then(text => text === en('web.sourceOAuth.closeTab'), () => tab.isClosed())
      await expect.poll(closedOrSaysSo, { timeout: 10_000 }).toBe(true)
    } finally {
      await context.close()
    }
  })

  test('a sign-in that fails shows its words on the page, and Start over begins again', async ({ page, browser, browserName, org, fakeGithub, fakeModel, addMember }) => {
    test.setTimeout(420_000)
    const { workspace, slug } = await workspaceWithSource(page, org, { fakeGithub, model: fakeModel }, addMember)
    const { context, page: editor } = await personPage(() => browser.newContext(), 'editor@acme.test', workspaceAddress(org, workspace, sourceRoute(slug)))
    try {
      const panel = signIn(editor)
      await expect(panel).toHaveAttribute('data-state', 'signed-out', { timeout: 120_000 })
      const popupOpened = editor.waitForEvent('popup')
      await panel.getByTestId('source-sign-in-button').click()
      const popup = await popupOpened
      await popup.waitForURL(url => url.pathname === '/authorize', { timeout: 60_000 })
      await popup.getByRole('button', { name: 'Deny' }).click()
      await expect(panel.getByTestId('source-sign-in-error')).toBeVisible({ timeout: 30_000 })
      await expect(panel).toHaveAttribute('data-state', 'signed-out')
      await axeAtBothWidths(editor)
      await expect(panel.getByTestId('source-sign-in-error')).toBeVisible()

      // Sign in again and start over with the window still open: the same window comes to the provider's page of the new sign-in
      const openedAgain = editor.waitForEvent('popup')
      await panel.getByTestId('source-sign-in-button').click()
      const kept = await openedAgain
      await kept.waitForURL(url => url.pathname === '/authorize', { timeout: 60_000 })
      const firstAddress = kept.url()
      // Safari's engine cuts a window off from its tab once it shows another site: there Start over opens a new one
      const startedOver = browserName === 'webkit' ? editor.waitForEvent('popup') : Promise.resolve(kept)
      await panel.getByTestId('source-sign-in-restart').click()
      const again = await startedOver
      await again.waitForURL(url => url.pathname === '/authorize' && url.href !== firstAddress, { timeout: 30_000 })
      await again.getByRole('button', { name: 'Deny' }).click()
      await expect(panel.getByTestId('source-sign-in-error')).toBeVisible({ timeout: 30_000 })

      // Sign in again, close the window, Start over: a new window, and this one connects
      const lostOpened = editor.waitForEvent('popup')
      await panel.getByTestId('source-sign-in-button').click()
      const lost = await lostOpened
      await expect(panel.getByTestId('source-sign-in-error')).toHaveCount(0)
      await lost.waitForURL(url => url.pathname === '/authorize', { timeout: 60_000 })
      await lost.close()
      const freshOpened = editor.waitForEvent('popup')
      await panel.getByTestId('source-sign-in-restart').click()
      await approve(await freshOpened)
      await expect(panel).toHaveAttribute('data-state', 'connected', { timeout: 15_000 })
    } finally {
      await context.close()
    }
  })

  test('the in-chat sign-in card, with the popup blocked: Continue sign-in, Approve, Connected, and the waiting session continues', async ({ page, org, fakeGithub, scriptedModel, addMember, requestGuard, consoleGuard }) => {
    test.setTimeout(480_000)
    allowSourceIcons({ requestGuard, consoleGuard })
    let continued = false
    const model = await scriptedModel((body) => {
      const trigger = offeredToolName(body, /source_oauth_trigger$/)
      if (!trigger) return undefined
      const last = lastMessageRole(body)
      if (last === 'user' && lastUserText(body).includes('NEEDS-THE-DOCS')) {
        const slug = /slug "([^"]+)"/.exec(lastUserText(body))?.[1] ?? ''
        return { toolCalls: [{ name: trigger, arguments: { sourceSlug: slug } }] }
      }
      // The session goes on once the sign-in completed
      continued = true
      return { content: 'Signed in to the handbook; carrying on with the search.' }
    })
    await page.context().addInitScript(() => {
      window.open = () => null
    })
    const { workspace, owner, engine, slug } = await workspaceWithSource(page, org, { fakeGithub, model }, addMember)
    requestGuard.allow(PROVIDER_PAGE)

    const session = await owner.call<{ id: string }>('sessions:create', engine, { permissionMode: 'allow-all', llmConnection: 'pi-api-key', workingDirectory: 'none', enabledSourceSlugs: [slug] })
    await page.goto(workspaceAddress(org, workspace, sessionRoute(session.id)))
    const rpc: Rpc = await openRpc(page, { orgId: org.id, workspaceId: workspace.id })
    await engineWorkspace(rpc)
    await rpc.call('sessions:sendMessage', session.id, `NEEDS-THE-DOCS: sign in to the source with slug "${slug}".`)

    const signInButton = page.getByRole('button', { name: en('chat.authCard.signInWith', { provider: 'OAuth' }) })
    await expect(signInButton).toBeVisible({ timeout: 180_000 })
    // The agent pauses here. Whoever opens the chat now sees its step done, as this page does, and not at work for good
    const saved = await owner.call<{ messages: Array<{ role: string; toolStatus?: string }> }>('sessions:getMessages', session.id)
    expect(saved.messages.filter(({ role }) => role === 'tool').map(({ toolStatus }) => toolStatus)).toEqual(['completed'])
    // Beside the sign-in: everyone in the workspace will use it
    await expect(page.getByTestId('source-sign-in-shared').first()).toHaveText(en('web.sourceOAuth.sharedNotice'))
    await signInButton.click()
    const link = page.getByTestId('source-sign-in-continue')
    await expect(link).toBeVisible({ timeout: 30_000 })
    await axeAtBothWidths(page)
    // The wait survives the narrower layout
    await expect(link).toBeVisible()

    // Declined on the provider's page: the card says so and offers the sign-in again
    const declinedOpened = page.context().waitForEvent('page')
    await link.click()
    const declined = await declinedOpened
    await declined.getByRole('button', { name: 'Deny' }).click()
    await expect(page.getByTestId('auth-card-sign-in-error')).toHaveText(en('web.sourceOAuth.done.denied'), { timeout: 30_000 })
    await declined.close().catch(() => {})
    await signInButton.click()
    await expect(page.getByTestId('auth-card-sign-in-error')).toHaveCount(0)
    await expect(link).toBeVisible({ timeout: 30_000 })

    const tabOpened = page.context().waitForEvent('page')
    await link.click()
    const tab = await tabOpened
    await approve(tab)
    await tab.waitForURL(url => url.pathname === '/oauth/done', { timeout: 60_000 })
    expect(new URL(tab.url()).searchParams.get('result')).toBe('ok')
    await expect(page.getByText(en('chat.authCard.connected', { name: SOURCE_NAME }))).toBeVisible({ timeout: 15_000 })
    // (the guess at the person's next message, in the empty field, is made by the same script)
    await expect(page.getByRole('paragraph').filter({ hasText: 'Signed in to the handbook; carrying on with the search.' })).toBeVisible({ timeout: 120_000 })
    expect(continued).toBe(true)
    expect(await connectionOf(owner, slug)).toBe('connected')
    await tab.close().catch(() => {})
  })

  test('a host not on the allow-list: the page names it and says to ask an admin; once an admin allows it and the workspace restarts, the source connects', async ({ page, browser, org, fakeGithub, fakeModel, addMember, requestGuard, consoleGuard }) => {
    test.setTimeout(600_000)
    allowSourceIcons({ requestGuard, consoleGuard })
    // The owner signs in from this page: the provider's page opens on purpose
    requestGuard.allow(PROVIDER_PAGE)
    await allowFakeOAuth(org, [])
    const { workspace, slug } = await workspaceWithSource(page, org, { fakeGithub, model: fakeModel }, addMember, { allow: false })
    await page.goto(workspaceAddress(org, workspace, sourceRoute(slug)))
    const alert = page.getByTestId('source-not-reachable')
    await expect(alert).toBeVisible({ timeout: 120_000 })
    await expect(alert).toContainText(en('cloud.sources.notReachable'))
    await expect(alert.getByTestId('source-egress-refused')).toHaveText(en('cloud.sources.hostRefused', { host: FAKE_OAUTH_HOST }))
    await axeAtBothWidths(page)

    // The owner's add-source dialog (a request to the agent), open: axe at both widths
    await page.locator('[data-tutorial="add-source-button"]').click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await axeAtBothWidths(page)
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)

    // An admin allows it on Settings > Network access
    await addMember(org, 'admin@acme.test', 'admin')
    const { context, page: admin } = await personPage(() => browser.newContext(), 'admin@acme.test', networkPage(org))
    try {
      const hosts = admin.locator('[data-network-hosts]')
      await expect(hosts).toBeVisible()
      await hosts.fill(FAKE_OAUTH_HOST)
      await admin.locator('[data-network-save]').click()
      await expect(admin.getByText(en('web.settings.network.saved'))).toBeVisible()
    } finally {
      await context.close()
    }

    // The workspace restarts with the new list (away from its page, which would start it again at once)
    await page.goto('about:blank')
    await asOwner(org, client => client.call('workspaces.stop', { params: { orgId: org.id, workspaceId: workspace.id } }))
    await expect.poll(() => asOwner(org, async client => (await client.call('workspaces.get', { params: { orgId: org.id, workspaceId: workspace.id } })).workspace.state), { timeout: 120_000, intervals: [1_000] }).toBe('stopped')
    await page.goto(workspaceAddress(org, workspace, sourceRoute(slug)))
    const panel = signIn(page)
    await expect(panel).toHaveAttribute('data-state', 'signed-out', { timeout: 240_000 })
    await expect(page.getByTestId('source-not-reachable')).toHaveCount(0)

    const popupOpened = page.waitForEvent('popup')
    await panel.getByTestId('source-sign-in-button').click()
    await approve(await popupOpened)
    await expect(panel).toHaveAttribute('data-state', 'connected', { timeout: 15_000 })
  })

  test('no button leads to the runner\'s own settings files, which open in no browser', async ({ page, org, fakeGithub, fakeModel }) => {
    test.setTimeout(480_000)
    const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel })
    await page.goto(workspaceAddress(org, workspace, 'settings/mcp'))
    // A new workspace has no chat to lie under the Settings window: its page shows the same settings there
    const settings = page.getByRole('dialog', { name: en('sidebar.settings') })
    await expect(settings.getByTestId('mcp-edit-project')).toBeVisible({ timeout: 60_000 })
    await expect(page.getByTestId('mcp-edit-global')).toHaveCount(0)
    // The page may still be loading when the run deletes the organisation
    await page.goto('about:blank')
  })

  test('a stdio MCP server from the catalog, installed by the owner, starts inside the sandbox and lists its tools', async ({ page, org, fakeGithub, fakeModel }) => {
    test.setTimeout(480_000)
    const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel })
    const owner = await openRpc(page, { orgId: org.id, workspaceId: workspace.id })
    const engine = await engineWorkspace(owner)
    // The catalog's Fetch server runs with `uvx`, which the runner image has (it has no `npx`: a server that needs it
    // waits until the agent installs Node's npm in the workspace)
    const installed = await owner.call<{ success: boolean; sourceSlug?: string; error?: string }>('catalog:install', engine, 'nexgile', 'fetch')
    expect(installed, installed.error).toMatchObject({ success: true })
    const slug = installed.sourceSlug!
    // Started as Settings > MCP servers starts it (an editor may), inside the runner's sandbox; uvx fetches the package
    // through the egress gateway (pypi.org and files.pythonhosted.org are on every workspace's list)
    const started = await owner.call<{ ok: boolean; error?: string }>('mcpConfig:serverStart', engine, slug)
    const detail = () => owner.call<ServerDetail>('mcpConfig:serverDetail', engine, slug)
    const logs = async () => JSON.stringify((await detail()).logs.slice(0, 15))
    if (!started.ok) {
      // A TLS-inspecting proxy between this stack and pypi.org (a development network) is not a certificate the
      // sandbox trusts: the server started in the sandbox, and uv refused the proxy's certificate. The next test
      // covers the same path with a server that needs no download.
      const output = await logs()
      test.skip(output.includes('Running in the cloud sandbox') && output.includes('invalid peer certificate: UnknownIssuer'), 'pypi.org answers through a TLS-inspecting proxy here, whose certificate the sandbox does not trust')
      expect(started, `the server's output: ${output}`).toMatchObject({ ok: true })
    }
    await expect.poll(async () => (await detail()).tools.map(tool => tool.name), { timeout: 120_000, intervals: [2_000] }).toContain('fetch')
  })

  test('a stdio MCP server from the organisation\'s own registry starts inside the sandbox and lists its tools, with nothing to download', async ({ page, org, fakeGithub, fakeModel, consoleGuard }) => {
    test.setTimeout(300_000)
    const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel })
    const owner = await openRpc(page, { orgId: org.id, workspaceId: workspace.id })
    const engine = await engineWorkspace(owner)
    // The connected repository's folder, in the workspace (the sandbox's one writable place)
    const projects = await owner.call<Array<{ config: { workingDirectory?: string } }>>('projects:get', engine)
    const root = projects.map(project => project.config.workingDirectory).find(Boolean)
    expect(root, 'the connected repository\'s folder').toBeTruthy()
    // A registry is a JSON file or an address (Directory > Add registry); this one lists a server run by `node`,
    // which the runner image has, from a file in the workspace
    const folder = `${root}/e2e-registry`
    await owner.call('workbench:writeTextFile', `${folder}/notes-server.mjs`, NOTES_SERVER)
    await owner.call('workbench:writeTextFile', `${folder}/registry.json`, JSON.stringify({
      name: 'Acme tools',
      entries: [{ id: 'acme-notes', kind: 'mcp', name: 'Acme Notes', description: 'Searches the team\'s notes', publisher: 'Acme', mcp: { type: 'stdio', command: 'node', args: [`${folder}/notes-server.mjs`] } }],
    }))
    const view = await owner.call<{ settings: { registries: Array<{ id: string; name: string }> } }>('catalog:addRegistry', 'Acme tools', `${folder}/registry.json`)
    const registry = view.settings.registries.find(r => r.name === 'Acme tools')
    expect(registry).toBeDefined()

    const installed = await owner.call<{ success: boolean; sourceSlug?: string; error?: string }>('catalog:install', engine, registry!.id, 'acme-notes')
    expect(installed, installed.error).toMatchObject({ success: true })
    const slug = installed.sourceSlug!
    const started = await owner.call<{ ok: boolean; error?: string }>('mcpConfig:serverStart', engine, slug)
    const detail = () => owner.call<ServerDetail>('mcpConfig:serverDetail', engine, slug)
    expect(started, `the server's output: ${started.ok ? '' : JSON.stringify((await detail()).logs.slice(0, 15))}`).toMatchObject({ ok: true })
    await expect.poll(async () => (await detail()).tools.map(tool => tool.name), { timeout: 60_000, intervals: [1_000] }).toEqual(['search_notes'])
    // Started through the runner's launcher, inside the sandbox
    expect(JSON.stringify((await detail()).logs)).toContain('Running in the cloud sandbox')

    // Its details, opened in Settings while the connection is away, show its tools once it is back (#1116: they kept
    // "The connection to the workspace was interrupted" until they were closed and opened again)
    consoleGuard.allow(new RegExp(CONNECTION_LOST))
    // Chromium, of what the page sends between the break and the moment when it hears of it
    consoleGuard.allow('WebSocket is already in CLOSING or CLOSED state.')
    const sockets = await routeRunnerSockets(page)
    await page.goto(workspaceAddress(org, workspace, 'settings/mcp'))
    const row = page.locator(`[data-testid="mcp-server-row"][data-slug="${slug}"]`)
    await expect(row).toBeVisible({ timeout: 60_000 })
    sockets.refuse(4108)
    await sockets.closeOpen(4108)
    await row.getByTestId('mcp-server-expand').click()
    await holds(() => page.getByTestId('mcp-server-details').count(), 0, 1_500, 'no details while the connection is away')
    sockets.refuse(null)
    await expect(page.getByTestId('mcp-server-details').getByTestId('mcp-tool-row')).toContainText('search_notes', { timeout: 60_000 })
  })

  test('a chat with the source signed in from its page calls its tool @nightly', async ({ page, browser, org, fakeGithub, realModel, addMember }) => {
    test.setTimeout(600_000)
    const { workspace, owner, engine, slug } = await workspaceWithSource(page, org, { fakeGithub, model: { baseUrl: realModel.baseUrl, model: realModel.model } }, addMember)
    const { context, page: editor } = await personPage(() => browser.newContext(), 'editor@acme.test', workspaceAddress(org, workspace, sourceRoute(slug)))
    try {
      const panel = signIn(editor)
      await expect(panel).toHaveAttribute('data-state', 'signed-out', { timeout: 120_000 })
      const popupOpened = editor.waitForEvent('popup')
      await panel.getByTestId('source-sign-in-button').click()
      await approve(await popupOpened)
      await expect(panel).toHaveAttribute('data-state', 'connected', { timeout: CONNECTED_WITHIN_MS })
    } finally {
      await context.close()
    }
    const session = await owner.call<{ id: string }>('sessions:create', engine, { permissionMode: 'allow-all', llmConnection: 'pi-api-key', workingDirectory: 'none', enabledSourceSlugs: [slug] })
    await owner.call('sessions:sendMessage', session.id, `Use the search tool of the "${SOURCE_NAME}" source to search for "hosted sign-in", then tell me in one sentence exactly what the tool answered.`)
    await expect
      .poll(async () => (await owner.events('session:event')).map(a => a[0] as { sessionId?: string; type?: string }).some(e => e?.sessionId === session.id && e.type === 'complete'), { timeout: 300_000, intervals: [1000] })
      .toBe(true)
    const { messages = [] } = await owner.call<{ messages?: Array<{ role?: string; type?: string; content?: string; toolName?: string }> }>('sessions:getMessages', session.id)
    expect(messages.some(m => String(m.toolName ?? '').includes('search'))).toBe(true)
    expect(messages.filter(m => (m.role ?? m.type) === 'assistant').map(m => String(m.content ?? '')).join(' ')).toMatch(/no documents/i)
  })

  // WEB-16's replacement check (#442, Aryan's update of 9 Dec): a real MCP server without OAuth, used from a session on
  // a real model in the runner. DeepWiki's public server (streamable HTTP, no sign-in) is reached through the
  // workspace's egress gateway once Network access names its host.
  test('a real MCP server without OAuth (DeepWiki), allowed on Network access, is used by a chat on the real model in the runner @nightly', async ({ page, org, fakeGithub, realModel, requestGuard, consoleGuard }) => {
    test.setTimeout(600_000)
    allowSourceIcons({ requestGuard, consoleGuard })
    await allowFakeOAuth(org, [FAKE_OAUTH_HOST, 'mcp.deepwiki.com'])
    const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model: { baseUrl: realModel.baseUrl, model: realModel.model } })
    const owner = await openRpc(page, { orgId: org.id, workspaceId: workspace.id })
    const engine = await engineWorkspace(owner)
    const { slug } = await owner.call<{ slug: string }>('sources:create', engine, { name: 'DeepWiki', provider: 'deepwiki', type: 'mcp', mcp: { transport: 'http', url: 'https://mcp.deepwiki.com/mcp', authType: 'none' } })
    expect(await owner.call<{ allowed: string[]; refused: string[] }>('cloud-workspace:check-egress', { hosts: ['mcp.deepwiki.com'] })).toMatchObject({ allowed: ['mcp.deepwiki.com'], refused: [] })

    const session = await owner.call<{ id: string }>('sessions:create', engine, { permissionMode: 'allow-all', llmConnection: 'pi-api-key', workingDirectory: 'none', enabledSourceSlugs: [slug] })
    await owner.call('sessions:sendMessage', session.id, 'Use the read_wiki_structure tool of the "DeepWiki" source for the GitHub repository "modelcontextprotocol/typescript-sdk". Then name, in one sentence, two of the topics it listed, quoting them exactly.')
    await expect
      .poll(async () => (await owner.events('session:event')).map(a => a[0] as { sessionId?: string; type?: string }).some(e => e?.sessionId === session.id && e.type === 'complete'), { timeout: 420_000, intervals: [1000] })
      .toBe(true)
    const { messages = [] } = await owner.call<{ messages?: Array<{ role?: string; type?: string; content?: string; toolName?: string; toolResult?: string; isError?: boolean }> }>('sessions:getMessages', session.id)
    const calls = messages.filter(m => /read_wiki_structure/.test(String(m.toolName ?? '')))
    expect(calls.length, `tools used: ${messages.map(m => m.toolName).filter(Boolean).join(', ')}`).toBeGreaterThan(0)
    const result = calls.map(m => String(m.toolResult ?? m.content ?? '')).join('\n')
    expect(calls.some(m => m.isError)).toBe(false)
    expect(result.length).toBeGreaterThan(50)
    const reply = messages.filter(m => (m.role ?? m.type) === 'assistant').map(m => String(m.content ?? '')).join(' ')
    // The reply quotes topics the tool returned: at least one line of the result appears in it
    const topics = result.split('\n').map(line => line.replace(/^[\s#*\-\d.]+/, '').trim()).filter(line => line.length >= 4 && line.length <= 80)
    expect(topics.some(topic => reply.includes(topic)), `reply: ${reply.slice(0, 400)}`).toBe(true)
    test.info().annotations.push({ type: 'deepwiki-reply', description: reply.slice(0, 400) })
  })
})

test.describe('/oauth/done', () => {
  test('each result in words, never the code or the state; axe at 1280 and 390 px', async ({ page }) => {
    // Firefox lets a script close a tab with one page in its history, as the done page asks: this tab starts on
    // another page, so the done page stays to be read (and says the tab can be closed)
    await page.goto('data:text/html,<title>start</title>')
    for (const result of OAUTH_DONE_RESULTS) {
      await page.goto(`/oauth/done?result=${result}&source=docs&code=SECRET-CODE&state=SECRET-STATE`)
      const done = page.locator(`[data-oauth-done="${result}"]`)
      await expect(done.locator('h1')).toHaveText(en(`web.sourceOAuth.doneTitle.${result}`))
      await expect(done).toContainText(en(`web.sourceOAuth.done.${result}`))
      await expect(page.locator('[data-oauth-done-close]')).toHaveText(en('web.sourceOAuth.closeTab'))
      const text = await page.locator('body').innerText()
      expect(text).not.toContain('SECRET-CODE')
      expect(text).not.toContain('SECRET-STATE')
      await axeAtBothWidths(page)
    }
    // Anything else reads as an error
    await page.goto('/oauth/done?result=%3Cscript%3E')
    await expect(page.locator('[data-oauth-done="error"] h1')).toHaveText(en('web.sourceOAuth.doneTitle.error'))
  })
})

test.describe('Settings > Network access', () => {
  const hostsBox = (page: Page) => page.locator('[data-network-hosts]')
  const save = (page: Page) => page.locator('[data-network-save]')
  const faults = (page: Page) => page.locator('[data-network-faults] [data-network-fault]')

  async function egressAudit(org: TestOrg) {
    return asOwner(org, async client => [...(await client.call('audit.list', { params: { orgId: org.id }, query: { action: 'org.egress_changed', limit: 20 } })).items])
  }

  test('each wrong entry has its words before saving; Save waits for a change; a saved change is audited with the hosts added and removed', async ({ page, org }) => {
    await allowFakeOAuth(org, ['old.example.com'])
    await page.goto(networkPage(org))
    await expect(page.getByRole('heading', { name: en('web.settings.network.title') })).toBeVisible()
    await expect(hostsBox(page)).toHaveValue('old.example.com')
    await expect(save(page)).toBeDisabled()
    await axeAtBothWidths(page)

    const longName = `${'a'.repeat(63)}.${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(58)}.com`
    expect(longName).toHaveLength(254)
    await hostsBox(page).fill(['https://x.example.com', '10.0.0.1', '*.*.example.com', longName, 'api.example.com'].join('\n'))
    await expect(faults(page)).toHaveCount(4)
    const byLine = async (line: number) => faults(page).and(page.locator(`[data-line="${line}"]`))
    await expect(await byLine(1)).toHaveAttribute('data-network-fault', 'scheme')
    await expect(await byLine(1)).toContainText(en('web.settings.network.faultScheme'))
    await expect(await byLine(2)).toHaveAttribute('data-network-fault', 'address')
    await expect(await byLine(2)).toContainText(en('web.settings.network.faultAddress'))
    await expect(await byLine(3)).toHaveAttribute('data-network-fault', 'wildcard')
    await expect(await byLine(3)).toContainText(en('web.settings.network.faultWildcard'))
    await expect(await byLine(4)).toHaveAttribute('data-network-fault', 'tooLong')
    await expect(await byLine(4)).toContainText(en('web.settings.network.faultTooLong'))
    await expect(hostsBox(page)).toHaveAttribute('aria-invalid', 'true')
    await expect(save(page)).toBeDisabled()
    await axeAtBothWidths(page)

    // The 201st entry
    await hostsBox(page).fill(Array.from({ length: EGRESS_MAX_HOSTS + 1 }, (_, i) => `h${i}.example.com`).join('\n'))
    await expect(faults(page)).toHaveCount(1)
    await expect(faults(page)).toHaveAttribute('data-network-fault', 'tooMany')
    await expect(faults(page)).toHaveAttribute('data-line', String(EGRESS_MAX_HOSTS + 1))
    await expect(save(page)).toBeDisabled()

    // Discard clears invalid entries and returns focus without submitting the form.
    await page.getByRole('button', { name: en('web.settings.general.discard') }).click()
    await expect(hostsBox(page)).toHaveValue('old.example.com')
    await expect(hostsBox(page)).toBeFocused()
    await expect(faults(page)).toHaveCount(0)
    await expect(save(page)).toBeDisabled()

    // Back to the saved list: nothing to save
    await hostsBox(page).fill('old.example.com\n')
    await expect(faults(page)).toHaveCount(0)
    await expect(save(page)).toBeDisabled()

    // A preset and a change: saved, and audited with what was added and removed
    await hostsBox(page).fill('api.example.com')
    await page.locator('[data-network-preset="slack"]').click()
    await expect(hostsBox(page)).toHaveValue('api.example.com\nslack.com')
    await expect(page.locator('[data-network-preset="slack"]')).toBeDisabled()
    await expect(save(page)).toBeEnabled()
    await save(page).click()
    await expect(page.getByText(en('web.settings.network.saved'))).toBeVisible()
    await expect(save(page)).toBeDisabled()
    const saved = await asOwner(org, client => client.call('orgs.egress.get', { params: { orgId: org.id } }))
    expect(saved.allowedHosts).toEqual(['api.example.com', 'slack.com'])
    await expect.poll(async () => (await egressAudit(org)).length, { timeout: 10_000 }).toBeGreaterThanOrEqual(2)
    const [last] = await egressAudit(org)
    expect(last).toMatchObject({ action: 'org.egress_changed' })
    expect(JSON.stringify(last)).toContain('api.example.com')
    expect(JSON.stringify(last)).toContain('old.example.com')
  })

  test('two admins change the list at once: the second one gets the first one\'s hosts next to their own, and saves both', async ({ page, org, consoleGuard }) => {
    consoleGuard.allow(/409/)
    await allowFakeOAuth(org, ['old.example.com'])
    await page.goto(networkPage(org))
    await expect(hostsBox(page)).toHaveValue('old.example.com')
    await allowFakeOAuth(org, ['old.example.com', 'first.example.com'])
    await hostsBox(page).fill('second.example.com')
    await save(page).click()
    await expect(page.getByText(en('web.settings.network.merged'))).toBeVisible()
    await expect(hostsBox(page)).toHaveValue('first.example.com\nsecond.example.com')
    await save(page).click()
    await expect(page.getByText(en('web.settings.network.saved'))).toBeVisible()
    expect((await asOwner(org, client => client.call('orgs.egress.get', { params: { orgId: org.id } }))).allowedHosts).toEqual(['first.example.com', 'second.example.com'])
  })

  test('a list sent by hand with a wrong entry answers 400 naming it, and the page shows a refusal under the entry the server names', async ({ page, org, consoleGuard }) => {
    // By hand: the typed client would refuse the list before sending it
    const { request } = await signedInRequestContext(org.owner.email)
    try {
      const { csrfToken } = (await (await request.get(`${stack.web}/api/v1/me`)).json()) as { csrfToken: string }
      const put = async (allowedHosts: string[]) => {
        const res = await request.put(`${stack.web}/api/v1/orgs/${org.id}/settings/egress`, { headers: { origin: new URL(stack.web).origin, 'x-csrf-token': csrfToken }, data: { allowedHosts }, failOnStatusCode: false })
        return { status: res.status(), body: (await res.json()) as { error?: { code?: string; details?: Array<{ path?: string }> } } }
      }
      const longName = `${'a'.repeat(63)}.${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(58)}.com`
      for (const [bad, index] of [['https://x.example.com', 1], ['10.0.0.1', 0], ['*.*.example.com', 2], [longName, 1]] as const) {
        const hosts = ['ok.example.com', 'ok2.example.com', 'ok3.example.com']
        hosts[index] = bad
        const refused = await put(hosts)
        expect(refused.status, bad).toBe(400)
        expect(refused.body.error?.code, bad).toBe('validation_failed')
        expect(refused.body.error?.details?.map(d => d.path), bad).toContain(`body.allowedHosts.${index}`)
      }
      const tooMany = await put(Array.from({ length: EGRESS_MAX_HOSTS + 1 }, (_, i) => `h${i}.example.com`))
      expect(tooMany.status).toBe(400)
      expect(tooMany.body.error?.details?.map(d => d.path)).toContain('body.allowedHosts')
      // Nothing was saved
      expect((await asOwner(org, client => client.call('orgs.egress.get', { params: { orgId: org.id } }))).allowedHosts).toEqual([])
    } finally {
      await request.dispose()
    }

    // The page maps a server refusal to the entry `details[].path` names (here the second line)
    consoleGuard.allow(/status of 400/)
    await page.route(`**/api/v1/orgs/${org.id}/settings/egress`, route => route.request().method() === 'PUT'
      ? route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: { code: 'validation_failed', message: 'Request validation failed', requestId: 'req_e2e_400', details: [{ path: 'body.allowedHosts.1', message: 'Invalid' }] } }) })
      : route.fallback())
    await page.goto(networkPage(org))
    await hostsBox(page).fill('one.example.com\ntwo.example.com')
    await save(page).click()
    const server = page.locator('[data-network-fault="server"]')
    await expect(server).toHaveCount(1)
    await expect(server).toHaveAttribute('data-line', '2')
    await expect(server).toContainText('two.example.com')
    await axeAtBothWidths(page)
    // Changing that entry clears it
    await hostsBox(page).fill('one.example.com\nthree.example.com')
    await expect(server).toHaveCount(0)
  })

  test('editors and viewers cannot open the page, an editor\'s PUT answers 403, and another organisation gets 404', async ({ page, org, addMember }) => {
    for (const [email, role] of [['editor@acme.test', 'editor'], ['viewer@acme.test', 'viewer']] as const) {
      await addMember(org, email, role)
      await signInAs(page, email, `/o/${org.slug}/settings/general`)
      const nav = page.getByRole('navigation', { name: en('web.settings.navLabel') })
      await expect(nav.getByRole('link', { name: en('web.settings.git.title') })).toBeVisible()
      await expect(nav.getByRole('link', { name: en('web.settings.network.title') })).toHaveCount(0)
      await page.goto(networkPage(org))
      await expect(page.getByText(en('web.settings.notAllowed'))).toBeVisible()
      await expect(page.locator('[data-network-hosts]')).toHaveCount(0)
      const { request } = await signedInRequestContext(email)
      try {
        const { csrfToken } = (await (await request.get(`${stack.web}/api/v1/me`)).json()) as { csrfToken: string }
        const refused = await request.put(`${stack.web}/api/v1/orgs/${org.id}/settings/egress`, { headers: { origin: new URL(stack.web).origin, 'x-csrf-token': csrfToken }, data: { allowedHosts: ['x.example.com'] }, failOnStatusCode: false })
        expect(refused.status(), role).toBe(403)
        // They may still read it (`org.read`)
        expect((await platformClient(request).call('orgs.egress.get', { params: { orgId: org.id } })).allowedHosts).toEqual([])
      } finally {
        await request.dispose()
      }
    }
    const { request } = await signedInRequestContext('owner@globex.test')
    try {
      const hidden = await platformClient(request).call('orgs.egress.get', { params: { orgId: org.id } }).catch(e => e)
      expect(hidden).toMatchObject({ status: 404 })
    } finally {
      await request.dispose()
    }
  })
})
