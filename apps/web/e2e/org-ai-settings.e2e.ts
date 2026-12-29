/**
 * WEB-17's organisation AI settings on the local stack (WEB-11 suite):
 *
 * - the organisation's AI page as owner: Add connection through the dialog (the key shows only as `••••` and its last
 *   four characters, in the table and the API; no longer part of it in the page or the browser's storage), Edit,
 *   Replace key and Delete after typing the connection's name; axe at 1280 and 390 px on the page and each dialog;
 * - validation in the browser before any request (a 7-character key, `http://10.0.0.5/v1`, `http://localhost:1234/v1`,
 *   a preset the cloud cannot share, 101 allowed-model globs, a 201-character glob); the same bodies sent by hand
 *   answer 400 `validation_failed`; at 50 connections Add is disabled with the limit's words and a 51st sent by hand
 *   answers 402 `quota_exceeded` (`ai_connections_per_org`); nothing is stored;
 * - a member who is not an admin sees the page read only (no key ends, the policies as text), and every write sent by
 *   hand answers 403; an admin of another organisation gets 404;
 * - two admins save the policies at once: the second gets 409 `version_conflict`, the page shows
 *   `web.settings.ai.changedElsewhere` with that admin's edits kept, the stored policy is the first admin's, and
 *   Reload shows it with those edits kept;
 * - with runner containers (`NEXGILE_DEV_RUNNERS=provider`; skipped without them): a connection an admin shares with
 *   all workspaces reaches a running workspace within 60 s, listed in its Settings > AI with the "Organisation" label
 *   and no Edit, Rename or Delete; the runner refuses `LLM_Connection:delete` on it in the organisation's words; a chat
 *   on it answers; allowed models `gpt-4.1*` and allowed MCP servers `url:https://mcp.example.com/*` show on the open
 *   Settings > Enterprise within 60 s with the cloud's source text, and narrow the model picker; deleting the
 *   connection removes it from the workspace within 60 s. Each delivery prints one `[web-17]` line with its time (for
 *   the issue's closing comment). A runner fetches a change at its next heartbeat (every 30 s), so the times are taken
 *   on the page only: a call to the runner while waiting would make it beat at once;
 * - with runner containers: a shared connection whose provider refuses the key (the scripted model answers 401): the
 *   chat shows the error, and the admin page's "Last error" shows "The provider refused the key. Replace the key." with
 *   the workspace and the time (printed as a `[web-17] last error` line), at 1280 and 390 px with axe; the API gives it
 *   to the owner and null to a viewer, whose page has no such column; the provider's words are nowhere on the page or in
 *   the API; Replace key clears it;
 * - `@nightly` with a real model (`realModel`, skipped without `NEXGILE_E2E_MODEL_API_KEY`): a shared connection to it
 *   answers a chat in a running workspace (the local proxy adds the provider's key, so the key never reaches the stack).
 */
import { randomBytes } from 'node:crypto'
import type { BrowserContext, Browser, Locator, Page } from '@playwright/test'
import { isPlatformApiError, type AiConnection, type AiKeyCheck, type CreateAiConnectionBody, type PlatformClient } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { rescueCutLoads } from './support/load.ts'
import { signedInRequestContext, signInAs } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { askedBy, hasTools } from './support/scripted.ts'
import { browserStorageText, en } from './support/session-checks.ts'
import { stack } from './support/stack.ts'
import { holds } from './support/waits.ts'
import { asOwner, createReadyWorkspace, deleteWorkspaces, runnerCall } from './support/workspace.ts'

const WIDE = { width: 1280, height: 900 }
const NARROW = { width: 390, height: 844 }
/** The runner's refusals (apps/cloud-runner/src/providers/channels.ts). */
const MANAGED_CONNECTION = 'This connection is managed by your organisation.'

const aiPage = (org: Pick<TestOrg, 'slug'>) => `/o/${org.slug}/settings/ai`
/**
 * A key of the shape providers give, new for each test (the fake models accept any key; nothing secret about it).
 * Its fixed start has no `eb17-`: the ids in the logs, which are searched for parts of the key, may have it.
 */
const newKey = () => `sk-web17_${randomBytes(24).toString('base64url')}`
const escapeRe = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** A picture for the issue's record, in the test's output folder. */
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) })
const nextFrames = (page: Page) => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))

const settingsDialog = (page: Page, name: string) => page.locator(`[data-settings-dialog="${name}"]`)
const field = (scope: Locator, name: string) => scope.locator(`[data-ai-field="${name}"]`)
const tableRow = (page: Page, name: string) =>
  page.locator('[data-settings-table="ai-connections"] tbody tr').filter({ has: page.locator('[data-ai-connection-name]', { hasText: new RegExp(`^${escapeRe(name)}$`) }) })
const policyText = (page: Page, list: 'allowedModels' | 'allowedMcpServers') => page.locator(`[data-ai-policy-text="${list}"]`)
const policyToggle = (page: Page, list: 'allowedModels' | 'allowedMcpServers') => page.locator(`[data-ai-policy-toggle="${list}"]`)
const policySave = (page: Page) => page.locator('[data-ai-policy-save]')

/** axe at 1280 and 390 px on the page as it is, then back to 1280. */
async function axeAtBothWidths(page: Page): Promise<void> {
  for (const size of [WIDE, NARROW]) {
    await page.setViewportSize(size)
    await nextFrames(page)
    await expectNoSeriousViolations(page)
  }
  await page.setViewportSize(WIDE)
  await nextFrames(page)
}

/** The organisation's AI page, its policies read. */
async function openAiPage(page: Page, org: Pick<TestOrg, 'slug'>): Promise<void> {
  await page.goto(aiPage(org))
  await expect(page.getByRole('heading', { level: 1, name: en('web.settings.ai.title') })).toBeVisible()
  await expect(page.locator('[data-ai-policy-form], [data-ai-policy-read-only]')).toBeVisible({ timeout: 30_000 })
}

/** Writes the page sends to the organisation's AI routes, counted from now. */
function countAiWrites(page: Page, org: Pick<TestOrg, 'id'>): { count: () => number } {
  let count = 0
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname
    if (request.method() !== 'GET' && (path.startsWith(`/api/v1/orgs/${org.id}/ai-connections`) || path === `/api/v1/orgs/${org.id}/ai-policy`)) count += 1
  })
  return { count: () => count }
}

/** The offsets in `key` of each part longer than its last four characters (a 5-character window) found in `text`. */
function keyPartsIn(text: string, key: string): number[] {
  const found: number[] = []
  for (let i = 0; i + 5 <= key.length; i++) if (text.includes(key.slice(i, i + 5))) found.push(i)
  return found
}

/** What a call answered: its status and code, with the details (`ok` when it succeeded). */
async function outcome(call: Promise<unknown>): Promise<{ status: number; code: string; details?: unknown }> {
  try {
    await call
    return { status: 200, code: 'ok' }
  } catch (error) {
    if (!isPlatformApiError(error)) throw error
    return { status: error.status, code: error.code, details: error.details }
  }
}

/**
 * A write sent by hand with the page's session, past the platform client's own check of the body (which refuses an
 * invalid one before sending): the status and the answer's `error`.
 */
async function sendByHand(page: Page, method: 'POST' | 'PUT', path: string, body: unknown): Promise<{ status: number; error?: { code?: string; details?: unknown } }> {
  const { csrfToken } = (await (await page.request.get('/api/v1/me')).json()) as { csrfToken: string }
  const response = await page.request.fetch(path, {
    method,
    headers: { origin: new URL(stack.web).origin, 'x-csrf-token': csrfToken, 'content-type': 'application/json' },
    data: JSON.stringify(body),
    failOnStatusCode: false,
  })
  const text = await response.text()
  return { status: response.status(), error: text ? (JSON.parse(text) as { error?: { code?: string; details?: unknown } }).error : undefined }
}

/** A connection body for the fake model, valid unless `change` says otherwise. */
function connectionBody(slug: string, change: Partial<CreateAiConnectionBody> = {}): CreateAiConnectionBody {
  return {
    slug,
    name: `Connection ${slug}`,
    presetId: 'custom',
    providerType: 'pi_compat',
    baseUrl: stack.fakeLlmForRunner,
    models: ['fake-model'],
    apiKey: newKey(),
    workspaceScope: 'all',
    ...change,
  }
}

/** Creates a connection, waiting out the routes' write limit (30 a minute a person) when it answers 429. */
async function createPaced(client: PlatformClient, orgId: string, body: CreateAiConnectionBody): Promise<AiConnection> {
  for (let tries = 0; ; tries++) {
    try {
      return (await client.call('ai.connections.create', { params: { orgId }, body })).connection
    } catch (error) {
      if (!isPlatformApiError(error) || error.status !== 429 || tries >= 3) throw error
      await new Promise(resolve => setTimeout(resolve, ((error.retryAfterSeconds ?? 30) + 1) * 1000))
    }
  }
}

/** A person of the organisation in a browser context of their own, on `returnTo`. */
async function personPage(browser: Browser, email: string, returnTo: string): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext()
  const page = await context.newPage()
  rescueCutLoads(page)
  await page.setViewportSize(WIDE)
  await signInAs(page, email, returnTo)
  return { context, page }
}

/** The answers to the checks of a key are made up: no test sends a made-up key to a real provider. */
async function answerKeyChecks(page: Page, answer: () => AiKeyCheck | Promise<AiKeyCheck>): Promise<{ count(): number }> {
  let n = 0
  await page.route('**/ai-connections/*/check', async route => {
    n++
    await route.fulfill({ json: await answer() })
  })
  return { count: () => n }
}

/** Fills the add dialog with an "OpenAI compatible" (Custom) connection and saves; resolves once the page says it was added. */
async function addThroughDialog(page: Page, connection: { name: string; baseUrl: string; models: string[]; key: string }): Promise<void> {
  await page.locator('[data-ai-control="add"]').click()
  const dialog = settingsDialog(page, 'add-ai-connection')
  await expect(dialog).toBeVisible()
  // a provider that its key does not name asks for the rest at once
  await field(dialog, 'preset').selectOption('custom')
  await field(dialog, 'name').fill(connection.name)
  await field(dialog, 'baseUrl').fill(connection.baseUrl)
  await field(dialog, 'models').fill(connection.models.join('\n'))
  await field(dialog, 'apiKey').fill(connection.key)
  await dialog.locator('[data-ai-connection-save]').click()
  await expect(dialog).toHaveCount(0, { timeout: 30_000 })
  // the first one becomes the default, which is said a moment later in the place of the shorter words
  const said = (key: string) => page.getByText(en(key, { name: connection.name }))
  await expect(said('web.settings.ai.added').or(said('web.settings.ai.addedAsDefault'))).toBeVisible()
}

test.describe('the organisation\'s AI page (WEB-17)', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize(WIDE)
  })

  test('connection fields scroll between fixed actions and title, and only a backdrop click dismisses the dialog', async ({ page, org }) => {
    await openAiPage(page, org)
    const trigger = page.locator('[data-ai-control="add"]')
    const dialog = settingsDialog(page, 'add-ai-connection')
    const title = dialog.getByRole('heading', { name: en('web.settings.ai.connectTitle') })
    const save = dialog.locator('[data-ai-connection-save]')
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 560 })
      await trigger.focus()
      await trigger.click()
      await expect(field(dialog, 'preset')).toBeFocused()
      await dialog.locator('[data-ai-more]').click()
      await expect(field(dialog, 'name')).toBeVisible()
      await title.click()
      await expect(dialog).toBeVisible()
      const body = dialog.getByRole('region')
      await body.evaluate(el => { el.scrollTop = el.scrollHeight })
      expect(await body.evaluate(el => el.scrollTop)).toBeGreaterThan(0)
      await expect(title).toBeInViewport({ ratio: 1 })
      await expect(save).toBeInViewport({ ratio: 1 })
      await page.mouse.click(5, 150)
      await expect(dialog).toHaveCount(0)
      await expect(trigger).toBeFocused()
    }
  })

  test('a link to the form opens it by itself, once, and it asks for the provider and its key only', async ({ page, org }) => {
    await openAiPage(page, org)
    const dialog = settingsDialog(page, 'add-ai-connection')
    // from another page, and while this page is open
    await page.goto(`${stack.web}/o/${org.slug}/home`)
    await page.locator('a[href$="/settings/ai#connect"]').first().click()
    await expect(field(dialog, 'preset')).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(page).toHaveURL(`${stack.web}${aiPage(org)}`)
    await expect(page.locator('[data-ai-control="add"]')).toBeFocused()
    await page.evaluate(() => { window.location.hash = '#connect' })
    await expect(dialog).toHaveAccessibleName(en('web.settings.ai.connectTitle'))
    await expect(field(dialog, 'preset')).toBeFocused()
    await expect(dialog.locator('[data-ai-field]')).toHaveCount(2)
    await axeAtBothWidths(page)
    await answerKeyChecks(page, () => ({ result: 'works', model: 'a-model' }))
    await field(dialog, 'apiKey').fill(newKey())
    await dialog.locator('[data-ai-connection-save]').click()
    await expect(dialog).toHaveCount(0, { timeout: 30_000 })
    await expect(page.locator('[data-settings-table="ai-connections"] tbody tr')).toHaveCount(1)
    await expect(page).toHaveURL(`${stack.web}${aiPage(org)}`)
    // the second one has a name of its own
    await page.locator('[data-ai-control="add"]').click()
    await dialog.locator('[data-ai-more]').click()
    const name = await field(dialog, 'name').inputValue()
    expect(name).not.toBe(await page.locator('[data-ai-connection-name]').first().textContent())
    await page.keyboard.press('Escape')
  })

  test('QAL-1: a key is tried as soon as it is entered: a refused one is asked for again, nobody has to wait, and the page says what the provider answered', async ({ page, org, consoleGuard }) => {
    test.setTimeout(120_000)
    consoleGuard.allow(/status of 503/)
    let answer: AiKeyCheck = { result: 'credentials', model: 'a-model' }
    let hold: Promise<void> | null = null
    const checks = await answerKeyChecks(page, async () => {
      await hold
      return answer
    })
    const adding = settingsDialog(page, 'add-ai-connection')
    const again = settingsDialog(page, 'replace-ai-key')
    const saveAgain = again.getByRole('button', { name: en('web.settings.ai.replaceKey') })
    const newKeyField = field(again, 'newKey')
    const add = async (preset: string) => {
      await page.locator('[data-ai-control="add"]').click()
      await field(adding, 'preset').selectOption(preset)
      await field(adding, 'apiKey').fill(newKey())
      await adding.locator('[data-ai-connection-save]').click()
    }
    await openAiPage(page, org)

    // the provider refuses the key: the form asks for another one, and for nothing else
    await add('deepseek')
    await expect(again).toHaveAccessibleName(en('web.settings.ai.check.refusedTitle', { name: 'DeepSeek' }), { timeout: 30_000 })
    await expect(adding).toHaveCount(0)
    await expect(newKeyField).toBeFocused()
    await expect(newKeyField).toHaveAccessibleDescription(new RegExp(escapeRe(en('web.settings.ai.check.otherKey', { name: 'DeepSeek' }))))
    await axeAtBothWidths(page)
    // too short is said here, and sent to nobody
    await newKeyField.fill('sk-1')
    await saveAgain.click()
    await expect(newKeyField).toHaveAccessibleDescription(new RegExp(escapeRe(en('web.settings.ai.keyTooShort', { min: 8 }))))
    expect(checks.count()).toBe(1)
    // the next one is wrong too, and the one after it works
    await newKeyField.fill(newKey())
    await saveAgain.click()
    await expect.poll(() => checks.count()).toBe(2)
    await expect(newKeyField).toBeFocused()
    await expect(newKeyField).toHaveValue('')
    await expect(newKeyField).toHaveAccessibleDescription(new RegExp(escapeRe(en('web.settings.ai.check.otherKey', { name: 'DeepSeek' }))))
    answer = { result: 'works', model: 'a-model' }
    const right = newKey()
    await newKeyField.fill(right)
    await newKeyField.press('Enter')
    await expect(again).toHaveCount(0, { timeout: 30_000 })
    await expect(page.getByRole('status').filter({ hasText: en('web.settings.ai.check.works', { name: 'DeepSeek' }) })).toContainText(en('web.settings.ai.addedAsDefault', { name: 'DeepSeek' }))
    await expect(tableRow(page, 'DeepSeek').locator('[data-ai-connection-key]')).toHaveText(`••••${right.slice(-4)}`)
    await expect(page.locator('[data-ai-control="add"]')).toBeFocused()

    // whoever does not want to wait goes on; the answer that comes later changes nothing
    let go = () => {}
    hold = new Promise(resolve => { go = resolve })
    answer = { result: 'credentials', model: 'a-model' }
    await add('groq')
    await expect(adding.locator('[data-ai-key-check="asking"]')).toHaveText(en('web.settings.ai.check.asking', { name: 'Groq' }), { timeout: 30_000 })
    await expect(adding.locator('[data-ai-connection-save]')).toBeDisabled()
    await axeAtBothWidths(page)
    await adding.getByRole('button', { name: en('web.settings.ai.check.skip') }).click()
    await expect(adding).toHaveCount(0)
    await expect(tableRow(page, 'Groq')).toHaveCount(1)
    await expect(page.getByText(en('web.settings.ai.added', { name: 'Groq' }))).toBeVisible()
    go()
    hold = null
    await holds(() => again.count(), 0, 700, 'the form for another key')
    await expect(page.getByText(en('web.settings.ai.check.refused', { name: 'Groq' }))).toHaveCount(0)

    // a new key for one that is there: refused, and left for later
    await tableRow(page, 'Groq').locator('[data-ai-control="key"]').click()
    const wrong = newKey()
    await newKeyField.fill(wrong)
    await saveAgain.click()
    await expect(newKeyField).toHaveAccessibleDescription(new RegExp(escapeRe(en('web.settings.ai.check.otherKey', { name: 'Groq' }))))
    await again.getByRole('button', { name: en('web.settings.ai.check.later') }).click()
    await expect(again).toHaveCount(0)
    await expect(page.getByText(en('web.settings.ai.check.refused', { name: 'Groq' }))).toBeVisible()
    await expect(tableRow(page, 'Groq').locator('[data-ai-connection-key]')).toHaveText(`••••${wrong.slice(-4)}`)

    // a check that itself fails keeps nobody from the connection
    await page.unrouteAll({ behavior: 'wait' })
    await page.route('**/ai-connections/*/check', route => route.fulfill({ status: 503, json: { error: { code: 'unavailable', message: 'not now' } } }))
    await add('mistral')
    await expect(adding).toHaveCount(0, { timeout: 30_000 })
    await expect(page.getByText(en('web.settings.ai.added', { name: 'Mistral' }))).toBeVisible()
  })

  test('the owner adds a shared connection (the key only as ••••last4), edits it, replaces its key and deletes it after typing its name; axe on the page and each dialog at 1280 and 390 px', async ({ page, org }) => {
    test.setTimeout(240_000)
    await openAiPage(page, org)
    await expect(page.getByText(en('web.settings.ai.empty'))).toBeVisible()
    await axeAtBothWidths(page)

    // Add: the dialog names the workspace's slug, and the key field is a password field
    const key = newKey()
    await page.locator('[data-ai-control="add"]').click()
    const add = settingsDialog(page, 'add-ai-connection')
    await expect(add.getByRole('heading', { name: en('web.settings.ai.connectTitle') })).toBeVisible()
    await field(add, 'preset').selectOption('custom')
    await field(add, 'name').fill('Acme OpenAI')
    await expect(field(add, 'name')).toHaveAccessibleDescription(en('web.settings.ai.nameHint', { slug: 'org-acme-openai' }))
    await field(add, 'baseUrl').fill(stack.fakeLlmForRunner)
    await field(add, 'models').fill('fake-model\ngpt-4.1-mini')
    await field(add, 'apiKey').fill(key)
    await expect(field(add, 'apiKey')).toHaveAttribute('type', 'password')
    await field(add, 'defaultModel').selectOption('gpt-4.1-mini')
    await axeAtBothWidths(page)
    await shot(page, 'connection-dialog')
    await add.locator('[data-ai-connection-save]').click()
    await expect(add).toHaveCount(0, { timeout: 30_000 })
    // the first one is used from here on, without another choice (#1954)
    await expect(page.getByText(en('web.settings.ai.addedAsDefault', { name: 'Acme OpenAI' }))).toBeVisible()
    await expect(page.locator('[data-ai-policy-field="defaultConnectionSlug"]')).toHaveValue('acme-openai')

    const row = tableRow(page, 'Acme OpenAI')
    await expect(row.locator('[data-ai-connection-key]')).toHaveText(`••••${key.slice(-4)}`)
    // At the usual 1280 px the name keeps its words whole beside the other columns (#1114)
    expect((await row.locator('[data-ai-connection-name]').boundingBox())!.width).toBeGreaterThanOrEqual(140)
    await expect(row.locator('[data-ai-connection-key]')).toHaveAttribute('aria-label', en('web.settings.ai.keyEndingIn', { last4: key.slice(-4) }))
    await expect(row.locator('[data-ai-last-error]:visible')).toHaveText(en('web.settings.ai.lastErrorNone'))
    await expect(row.locator('[data-ai-connection-scope]')).toHaveText(en('web.settings.ai.allWorkspaces'))
    const client = platformClient(page.request)
    const listed = await client.call('ai.connections.list', { params: { orgId: org.id } })
    expect(listed.items).toHaveLength(1)
    expect(listed.items[0]).toMatchObject({ slug: 'acme-openai', name: 'Acme OpenAI', presetId: 'custom', providerType: 'pi_compat', models: ['fake-model', 'gpt-4.1-mini'], defaultModel: 'gpt-4.1-mini', keyLast4: key.slice(-4), workspaceScope: 'all', version: 1 })
    expect(keyPartsIn(JSON.stringify(listed), key), 'the API answers no part of the key but its last four characters').toEqual([])
    const pageText = `${await page.content()}\n${await page.locator('body').innerText()}\n${await browserStorageText(page)}`
    expect(keyPartsIn(pageText, key), 'no part of the key but its last four characters in the page or the browser\'s storage').toEqual([])
    await shot(page, 'org-ai-page')

    // Add again: the key field starts empty
    await page.locator('[data-ai-control="add"]').click()
    await expect(field(add, 'apiKey')).toHaveValue('')
    await add.getByRole('button', { name: en('cloud.common.cancel') }).click()
    await expect(add).toHaveCount(0)

    // Edit: nothing changed, nothing to save; no key field; a new name is saved
    await row.locator('[data-ai-control="edit"]').click()
    const edit = settingsDialog(page, 'edit-ai-connection')
    await expect(edit.getByRole('heading', { name: en('web.settings.ai.editTitle', { name: 'Acme OpenAI' }) })).toBeVisible()
    await expect(field(edit, 'name')).toHaveValue('Acme OpenAI')
    await expect(field(edit, 'models')).toHaveValue('fake-model\ngpt-4.1-mini')
    await expect(field(edit, 'apiKey')).toHaveCount(0)
    await expect(edit.locator('[data-ai-connection-save]')).toBeDisabled()
    await axeAtBothWidths(page)
    await field(edit, 'name').fill('Acme OpenAI EU')
    await edit.locator('[data-ai-connection-save]').click()
    await expect(edit).toHaveCount(0)
    await expect(page.getByText(en('web.settings.ai.updated', { name: 'Acme OpenAI EU' }))).toBeVisible()
    const renamed = tableRow(page, 'Acme OpenAI EU')
    await expect(renamed).toHaveCount(1)

    // Replace key: a short key is refused in the form with nothing sent; a new one shows its last four characters
    const writes = countAiWrites(page, org)
    await renamed.locator('[data-ai-control="key"]').click()
    const replace = settingsDialog(page, 'replace-ai-key')
    await expect(replace.getByRole('heading', { name: en('web.settings.ai.replaceKeyTitle', { name: 'Acme OpenAI EU' }) })).toBeVisible()
    await field(replace, 'newKey').fill('sk-1234')
    await replace.getByRole('button', { name: en('web.settings.ai.replaceKey') }).click()
    await expect(field(replace, 'newKey')).toHaveAccessibleDescription(new RegExp(escapeRe(en('web.settings.ai.keyTooShort', { min: 8 }))))
    expect(writes.count(), 'a refused key sends nothing').toBe(0)
    await axeAtBothWidths(page)
    const second = newKey()
    await field(replace, 'newKey').fill(second)
    await replace.getByRole('button', { name: en('web.settings.ai.replaceKey') }).click()
    await expect(replace).toHaveCount(0)
    await expect(page.getByText(en('web.settings.ai.keyReplaced', { name: 'Acme OpenAI EU' }))).toBeVisible()
    await expect(renamed.locator('[data-ai-connection-key]')).toHaveText(`••••${second.slice(-4)}`)

    // Delete: the button waits for the exact name
    await renamed.locator('[data-ai-control="delete"]').click()
    const remove = settingsDialog(page, 'delete-ai-connection')
    await expect(remove.getByRole('heading', { name: en('web.settings.ai.deleteTitle', { name: 'Acme OpenAI EU' }) })).toBeVisible()
    await expect(remove.locator('[data-confirm-expected]')).toHaveText('Acme OpenAI EU')
    const confirm = remove.getByRole('button', { name: en('web.settings.ai.deleteConfirm') })
    await expect(confirm).toBeDisabled()
    await remove.getByRole('textbox').fill('acme openai eu')
    await expect(confirm).toBeDisabled()
    await axeAtBothWidths(page)
    await remove.getByRole('textbox').fill('Acme OpenAI EU')
    await confirm.click()
    await expect(remove).toHaveCount(0)
    await expect(page.getByText(en('web.settings.ai.deleted', { name: 'Acme OpenAI EU' }))).toBeVisible()
    await expect(page.getByText(en('web.settings.ai.empty'))).toBeVisible()
    expect((await client.call('ai.connections.list', { params: { orgId: org.id } })).items).toEqual([])
  })

  test("the models of the organisation's own server: what they can do and cost is asked for them only, checked, saved, read again and dropped with the model; axe at 1280 and 390 px (#1174)", async ({ page, org }) => {
    test.setTimeout(120_000)
    await openAiPage(page, org)
    await page.locator('[data-ai-control="add"]').click()
    const add = settingsDialog(page, 'add-ai-connection')
    await add.locator('[data-ai-more]').click()
    await field(add, 'name').fill('Our own server')
    const details = (dialog: Locator) => dialog.locator('[data-ai-model-details]')
    const fold = (dialog: Locator, model: string) => dialog.locator(`[data-ai-model-fold="${model}"]`)
    const input = (dialog: Locator, model: string, name: string) => fold(dialog, model).locator(`[data-ai-model-field="${name}"]`)
    // A provider's own models are known by their names
    await field(add, 'models').fill('gpt-4.1')
    await expect(details(add)).toHaveCount(0)
    await field(add, 'preset').selectOption('custom')
    await field(add, 'baseUrl').fill(stack.fakeLlmForRunner)
    await field(add, 'models').fill('fake-model')
    await expect(details(add)).toBeVisible()
    // One model: its fold is open; the fields say what is taken without them
    await expect(input(add, 'fake-model', 'contextWindow')).toHaveAttribute('placeholder', '131,072')
    await expect(input(add, 'fake-model', 'maxOutputTokens')).toHaveAttribute('placeholder', '32,768')
    await field(add, 'models').fill('fake-model\nfake-model-large')
    await expect(fold(add, 'fake-model')).toContainText(en('web.settings.ai.modelNoPrice'))
    await expect(input(add, 'fake-model-large', 'inputPrice')).toBeHidden()

    // A price that is none opens its fold, says so under the field, and sends nothing
    const writes = countAiWrites(page, org)
    await fold(add, 'fake-model-large').locator('summary').click()
    await input(add, 'fake-model-large', 'inputPrice').fill('cheap')
    await fold(add, 'fake-model-large').locator('summary').click()
    await field(add, 'apiKey').fill(newKey())
    await add.locator('[data-ai-connection-save]').click()
    await expect(input(add, 'fake-model-large', 'inputPrice')).toBeVisible()
    await expect(input(add, 'fake-model-large', 'inputPrice')).toHaveAccessibleDescription(en('web.settings.ai.modelPriceInvalid').replace('{{max, number}}', '10,000'))
    expect(writes.count(), 'a price that is none sends nothing').toBe(0)
    await axeAtBothWidths(page)
    await shot(page, 'model-details')

    await input(add, 'fake-model-large', 'inputPrice').fill('0,3')
    await input(add, 'fake-model-large', 'outputPrice').fill('1.2')
    await input(add, 'fake-model-large', 'contextWindow').fill('1,000,000')
    await input(add, 'fake-model-large', 'readsImages').check()
    await expect(fold(add, 'fake-model-large')).not.toContainText(en('web.settings.ai.modelNoPrice'))
    await add.locator('[data-ai-connection-save]').click()
    await expect(add).toHaveCount(0, { timeout: 30_000 })
    const client = platformClient(page.request)
    const stored = async () => (await client.call('ai.connections.list', { params: { orgId: org.id } })).items[0]!.modelDetails
    expect(await stored()).toEqual({ 'fake-model-large': { contextWindow: 1_000_000, readsImages: true, inputPrice: 0.3, outputPrice: 1.2 } })

    // Edit reads them again; a model taken off the list takes its details with it
    await page.reload()
    await tableRow(page, 'Our own server').locator('[data-ai-control="edit"]').click()
    const edit = settingsDialog(page, 'edit-ai-connection')
    await expect(edit.locator('[data-ai-connection-save]')).toBeDisabled()
    await fold(edit, 'fake-model-large').locator('summary').click()
    await expect(input(edit, 'fake-model-large', 'inputPrice')).toHaveValue('0.3')
    await expect(input(edit, 'fake-model-large', 'readsImages')).toBeChecked()
    await field(edit, 'models').fill('fake-model')
    await edit.locator('[data-ai-connection-save]').click()
    await expect(edit).toHaveCount(0)
    expect(await stored()).toEqual({})
  })

  test('validation before any request: a 7-character key, private and local addresses, a preset the cloud cannot share, 101 globs and a 201-character glob; the same bodies by hand answer 400; at 50 connections Add is disabled and a 51st by hand answers 402; nothing stored', async ({ page, org, addMember }) => {
    test.setTimeout(420_000)
    await openAiPage(page, org)
    const writes = countAiWrites(page, org)

    await page.locator('[data-ai-control="add"]').click()
    const add = settingsDialog(page, 'add-ai-connection')
    await field(add, 'preset').selectOption('custom')
    await field(add, 'name').fill('Refused')
    await field(add, 'baseUrl').fill('http://10.0.0.5/v1')
    await field(add, 'models').fill('fake-model')
    await field(add, 'apiKey').fill('sk-1234')
    await add.locator('[data-ai-connection-save]').click()
    await expect(field(add, 'baseUrl')).toHaveAccessibleDescription(new RegExp(escapeRe(en('cloud.ai.url.privateAddress'))))
    await expect(field(add, 'apiKey')).toHaveAccessibleDescription(new RegExp(escapeRe(en('web.settings.ai.keyTooShort', { min: 8 }))))
    await field(add, 'baseUrl').fill('http://localhost:1234/v1')
    await expect(field(add, 'baseUrl')).toHaveAccessibleDescription(new RegExp(escapeRe(en('cloud.ai.url.localAddress'))))
    // A preset the cloud cannot share: listed under "Cannot be shared", its reason at once
    await expect(add.locator(`optgroup[label="${en('web.settings.ai.cannotShare')}"] option[value="amazon-bedrock"]`)).toHaveCount(1)
    // "Another provider" is where the line below the field says: behind all of them
    await expect(field(add, 'preset').locator('option').last()).toHaveAttribute('value', 'custom')
    await expect(field(add, 'preset').locator('option[value="custom"]')).toHaveCount(1)
    await field(add, 'preset').selectOption('amazon-bedrock')
    await expect(field(add, 'preset')).toHaveAccessibleDescription(en('web.settings.ai.notShareable'))
    await add.locator('[data-ai-connection-save]').click()
    await axeAtBothWidths(page)
    await shot(page, 'refused-preset')
    await add.getByRole('button', { name: en('cloud.common.cancel') }).click()
    await expect(add).toHaveCount(0)

    // The policies: 101 globs, then one of 201 characters
    await policyToggle(page, 'allowedModels').check()
    await policyText(page, 'allowedModels').fill(Array.from({ length: 101 }, (_, i) => `model-${i}*`).join('\n'))
    await policySave(page).click()
    await expect(policyText(page, 'allowedModels')).toHaveAccessibleDescription(new RegExp(escapeRe(en('web.settings.ai.tooManyGlobs', { n: 101, max: 100 }))))
    await policyText(page, 'allowedModels').fill('a'.repeat(201))
    await expect(policyText(page, 'allowedModels')).toHaveAccessibleDescription(new RegExp(escapeRe(en('web.settings.ai.globTooLong', { line: 1, max: 200 }))))
    await policyToggle(page, 'allowedMcpServers').check()
    await policyText(page, 'allowedMcpServers').fill(`url:https://${'m'.repeat(200)}.example.com/*`)
    await expect(policyText(page, 'allowedMcpServers')).toHaveAccessibleDescription(new RegExp(escapeRe(en('web.settings.ai.globTooLong', { line: 1, max: 200 }))))
    await policySave(page).click()
    expect(writes.count(), 'nothing is sent while the form shows a problem').toBe(0)

    // The same bodies sent by hand
    const client = platformClient(page.request)
    const orgId = org.id
    const refusedBodies: Array<[string, CreateAiConnectionBody, string | null]> = [
      ['a 7-character key', connectionBody('short-key', { apiKey: 'sk-1234' }), null],
      ['a private address', connectionBody('private', { baseUrl: 'http://10.0.0.5/v1' }), 'cloud.ai.url.privateAddress'],
      ['a local address', connectionBody('local', { baseUrl: 'http://localhost:1234/v1' }), 'cloud.ai.url.localAddress'],
      ['a port no workspace reaches', connectionBody('port', { baseUrl: 'https://models.example.test:8443/v1' }), 'cloud.ai.url.closedPort'],
      ['a preset the cloud cannot share', connectionBody('bedrock', { presetId: 'amazon-bedrock', providerType: 'pi', baseUrl: undefined }), 'web.settings.ai.notShareable'],
    ]
    for (const [what, body, reason] of refusedBodies) {
      const answer = await sendByHand(page, 'POST', `/api/v1/orgs/${orgId}/ai-connections`, body)
      expect(answer, what).toMatchObject({ status: 400, error: { code: 'validation_failed' } })
      if (reason) expect((answer.error?.details as Array<{ message: string }>).map(d => d.message), what).toContain(reason)
    }
    const policy = { expectedVersion: 0, allowedMcpServers: null, defaultPermissionMode: null, allowWorkspaceConnections: true, defaultConnectionSlug: null }
    for (const [what, allowedModels] of [['101 globs', Array.from({ length: 101 }, (_, i) => `model-${i}*`)], ['a 201-character glob', ['a'.repeat(201)]]] as const) {
      const answer = await sendByHand(page, 'PUT', `/api/v1/orgs/${orgId}/ai-policy`, { ...policy, allowedModels })
      expect(answer, what).toMatchObject({ status: 400, error: { code: 'validation_failed' } })
    }
    expect((await client.call('ai.connections.list', { params: { orgId } })).items, 'nothing stored').toEqual([])
    expect((await client.call('ai.policy.get', { params: { orgId } })).policy).toMatchObject({ version: 0, allowedModels: null })

    // 50 connections (two admins, within the routes' write limit), then the 51st
    await addMember(org, 'admin@acme.test', 'admin')
    const { request: adminRequest } = await signedInRequestContext('admin@acme.test')
    try {
      const admin = platformClient(adminRequest)
      for (let i = 1; i <= 50; i++) await createPaced(i % 2 ? client : admin, orgId, connectionBody(`c-${String(i).padStart(2, '0')}`))
      const fiftyFirst = await outcome(admin.call('ai.connections.create', { params: { orgId }, body: connectionBody('c-51') }))
      expect(fiftyFirst).toMatchObject({ status: 402, code: 'quota_exceeded', details: { limit: 'ai_connections_per_org' } })
    } finally {
      await adminRequest.dispose()
    }
    await page.reload()
    await expect(page.locator('[data-settings-table="ai-connections"] tbody tr')).toHaveCount(50, { timeout: 30_000 })
    await expect(page.locator('[data-ai-control="add"]')).toBeDisabled()
    await expect(page.getByText(en('web.settings.ai.limitReached', { max: 50 }))).toBeVisible()
    const stored = (await client.call('ai.connections.list', { params: { orgId } })).items
    expect(stored).toHaveLength(50)
    expect(stored.map(c => c.slug)).not.toContain('c-51')
  })

  test('a member who is not an admin sees the page read only and every write answers 403; an admin of another organisation gets 404', async ({ page, org, addMember }) => {
    test.setTimeout(180_000)
    const created = await asOwner(org, async (client) => {
      const { connection } = await client.call('ai.connections.create', { params: { orgId: org.id }, body: connectionBody('acme-openai', { name: 'Acme OpenAI', models: ['fake-model', 'gpt-4.1-mini'] }) })
      await client.call('ai.policy.put', { params: { orgId: org.id }, body: { expectedVersion: 0, allowedModels: ['gpt-4.1*'], allowedMcpServers: ['url:https://mcp.example.com/*'], defaultPermissionMode: 'ask', allowWorkspaceConnections: false, defaultConnectionSlug: 'acme-openai' } })
      return connection
    })
    await addMember(org, 'editor@acme.test', 'editor')
    await signInAs(page, 'editor@acme.test', aiPage(org))
    await expect(page.getByRole('heading', { level: 1, name: en('web.settings.ai.title') })).toBeVisible()
    await expect(page.locator('[data-ai-read-only]')).toHaveText(en('web.settings.ai.readOnly'))
    const row = tableRow(page, 'Acme OpenAI')
    await expect(row).toHaveCount(1)
    await expect(page.locator('[data-ai-control]')).toHaveCount(0)
    await expect(page.locator('[data-ai-connection-key]')).toHaveCount(0)
    await expect(page.getByRole('columnheader', { name: en('web.settings.ai.columnKey') })).toHaveCount(0)
    await expect(page.locator('[data-ai-last-error]')).toHaveCount(0)
    await expect(page.getByRole('columnheader', { name: en('web.settings.ai.columnLastError') })).toHaveCount(0)
    await expect(page.locator('[data-ai-policy-read-only]')).toBeVisible()
    await expect(page.locator('[data-ai-policy-form]')).toHaveCount(0)
    await expect(page.locator('[data-ai-policy="allowedModels"]')).toHaveText('gpt-4.1*')
    await expect(page.locator('[data-ai-policy="allowedMcpServers"]')).toHaveText('url:https://mcp.example.com/*')
    await expect(page.locator('[data-ai-policy="defaultPermissionMode"]')).toHaveText(en('mode.askToEdit'))
    await expect(page.locator('[data-ai-policy="allowBypassPermissions"]')).toHaveText(en('web.settings.ai.yes'))
    await expect(page.locator('[data-ai-policy="allowWorkspaceConnections"]')).toHaveText(en('web.settings.ai.no'))
    await expect(page.locator('[data-ai-policy="defaultConnectionSlug"]')).toHaveText('Acme OpenAI')
    await expect(page.getByText(en('web.settings.ai.policiesReadOnly'))).toBeVisible()
    await axeAtBothWidths(page)
    await shot(page, 'org-ai-page-member')

    // Every write sent by hand: 403; the member's list has no key ends
    const member = platformClient(page.request)
    const orgId = org.id
    const connectionId = created.id
    const writes: Array<[string, () => Promise<unknown>]> = [
      ['create', () => member.call('ai.connections.create', { params: { orgId }, body: connectionBody('mine') })],
      ['update', () => member.call('ai.connections.update', { params: { orgId, connectionId }, body: { expectedVersion: 1, name: 'Mine now' } })],
      ['replace key', () => member.call('ai.connections.rotateKey', { params: { orgId, connectionId }, body: { apiKey: newKey() } })],
      ['delete', () => member.call('ai.connections.delete', { params: { orgId, connectionId } })],
      ['policy', () => member.call('ai.policy.put', { params: { orgId }, body: { expectedVersion: 1, allowedModels: null, allowedMcpServers: null, defaultPermissionMode: null, allowWorkspaceConnections: true, defaultConnectionSlug: null } })],
    ]
    for (const [what, call] of writes) expect(await outcome(call()), what).toMatchObject({ status: 403, code: 'forbidden' })
    const seen = await member.call('ai.connections.list', { params: { orgId } })
    expect(seen.items.map(c => [c.slug, c.keyLast4])).toEqual([['acme-openai', null]])
    const after = await asOwner(org, async client => ({
      connections: (await client.call('ai.connections.list', { params: { orgId } })).items,
      policy: (await client.call('ai.policy.get', { params: { orgId } })).policy,
    }))
    expect(after.connections.map(c => [c.name, c.version, c.keyLast4])).toEqual([['Acme OpenAI', 1, created.keyLast4]])
    // the connection was the organisation's first, so it became the default (1); then the owner chose the policies (2)
    expect(after.policy).toMatchObject({ version: 2, allowedModels: ['gpt-4.1*'] })

    // admin@acme.test, an admin of Acme Dev and not a member here: 404 on reads and writes
    const { request } = await signedInRequestContext('admin@acme.test')
    try {
      const stranger = platformClient(request)
      expect(await outcome(stranger.call('ai.connections.list', { params: { orgId } }))).toMatchObject({ status: 404 })
      expect(await outcome(stranger.call('ai.policy.get', { params: { orgId } }))).toMatchObject({ status: 404 })
      expect(await outcome(stranger.call('ai.connections.create', { params: { orgId }, body: connectionBody('theirs') }))).toMatchObject({ status: 404 })
      expect(await outcome(stranger.call('ai.connections.delete', { params: { orgId, connectionId } }))).toMatchObject({ status: 404 })
    } finally {
      await request.dispose()
    }
  })

  test('an admin forbids Bypass permissions: it is no default any more either, and the page says so after a reload; axe at 1280 and 390 px', async ({ page, org }) => {
    test.setTimeout(120_000)
    await openAiPage(page, org)
    const level = page.locator('[data-ai-policy-field="defaultPermissionMode"]')
    const bypass = page.locator('[data-ai-policy-field="allowBypassPermissions"]')
    const levels = () => level.locator('option').allInnerTexts()
    await expect(bypass).toBeChecked()
    expect(await levels()).toContain(en('mode.execute'))
    await level.selectOption('allow-all')

    // Turned off: new sessions start in Auto instead, and the select no longer has the level
    await bypass.uncheck()
    await expect(level).toHaveValue('guarded')
    expect(await levels()).not.toContain(en('mode.execute'))
    await expect(page.getByText(en('web.settings.ai.allowBypassPermissionsHint'))).toBeVisible()
    await axeAtBothWidths(page)
    await policySave(page).click()
    await expect(page.getByText(en('web.settings.ai.policySaved'))).toBeVisible()
    await shot(page, 'policy-bypass-forbidden')
    await page.reload()
    await expect(bypass).not.toBeChecked()
    await expect(level).toHaveValue('guarded')
    const client = platformClient(page.request)
    expect((await client.call('ai.policy.get', { params: { orgId: org.id } })).policy).toMatchObject({ version: 1, allowBypassPermissions: false, defaultPermissionMode: 'guarded' })
  })

  test('two admins save the policies at once: the second gets version_conflict with their edits kept, the stored policy is the first admin\'s, and Reload shows it', async ({ page, browser, org, addMember, consoleGuard }) => {
    test.setTimeout(180_000)
    consoleGuard.allow(/status of 409/)
    await addMember(org, 'admin@acme.test', 'admin')
    await openAiPage(page, org)
    const { context, page: admin } = await personPage(browser, 'admin@acme.test', aiPage(org))
    try {
      await expect(admin.locator('[data-ai-policy-form]')).toBeVisible({ timeout: 30_000 })

      // The owner saves first
      await policyToggle(page, 'allowedModels').check()
      await policyText(page, 'allowedModels').fill('gpt-4.1*')
      await page.locator('[data-ai-test-model]').fill('gpt-4.1-mini')
      await expect(page.locator('[data-ai-verdict]')).toHaveText(en('web.settings.ai.verdictAllowed'))
      await page.locator('[data-ai-test-model]').fill('gpt-4o')
      await expect(page.locator('[data-ai-verdict]')).toHaveText(en('web.settings.ai.verdictNotAllowed'))
      await policySave(page).click()
      await expect(page.getByText(en('web.settings.ai.policySaved'))).toBeVisible()

      // The admin, on the policy as read before: 409, the edits kept
      await policyToggle(admin, 'allowedMcpServers').check()
      await policyText(admin, 'allowedMcpServers').fill('url:https://mcp.example.com/*')
      await admin.locator('[data-ai-policy-field="defaultPermissionMode"]').selectOption('safe')
      const conflict = admin.waitForResponse(r => r.url().endsWith(`/api/v1/orgs/${org.id}/ai-policy`) && r.request().method() === 'PUT')
      await policySave(admin).click()
      const answered = await conflict
      expect(answered.status()).toBe(409)
      expect(await answered.json()).toMatchObject({ error: { code: 'conflict', details: { reason: 'version_conflict', currentVersion: 1 } } })
      const alert = admin.locator('[data-ai-policy-form] [data-ai-conflict]')
      await expect(alert).toContainText(en('web.settings.ai.changedElsewhere'))
      await expect(policyText(admin, 'allowedMcpServers')).toHaveValue('url:https://mcp.example.com/*')
      await expect(admin.locator('[data-ai-policy-field="defaultPermissionMode"]')).toHaveValue('safe')
      await expect(policyToggle(admin, 'allowedModels')).not.toBeChecked()
      await axeAtBothWidths(admin)
      await shot(admin, 'policy-changed-elsewhere')
      const stored = await asOwner(org, async client => (await client.call('ai.policy.get', { params: { orgId: org.id } })).policy)
      expect(stored).toMatchObject({ version: 1, allowedModels: ['gpt-4.1*'], allowedMcpServers: null, defaultPermissionMode: null })

      // Reload shows the owner's change and keeps the admin's edits; the next save holds both
      await admin.locator('[data-ai-reload]').click()
      await expect(alert).toHaveCount(0)
      await expect(policyToggle(admin, 'allowedModels')).toBeChecked()
      await expect(policyText(admin, 'allowedModels')).toHaveValue('gpt-4.1*')
      await expect(policyToggle(admin, 'allowedMcpServers')).toBeChecked()
      await expect(policyText(admin, 'allowedMcpServers')).toHaveValue('url:https://mcp.example.com/*')
      await expect(admin.locator('[data-ai-policy-field="defaultPermissionMode"]')).toHaveValue('safe')
      await policySave(admin).click()
      await expect(admin.getByText(en('web.settings.ai.policySaved'))).toBeVisible()
      const both = await asOwner(org, async client => (await client.call('ai.policy.get', { params: { orgId: org.id } })).policy)
      expect(both).toMatchObject({ version: 2, allowedModels: ['gpt-4.1*'], allowedMcpServers: ['url:https://mcp.example.com/*'], defaultPermissionMode: 'safe' })
    } finally {
      await context.close()
    }
  })
})

/** The workspace's Settings opens as a dialog over the app. */
const workspaceSettings = (page: Page) => page.getByRole('dialog', { name: en('sidebar.settings') })

/** Opens the workspace's Settings on `pageTitle` from the sidebar, as a person does. */
async function openWorkspaceSettings(page: Page, pageTitle: string): Promise<Locator> {
  const settings = workspaceSettings(page)
  // A dialog that is closing still shows for its animation: wait until it is gone before deciding
  await expect(page.locator('[role="dialog"][data-state="closed"]')).toHaveCount(0)
  if (!(await settings.isVisible())) await page.getByRole('button', { name: en('sidebar.settings'), exact: true }).click()
  await settings.getByRole('navigation').getByText(pageTitle, { exact: true }).click()
  return settings
}

/** A connection's row in the workspace's Settings > AI (the one with a ··· menu). */
const workspaceConnectionRow = (settings: Locator, name: string) =>
  settings.locator('[data-layout="settings-row"]')
    .filter({ has: settings.page().getByText(name, { exact: true }) })
    .filter({ has: settings.page().getByRole('button', { name: en('common.more') }) })

/** A new chat in the project, its composer ready. */
async function newChat(page: Page): Promise<void> {
  await page.getByTestId('project-threads-button').click()
  await page.getByTestId('threads-panel-new-chat').click()
  await expect(page.locator('[contenteditable="true"]').first()).toBeVisible({ timeout: 30_000 })
  // Session details can open beside a new chat; it may also close by itself as the chat settles
  const details = page.getByRole('button', { name: en('sessionDetails.close') })
  if (await details.isVisible()) await details.click({ timeout: 5_000 }).catch(() => {})
}

async function send(page: Page, text: string): Promise<void> {
  await page.locator('[contenteditable="true"]').first().click()
  await page.keyboard.type(text)
  await page.getByRole('button', { name: en('shortcuts.sendMessage') }).click()
}

const answer = (page: Page, text: string | RegExp) => page.locator('[data-message-id]').filter({ hasText: text })

/**
 * The models the new chat's model menu offers for `slug` (the menu lists the connections before the first message,
 * each with its models a hover away); closes the menu after.
 */
async function pickerModels(page: Page, chip: RegExp, slug: string): Promise<string[]> {
  await page.getByRole('button', { name: chip }).first().click()
  const connection = page.getByTestId(`model-menu-connection-${slug}`)
  await expect(connection).toBeVisible()
  await connection.hover()
  const group = page.getByRole('group', { name: en('common.model') }).last()
  await expect(group).toBeVisible()
  const items = (await group.getByRole('menuitem').allInnerTexts()).map(modelName)
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  return items
}

/** The model chip's name for a model id: the id itself or the menu's form ("Scripted 7370c027"). */
const chipName = (...ids: string[]) => new RegExp(ids.map(id => id.split('-').map(escapeRe).join('[- ]')).join('|'), 'i')

/** A model as the menu shows it ("Gpt 4.1 mini" for `gpt-4.1-mini`), lower case with spaces for dashes, to compare. */
const modelName = (text: string) => text.trim().toLowerCase().replace(/[-\s]+/g, ' ')

test.describe('in a running workspace (WEB-17)', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  test.beforeEach(async ({ page }) => {
    await page.setViewportSize(WIDE)
  })

  // The page leaves the app before its workspace's runner goes, so no read is cut off by the deletion
  test.afterEach(async ({ page, org }) => {
    await page.goto('about:blank')
    await deleteWorkspaces(org)
  })

  test('a shared connection reaches a running workspace within 60 s with the Organisation label, read only, and answers a chat; allowed models and MCP servers reach it within 60 s (model picker, Settings > Enterprise); deleting it removes it within 60 s', async ({ page, org, fakeGithub, fakeModel, scriptedModel }) => {
    test.setTimeout(600_000)
    const reply = 'The organisation connection answered.'
    const model = await scriptedModel(body => (askedBy(body) === 'chat' && hasTools(body) ? { content: reply } : undefined), { reply: 'Connected.' })
    const { workspace, route } = await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel })
    const target = { orgId: org.id, workspaceId: workspace.id }
    /** Back on the project's screen (a chat has no new-chat button of the project's). */
    const toProject = async () => {
      await page.goto(`/o/${org.slug}/agents/w/${workspace.id}?route=${encodeURIComponent(route)}`)
      await expect(page.locator('[data-testid="project-name-menu"]')).toBeVisible({ timeout: 60_000 })
    }

    // The owner, as organisation admin, in a second tab
    const admin = await page.context().newPage()
    await admin.setViewportSize(WIDE)
    await openAiPage(admin, org)
    await addThroughDialog(admin, { name: 'Acme OpenAI', baseUrl: model.baseUrl, models: [model.model, 'gpt-4.1-mini'], key: newKey() })
    const added = Date.now()

    await page.bringToFront()
    const settings = await openWorkspaceSettings(page, en('settings.ai.title'))
    const row = workspaceConnectionRow(settings, 'Acme OpenAI')
    await expect(row).toBeVisible({ timeout: 60_000 })
    const reachedMs = Date.now() - added
    console.log(`[web-17] delivery (${test.info().project.name}): the shared connection was listed in the workspace's Settings > AI ${reachedMs} ms after the admin's save`)
    expect(reachedMs).toBeLessThan(60_000)
    await expect(row.getByTestId('org-connection-label')).toHaveText(en('cloud.ai.orgConnection'))

    // Read only: the menu offers Set as default and Validate, not Rename, Edit, Model settings, Duplicate or Delete
    await row.getByRole('button', { name: en('common.more') }).click()
    const items = (await page.getByRole('menuitem').allInnerTexts()).map(text => text.trim())
    expect(items).toContain(en('settings.ai.setAsDefault'))
    expect(items).toContain(en('settings.ai.validateConnection'))
    for (const hidden of [en('common.rename'), en('common.edit'), en('common.delete'), en('settings.ai.profiles.addProfile'), en('settings.ai.profiles.modelSettings.open')]) expect(items).not.toContain(hidden)
    await page.getByRole('menuitem').filter({ hasText: en('settings.ai.setAsDefault') }).click()
    await expect(row).toContainText(en('common.default'))
    await shot(page, 'workspace-settings-ai-organisation')
    await expectNoSeriousViolations(page)

    // The runner refuses a change sent anyway, in the organisation's words
    expect(await runnerCall(page, target, 'LLM_Connection:delete', ['org-acme-openai'])).toEqual({ kind: 'error', code: 'FORBIDDEN_ROLE', message: MANAGED_CONNECTION })

    // A chat on it answers
    await page.keyboard.press('Escape')
    await expect(settings).toHaveCount(0)
    await newChat(page)
    const before = await pickerModels(page, chipName(model.model), 'org-acme-openai')
    expect(before).toEqual([modelName(model.model), modelName('gpt-4.1-mini')])
    await send(page, 'Hello from the organisation connection')
    await expect(answer(page, reply)).toBeVisible({ timeout: 90_000 })
    expect(model.requests.length).toBeGreaterThan(0)
    await page.getByRole('button', { name: /^Permissions:/ }).click()
    await page.getByRole('option', { name: /^Bypass permissions(?![a-z])/ }).click()
    await expect(page.getByRole('button', { name: 'Permissions: Bypass permissions', exact: true })).toBeVisible()

    // The policies reach the workspace: its open Settings > Enterprise shows them. Measured on the page alone: a call
    // to the runner from the test would open a client, and a new client makes the runner beat at once.
    const enterprise = await openWorkspaceSettings(page, en('settings.enterprise.title'))
    await expect(enterprise.getByTestId('managed-setting-allowedModels')).toHaveCount(0)
    await expect(enterprise.getByText(en('cloud.enterprise.noneDesc'), { exact: true })).toBeVisible()
    await admin.bringToFront()
    await policyToggle(admin, 'allowedModels').check()
    await policyText(admin, 'allowedModels').fill('gpt-4.1*')
    await policyToggle(admin, 'allowedMcpServers').check()
    await policyText(admin, 'allowedMcpServers').fill('url:https://mcp.example.com/*')
    await admin.locator('[data-ai-policy-field="allowBypassPermissions"]').uncheck()
    await policySave(admin).click()
    await expect(admin.getByText(en('web.settings.ai.policySaved'))).toBeVisible()
    const saved = Date.now()
    await page.bringToFront()
    await expect(enterprise.getByTestId('managed-setting-allowedModels')).toHaveText('gpt-4.1*', { timeout: 60_000 })
    const policyMs = Date.now() - saved
    console.log(`[web-17] delivery (${test.info().project.name}): the policies showed in the workspace's open Settings > Enterprise ${policyMs} ms after the admin's save`)
    expect(policyMs).toBeLessThan(60_000)

    // Settings > Enterprise: the values with the cloud's source text
    await expect(enterprise.getByTestId('managed-setting-allowedMcpServers')).toHaveText('url:https://mcp.example.com/*')
    // Each managed value says where it comes from: the organisation, never the runner's policy file
    await expect(enterprise.getByTestId('managed-setting-allowBypassPermissions')).toHaveText(en('settings.enterprise.managed.bypassForbidden'))
    await expect(enterprise.getByText(en('cloud.enterprise.source'), { exact: true })).toHaveCount(3)
    await expect(enterprise.getByText(/managed-settings\.json/)).toHaveCount(0)
    // The page names the organisation as the source, never the desktop's MDM or Group Policy
    await expect(enterprise.getByText(en('cloud.enterprise.managedDescription'), { exact: true })).toBeVisible()
    await expect(enterprise.getByText(/MDM|Group Policy/)).toHaveCount(0)
    await shot(page, 'workspace-enterprise-organisation')
    await expectNoSeriousViolations(page)
    await page.keyboard.press('Escape')
    await expect(enterprise).toHaveCount(0)
    // The open chat ran with Bypass permissions: it goes on in Auto, and the level is gone from its picker
    await expect(page.getByRole('button', { name: 'Permissions: Auto', exact: true })).toBeVisible()
    await page.getByRole('button', { name: /^Permissions:/ }).click()
    await expect(page.getByRole('option', { name: /^Auto(?![a-z])/ })).toBeVisible()
    await expect(page.getByRole('option', { name: /^Bypass permissions(?![a-z])/ })).toHaveCount(0)
    await shot(page, 'workspace-permissions-organisation')
    await page.keyboard.press('Escape')
    const managed = await runnerCall(page, target, 'managedSettings:get')
    expect(managed.kind === 'result' ? (managed.result as { settings?: { allowedModels?: string[] } }).settings?.allowedModels : managed).toEqual(['gpt-4.1*'])

    // The model picker lists only the allowed model
    await toProject()
    await newChat(page)
    await expect.poll(async () => pickerModels(page, chipName(model.model, 'gpt-4.1-mini'), 'org-acme-openai'), { timeout: 30_000 })
      .toEqual([modelName('gpt-4.1-mini')])

    // Delete: gone from the workspace's open Settings > AI within 60 s
    const after = await openWorkspaceSettings(page, en('settings.ai.title'))
    const listed = workspaceConnectionRow(after, 'Acme OpenAI')
    await expect(listed).toBeVisible({ timeout: 30_000 })
    await admin.bringToFront()
    const orgRow = tableRow(admin, 'Acme OpenAI')
    await orgRow.locator('[data-ai-control="delete"]').click()
    const remove = settingsDialog(admin, 'delete-ai-connection')
    await remove.getByRole('textbox').fill('Acme OpenAI')
    await remove.getByRole('button', { name: en('web.settings.ai.deleteConfirm') }).click()
    await expect(admin.getByText(en('web.settings.ai.deleted', { name: 'Acme OpenAI' }))).toBeVisible()
    const deleted = Date.now()
    await page.bringToFront()
    await expect(listed).toHaveCount(0, { timeout: 60_000 })
    const goneMs = Date.now() - deleted
    console.log(`[web-17] delivery (${test.info().project.name}): the deleted connection left the workspace's Settings > AI ${goneMs} ms after the admin's delete`)
    expect(goneMs).toBeLessThan(60_000)
    const left = await runnerCall(page, target, 'LLM_Connection:list')
    expect(left.kind).toBe('result')
    expect((left as { result: Array<{ slug: string }> }).result.map(c => c.slug)).not.toContain('org-acme-openai')
    await admin.close()
  })

  test('a shared connection whose provider refuses the key: the admin page shows the last error with the workspace and time (axe at 1280 and 390 px); a viewer gets none; never the provider\'s words; Replace key clears it', async ({ page, browser, org, addMember, fakeGithub, fakeModel, scriptedModel, consoleGuard }) => {
    test.setTimeout(600_000)
    // Words a provider could put in its answer: they must reach neither the platform nor the admin page
    const providerWords = `Incorrect API key provided: web17-${randomBytes(4).toString('hex')}`
    const model = await scriptedModel(body => (askedBy(body) === 'chat' && hasTools(body) ? { error: { status: 401, message: providerWords } } : undefined), { reply: 'Connected.' })
    consoleGuard.allow(/Incorrect API key|status of 401/i)
    const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel })
    const target = { orgId: org.id, workspaceId: workspace.id }
    await asOwner(org, client => client.call('ai.connections.create', { params: { orgId: org.id }, body: connectionBody('acme-refused', { name: 'Acme refused', baseUrl: model.baseUrl, models: [model.model] }) }))
    const settings = await openWorkspaceSettings(page, en('settings.ai.title'))
    await expect(workspaceConnectionRow(settings, 'Acme refused')).toBeVisible({ timeout: 60_000 })
    expect(await runnerCall(page, target, 'LLM_Connection:setDefault', ['org-acme-refused'])).toMatchObject({ kind: 'result' })
    await page.keyboard.press('Escape')
    await expect(settings).toHaveCount(0)

    // The chat fails as before: the person sees the error in the chat
    await newChat(page)
    await send(page, 'Is the shared key still good?')
    await expect(page.getByRole('button', { name: en('chat.showTechnicalDetails') })).toBeVisible({ timeout: 120_000 })
    const failed = Date.now()

    // The admin page shows it, read again until the runner's report arrived
    const admin = await page.context().newPage()
    await admin.setViewportSize(WIDE)
    await openAiPage(admin, org)
    const row = tableRow(admin, 'Acme refused')
    const cell = row.locator('[data-ai-last-error]:visible')
    await expect(async () => {
      await admin.reload()
      await expect(cell).toHaveAttribute('data-ai-last-error', 'invalid_api_key', { timeout: 5_000 })
    }).toPass({ timeout: 120_000, intervals: [3_000] })
    console.log(`[web-17] last error (${test.info().project.name}): shown on the admin page ${Date.now() - failed} ms after the chat failed`)
    await expect(cell).toContainText(en('web.settings.ai.lastErrorInvalidApiKey'))
    await expect(cell).toContainText(`In ${workspace.name},`)
    await expect(admin.getByRole('columnheader', { name: en('web.settings.ai.columnLastError') })).toBeVisible()
    await shot(admin, 'org-ai-last-error')
    // Below 768 px it shows under the connection's name
    await admin.setViewportSize(NARROW)
    await nextFrames(admin)
    await expect(cell).toHaveCount(1)
    await expect(cell).toContainText(en('web.settings.ai.lastErrorInvalidApiKey'))
    await shot(admin, 'org-ai-last-error-narrow')
    await axeAtBothWidths(admin)

    // The API: the code, the workspace and a time from this run, for the owner; never the provider's words
    const listed = await asOwner(org, client => client.call('ai.connections.list', { params: { orgId: org.id } }))
    const lastError = listed.items.find(c => c.slug === 'acme-refused')!.lastError
    expect(lastError).toMatchObject({ code: 'invalid_api_key', workspaceId: workspace.id, workspaceName: workspace.name })
    expect(Date.parse(lastError!.at)).toBeGreaterThan(failed - 180_000)
    expect(Date.parse(lastError!.at)).toBeLessThanOrEqual(Date.now())
    expect(JSON.stringify(listed)).not.toContain(providerWords)
    expect(await admin.content()).not.toContain(providerWords)

    // A viewer: no column, and the API gives them null
    await addMember(org, 'viewer@acme.test', 'viewer')
    const viewer = await personPage(browser, 'viewer@acme.test', aiPage(org))
    await expect(tableRow(viewer.page, 'Acme refused')).toHaveCount(1)
    await expect(viewer.page.locator('[data-ai-last-error]')).toHaveCount(0)
    await expect(viewer.page.getByRole('columnheader', { name: en('web.settings.ai.columnLastError') })).toHaveCount(0)
    const seen = (await (await viewer.page.request.get(`/api/v1/orgs/${org.id}/ai-connections`)).json()) as { items: AiConnection[] }
    expect(seen.items.map(c => [c.slug, c.lastError])).toEqual([['acme-refused', null]])
    await viewer.context.close()

    // Replace key clears it, on the page at once and in what the platform keeps
    await row.locator('[data-ai-control="key"]').click()
    const replace = settingsDialog(admin, 'replace-ai-key')
    await field(replace, 'newKey').fill(newKey())
    await replace.getByRole('button', { name: en('web.settings.ai.replaceKey') }).click()
    await expect(replace).toHaveCount(0)
    await expect(cell).toHaveText(en('web.settings.ai.lastErrorNone'))
    await admin.reload()
    await expect(cell).toHaveText(en('web.settings.ai.lastErrorNone'), { timeout: 30_000 })
    const after = await asOwner(org, client => client.call('ai.connections.list', { params: { orgId: org.id } }))
    expect(after.items.find(c => c.slug === 'acme-refused')!.lastError).toBeNull()
    await admin.close()
  })

  test('@nightly a shared connection to a real model answers a chat in a running workspace', async ({ page, org, fakeGithub, fakeModel, realModel }) => {
    test.setTimeout(600_000)
    const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel })
    // The connection's address is the stack's fake model, which forwards this model id to the proxy that adds the
    // provider's key: the key the organisation stores here is a placeholder
    await asOwner(org, client => client.call('ai.connections.create', { params: { orgId: org.id }, body: connectionBody('acme-real', { name: 'Acme real model', baseUrl: realModel.baseUrl, models: [realModel.model] }) }))
    const settings = await openWorkspaceSettings(page, en('settings.ai.title'))
    const row = workspaceConnectionRow(settings, 'Acme real model')
    await expect(row).toBeVisible({ timeout: 60_000 })
    await expect(row.getByTestId('org-connection-label')).toBeVisible()
    expect(await runnerCall(page, { orgId: org.id, workspaceId: workspace.id }, 'LLM_Connection:setDefault', ['org-acme-real'])).toMatchObject({ kind: 'result' })
    await page.keyboard.press('Escape')
    await newChat(page)
    await send(page, 'Reply with the single word pong and nothing else.')
    await expect(answer(page, /pong/i)).toBeVisible({ timeout: 180_000 })
    console.log(`[web-17] real model (${realModel.provider} ${realModel.upstreamModel}): ${realModel.proxy.responses.length} response(s), statuses ${[...new Set(realModel.proxy.responses.map(r => r.status))].join(', ')}`)
    expect(realModel.proxy.responses.length).toBeGreaterThan(0)
    expect(realModel.proxy.responses.every(r => r.status === 200)).toBe(true)
  })
})
