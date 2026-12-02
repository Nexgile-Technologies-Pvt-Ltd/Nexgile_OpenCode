/**
 * WEB-06's AI connections in the browser on the local stack, with runner containers (`NEXGILE_DEV_RUNNERS=provider`;
 * the tests skip without them):
 *
 * - the owner's first open of a workspace with no connection: the provider list holds what a hosted runner can use,
 *   the rest (Qwen Code, the local model, the sign-ins not offered) in the closed "Only in the desktop app" disclosure
 *   with each reason; a base URL the cloud refuses (localhost, a private address, `http:`) shows its reason and keeps
 *   Finish disabled; the key field is kept from autofill and spelling services; the local stack's fake model address
 *   passes (`NEXGILE_WEB_PUBLIC_DEV_ENDPOINT_HOSTS`), and Finish adds the connection through the form: the runner
 *   tests it on the fake model and the app opens;
 * - Skip for now: the composer says a connection is needed and links to Settings > AI, where the owner adds one; a
 *   provider sign-in started anyway is refused by the runner (none is offered yet) and reads `web.flags.disabled`;
 * - an editor and a viewer: on a workspace with no connection, the owner's note and Continue to the workspace; on
 *   Settings > AI, the list read only with `cloud.ai.ownerManages` (an editor keeps Validate Connection), and a
 *   change sent anyway answers `FORBIDDEN_ROLE` with the owner's words in the toast.
 *
 * axe at 1280 and 390 px on the provider step (with the disclosure open and a refused address), the composer's
 * notice and Settings > AI as owner and as editor.
 */
import type { BrowserContext, Page } from '@playwright/test'
import type { Workspace } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test, type InstalledApp, type TestOrg } from './support/fixtures.ts'
import { signInAs } from './support/people.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { en } from './support/session-checks.ts'
import { grant } from './support/sources.ts'
import { addModelConnection, asOwner, deleteWorkspaces, runnerCall } from './support/workspace.ts'

const WIDE = { width: 1280, height: 900 }
const NARROW = { width: 390, height: 844 }
const MODEL_KEY = 'e2e-fake-model-key'

const workspaceAddress = (org: TestOrg, workspace: Pick<Workspace, 'id'>, route?: string) =>
  `/o/${org.slug}/agents/w/${workspace.id}${route ? `?route=${encodeURIComponent(route)}` : ''}`

/** Two frames: React has committed what the last event changed, and any animation it starts is running. */
const nextFrames = (page: Page) => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))

/**
 * axe at 1280 and 390 px on the page as it is, then back to 1280. A resize can switch the layout (Settings is a
 * dialog when wide and a page when narrow, which loads again), so each scan waits until a closing dialog is gone and
 * the page's reads are answered; the scan itself waits for running animations.
 */
async function axeAtBothWidths(page: Page): Promise<void> {
  for (const size of [WIDE, NARROW]) {
    await page.setViewportSize(size)
    await nextFrames(page)
    await expect(page.locator('[role="dialog"][data-state="closed"]')).toHaveCount(0)
    await settled(page)
    await nextFrames(page)
    await expectNoSeriousViolations(page)
  }
  await page.setViewportSize(WIDE)
}

async function createWorkspace(org: TestOrg, installed: InstalledApp): Promise<Workspace> {
  return asOwner(org, async client => (await client.call('workspaces.create', {
    params: { orgId: org.id },
    body: { name: 'hello-world', repositoryIds: [installed.repositories[0]!.id] },
  })).workspace)
}

/** On the workspace's start-up view as its owner: trusts the repository, and waits for the shared app. */
async function trustAndMount(page: Page): Promise<void> {
  const app = page.locator('[data-workspace-app]')
  const trust = page.locator('[data-trust]').first().getByRole('button', { name: en('cloud.trust.trust') })
  await expect(trust.or(app)).toBeVisible({ timeout: 120_000 })
  if (!(await app.isVisible())) await trust.click()
  await expect(app).toBeVisible({ timeout: 60_000 })
}

/** A person of the organisation in their own browser context, on `returnTo`. */
async function personPage(browserContext: () => Promise<BrowserContext>, email: string, returnTo: string): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browserContext()
  const page = await context.newPage()
  await page.setViewportSize(WIDE)
  await signInAs(page, email, returnTo)
  return { context, page }
}

/**
 * Waits until no call waits for the runner (the development build's call counter), so a page closed at the end of
 * a test leaves no read of Settings > AI to fail with "Connection lost".
 */
async function settled(page: Page): Promise<void> {
  await page.waitForFunction(() => ((window as unknown as { __nexgileWebPendingCalls?: () => unknown[] }).__nexgileWebPendingCalls?.() ?? []).length === 0, undefined, { timeout: 30_000 })
}

/** Settings opens as a dialog over the app (a `settings/…` address too). */
const settingsDialog = (page: Page) => page.getByRole('dialog', { name: en('sidebar.settings') })
const providerStep = (page: Page) => page.getByRole('heading', { name: en('onboarding.providerForm.title') })
const finish = (page: Page) => page.getByTestId('provider-finish')
const baseUrl = (page: Page) => page.locator('#base-url')

test.describe('AI connections in the cloud (WEB-06)', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  let installed: InstalledApp

  test.beforeEach(async ({ page, org, fakeGithub }) => {
    installed = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
    await page.setViewportSize(WIDE)
  })

  // The page leaves the app before its workspace's runner goes, so no read is cut off by the deletion
  test.afterEach(async ({ page, org }) => {
    await settled(page).catch(() => {})
    await page.goto('about:blank')
    await deleteWorkspaces(org)
  })

  test('the owner\'s first open: what a hosted runner can use, the rest under "Only in the desktop app"; refused addresses; Finish adds the connection through the form', async ({ page, org, scriptedModel }) => {
    test.setTimeout(420_000)
    // The fake model's address with a model of this test's own, whose requests keep their headers
    const model = await scriptedModel(() => undefined, { reply: 'Connected.' })
    const workspace = await createWorkspace(org, installed)
    await page.goto(workspaceAddress(org, workspace))
    await trustAndMount(page)
    await expect(providerStep(page)).toBeVisible({ timeout: 60_000 })

    // The disclosure: closed at first, each item with its reason once opened
    const group = page.getByTestId('desktop-only-group')
    const disclosure = group.getByRole('button', { name: en('cloud.ai.desktopOnly.title', { count: 4 }) })
    await expect(disclosure).toHaveAttribute('aria-expanded', 'false')
    await expect(group.locator('[data-desktop-only]').first()).toBeHidden()
    await disclosure.click()
    await expect(disclosure).toHaveAttribute('aria-expanded', 'true')
    const items = group.locator('[data-desktop-only]')
    await expect(items).toHaveCount(4)
    expect(await items.evaluateAll(nodes => nodes.map(node => node.getAttribute('data-desktop-only')))).toEqual(['claude', 'chatgpt', 'key:qwen-code', 'local'])
    await expect(group.locator('[data-desktop-only="key:qwen-code"]')).toContainText(en('cloud.ai.localCredentialFile'))
    await expect(group.locator('[data-desktop-only="claude"]')).toContainText(en('cloud.ai.signInNotOffered'))
    await expect(group.locator('[data-desktop-only="local"]')).toContainText(en('cloud.ai.localAddress'))
    await axeAtBothWidths(page)

    // The list: none of them; the API-key providers, LM Studio and LiteLLM among them
    await page.getByTestId('api-provider').click()
    const menu = page.getByRole('menu')
    await expect(menu.locator('[data-provider="key:deepseek"]')).toBeVisible()
    for (const id of ['claude', 'chatgpt', 'key:qwen-code', 'local']) await expect(menu.locator(`[data-provider="${id}"]`), id).toHaveCount(0)
    for (const id of ['key:lmstudio', 'key:litellm', 'key:custom']) await expect(menu.locator(`[data-provider="${id}"]`), id).toHaveCount(1)
    await menu.locator('[data-provider="key:lmstudio"]').click()
    // LM Studio: no localhost default address
    await expect(baseUrl(page)).toHaveValue('')
    await expect(finish(page)).toBeDisabled()

    // An OpenAI-compatible endpoint: each address the cloud refuses says why and keeps Finish disabled
    await page.getByTestId('api-provider').click()
    await page.getByRole('menu').locator('[data-provider="key:custom"]').click()
    // The form switches to the endpoint's layout (and clears the address) after the pick: type only once it has
    await expect(page.getByRole('button', { name: 'OpenAI Compatible', exact: true })).toBeVisible()
    await expect(baseUrl(page)).toHaveValue('')
    const key = page.locator('#api-key')
    await expect(key).toHaveAttribute('type', 'password')
    await expect(key).toHaveAttribute('autocomplete', 'off')
    await expect(key).toHaveAttribute('spellcheck', 'false')
    await key.fill(`  ${MODEL_KEY}\n`)
    await page.locator('#connection-default-model').fill(model.model)
    await expect(page.locator('#connection-default-model')).toHaveValue(model.model)
    const error = page.getByTestId('base-url-error')
    for (const [address, reason] of [
      ['http://localhost:1234/v1', 'cloud.ai.url.localAddress'],
      ['https://10.0.0.5/v1', 'cloud.ai.url.privateAddress'],
      ['http://api.example.com/v1', 'cloud.ai.url.notHttps'],
      ['https://user:secret@api.example.com/v1', 'cloud.ai.url.invalid'],
    ] as const) {
      await baseUrl(page).fill(address)
      await expect(error, address).toHaveAttribute('data-reason', reason)
      await expect(error).toContainText(en(reason))
      await expect(error).toContainText(en('cloud.ai.url.hint'))
      await expect(baseUrl(page)).toHaveAttribute('aria-invalid', 'true')
      await expect(finish(page)).toBeDisabled()
    }
    await baseUrl(page).fill(`https://api.example.com/${'a'.repeat(2048)}`)
    await expect(error).toHaveAttribute('data-reason', 'cloud.ai.url.tooLong')
    await axeAtBothWidths(page)

    // The local stack's fake model passes (development builds only), and Finish sends
    await baseUrl(page).fill(model.baseUrl)
    await expect(error).toHaveCount(0)
    await expect(finish(page)).toBeEnabled()
    await finish(page).click()
    const started = page.getByRole('button', { name: en('onboarding.welcome.getStarted') })
    await expect(started).toBeVisible({ timeout: 90_000 })
    await started.click()
    await expect(page.locator('[data-testid="project-name-menu"]')).toBeVisible({ timeout: 60_000 })
    await expect(page.getByTestId('no-connection-notice')).toHaveCount(0)
    // The runner tested the connection on the model with the key as typed, trimmed
    expect(model.requests.length).toBeGreaterThan(0)
    for (const request of model.requests) expect(request.headers.authorization).toBe(`Bearer ${MODEL_KEY}`)
  })

  test('Skip for now: the composer says a connection is needed and leads to Settings > AI, where the owner adds one', async ({ page, org }) => {
    test.setTimeout(300_000)
    const workspace = await createWorkspace(org, installed)
    await page.goto(workspaceAddress(org, workspace))
    await trustAndMount(page)
    await expect(providerStep(page)).toBeVisible({ timeout: 60_000 })
    await page.getByTestId('provider-skip').click()

    const notice = page.getByTestId('no-connection-notice')
    await expect(notice).toBeVisible({ timeout: 60_000 })
    await expect(notice).toContainText(en('cloud.ai.noConnection.owner'))
    await axeAtBothWidths(page)
    await notice.getByRole('button', { name: en('cloud.ai.noConnection.action') }).click()
    const settings = settingsDialog(page)
    await expect(settings.getByRole('button', { name: en('settings.ai.addConnection') })).toBeVisible({ timeout: 30_000 })
    await expect(settings.getByTestId('ai-settings-notice')).toHaveCount(0)
    await settled(page)

    // A sign-in started anyway (RUN-11 offers none yet): the runner refuses each with NOT_OFFERED_IN_CLOUD, the page
    // says web.flags.disabled, and a sign-in window it opened is closed again
    const popups: Page[] = []
    page.on('popup', popup => { popups.push(popup) })
    const answers = await page.evaluate(async () => {
      const api = (window as unknown as {
        electronAPI: {
          startClaudeOAuth(): Promise<unknown>
          exchangeClaudeCode(code: string, slug: string): Promise<unknown>
          startChatGptOAuth(slug: string): Promise<unknown>
          completeChatGptOAuthFromUrl(flowId: string, address: string): Promise<unknown>
          startCopilotOAuth(slug: string): Promise<unknown>
        }
      }).electronAPI
      return [
        await api.startClaudeOAuth(),
        await api.exchangeClaudeCode('pasted-code', 'claude-max'),
        await api.startChatGptOAuth('chatgpt-plus'),
        await api.completeChatGptOAuthFromUrl('flow-1', 'http://localhost:1455/auth/callback?code=c&state=s'),
        await api.startCopilotOAuth('github-copilot'),
      ]
    })
    expect(answers).toEqual(Array(5).fill({ success: false, error: en('web.flags.disabled') }))
    for (const popup of popups) await expect.poll(() => popup.isClosed()).toBe(true)
  })

  test('an editor and a viewer: the owner\'s note on a workspace with no connection; Settings > AI read only; a change sent anyway is refused in the owner\'s words', async ({ page, browser, org, fakeModel, addMember }) => {
    test.setTimeout(480_000)
    const workspace = await createWorkspace(org, installed)
    const editorId = await addMember(org, 'editor@acme.test', 'editor')
    const viewerId = await addMember(org, 'viewer@acme.test', 'viewer')
    await grant(org, workspace, editorId, 'editor')
    await grant(org, workspace, viewerId, 'viewer')
    await page.goto(workspaceAddress(org, workspace))
    await trustAndMount(page)
    await expect(providerStep(page)).toBeVisible({ timeout: 60_000 })

    // No connection yet: the editor reads why they cannot add one, and goes on to the workspace
    const { context: editorContext, page: editor } = await personPage(() => browser.newContext(), 'editor@acme.test', workspaceAddress(org, workspace))
    try {
      await expect(editor.locator('[data-workspace-app]')).toBeVisible({ timeout: 120_000 })
      await expect(editor.getByTestId('ai-owner-manages')).toHaveText(en('cloud.ai.ownerManages'), { timeout: 60_000 })
      await expect(editor.getByTestId('api-provider')).toHaveCount(0)
      await axeAtBothWidths(editor)
      await editor.getByRole('button', { name: en('cloud.ai.continueWithout') }).click()
      await expect(editor.getByTestId('no-connection-notice')).toContainText(en('cloud.ai.noConnection.member'), { timeout: 60_000 })

      // The owner adds one; the editor's Settings > AI shows it read only, with Validate Connection
      await addModelConnection(page, fakeModel)
      await editor.goto(workspaceAddress(org, workspace, 'settings/ai'))
      const settings = settingsDialog(editor)
      await expect(settings.getByTestId('ai-settings-notice')).toHaveText(en('cloud.ai.ownerManages'), { timeout: 60_000 })
      await expect(settings.getByRole('button', { name: en('settings.ai.addConnection') })).toHaveCount(0)
      const more = settings.getByRole('button', { name: en('common.more') }).first()
      await more.click()
      const items = editor.getByRole('menuitem')
      await expect(items.filter({ hasText: en('settings.ai.validateConnection') })).toHaveCount(1)
      await expect(items.filter({ hasText: en('common.rename') })).toHaveCount(0)
      await expect(items).toHaveCount(1)
      await editor.keyboard.press('Escape')
      await axeAtBothWidths(editor)

      // A change sent anyway: the runner refuses it, and the page says who can change connections
      const refused = await editor.evaluate(async () => {
        const api = (window as unknown as { electronAPI: { saveLlmConnection(connection: unknown): Promise<unknown> } }).electronAPI
        try {
          await api.saveLlmConnection({ slug: 'pi-api-key', name: 'Renamed' })
          return null
        } catch (error) {
          return (error as { code?: string }).code ?? 'no code'
        }
      })
      expect(refused).toBe('FORBIDDEN_ROLE')
      await expect(editor.locator('[data-sonner-toast]').filter({ hasText: en('cloud.ai.ownerManages') })).toHaveCount(1)
      const direct = await runnerCall(editor, { orgId: org.id, workspaceId: workspace.id }, 'LLM_Connection:getApiKey', ['pi-api-key'])
      expect(direct).toMatchObject({ kind: 'error', code: 'FORBIDDEN_ROLE' })
      await settled(editor)
    } finally {
      await editorContext.close()
    }

    // The viewer: the list with no menu at all
    const { context: viewerContext, page: viewer } = await personPage(() => browser.newContext(), 'viewer@acme.test', workspaceAddress(org, workspace, 'settings/ai'))
    try {
      const settings = settingsDialog(viewer)
      await expect(settings.getByTestId('ai-settings-notice')).toHaveText(en('cloud.ai.ownerManages'), { timeout: 120_000 })
      await expect(settings.getByRole('button', { name: en('settings.ai.addConnection') })).toHaveCount(0)
      await expect(settings.getByRole('button', { name: en('common.more') })).toHaveCount(0)
      await settled(viewer)
    } finally {
      await viewerContext.close()
    }

    // The owner's Settings > AI, opened from the app as a person does: Add connection, the menu, no note. The owner's
    // page mounted the app once the connection was added; its reads end before the page loads again
    await settled(page)
    await page.reload()
    await expect(page.locator('[data-testid="project-name-menu"]')).toBeVisible({ timeout: 60_000 })
    await settled(page)
    await page.getByRole('button', { name: en('sidebar.settings'), exact: true }).click()
    const settings = settingsDialog(page)
    await settings.getByRole('navigation').getByText(en('settings.ai.title'), { exact: true }).click()
    await expect(settings.getByRole('button', { name: en('settings.ai.addConnection') })).toBeVisible({ timeout: 60_000 })
    await expect(settings.getByTestId('ai-settings-notice')).toHaveCount(0)
    await expect(settings.getByRole('button', { name: en('common.more') }).first()).toBeVisible()
    await settled(page)
    await expectNoSeriousViolations(page)
  })
})
