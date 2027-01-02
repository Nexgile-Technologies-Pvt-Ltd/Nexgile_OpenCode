/**
 * WEB-06's AI connections in the browser on the local stack, with runner containers (`NEXGILE_DEV_RUNNERS=provider`;
 * the tests skip without them):
 *
 * - the owner's first open of a workspace with no connection: the provider list holds what a hosted runner can use,
 *   the rest (Qwen Code, the local model, the sign-ins not offered) in the closed "Only in the desktop app" disclosure
 *   with each reason; a base URL the cloud refuses (localhost, a private address, `http:`) shows its reason and keeps
 *   Finish disabled; the key field is kept from autofill and spelling services; the local stack's fake model address
 *   passes (`NEXGILE_WEB_PUBLIC_DEV_ENDPOINT_HOSTS`), and Finish adds the connection through the form with a key
 *   pasted with spaces and a newline: the runner tests it on the model with the key trimmed. Then Settings > AI: the
 *   connection is the default, Edit shows only the masked key (its last four characters) with Replace key, Validate
 *   Connection passes, Model Settings refreshes the models and saves, the provider has no usage line (as on the
 *   desktop; the runner answers `unsupported`); Add connection adds a second one through the same form, which becomes
 *   the default, and a new chat gets its scripted reply. No part of either key longer than its last four characters
 *   is in localStorage, sessionStorage, IndexedDB, the Cache API, the page's reports, platform-api's log (the gateway)
 *   or the logs of the workspace's containers (its runner and egress gateway);
 * - Skip for now: the composer says a connection is needed and links to Settings > AI, where a provider sign-in
 *   started anyway is refused by the runner (none is offered yet) and reads `web.flags.disabled`. Add connection: the
 *   provider list within 100 ms of the click; Finish disabled with no key or no address; a key of 4 KiB + 1 byte shows
 *   `cloud.ai.error.tooLong` and, sent by hand, gets the runner's "This value is too long." with nothing saved;
 *   `https://example.com/v1` passes the browser's check and Finish shows the runner's "Ask an organisation admin to
 *   allow example.com …"; a third connection test while two wait on the model shows `cloud.ai.error.tooManyTests`;
 *   one test's time over the runner's own is the gateway's overhead (under 2 s). The runner then goes away (the
 *   gateway's 4103) with the form filled in: the reconnecting banner shows, the typed values stay and the key is not
 *   in the browser's storage, and once back Finish adds the connection;
 * - a provider's 401 in a chat: the chat shows the status and the provider's words, the page stays usable, and the
 *   key is nowhere (the page, the browser's storage, the logs); a second workspace of the same person lists no
 *   connection and has no key, and there the Claude Agent SDK backend, on a connection to the desktop suite's fake
 *   Anthropic server (saved with `LLM_Connection:save`), answers a chat;
 * - an organisation that allows only its shared connections: the owner of a workspace without one reads on the first
 *   screen and at the message box to ask an admin, and the first screen goes on once an admin shares one;
 * - an editor and a viewer: on a workspace with no connection, the owner's note and Continue to the workspace; on
 *   Settings > AI, the list read only with `cloud.ai.ownerManages` (an editor keeps Validate Connection), and a
 *   change sent anyway (an editor's save, connection test aimed at a capture server, masked key read; a viewer's
 *   delete) answers `FORBIDDEN_ROLE` with the owner's words in the toast; the capture server gets no request and the
 *   owner's list no new connection.
 *
 * axe at 1280 and 390 px on the provider step (with the disclosure open and a refused address), the composer's
 * notice, Settings > AI's add-connection form, and Settings > AI as owner and as editor.
 *
 * Each key scan prints one `[web-06] key scan` line with what it read (for the issue's closing comment).
 */
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { BrowserContext, Page, WebSocketRoute } from '@playwright/test'
import type { Workspace } from '@nexgile/platform-client'
import { startFakeAnthropicServer } from '../../electron/e2e/support/fake-anthropic-server.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test, type InstalledApp, type TestOrg } from './support/fixtures.ts'
import { rescueCutLoads } from './support/load.ts'
import { signInAs } from './support/people.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { askedBy, gate, hasTools } from './support/scripted.ts'
import { browserStorageText, CONNECTION_LOST, en } from './support/session-checks.ts'
import { grant } from './support/sources.ts'
import { holds } from './support/waits.ts'
import { stack } from './support/stack.ts'
import { addConnectionThroughForm, addModelConnection, asOwner, createSettledWorkspace, deleteWorkspaces, runnerCall, settled, trustRepositories } from './support/workspace.ts'

const REPO_ROOT = join(import.meta.dirname, '..', '..', '..')
const PLATFORM_API_LOG = join(REPO_ROOT, 'infra', '.data', 'logs', 'platform-api.log')
const WIDE = { width: 1280, height: 900 }
const NARROW = { width: 390, height: 844 }
/** The runner's refusal of a public address the workspace's network rules do not allow (RUN-11 step 4). */
const EXAMPLE_REFUSAL = 'Ask an organisation admin to allow example.com in Settings > Network access.'
/** The page's WebSocket to the workspace's runner (through the gateway). */
const RPC = /\/api\/v1\/orgs\/[^/]+\/workspaces\/[^/]+\/rpc(\?|$)/

/**
 * A key of the shape providers give, new for each test (the fake models accept any key; nothing secret about it).
 * Its fixed start has no `eb06-`: the ids in the logs, which are searched for parts of the key, may have it.
 */
const newKey = () => `sk-web06_${randomBytes(24).toString('base64url')}`

const workspaceAddress = (org: TestOrg, workspace: Pick<Workspace, 'id'>, route?: string) =>
  `/o/${org.slug}/agents/w/${workspace.id}${route ? `?route=${encodeURIComponent(route)}` : ''}`

/** A picture for the issue's record, in the test's output folder. */
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) })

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

/**
 * axe on Settings > AI's add-connection form at 1280 and 390 px, after `prepare` at each width. Settings is a dialog
 * when wide and a page when narrow: a resize can close it, and then `reopen` opens it again as a person would, and Add
 * connection the form. Ends at 1280 px with the form open.
 */
async function axeAddConnection(page: Page, reopen: () => Promise<void>, prepare: () => Promise<void>): Promise<void> {
  const setup = page.getByTestId('connection-setup')
  const add = page.getByTestId('add-connection')
  const openForm = async () => {
    await expect(page.locator('[role="dialog"][data-state="closed"]')).toHaveCount(0)
    await settled(page)
    if (await setup.isVisible()) return
    if (!(await add.isVisible())) {
      await reopen()
      await expect(add).toBeVisible({ timeout: 60_000 })
      await settled(page)
    }
    await add.click()
    await expect(setup.getByTestId('api-provider')).toBeVisible({ timeout: 30_000 })
  }
  for (const size of [WIDE, NARROW]) {
    await page.setViewportSize(size)
    await nextFrames(page)
    await openForm()
    await prepare()
    await nextFrames(page)
    await expectNoSeriousViolations(page)
  }
  await page.setViewportSize(WIDE)
  await nextFrames(page)
  await openForm()
}

async function createWorkspace(org: TestOrg, installed: InstalledApp): Promise<Workspace> {
  return createSettledWorkspace(org, { name: 'hello-world', repositoryIds: [installed.repositories[0]!.id] })
}

/** On the workspace's start-up view as its owner: waits for the shared app, and trusts the repository. */
async function trustAndMount(page: Page): Promise<void> {
  const app = page.locator('[data-workspace-app]')
  await expect(app).toBeVisible({ timeout: 120_000 })
  await trustRepositories(page)
}

/** A person of the organisation in their own browser context, on `returnTo`. */
async function personPage(browserContext: () => Promise<BrowserContext>, email: string, returnTo: string): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browserContext()
  const page = await context.newPage()
  rescueCutLoads(page)
  await page.setViewportSize(WIDE)
  await signInAs(page, email, returnTo)
  return { context, page }
}

/** Settings opens as a dialog over the app (a `settings/…` address too). */
const settingsDialog = (page: Page) => page.getByRole('dialog', { name: en('sidebar.settings') })
const providerStep = (page: Page) => page.getByRole('heading', { name: en('onboarding.providerForm.title') })
const finish = (page: Page) => page.getByTestId('provider-finish')
const baseUrl = (page: Page) => page.locator('#base-url')

/** The provider menu's "OpenAI compatible", once the form has switched to the endpoint's layout (it clears the address). */
async function pickOpenAiCompatible(page: Page): Promise<void> {
  await page.getByTestId('api-provider').click()
  await page.getByRole('menu').locator('[data-provider="key:custom"]').click()
  await expect(page.getByRole('button', { name: 'OpenAI Compatible', exact: true })).toBeVisible()
  await expect(baseUrl(page)).toHaveValue('')
}

/** Opens Settings > AI from the app as a person does (the sidebar's Settings, then AI). */
async function openAiSettings(page: Page) {
  await page.getByRole('button', { name: en('sidebar.settings'), exact: true }).click()
  const settings = settingsDialog(page)
  await settings.getByRole('navigation').getByText(en('settings.ai.title'), { exact: true }).click()
  await expect(settings.getByTestId('add-connection')).toBeVisible({ timeout: 60_000 })
  return settings
}

interface ConnectionSummary {
  slug: string
  name: string
  isDefault: boolean
  modelSettings?: { consecutiveMistakeLimit?: number }
}

/** The workspace's connections as the page reads them (`LLM_Connection:listWithStatus`). */
async function connections(page: Page): Promise<ConnectionSummary[]> {
  return page.evaluate(async () => {
    const api = (window as unknown as { electronAPI: { listLlmConnectionsWithStatus(): Promise<ConnectionSummary[]> } }).electronAPI
    return (await api.listLlmConnectionsWithStatus()).map(c => ({ slug: c.slug, name: c.name, isDefault: c.isDefault, modelSettings: c.modelSettings }))
  })
}

/**
 * A connection's row in Settings > AI, by its name (the label holds the name, the badge and the usage line); the
 * Default group's Connection row shows the name too, in its menu button, and has no ··· menu.
 */
const connectionRow = (scope: ReturnType<typeof settingsDialog>, name: string) =>
  scope.locator('[data-layout="settings-row"]')
    .filter({ has: scope.page().getByText(name, { exact: true }) })
    .filter({ has: scope.page().getByRole('button', { name: en('common.more') }) })

/** Picks `item` from a connection row's ··· menu. */
async function fromRowMenu(page: Page, row: ReturnType<typeof connectionRow>, item: string): Promise<void> {
  const entry = page.getByRole('menuitem').filter({ hasText: item })
  // A row that has just changed (Validate's state, a refresh of the list) can close its menu as it opens: open again
  await expect(async () => {
    if (!(await entry.isVisible())) await row.getByRole('button', { name: en('common.more') }).click()
    await entry.click({ timeout: 2_000 })
  }).toPass({ timeout: 30_000 })
}

/** A new chat in the project, its composer ready. */
async function newChat(page: Page): Promise<void> {
  await page.getByTestId('project-threads-button').click()
  await page.getByTestId('threads-panel-new-chat').click()
  const composer = page.locator('[contenteditable="true"]').first()
  await expect(composer).toBeVisible({ timeout: 30_000 })
  // Session details opens beside a new chat and lies over the transcript once a plan preview takes the side
  const details = page.getByRole('button', { name: en('sessionDetails.close') })
  if (await details.isVisible()) await details.click()
}

/** Types `text` into the open chat's composer and sends it. */
async function send(page: Page, text: string): Promise<void> {
  await page.locator('[contenteditable="true"]').first().click()
  await page.keyboard.type(text)
  await page.getByRole('button', { name: en('shortcuts.sendMessage') }).click()
}

/** The chat's answers that hold `text` (a finished answer has a message id). */
const answer = (page: Page, text: string | RegExp) => page.locator('[data-message-id]').filter({ hasText: text })

/** The shared app's transport banner, while it reconnects or after it gave a try up. */
const transportBanner = (page: Page) => page.getByText(new RegExp(`^(${en('transport.cloud.reconnecting')}|${en('transport.cloud.failed')})$`))

/**
 * Routes the page's runner sockets through the test, each forwarded to the gateway. `runnerAway` closes the open ones
 * with the gateway's 4103 (`runner_disconnected`) and, until `runnerBack`, holds each new one unanswered, as the gateway
 * does while it waits for a runner (`ensureRunner`); `runnerBack` closes the held ones with 4103 again, so the page
 * reconnects at once to the runner. (A gateway that refused every reconnect with 4103 would show WEB-05's error screen
 * after 10 closes in a row, which is its own test.)
 */
async function routeRunnerSockets(page: Page) {
  type Routed = { page: WebSocketRoute; server: WebSocketRoute }
  const state = { away: false, open: [] as Routed[], held: [] as WebSocketRoute[] }
  await page.routeWebSocket(RPC, (ws) => {
    if (state.away) {
      state.held.push(ws)
      return
    }
    const server = ws.connectToServer()
    const routed = { page: ws, server }
    state.open.push(routed)
    // With these handlers set, Playwright forwards no close by itself: each side's close is passed on here, so the
    // gateway and the runner never keep a connection the page has left (the runner would answer it, not the page)
    server.onClose((code, reason) => { void ws.close({ code, reason }) })
    ws.onClose((code, reason) => {
      state.open = state.open.filter(s => s !== routed)
      void server.close({ code, reason })
    })
  })
  return {
    async runnerAway() {
      state.away = true
      for (const { page: ws, server } of state.open.splice(0)) {
        await ws.close({ code: 4103, reason: 'runner_closed' })
        await server.close({ code: 1001, reason: 'test: the runner goes away' })
      }
    },
    async runnerBack() {
      state.away = false
      for (const ws of state.held.splice(0)) await ws.close({ code: 4103, reason: 'runner_closed' })
    },
  }
}

/** The offsets in `key` of each part longer than its last four characters (a 5-character window) found in `text`. */
function keyPartsIn(text: string, key: string): number[] {
  const found: number[] = []
  for (let i = 0; i + 5 <= key.length; i++) if (text.includes(key.slice(i, i + 5))) found.push(i)
  return found
}

function platformApiLogSize(): number | null {
  return existsSync(PLATFORM_API_LOG) ? statSync(PLATFORM_API_LOG).size : null
}

/** What platform-api (the gateway, PLT-08) wrote to its log after `from` bytes; null when the stack keeps none here. */
function platformApiLogFrom(from: number | null): string | null {
  if (from === null || !existsSync(PLATFORM_API_LOG)) return null
  const text = readFileSync(PLATFORM_API_LOG)
  return text.subarray(Math.min(from, text.length)).toString('utf8')
}

/**
 * The logs of the workspace's containers (its runner and RUN-09's egress gateway, labelled `nexgile.workspace`),
 * stdout and stderr; null without Docker (a stack the test does not run, such as staging).
 */
function containerLogs(workspaceId: string): { containers: number; text: string } | null {
  const listed = spawnSync('docker', ['ps', '-aq', '--filter', `label=nexgile.workspace=${workspaceId}`], { encoding: 'utf8' })
  if (listed.error || listed.status !== 0) return null
  const ids = listed.stdout.split('\n').map(line => line.trim()).filter(Boolean)
  const text = ids.map((id) => {
    const logs = spawnSync('docker', ['logs', id], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
    return `${logs.stdout ?? ''}\n${logs.stderr ?? ''}`
  }).join('\n')
  return { containers: ids.length, text }
}

/** The Cache API's request URLs and answer bodies, as one text. */
async function cacheText(page: Page): Promise<string> {
  return page.evaluate(async () => {
    if (typeof caches === 'undefined') return ''
    const parts: string[] = []
    for (const name of await caches.keys()) {
      const cache = await caches.open(name)
      for (const request of await cache.keys()) {
        const found = await cache.match(request)
        parts.push(`${name} ${request.url} ${found ? await found.text() : ''}`)
      }
    }
    return parts.join('\n')
  })
}

/** What the page kept to report (the development build's copies of the crash reporter's reports and breadcrumbs). */
async function pageReports(page: Page): Promise<string> {
  return page.evaluate(() => {
    const own = window as unknown as { __nexgileWorkspaceReports?: unknown[]; __nexgileSettingsReports?: unknown[] }
    return JSON.stringify([own.__nexgileWorkspaceReports ?? [], own.__nexgileSettingsReports ?? []])
  })
}

/**
 * No part of any of `keys` longer than its last four characters in what the browser keeps (localStorage,
 * sessionStorage, IndexedDB, the Cache API), the page's reports, the page itself (`withPage`), platform-api's log
 * since `logFrom`, and the logs of `workspaceIds`' containers. Prints what it read.
 */
async function expectKeysNowhere(page: Page, keys: string[], scope: { logFrom: number | null; workspaceIds: string[]; withPage?: boolean; label: string }): Promise<void> {
  const places: Array<{ where: string; text: string }> = [
    { where: 'browser storage (localStorage, sessionStorage, IndexedDB)', text: await browserStorageText(page) },
    { where: 'the Cache API', text: await cacheText(page) },
    { where: 'the page\'s reports', text: await pageReports(page) },
  ]
  if (scope.withPage) places.push({ where: 'the page', text: `${await page.content()}\n${await page.locator('body').innerText()}` })
  const gatewayLog = platformApiLogFrom(scope.logFrom)
  if (gatewayLog !== null) places.push({ where: 'platform-api\'s log (the gateway)', text: gatewayLog })
  let containers = 0
  for (const id of scope.workspaceIds) {
    const logs = containerLogs(id)
    if (!logs) continue
    containers += logs.containers
    places.push({ where: `the logs of workspace ${id}'s containers`, text: logs.text })
  }
  const found = places.flatMap(place => keys.flatMap((key, k) => {
    const parts = keyPartsIn(place.text, key)
    return parts.length ? [`${place.where}: key ${k + 1}, parts at ${parts.join(', ')}`] : []
  }))
  const bytes = (where: string) => Buffer.byteLength(places.filter(p => p.where.startsWith(where)).map(p => p.text).join(''))
  console.log(`[web-06] key scan (${scope.label}, ${test.info().project.name}): ${found.length} matches for ${keys.length} key(s) in every 5-character part; read ${bytes('browser storage')} bytes of browser storage, ${bytes('the Cache API')} of the Cache API, ${bytes('the page\'s reports')} of the page's reports${scope.withPage ? `, ${bytes('the page')} of the page` : ''}, ${gatewayLog === null ? 'no platform-api log' : `${bytes('platform-api')} of platform-api's log`}, ${containers} container log(s) (${bytes('the logs of')} bytes)`)
  expect(found, 'a part of a key longer than its last four characters').toEqual([])
  if (runnerContainers() && scope.workspaceIds.length) expect(containers, 'the workspace\'s containers were found for the log scan').toBeGreaterThan(0)
}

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

  test('the owner\'s first open: what a hosted runner can use, the rest under "Only in the desktop app"; refused addresses; Finish adds the connection through the form; Settings > AI: masked key, Validate, model settings, a second connection made the default answers a chat; no part of a key in the browser or the logs', async ({ page, org, scriptedModel }) => {
    test.setTimeout(600_000)
    const logFrom = platformApiLogSize()
    const firstKey = newKey()
    const secondKey = newKey()
    const firstReply = 'The first connection answered.'
    const secondReply = 'The default connection answered.'
    // Two models of this test's own behind the fake model's address: each answers a chat's turn with its own words,
    // anything else (the connection test, titles) with "Connected.", and keeps the requests' headers
    const chatReply = (text: string) => (body: unknown) => (askedBy(body) === 'chat' && hasTools(body) ? { content: text } : undefined)
    const model = await scriptedModel(chatReply(firstReply), { reply: 'Connected.' })
    const second = await scriptedModel(chatReply(secondReply), { reply: 'Connected.' })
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
    await shot(page, 'onboarding-only-in-the-desktop-app')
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
    await pickOpenAiCompatible(page)
    const key = page.locator('#api-key')
    await expect(key).toHaveAttribute('type', 'password')
    await expect(key).toHaveAttribute('autocomplete', 'new-password')
    await expect(key).toHaveAttribute('spellcheck', 'false')
    // Pasted with spaces and a newline around it
    await key.fill(`  ${firstKey}\n`)
    await page.locator('#connection-default-model').fill(model.model)
    await expect(page.locator('#connection-default-model')).toHaveValue(model.model)
    const error = page.getByTestId('base-url-error')
    for (const [address, reason] of [
      ['http://localhost:1234/v1', 'cloud.ai.url.localAddress'],
      ['https://10.0.0.5/v1', 'cloud.ai.url.privateAddress'],
      ['https://192.168.1.10/v1', 'cloud.ai.url.privateAddress'],
      ['http://api.example.com/v1', 'cloud.ai.url.notHttps'],
      ['http://example.com/v1', 'cloud.ai.url.notHttps'],
      ['https://user:secret@api.example.com/v1', 'cloud.ai.url.invalid'],
    ] as const) {
      await baseUrl(page).fill(address)
      await expect(error, address).toHaveAttribute('data-reason', reason)
      await expect(error).toContainText(en(reason))
      await expect(error).toContainText(en('cloud.ai.url.hint'))
      await expect(baseUrl(page)).toHaveAttribute('aria-invalid', 'true')
      await expect(finish(page)).toBeDisabled()
      if (address === 'http://localhost:1234/v1') await shot(page, 'refused-base-url-localhost')
    }
    await baseUrl(page).fill(`https://api.example.com/${'a'.repeat(2048)}`)
    await expect(error).toHaveAttribute('data-reason', 'cloud.ai.url.tooLong')
    await expect(finish(page)).toBeDisabled()
    await axeAtBothWidths(page)
    // Nothing of the refused addresses was sent to the runner's model
    expect(model.requests).toHaveLength(0)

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
    for (const request of model.requests) expect(request.headers.authorization).toBe(`Bearer ${firstKey}`)
    await settled(page)

    // Settings > AI: the one connection, the default; no usage line for a provider that has none (as on the desktop)
    const settings = await openAiSettings(page)
    const [first] = await connections(page)
    expect(first).toMatchObject({ isDefault: true })
    const firstRow = connectionRow(settings, first!.name)
    await expect(firstRow).toHaveCount(1)
    await expect(firstRow.getByText(en('common.default'), { exact: true })).toBeVisible()
    await expect(settings.getByTestId(`provider-usage-${first!.slug}`)).toHaveCount(0)
    const usage = await page.evaluate(slug => (window as unknown as { electronAPI: { getLlmConnectionUsage(slug: string): Promise<unknown> } }).electronAPI.getLlmConnectionUsage(slug), first!.slug)
    expect(usage).toEqual({ ok: false, code: 'unsupported' })

    // Edit: only the masked key (the provider's prefix, then the last four characters), with Replace key
    await fromRowMenu(page, firstRow, en('common.edit'))
    const masked = settings.getByTestId('masked-api-key')
    await expect(masked).toBeVisible({ timeout: 30_000 })
    const maskedText = (await masked.innerText()).trim()
    expect(maskedText.endsWith(firstKey.slice(-4))).toBe(true)
    expect(maskedText).toContain('••')
    expect(keyPartsIn(maskedText, firstKey.slice(7, -4))).toEqual([])
    await expect(settings.getByTestId('replace-api-key')).toHaveText(en('cloud.ai.replaceKey'))
    await expect(settings.locator('#api-key')).toHaveCount(0)
    await shot(page, 'settings-ai-owner-masked-key')
    await settings.getByTestId('connection-setup-close').click()
    await expect(settings.getByTestId('connection-setup')).toHaveCount(0)

    // Validate Connection: the runner tests the saved connection
    const askedBefore = model.requests.length
    await fromRowMenu(page, firstRow, en('settings.ai.validateConnection'))
    await expect(firstRow).toContainText(en('settings.ai.connectionValid'), { timeout: 60_000 })
    // "Valid" is what the provider said to the saved key, never a guess (#1151)
    expect(model.requests.length).toBeGreaterThan(askedBefore)

    // Model Settings: Refresh Models (the provider's model list, fetched by the runner), then a change saved
    await fromRowMenu(page, firstRow, en('settings.ai.profiles.modelSettings.open'))
    const modelSettings = page.getByTestId('profile-model-settings')
    await expect(modelSettings).toBeVisible()
    await modelSettings.getByRole('button', { name: en('settings.ai.profiles.modelSettings.refreshModels') }).click()
    await expect(modelSettings.getByText(en('settings.ai.profiles.modelSettings.refreshModelsDone'))).toBeVisible({ timeout: 60_000 })
    // A refused number is said beside Save, in sight of the field that is wrong
    await modelSettings.locator('#profile-rate-limit').fill('-5')
    await modelSettings.getByRole('button', { name: en('common.save'), exact: true }).click()
    await expect(modelSettings.getByRole('alert')).toBeInViewport({ ratio: 1 })
    await modelSettings.locator('#profile-rate-limit').fill('')
    await modelSettings.locator('#profile-mistake-limit').fill('7')
    await modelSettings.getByRole('button', { name: en('common.save'), exact: true }).click()
    await expect(modelSettings).toHaveCount(0)
    await expect.poll(async () => (await connections(page)).find(c => c.slug === first!.slug)?.modelSettings?.consecutiveMistakeLimit).toBe(7)
    await settled(page)

    // Add connection: the second one, through the same form; it becomes the default
    await settings.getByTestId('add-connection').click()
    // #1263: what is typed in the open list goes to its search, in the Settings dialog too
    await page.getByTestId('api-provider').click()
    await expect(page.getByRole('menu').getByPlaceholder(en('apiSetup.provider.searchProviders'))).toBeFocused()
    await page.keyboard.type('compatible')
    await expect(page.getByRole('menu').locator('[data-provider]')).toHaveCount(1)
    await expect(page.getByRole('menu').locator('[data-provider="key:custom"]')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('menu')).toHaveCount(0)
    await expect(settings.getByTestId('connection-setup')).toBeVisible()
    await addConnectionThroughForm(page, second, { key: secondKey })
    await expect.poll(async () => (await connections(page)).filter(c => c.isDefault).map(c => c.slug), { timeout: 30_000 }).not.toEqual([first!.slug])
    const all = await connections(page)
    expect(all).toHaveLength(2)
    const made = all.find(c => c.isDefault)!
    expect(made.slug).not.toBe(first!.slug)
    await expect(connectionRow(settings, made.name).getByText(en('common.default'), { exact: true })).toBeVisible({ timeout: 30_000 })
    await expect(firstRow.getByText(en('common.default'), { exact: true })).toHaveCount(0)
    await shot(page, 'settings-ai-owner')
    for (const request of second.requests) expect(request.headers.authorization).toBe(`Bearer ${secondKey}`)
    await settled(page)
    await page.keyboard.press('Escape')
    await expect(settingsDialog(page)).toHaveCount(0)

    // A new chat starts on the default connection: the second model answers it, the first gets no chat
    await newChat(page)
    await send(page, 'Which connection answers?')
    await expect(answer(page, secondReply)).toHaveCount(1, { timeout: 120_000 })
    await shot(page, 'chat-on-the-default-connection')
    expect(model.requests.filter(r => askedBy(r.body) === 'chat' && hasTools(r.body))).toHaveLength(0)
    await settled(page)

    // axe on the owner's Settings > AI with its two connections, opened by its address at 390 px, then at 1280 px. One
    // load at each width: a resize right after a load mounts the screens again and sends their reads a second time on
    // the same connection, which can pass the gateway's burst of 200 messages (4105)
    const body = page.locator('body')
    for (const size of [NARROW, WIDE]) {
      await page.setViewportSize(size)
      await page.goto(workspaceAddress(org, workspace, 'settings/ai'))
      await expect(connectionRow(body, made.name).getByText(en('common.default'), { exact: true })).toBeVisible({ timeout: 60_000 })
      await expect(connectionRow(body, first!.name)).toHaveCount(1)
      await settled(page)
      await nextFrames(page)
      await expectNoSeriousViolations(page)
    }

    // Neither key, nor any part of one longer than its last four characters, in the browser or the logs
    await expectKeysNowhere(page, [firstKey, secondKey], { logFrom, workspaceIds: [workspace.id], label: 'two connections saved, a chat answered' })
  })

  test('editing a connection: Refresh Models asks with the saved key; another provider asks for a key of its own, and the connection\'s own provider has the saved one again', async ({ page, org, scriptedModel }) => {
    test.setTimeout(300_000)
    const model = await scriptedModel(() => undefined, { reply: 'Connected.' })
    const workspace = await createWorkspace(org, installed)
    await page.goto(workspaceAddress(org, workspace))
    await trustAndMount(page)
    await expect(providerStep(page)).toBeVisible({ timeout: 60_000 })

    // Requesty, whose models are fetched from its address: here the fake model's
    await page.getByTestId('api-provider').click()
    await page.getByRole('menu').locator('[data-provider="key:requesty"]').click()
    await page.locator('#api-key').fill(newKey())
    await page.getByTestId('use-custom-base-url').check()
    await baseUrl(page).fill(model.baseUrl)
    await page.locator('#connection-default-model').fill(model.model)
    await finish(page).click()
    const started = page.getByRole('button', { name: en('onboarding.welcome.getStarted') })
    await expect(started).toBeVisible({ timeout: 90_000 })
    await started.click()
    const settings = await openAiSettings(page)
    const [saved] = await connections(page)
    await fromRowMenu(page, connectionRow(settings, saved!.name), en('common.edit'))
    const setup = settings.getByTestId('connection-setup')
    const masked = setup.getByTestId('masked-api-key')
    await expect(masked).toBeVisible({ timeout: 30_000 })

    // The saved key never comes to the browser; the runner lists the models with it
    const refresh = setup.getByTestId('refresh-models')
    await refresh.getByRole('button').click()
    await expect(refresh).toContainText(en('apiSetup.provider.refreshModelsSuccess'), { timeout: 60_000 })

    // Another provider: the saved key is not its key
    const chooseProvider = async (from: string, to: string) => {
      await setup.getByRole('button', { name: from, exact: true }).click()
      await page.getByRole('menuitem', { name: to, exact: true }).click()
    }
    const save = setup.getByRole('button', { name: en('common.continue'), exact: true })
    await expect(save).toBeEnabled()
    await chooseProvider('Requesty', 'SambaNova')
    await expect(setup.locator('#api-key')).toHaveValue('')
    await expect(masked).toHaveCount(0)
    await expect(save).toBeDisabled()

    // Back to its own provider: the saved key stands there again
    await chooseProvider('SambaNova', 'Requesty')
    await expect(masked).toBeVisible()
    await expect(setup.locator('#api-key')).toHaveCount(0)
    await expect(save).toBeEnabled()
  })

  test('Skip for now: the composer leads to Settings > AI; Add connection: the list within 100 ms, empty and oversized input, the runner\'s refusals and its test limit; the runner down with the form filled in, then Finish adds the connection', async ({ page, org, scriptedModel, consoleGuard }) => {
    test.setTimeout(480_000)
    // The page's own runner sockets go through the test, which takes the runner away later
    const sockets = await routeRunnerSockets(page)
    consoleGuard.allow(/WebSocket is already in CLOSING or CLOSED state/)
    consoleGuard.allow(new RegExp(CONNECTION_LOST))
    const logFrom = platformApiLogSize()
    const key = newKey()
    // The model holds its answers while `held`, so connection tests wait on it
    const release = gate()
    let held = false
    const model = await scriptedModel(() => (held ? { content: 'Held.', holdUntil: release.promise } : undefined), { reply: 'Connected.' })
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

    // Add connection: the provider list, timed from the click to its first paint
    const listMs = await page.evaluate(() => new Promise<number>((resolve) => {
      const shown = () => document.querySelector('[data-testid="connection-setup"] [data-testid="api-provider"]') && document.querySelector('[data-testid="connection-setup"] [data-testid="desktop-only-group"]')
      const startedAt = performance.now()
      const observer = new MutationObserver(() => {
        if (!shown()) return
        observer.disconnect()
        requestAnimationFrame(() => resolve(performance.now() - startedAt))
      })
      observer.observe(document.body, { childList: true, subtree: true })
      ;(document.querySelector('[data-testid="add-connection"]') as HTMLElement).click()
    }))
    console.log(`[web-06] the provider list showed ${Math.round(listMs)} ms after Add connection (${test.info().project.name})`)
    expect(listMs).toBeLessThan(100)
    const setup = settings.getByTestId('connection-setup')
    await expect(setup.getByTestId('api-provider')).toBeVisible()

    // axe on the form, with the error of an oversized key showing
    // A resize that closes Settings leaves the app's own narrow screens: Settings > AI's address opens it again, after
    // onboarding's Skip for now (a workspace with no connection opens on it)
    const reopen = async () => {
      await page.goto(workspaceAddress(org, workspace, 'settings/ai'))
      const skip = page.getByTestId('provider-skip')
      await expect(skip.or(page.getByTestId('add-connection'))).toBeVisible({ timeout: 60_000 })
      if (await skip.isVisible()) await skip.click()
    }
    await axeAddConnection(page, reopen, async () => {
      await pickOpenAiCompatible(page)
      await page.locator('#api-key').fill('k'.repeat(4097))
      await expect(page.getByTestId('api-key-error')).toHaveText(en('cloud.ai.error.tooLong'))
    })

    // Empty input: Finish stays disabled without a key, and without an address
    await pickOpenAiCompatible(page)
    await page.locator('#api-key').fill('')
    await page.locator('#connection-default-model').fill(model.model)
    await baseUrl(page).fill(model.baseUrl)
    await expect(finish(page)).toBeDisabled()
    await page.locator('#api-key').fill(key)
    await expect(finish(page)).toBeEnabled()
    await baseUrl(page).fill('')
    await expect(finish(page)).toBeDisabled()

    // A key of 4 KiB + 1 byte: refused in the form, Finish disabled
    await baseUrl(page).fill(model.baseUrl)
    await page.locator('#api-key').fill('k'.repeat(4097))
    await expect(page.getByTestId('api-key-error')).toHaveText(en('cloud.ai.error.tooLong'))
    await expect(page.locator('#api-key')).toHaveAttribute('aria-invalid', 'true')
    await expect(finish(page)).toBeDisabled()
    await page.locator('#api-key').fill(key)
    await expect(page.getByTestId('api-key-error')).toHaveCount(0)

    // …and sent by hand: the runner's "This value is too long.", in the person's words; nothing is saved
    const setupFor = { baseUrl: model.baseUrl, model: model.model }
    const tooLong = await page.evaluate(async ({ baseUrl, model }) => {
      const api = (window as unknown as { electronAPI: { setupLlmConnection(setup: unknown): Promise<unknown> } }).electronAPI
      return api.setupLlmConnection({ slug: 'pi-api-key', credential: 'k'.repeat(4097), baseUrl, defaultModel: model, models: [model], piAuthProvider: 'openai', modelSelectionMode: 'userDefined3Tier', customEndpoint: { api: 'openai-completions' } })
    }, setupFor)
    expect(tooLong).toEqual({ success: false, error: en('cloud.ai.error.tooLong') })
    expect(await connections(page)).toEqual([])

    // A public address the workspace's network rules do not allow: the browser lets it through, the runner refuses it
    await baseUrl(page).fill('https://example.com/v1')
    await expect(page.getByTestId('base-url-error')).toHaveCount(0)
    await expect(finish(page)).toBeEnabled()
    await finish(page).click()
    await expect(setup.getByTestId('setup-error')).toContainText(EXAMPLE_REFUSAL, { timeout: 60_000 })
    await shot(page, 'runner-refused-example-com')
    expect(model.requests).toHaveLength(0)

    // Another provider: the refusal of the first one is gone; back again, the form is filled in anew
    await page.getByTestId('api-provider').click()
    await page.getByRole('menu').locator('[data-provider="key:anthropic"]').click()
    await expect(setup.getByTestId('setup-error')).toHaveCount(0)
    await pickOpenAiCompatible(page)
    await page.locator('#api-key').fill(key)
    await page.locator('#connection-default-model').fill(model.model)

    // Two connection tests wait on the model: a third, from the form, gets the runner's limit
    held = true
    await page.evaluate(({ baseUrl, model }) => {
      const api = (window as unknown as { electronAPI: { testLlmConnectionSetup(params: unknown): Promise<unknown> } }).electronAPI
      const params = { provider: 'pi', apiKey: 'held-test-key', baseUrl, model, piAuthProvider: 'openai', customEndpoint: { api: 'openai-completions' } }
      ;(window as unknown as { __heldTests: Promise<unknown>[] }).__heldTests = [api.testLlmConnectionSetup(params), api.testLlmConnectionSetup(params)]
    }, setupFor)
    await expect.poll(() => model.requests.length, { timeout: 60_000 }).toBeGreaterThanOrEqual(2)
    await baseUrl(page).fill(model.baseUrl)
    await finish(page).click()
    await expect(setup.getByTestId('setup-error')).toHaveText(en('cloud.ai.error.tooManyTests'), { timeout: 60_000 })
    await shot(page, 'too-many-connection-tests')
    held = false
    release.open()
    expect(await page.evaluate(() => Promise.all((window as unknown as { __heldTests: Promise<unknown>[] }).__heldTests))).toEqual([{ success: true }, { success: true }])

    // One test's time in the page, over the runner's own: what the gateway adds (under 2 s)
    const timed = await page.evaluate(async ({ baseUrl, model }) => {
      const api = (window as unknown as { electronAPI: { testLlmConnectionSetup(params: unknown): Promise<unknown> } }).electronAPI
      const startedAt = performance.now()
      const result = await api.testLlmConnectionSetup({ provider: 'pi', apiKey: 'timed-test-key', baseUrl, model, piAuthProvider: 'openai', customEndpoint: { api: 'openai-completions' } })
      return { result, ms: performance.now() - startedAt }
    }, setupFor)
    expect(timed.result).toEqual({ success: true })
    // The runner's own line for it (`provider.test`, its time in tenths of a second); the last one is this test's
    const runnerLine = /provider\.test[^\n]*?testLlmConnectionSetup[^\n]*?result\\?"\s*:\s*\\?"ok\\?"[^\n]*?seconds\\?"\s*:\s*([\d.]+)/g
    const runnerLogs = containerLogs(workspace.id)
    const runnerSeconds = [...(runnerLogs?.text ?? '').matchAll(runnerLine)].map(m => Number(m[1])).at(-1)
    const runnerMs = runnerSeconds === undefined ? undefined : Math.round(runnerSeconds * 1000)
    console.log(`[web-06] one connection test: ${Math.round(timed.ms)} ms in the page, ${runnerMs ?? '?'} ms on the runner (${test.info().project.name})`)
    // Where the runner's logs can be read (Docker), its line is there
    if (runnerLogs && runnerLogs.containers > 0) expect(runnerMs, 'the runner\'s provider.test line').toBeDefined()
    if (runnerMs !== undefined) expect(timed.ms - runnerMs).toBeLessThan(2_000)

    // The runner goes away with the form filled in (the gateway's 4103) and stays away for a while
    await expect(page.locator('#api-key')).toHaveValue(key)
    await sockets.runnerAway()
    await expect(transportBanner(page)).toBeVisible({ timeout: 15_000 })
    // Away for 3 s: the banner stays and the typed key with it
    await holds(async () => (await transportBanner(page).count()) > 0 && (await page.locator('#api-key').inputValue()) === key, true, 3_000, 'the banner and the typed key while the runner is away')
    await shot(page, 'runner-away-form-kept')
    await expect(baseUrl(page)).toHaveValue(model.baseUrl)
    await expect(page.locator('#connection-default-model')).toHaveValue(model.model)
    expect(keyPartsIn(`${await browserStorageText(page)}\n${await cacheText(page)}`, key), 'the key in the browser\'s storage while the runner is away').toEqual([])

    // Back: the banner goes, and Finish adds the connection
    await sockets.runnerBack()
    await expect(transportBanner(page)).toHaveCount(0, { timeout: 60_000 })
    await expect(page.locator('#api-key')).toHaveValue(key)
    await finish(page).click()
    // Settings > AI closes its form once the runner tested and saved the connection, which is the default
    await expect(page.getByTestId('connection-setup')).toHaveCount(0, { timeout: 90_000 })
    await expect.poll(async () => (await connections(page)).map(c => c.isDefault), { timeout: 30_000 }).toEqual([true])
    await expect(connectionRow(settingsDialog(page), new URL(model.baseUrl).host).getByText(en('common.default'), { exact: true })).toBeVisible()
    await settled(page)
    await expectKeysNowhere(page, [key], { logFrom, workspaceIds: [workspace.id], label: 'saved after the runner came back' })
  })

  test('a provider\'s 401 in a chat: its status and words, the page usable, the key nowhere; another workspace lists no connection, and there the Claude Agent SDK backend answers a chat', async ({ page, org, scriptedModel, consoleGuard }) => {
    test.setTimeout(600_000)
    const logFrom = platformApiLogSize()
    const key = newKey()
    // The other workspace starts while the first is used
    const workspace = await createWorkspace(org, installed)
    const other = await createWorkspace(org, installed)
    // The provider takes the key for the connection test, then refuses the chat's turns
    let failing = false
    const model = await scriptedModel(body => (failing && askedBy(body) === 'chat' && hasTools(body) ? { error: { status: 401, message: 'invalid api key' } } : undefined), { reply: 'Connected.' })
    await page.goto(workspaceAddress(org, workspace))
    await trustAndMount(page)
    await addConnectionThroughForm(page, model, { key })
    await expect(page.locator('[data-testid="project-name-menu"]')).toBeVisible({ timeout: 60_000 })
    failing = true
    consoleGuard.allow(/invalid api key|status of 401/i)

    await newChat(page)
    await send(page, 'Is the key still good?')
    // The desktop's error card for a refused key; its technical details hold the provider's status and words
    const details = page.getByRole('button', { name: en('chat.showTechnicalDetails') })
    await expect(details).toBeVisible({ timeout: 120_000 })
    await details.click()
    await expect(page.getByText(/\b401\b/).first()).toBeVisible()
    await expect(page.getByText(/invalid api key/).first()).toBeVisible()
    await shot(page, 'provider-401-in-chat')
    // What a person can do about it stands there too when the chat is loaded again
    const repair = page.getByRole('button', { name: 'Update API key', exact: true })
    await expect(repair).toBeVisible()
    await settled(page)
    await page.reload()
    await expect(repair).toBeVisible({ timeout: 60_000 })
    // Still usable: the composer takes words, and Settings > AI opens with the connection listed
    await expect(page.getByTestId('processing-indicator')).toHaveCount(0, { timeout: 60_000 })
    const composer = page.locator('[contenteditable="true"]').first()
    await composer.click()
    await page.keyboard.type('Still here.')
    await expect(composer).toContainText('Still here.')
    await settled(page)
    const settings = await openAiSettings(page)
    await expect(connectionRow(settings, (await connections(page))[0]!.name)).toHaveCount(1)
    await settled(page)
    await page.keyboard.press('Escape')
    await expect(settingsDialog(page)).toHaveCount(0)
    await expectKeysNowhere(page, [key], { logFrom, workspaceIds: [workspace.id], withPage: true, label: 'after the provider\'s 401' })

    // The other workspace of the same person: no connection, no key
    const target = { orgId: org.id, workspaceId: other.id }
    await expect.poll(async () => (await runnerCall(page, target, 'LLM_Connection:list')).kind, { timeout: 180_000, intervals: [2_000] }).toBe('result')
    expect(await runnerCall(page, target, 'LLM_Connection:list')).toEqual({ kind: 'result', result: [] })
    expect(await runnerCall(page, target, 'LLM_Connection:getApiKey', ['pi-api-key'])).toEqual({ kind: 'result', result: null })

    // There, the Claude Agent SDK backend: a connection to the fake Anthropic server, behind the fake model's address
    // with a model of this test's own (saved with LLM_Connection:save, as the desktop test writes it to config.json)
    const anthropic = await startFakeAnthropicServer('echo WEB06-CLAUDE-OK')
    const claudeModel = `scripted-${randomBytes(4).toString('hex').replace(/^\d/, 'a')}`
    try {
      const registered = await fetch(`${stack.fakeLlm}/_dev/upstreams`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: claudeModel, baseUrl: `${anthropic.url}/v1` }) })
      expect(registered.status).toBe(201)
      await page.goto(workspaceAddress(org, other))
      await trustAndMount(page)
      await expect(providerStep(page)).toBeVisible({ timeout: 60_000 })
      const claudeKey = newKey()
      const saved = await page.evaluate(async ({ baseUrl, model, key }) => {
        const api = (window as unknown as {
          electronAPI: {
            saveLlmConnection(connection: unknown): Promise<{ success: boolean; error?: string }>
            setupLlmConnection(setup: unknown): Promise<{ success: boolean; error?: string }>
            setDefaultLlmConnection(slug: string): Promise<{ success: boolean; error?: string }>
          }
        }).electronAPI
        const slug = 'anthropic-fake'
        return [
          await api.saveLlmConnection({ slug, name: 'Claude (fake)', providerType: 'anthropic', authType: 'api_key', baseUrl, defaultModel: model, models: [model], createdAt: Date.now() }),
          await api.setupLlmConnection({ slug, credential: key }),
          await api.setDefaultLlmConnection(slug),
        ]
      }, { baseUrl: stack.fakeLlmForRunner.replace(/\/v1\/?$/, ''), model: claudeModel, key: claudeKey })
      expect(saved).toEqual([{ success: true }, { success: true }, { success: true }])
      await page.reload()
      await expect(page.locator('[data-testid="project-name-menu"]')).toBeVisible({ timeout: 60_000 })
      await newChat(page)
      await send(page, 'Run the probe.')
      // The fake asks for the Bash tool (Auto mode asks the person, its check having no answer from the fake), then
      // answers with its result
      const allow = page.locator('[data-tutorial="permission-allow-button"]').locator('visible=true').first()
      const reply = answer(page, 'Tool result: WEB06-CLAUDE-OK')
      await expect(reply.or(allow).first()).toBeVisible({ timeout: 180_000 })
      if (await allow.isVisible()) await allow.click()
      await expect(reply).toHaveCount(1, { timeout: 120_000 })
      await shot(page, 'claude-backend-chat')
      expect(anthropic.requests.length).toBeGreaterThan(0)
      expect(anthropic.results).toContain('WEB06-CLAUDE-OK')
      // The runner sent the connection's key to the Anthropic API
      expect(anthropic.requestMeta.some(m => m.headers['x-api-key'] === claudeKey)).toBe(true)
      await settled(page)
    } finally {
      await fetch(`${stack.fakeLlm}/_dev/upstreams/${claudeModel}`, { method: 'DELETE' }).catch(() => {})
      await anthropic.close()
    }
  })

  test('while the organisation allows only its shared connections: the workspace\'s owner is sent to an admin on the first screen and at the message box, and the first screen goes on once an admin shares one', async ({ page, org, fakeModel }) => {
    test.setTimeout(300_000)
    await asOwner(org, client => client.call('ai.policy.put', { params: { orgId: org.id }, body: { expectedVersion: 0, allowedModels: null, allowedMcpServers: null, defaultPermissionMode: null, allowWorkspaceConnections: false, defaultConnectionSlug: null } }))
    const workspace = await createWorkspace(org, installed)
    await page.goto(workspaceAddress(org, workspace))
    await trustAndMount(page)
    const note = page.getByTestId('ai-owner-manages')
    await expect(note).toHaveText(en('cloud.ai.orgPolicy.workspaceConnectionsOff'), { timeout: 60_000 })
    await expect(page.getByTestId('api-provider')).toHaveCount(0)
    await axeAtBothWidths(page)
    await page.getByRole('button', { name: en('cloud.ai.continueWithout') }).click()
    const notice = page.getByTestId('no-connection-notice')
    await expect(notice).toContainText(en('cloud.ai.noConnection.sharedOnly'), { timeout: 60_000 })
    await axeAtBothWidths(page)

    // In another browser the first screen comes once more: when an admin shares one, nothing is left to wait for there
    await page.evaluate(() => localStorage.clear())
    await page.reload()
    await expect(note).toBeVisible({ timeout: 60_000 })
    await asOwner(org, client => client.call('ai.connections.create', {
      params: { orgId: org.id },
      body: { slug: 'acme-shared', name: 'Acme shared', presetId: 'custom', providerType: 'pi_compat', baseUrl: fakeModel.baseUrl, models: [fakeModel.model], apiKey: newKey(), workspaceScope: 'all' },
    }))
    await expect(page.getByRole('button', { name: en('sidebar.settings'), exact: true })).toBeVisible({ timeout: 90_000 })
    await expect(note).toHaveCount(0)
    await expect(notice).toHaveCount(0)
    await expect(page.getByRole('button', { name: fakeModel.model })).toBeVisible({ timeout: 30_000 })
  })

  test('an admin shares a connection while the first screen is open: whoever has not begun to choose stands in the workspace, and whoever has begun keeps what is typed', async ({ page, org, fakeModel }) => {
    test.setTimeout(300_000)
    const workspace = await createWorkspace(org, installed)
    await page.goto(workspaceAddress(org, workspace))
    await trustAndMount(page)
    await expect(providerStep(page)).toBeVisible({ timeout: 60_000 })
    const begun = await page.context().newPage()
    await begun.goto(workspaceAddress(org, workspace))
    await pickOpenAiCompatible(begun)
    await begun.locator('#api-key').fill('k'.repeat(20))

    await asOwner(org, client => client.call('ai.connections.create', {
      params: { orgId: org.id },
      body: { slug: 'acme-shared', name: 'Acme shared', presetId: 'custom', providerType: 'pi_compat', baseUrl: fakeModel.baseUrl, models: [fakeModel.model], apiKey: newKey(), workspaceScope: 'all' },
    }))
    await expect(page.getByRole('button', { name: en('sidebar.settings'), exact: true })).toBeVisible({ timeout: 90_000 })
    await expect(providerStep(page)).toHaveCount(0)
    await expect(page.getByTestId('no-connection-notice')).toHaveCount(0)
    await expect(page.getByRole('button', { name: fakeModel.model })).toBeVisible({ timeout: 30_000 })
    // the other window has heard of it too, and goes on with its key
    await expect(begun.locator('#api-key')).toHaveValue('k'.repeat(20))
    await begun.close()
  })

  test('an editor and a viewer: the owner\'s note on a workspace with no connection; Settings > AI read only; a change sent anyway is refused in the owner\'s words, reaches no model and adds no connection', async ({ page, browser, org, fakeModel, addMember, scriptedModel }) => {
    test.setTimeout(480_000)
    // A capture server behind the fake model's address: a connection test the runner ran would reach it
    const capture = await scriptedModel(() => undefined, { reply: 'Captured.' })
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
      await shot(editor, 'settings-ai-editor')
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

      // A new connection, a connection test of the stored key aimed at the capture server, and the masked key, each
      // sent by hand the way the form sends them: refused, with the same toast; the capture server hears nothing
      const sentAnyway = await editor.evaluate(async ({ baseUrl, model }) => {
        const api = (window as unknown as {
          electronAPI: {
            saveLlmConnection(connection: unknown): Promise<unknown>
            testLlmConnectionSetup(params: unknown): Promise<unknown>
            getLlmConnectionApiKey(slug: string): Promise<unknown>
          }
        }).electronAPI
        const codeOf = async (call: () => Promise<unknown>) => {
          try {
            return { answered: await call() }
          } catch (error) {
            return (error as { code?: string }).code ?? 'no code'
          }
        }
        return [
          await codeOf(() => api.saveLlmConnection({ slug: 'editor-added', name: 'Editor added', providerType: 'pi', authType: 'api_key', piAuthProvider: 'openai', baseUrl, defaultModel: model, models: [model], customEndpoint: { api: 'openai-completions' }, createdAt: Date.now() })),
          await codeOf(() => api.testLlmConnectionSetup({ provider: 'pi', apiKey: '', baseUrl, model, piAuthProvider: 'openai', customEndpoint: { api: 'openai-completions' }, connectionSlug: 'pi-api-key' })),
          await codeOf(() => api.getLlmConnectionApiKey('pi-api-key')),
        ]
      }, { baseUrl: capture.baseUrl, model: capture.model })
      expect(sentAnyway).toEqual(['FORBIDDEN_ROLE', 'FORBIDDEN_ROLE', 'FORBIDDEN_ROLE'])
      await expect(editor.locator('[data-sonner-toast]').filter({ hasText: en('cloud.ai.ownerManages') })).toHaveCount(1)
      await holds(() => capture.requests.length, 0, 2_000, 'the capture server\'s requests')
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
      // A delete sent anyway: refused, in the owner's words
      const refused = await viewer.evaluate(async () => {
        const api = (window as unknown as { electronAPI: { deleteLlmConnection(slug: string): Promise<unknown> } }).electronAPI
        try {
          return { answered: await api.deleteLlmConnection('pi-api-key') }
        } catch (error) {
          return (error as { code?: string }).code ?? 'no code'
        }
      })
      expect(refused).toBe('FORBIDDEN_ROLE')
      await expect(viewer.locator('[data-sonner-toast]').filter({ hasText: en('cloud.ai.ownerManages') })).toHaveCount(1)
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
    // The owner's list: the one connection, still there; nothing the editor or the viewer sent changed it
    expect((await connections(page)).map(c => c.slug)).toEqual(['pi-api-key'])
  })
})
