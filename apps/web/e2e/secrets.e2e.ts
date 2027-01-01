/**
 * WEB-07 step 6's Secrets on the local stack, in Chromium, Firefox and WebKit:
 *
 * - Owners and admins see Secrets among the pages about security. Adding `DEPLOY_TOKEN` answers 201 and the table shows its kind and the
 *   last four characters. Afterwards the value is nowhere: not in the page, its storage, IndexedDB or the Cache API,
 *   not in a request URL or response body (only the one `PUT` body carries it), not in a crash report, not in the
 *   platform-api log written during the test.
 * - Invalid input shows its message, keeps Save disabled and sends nothing.
 * - Add never replaces: a name another admin created after the page loaded answers 412 and keeps the typed value.
 * - Replace asks first; Delete needs the name typed; the audit log has the three events without the value.
 * - Editors and viewers see no Secrets page (a direct address says not allowed) and the API refuses them; another
 *   organisation's member gets 404.
 * - Failures by `page.route`: 500 keeps the dialog with the request id, 402 says the limit; 500 rows render at once
 *   and the filter narrows them. `@perf`: the 500 rows are drawn within 500 ms of the list's answer, on the built app
 *   in Chromium (CI's built-app step; the development server's unbundled modules are not what the budget is for).
 * - A workspace's Secrets tab, for its owner only; after a stop and a start the runner's `secret.delivered` lists the
 *   name, never the value. Needs runner containers (`NEXGILE_DEV_RUNNERS=provider`), skipped without.
 */
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { Page, Request } from '@playwright/test'
import type { AuditEventSummary, PlatformClient, SecretMeta, Workspace } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { REPO_ROOT, signedInRequestContext } from './support/people.ts'
import { partsOn } from './support/parts.ts'
import { isDevelopmentVersion } from './support/perf.ts'
import { platformClient } from './support/platform.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { browserStorageText, en } from './support/session-checks.ts'
import { stack } from './support/stack.ts'
import { asOwner, createSettledWorkspace, deleteWorkspaces } from './support/workspace.ts'

const secretsPage = (org: TestOrg) => `/o/${org.slug}/settings/secrets`
const table = (page: Page) => page.locator('[data-settings-table="secrets"]')
const row = (page: Page, name: string) => table(page).locator(`[data-row-key="${name}"]`)
const addDialog = (page: Page) => page.locator('dialog[data-settings-dialog="add-secret"]')
const replaceDialog = (page: Page) => page.locator('dialog[data-settings-dialog="replace-secret"]')
const deleteDialog = (page: Page) => page.locator('dialog[data-settings-dialog="delete-secret"]')
const secretValue = () => `e2e-secret-${randomBytes(12).toString('hex')}`
const PLATFORM_API_LOG = join(REPO_ROOT, 'infra', '.data', 'logs', 'platform-api.log')

/** Every request of the page with its body, and every same-origin answer's body. */
function recordTraffic(page: Page) {
  const requests: Array<{ method: string; url: string; body: string; request: Request }> = []
  const answers: Array<{ url: string; body: string }> = []
  page.on('request', request => requests.push({ method: request.method(), url: request.url(), body: request.postData() ?? '', request }))
  page.on('response', async (response) => {
    if (!response.url().startsWith(stack.web)) return
    try {
      answers.push({ url: response.url(), body: await response.text() })
    } catch {
      // A redirect or an answer the page dropped has no body to read
    }
  })
  return { requests, answers }
}

/** The `PUT`s of secrets the page sent. */
function secretPuts(traffic: ReturnType<typeof recordTraffic>) {
  return traffic.requests.filter(r => r.method === 'PUT' && /\/secrets\/[^/]+$/.test(new URL(r.url).pathname)).map(r => new URL(r.url).pathname)
}

/** What platform-api wrote to its log after `from` bytes (null when the stack keeps no log here, as on staging). */
function platformApiLogFrom(from: number | null): string | null {
  if (from === null || !existsSync(PLATFORM_API_LOG)) return null
  const text = readFileSync(PLATFORM_API_LOG)
  return text.subarray(Math.min(from, text.length)).toString('utf8')
}

function platformApiLogSize(): number | null {
  return existsSync(PLATFORM_API_LOG) ? statSync(PLATFORM_API_LOG).size : null
}

/** The Cache API's request URLs and answer bodies, as one text. */
async function cacheText(page: Page): Promise<string> {
  return page.evaluate(async () => {
    if (typeof caches === 'undefined') return ''
    const parts: string[] = []
    for (const name of await caches.keys()) {
      const cache = await caches.open(name)
      for (const request of await cache.keys()) {
        const answer = await cache.match(request)
        parts.push(`${name} ${request.url} ${answer ? await answer.text() : ''}`)
      }
    }
    return parts.join('\n')
  })
}

async function settingsReports(page: Page): Promise<unknown[]> {
  return page.evaluate(() => (window as unknown as { __nexgileSettingsReports?: unknown[] }).__nexgileSettingsReports ?? [])
}

async function openAdd(page: Page) {
  await page.getByRole('button', { name: en('web.settings.secrets.add'), exact: true }).click()
  await expect(addDialog(page)).toBeVisible()
  return addDialog(page)
}

const nameField = (dialog: ReturnType<typeof addDialog>) => dialog.getByLabel(en('web.settings.secrets.name'), { exact: true })
const valueField = (dialog: ReturnType<typeof addDialog>) => dialog.getByLabel(en('web.settings.secrets.value'), { exact: true })
const saveButton = (dialog: ReturnType<typeof addDialog>) => dialog.getByRole('button', { name: en('web.settings.secrets.save'), exact: true })

async function orgSecrets(client: PlatformClient, org: TestOrg): Promise<SecretMeta[]> {
  return [...(await client.call('secrets.org.list', { params: { orgId: org.id } })).items]
}

async function secretAudit(org: TestOrg, extra: { targetId?: string } = {}): Promise<AuditEventSummary[]> {
  return asOwner(org, async client => [...(await client.call('audit.list', { params: { orgId: org.id }, query: { action: 'secret.*', limit: 100, ...extra } })).items])
}

test('owner: Secrets among the pages about security; DEPLOY_TOKEN added with its hint; the value is nowhere afterwards, not even in a crash report', async ({ page, org, consoleGuard }) => {
  // The browser reports the 500 the test answers for the crash report
  consoleGuard.allow(/status of 500/)
  const value = secretValue()
  const logFrom = platformApiLogSize()
  const traffic = recordTraffic(page)
  const consoleText: string[] = []
  page.on('console', message => consoleText.push(message.text()))

  await page.goto(`/o/${org.slug}/settings/general`)
  const nav = page.getByRole('navigation', { name: en('web.settings.navLabel') })
  // The pages stand in groups (settings/registry.ts): the organisation, its people, workspaces and agents, documents, security with Secrets first, usage
  const settings = (...ids: string[]) => ids.map(id => en(`web.settings.${id}.title`))
  const pages = [
    en('web.setup.title'), ...settings('general'), en('web.privacy.org.title'),
    ...settings('members', 'guests'), en('web.sso.title'),
    ...settings('workspaces', 'git', 'ai'), en('specs.automations.org.title'),
    en('specs.knowledge.org.title'), ...settings('connections', 'unreadFiles'),
    ...settings('secrets', 'network', 'apiTokens', 'audit'),
    ...settings('usage', 'billing', 'activity'),
  ]
  // with every part on, the pages of other parts stand between them
  const links = nav.getByRole('link')
  await expect(partsOn().length > 0 ? links.filter({ hasText: new RegExp(`^(?:${pages.join('|')})$`) }) : links).toHaveText(pages)
  await nav.getByRole('link', { name: en('web.settings.secrets.title') }).click()
  await expect(page).toHaveURL(`${stack.web}${secretsPage(org)}`)
  await expect(page.getByRole('heading', { level: 1, name: en('web.settings.secrets.title') })).toBeFocused()
  await expect(page.getByText(en('web.settings.secrets.help'))).toBeVisible()
  await expect(table(page)).toContainText(en('web.settings.secrets.empty'))
  await expectNoSeriousViolations(page)

  const dialog = await openAdd(page)
  // A first click while the empty name has focus must still reach the switch.
  const sharing = dialog.getByRole('switch', { name: en('web.settings.secrets.share') })
  await expect(sharing).not.toBeChecked()
  await sharing.check()
  await sharing.press('Space')
  await expect(sharing).not.toBeChecked()
  await nameField(dialog).pressSequentially('deploy_token')
  await expect(nameField(dialog)).toHaveValue('DEPLOY_TOKEN')
  await expect(valueField(dialog)).toHaveAttribute('type', 'password')
  await expect(valueField(dialog)).toHaveAttribute('autocomplete', 'new-password')
  await expect(dialog.getByRole('switch', { name: en('web.settings.secrets.share') })).not.toBeChecked()
  await valueField(dialog).fill(value)
  await expectNoSeriousViolations(page)
  const put = page.waitForResponse(r => r.request().method() === 'PUT' && r.url().endsWith(`/api/v1/orgs/${org.id}/secrets/DEPLOY_TOKEN`))
  await saveButton(dialog).click()
  const answer = await put
  expect(answer.status()).toBe(201)
  expect(answer.request().headers()['if-none-match']).toBe('*')
  await expect(dialog).toHaveCount(0)

  const added = row(page, 'DEPLOY_TOKEN')
  await expect(added.locator('[data-secret-name]')).toHaveText('DEPLOY_TOKEN')
  await expect(added.locator('[data-secret-kind]')).toHaveAttribute('data-secret-kind', 'env')
  await expect(added.locator('[data-secret-hint]')).toHaveText(`••••${value.slice(-4)}`)
  await expect(page.getByText(en('web.settings.secrets.added', { name: 'DEPLOY_TOKEN' }))).toBeVisible()
  await expect(added.getByRole('button')).toHaveText([en('web.settings.secrets.replaceValue'), en('web.settings.secrets.delete')])

  // The value is nowhere: the page, its storage and caches, and every request and answer but the one PUT body
  expect(await page.content()).not.toContain(value)
  expect(await browserStorageText(page)).not.toContain(value)
  expect(await cacheText(page)).not.toContain(value)
  const carrying = traffic.requests.filter(r => r.body.includes(value))
  expect(carrying.map(r => `${r.method} ${new URL(r.url).pathname}`)).toEqual([`PUT /api/v1/orgs/${org.id}/secrets/DEPLOY_TOKEN`])
  expect(traffic.requests.filter(r => r.url.includes(value))).toEqual([])
  expect(traffic.answers.filter(a => a.body.includes(value)).map(a => a.url)).toEqual([])

  // A crash report: Replace with the same value, answered 500 by the test; the report holds codes only
  await page.route(`**/api/v1/orgs/${org.id}/secrets/DEPLOY_TOKEN`, route => route.request().method() === 'PUT'
    ? route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'test failure', requestId: 'req_e2e_leak' } }) })
    : route.fallback())
  await added.getByRole('button', { name: en('web.settings.secrets.replaceOf', { name: 'DEPLOY_TOKEN' }) }).click()
  const replace = replaceDialog(page)
  await valueField(replace).fill(value)
  await saveButton(replace).click()
  await replace.getByRole('button', { name: en('web.settings.secrets.replaceValue'), exact: true }).click()
  await expect(replace).toContainText('req_e2e_leak')
  const reports = await settingsReports(page)
  // the built app keeps no list of its reports (`SETTINGS_REPORTS_GLOBAL`)
  if (await isDevelopmentVersion(page)) expect(reports).toEqual([{ message: 'Settings page secrets: internal (500)', tags: { area: 'settings', page: 'secrets' }, extra: { requestId: 'req_e2e_leak' } }])
  expect(JSON.stringify(reports)).not.toContain(value)
  await replace.getByRole('button', { name: en('cloud.common.cancel') }).click()
  await expect(replace).toHaveCount(0)
  await page.unroute(`**/api/v1/orgs/${org.id}/secrets/DEPLOY_TOKEN`)
  expect(await page.content()).not.toContain(value)
  expect(await browserStorageText(page)).not.toContain(value)
  expect(consoleText.filter(text => text.includes(value))).toEqual([])

  // platform-api logged the write (`secret_written`) without the value
  const log = platformApiLogFrom(logFrom)
  if (log === null) test.info().annotations.push({ type: 'skip-part', description: 'no platform-api log on this stack' })
  else {
    expect(log).toContain('DEPLOY_TOKEN')
    expect(log).not.toContain(value)
  }
  console.log(`[web-07] leak scan: 0 matches in the page HTML, localStorage, sessionStorage, IndexedDB, the Cache API, ${traffic.requests.length} request URLs, ${traffic.answers.length} answer bodies, the crash report, ${consoleText.length} console lines and ${log === null ? 'no' : `${log.length} bytes of`} platform-api log; the value is only in the PUT body`)
  const stored = await asOwner(org, client => orgSecrets(client, org))
  expect(stored.map(s => [s.name, s.kind, s.valueHint])).toEqual([['DEPLOY_TOKEN', 'env', value.slice(-4)]])
})

test('invalid input shows its message, keeps Save disabled and sends nothing; typing deploy_token shows DEPLOY_TOKEN', async ({ page, org }) => {
  const traffic = recordTraffic(page)
  await page.goto(secretsPage(org))
  await expect(table(page)).toContainText(en('web.settings.secrets.empty'))
  const dialog = await openAdd(page)
  const name = nameField(dialog)
  const value = valueField(dialog)
  const save = saveButton(dialog)
  const error = (field: 'name' | 'value' | 'expires') => dialog.locator(`[data-secret-field="${field}"] ~ [data-secret-error]`)

  await value.fill(secretValue())
  for (const [typed, key] of [
    ['1TOKEN', 'web.settings.secrets.nameRule'],
    ['A'.repeat(129), 'web.settings.secrets.nameRule'],
    ['NEXGILE_X', 'web.settings.secrets.reserved'],
    ['GITHUB_TOKEN', 'web.settings.secrets.reserved'],
    ['GIT_ASKPASS', 'web.settings.secrets.reserved'],
    ['LD_PRELOAD', 'web.settings.secrets.reserved'],
    ['PATH', 'web.settings.secrets.reserved'],
  ] as const) {
    await name.fill(typed)
    await expect(error('name'), typed).toHaveText(en(key))
    await expect(name).toHaveAttribute('aria-invalid', 'true')
    await expect(save).toBeDisabled()
  }

  await name.fill('')
  await name.pressSequentially('deploy_token')
  await expect(name).toHaveValue('DEPLOY_TOKEN')
  await expect(error('name')).toHaveCount(0)
  await expect(save).toBeEnabled()

  // A name an AI connection sets is allowed, with a warning
  await name.fill('ANTHROPIC_API_KEY')
  await expect(dialog.locator('[data-secret-warning]')).toHaveText(en('web.settings.secrets.providerVariable'))
  await expect(save).toBeEnabled()
  await name.fill('DEPLOY_TOKEN')
  await expect(dialog.locator('[data-secret-warning]')).toHaveCount(0)

  await value.fill('')
  await value.blur()
  await expect(error('value')).toHaveText(en('web.settings.secrets.valueRequired'))
  await expect(save).toBeDisabled()
  // 21,845 copies of € (3 bytes) and "aa": 21,847 characters, 65,537 bytes
  await value.fill(`${'€'.repeat(21_845)}aa`)
  await expect(error('value')).toHaveText(en('web.settings.secrets.valueTooLarge', { bytes: 65537, max: 65536 }))
  await expect(save).toBeDisabled()
  await value.fill(`${'€'.repeat(21_845)}a`)
  await expect(error('value')).toHaveCount(0)
  await expect(save).toBeEnabled()

  const yesterday = await page.evaluate(() => {
    const d = new Date()
    d.setDate(d.getDate() - 1)
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  })
  await dialog.getByLabel(en('web.settings.secrets.expires')).fill(yesterday)
  await expect(error('expires')).toHaveText(en('web.settings.secrets.expiresPast'))
  await expect(save).toBeDisabled()
  await expectNoSeriousViolations(page)

  // Enter with a problem sends nothing either
  await dialog.getByLabel(en('web.settings.secrets.expires')).press('Enter')
  expect(secretPuts(traffic)).toEqual([])
  await dialog.getByRole('button', { name: en('cloud.common.cancel') }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByRole('button', { name: en('web.settings.secrets.add'), exact: true })).toBeFocused()
})

test('Add never replaces: a name another admin created after the page loaded answers 412, keeps the typed value and the first value', async ({ page, org, addMember, consoleGuard }) => {
  consoleGuard.allow(/status of 412/)
  const first = secretValue()
  const second = secretValue()
  await addMember(org, 'admin@acme.test', 'admin')
  const traffic = recordTraffic(page)
  await page.goto(secretsPage(org))
  await expect(table(page)).toContainText(en('web.settings.secrets.empty'))

  // Another admin creates DEPLOY_TOKEN through the platform client
  const { request } = await signedInRequestContext('admin@acme.test')
  try {
    await platformClient(request).call('secrets.org.put', { params: { orgId: org.id, name: 'DEPLOY_TOKEN' }, body: { value: first, kind: 'env' } }, { ifNoneMatch: '*' })
  } finally {
    await request.dispose()
  }

  const dialog = await openAdd(page)
  await nameField(dialog).fill('DEPLOY_TOKEN')
  await valueField(dialog).fill(second)
  const put = page.waitForResponse(r => r.request().method() === 'PUT' && r.url().endsWith('/secrets/DEPLOY_TOKEN'))
  await saveButton(dialog).click()
  const answer = await put
  expect(answer.status()).toBe(412)
  expect(answer.request().headers()['if-none-match']).toBe('*')
  expect(((await answer.json()) as { error: { code: string } }).error.code).toBe('precondition_failed')
  await expect(dialog.locator('[data-secret-field="name"] ~ [data-secret-error]')).toHaveText(en('web.settings.secrets.nameExists'))
  await expect(valueField(dialog)).toHaveValue(second)
  await expect(saveButton(dialog)).toBeDisabled()
  // The table read again: the row is there, with the first value's hint
  await expect(row(page, 'DEPLOY_TOKEN').locator('[data-secret-hint]')).toHaveText(`••••${first.slice(-4)}`)
  const stored = await asOwner(org, client => orgSecrets(client, org))
  expect(stored.map(s => s.valueHint)).toEqual([first.slice(-4)])

  // A name already in the loaded list: the same message, nothing sent
  await dialog.getByRole('button', { name: en('cloud.common.cancel') }).click()
  const puts = secretPuts(traffic).length
  const again = await openAdd(page)
  await nameField(again).fill('DEPLOY_TOKEN')
  await valueField(again).fill(second)
  await expect(again.locator('[data-secret-field="name"] ~ [data-secret-error]')).toHaveText(en('web.settings.secrets.nameExists'))
  await expect(saveButton(again)).toBeDisabled()
  await valueField(again).press('Enter')
  expect(secretPuts(traffic)).toHaveLength(puts)
})

test('Replace asks first and changes the updated time; Delete needs the exact name; the audit log has the three events without the value', async ({ page, org }) => {
  const first = secretValue()
  const second = secretValue()
  const traffic = recordTraffic(page)
  await asOwner(org, client => client.call('secrets.org.put', { params: { orgId: org.id, name: 'DEPLOY_TOKEN' }, body: { value: first, kind: 'env', shareWithWorkspaces: true } }))
  await page.goto(secretsPage(org))
  const current = row(page, 'DEPLOY_TOKEN')
  await expect(current.locator('[data-secret-shared]')).toHaveAttribute('data-secret-shared', 'true')
  const before = await current.locator('[data-secret-updated]').getAttribute('data-secret-updated')

  await current.getByRole('button', { name: en('web.settings.secrets.replaceOf', { name: 'DEPLOY_TOKEN' }) }).click()
  const dialog = replaceDialog(page)
  await expect(dialog.getByRole('heading', { name: en('web.settings.secrets.replaceTitle', { name: 'DEPLOY_TOKEN' }) })).toBeVisible()
  await expect(dialog.locator('[data-secret-fixed-name]')).toHaveText('DEPLOY_TOKEN')
  await expect(dialog.getByRole('switch', { name: en('web.settings.secrets.share') })).toBeChecked()
  await valueField(dialog).fill(second)
  // Multi-line keeps the typed value and turns the field into a textarea
  await dialog.getByRole('switch', { name: en('web.settings.secrets.multiline') }).check()
  await expect(dialog.locator('textarea[data-secret-field="value"]')).toHaveValue(second)
  await saveButton(dialog).click()
  await expect(dialog.locator('[data-secret-replace-confirm]')).toHaveText(en('web.settings.secrets.replaceConfirm', { name: 'DEPLOY_TOKEN' }))
  expect(secretPuts(traffic)).toEqual([])
  await expectNoSeriousViolations(page)
  const put = page.waitForResponse(r => r.request().method() === 'PUT' && r.url().endsWith('/secrets/DEPLOY_TOKEN'))
  await dialog.getByRole('button', { name: en('web.settings.secrets.replaceValue'), exact: true }).click()
  const answer = await put
  expect(answer.status()).toBe(200)
  expect(answer.request().headers()['if-none-match']).toBeUndefined()
  await expect(dialog).toHaveCount(0)
  await expect(current.locator('[data-secret-hint]')).toHaveText(`••••${second.slice(-4)}`)
  await expect(current.locator('[data-secret-updated]')).not.toHaveAttribute('data-secret-updated', before ?? '')

  await current.getByRole('button', { name: en('web.settings.secrets.deleteOf', { name: 'DEPLOY_TOKEN' }) }).click()
  const remove = deleteDialog(page)
  await expect(remove).toContainText(en('web.settings.secrets.deleteDescription'))
  const confirm = remove.getByRole('button', { name: en('web.settings.secrets.deleteConfirm') })
  const typed = remove.getByLabel(en('web.settings.secrets.deleteType'))
  for (const wrong of ['deploy_token', 'DEPLOY_TOKE', ' DEPLOY_TOKEN']) {
    await typed.fill(wrong)
    await expect(confirm).toBeDisabled()
  }
  await typed.fill('DEPLOY_TOKEN')
  await expectNoSeriousViolations(page)
  await confirm.click()
  await expect(remove).toHaveCount(0)
  await expect(row(page, 'DEPLOY_TOKEN')).toHaveCount(0)
  await expect(table(page)).toContainText(en('web.settings.secrets.empty'))
  expect(await asOwner(org, client => orgSecrets(client, org))).toEqual([])

  await expect.poll(async () => (await secretAudit(org)).map(e => e.action).sort()).toEqual(['secret.created', 'secret.deleted', 'secret.updated'])
  const events = await secretAudit(org)
  for (const event of events) expect(event.details, event.action).toMatchObject({ label: 'DEPLOY_TOKEN', scope: 'org', kind: 'env' })
  const text = JSON.stringify(events)
  expect(text).not.toContain(first)
  expect(text).not.toContain(second)
  test.info().annotations.push({ type: 'audit', description: JSON.stringify(events.map(e => ({ action: e.action, target: e.target, details: e.details }))) })
})

test('editors and viewers see no Secrets page, a direct address says not allowed, and the API refuses them; another organisation gets 404', async ({ page, org, addMember, signInAs }) => {
  for (const [email, role] of [['editor@acme.test', 'editor'], ['viewer@acme.test', 'viewer']] as const) {
    await addMember(org, email, role)
    await signInAs(page, email, `/o/${org.slug}/settings/general`)
    const nav = page.getByRole('navigation', { name: en('web.settings.navLabel') })
    await expect(nav.getByRole('link', { name: en('web.settings.git.title') })).toBeVisible()
    await expect(nav.getByRole('link', { name: en('web.settings.secrets.title') })).toHaveCount(0)
    await page.goto(secretsPage(org))
    await expect(page.getByText(en('web.settings.notAllowed'))).toBeVisible()
    await expect(page.getByRole('button', { name: en('web.settings.secrets.add'), exact: true })).toHaveCount(0)
    const { request } = await signedInRequestContext(email)
    try {
      const refused = await platformClient(request).call('secrets.org.list', { params: { orgId: org.id } }).catch(e => e)
      expect(refused, role).toMatchObject({ status: 403 })
    } finally {
      await request.dispose()
    }
  }
  // owner@globex.test is not in this organisation
  const { request } = await signedInRequestContext('owner@globex.test')
  try {
    const hidden = await platformClient(request).call('secrets.org.list', { params: { orgId: org.id } }).catch(e => e)
    expect(hidden).toMatchObject({ status: 404 })
  } finally {
    await request.dispose()
  }
})

/** 500 secrets (the organisation's limit), answered by the test for the page's list. */
async function answerFiveHundredSecrets(page: Page, org: TestOrg): Promise<void> {
  const now = new Date().toISOString()
  const items = Array.from({ length: 500 }, (_, i) => ({
    id: `00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`,
    name: `SECRET_${String(i).padStart(3, '0')}`,
    kind: 'env',
    shareWithWorkspaces: i % 2 === 0,
    valueHint: i % 3 === 0 ? null : String(1000 + i).slice(-4),
    createdAt: now,
    updatedAt: now,
    lastUsedAt: i % 5 === 0 ? now : null,
    expiresAt: i % 7 === 0 ? '2020-01-01T00:00:00.000Z' : null,
  }))
  await page.route(`**/api/v1/orgs/${org.id}/secrets`, async (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ items }) })
  })
}

/**
 * On the Secrets page: reloads it, leaves it for Members and opens it again, and returns the ms from the list's answer
 * to the first frame with its 500 rows. Timed in the page, with the app already loaded. Timed from the test, the
 * messages between the test and the browser counted too, and after a reload so did the development server's modules:
 * CI's busy runners measured 504 and 705 ms in Chromium, which takes 80 to 250 ms this way.
 */
async function renderFiveHundredSecrets(page: Page): Promise<number> {
  await page.addInitScript(() => {
    const timing = { answered: 0, rendered: 0, watch() {
      timing.answered = 0
      timing.rendered = 0
      const frame = () => {
        if (document.querySelectorAll('[data-settings-table="secrets"] tbody tr').length === 500) timing.rendered = performance.now()
        else requestAnimationFrame(frame)
      }
      requestAnimationFrame(frame)
    } }
    ;(window as unknown as { __secretsTiming: typeof timing }).__secretsTiming = timing
    // The platform client binds `fetch` when it is made, so the wrapper goes in before the app's code runs
    const fetchFirst = window.fetch.bind(window)
    const timed = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const answer = await fetchFirst(input, init)
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      const method = init?.method ?? (input instanceof Request ? input.method : 'GET')
      if (method === 'GET' && /\/secrets(?:\?|$)/.test(url) && timing.answered === 0) timing.answered = performance.now()
      return answer
    }
    window.fetch = timed as typeof fetch
  })
  await page.reload()
  await expect(table(page).locator('tbody tr')).toHaveCount(500)
  const nav = page.getByRole('navigation', { name: en('web.settings.navLabel') })
  await nav.getByRole('link', { name: en('web.settings.members.title') }).click()
  await expect(page.getByRole('heading', { level: 1, name: en('web.settings.members.title') })).toBeVisible()
  await page.evaluate(() => (window as unknown as { __secretsTiming: { watch(): void } }).__secretsTiming.watch())
  await nav.getByRole('link', { name: en('web.settings.secrets.title') }).click()
  const timing = await page.waitForFunction(() => {
    const found = (window as unknown as { __secretsTiming: { answered: number; rendered: number } }).__secretsTiming
    return found.answered > 0 && found.rendered > 0 ? { answered: found.answered, rendered: found.rendered } : null
  }, null, { timeout: 10_000 }).then(handle => handle.jsonValue())
  return Math.round(timing!.rendered - timing!.answered)
}

test('failures: a 500 keeps the dialog and the typed value with the request id; a 402 says the limit; 500 rows render at once and the filter narrows them', async ({ page, org, consoleGuard, browserName }) => {
  consoleGuard.allow(/status of (500|402)/)
  const value = secretValue()
  let answer: { status: number; body: unknown } = { status: 500, body: { error: { code: 'internal', message: 'test failure', requestId: 'req_e2e_500' } } }
  await page.route(`**/api/v1/orgs/${org.id}/secrets/DEPLOY_TOKEN`, route => (route.request().method() === 'PUT'
    ? route.fulfill({ status: answer.status, contentType: 'application/json', body: JSON.stringify(answer.body) })
    : route.fallback()))
  await page.goto(secretsPage(org))
  await expect(table(page)).toContainText(en('web.settings.secrets.empty'))
  const dialog = await openAdd(page)
  await nameField(dialog).fill('DEPLOY_TOKEN')
  await valueField(dialog).fill(value)
  await saveButton(dialog).click()
  await expect(dialog.getByRole('alert')).toHaveText(en('web.common.unexpectedWithId', { requestId: 'req_e2e_500' }))
  await expect(valueField(dialog)).toHaveValue(value)
  await expect(nameField(dialog)).toHaveValue('DEPLOY_TOKEN')
  expect(JSON.stringify(await settingsReports(page))).not.toContain(value)

  answer = { status: 402, body: { error: { code: 'quota_exceeded', message: 'full', requestId: 'req_e2e_402', details: { limit: 'secrets_per_org', max: 500 } } } }
  await saveButton(dialog).click()
  await expect(dialog.getByRole('alert')).toHaveText(en('web.settings.secrets.limitReached', { max: 500 }))
  await expect(valueField(dialog)).toHaveValue(value)
  await dialog.getByRole('button', { name: en('cloud.common.cancel') }).click()
  await page.unroute(`**/api/v1/orgs/${org.id}/secrets/DEPLOY_TOKEN`)

  // 500 secrets (the organisation's limit), answered by the test; the time they take to draw is logged here and held
  // to its budget by the @perf test below, on the built app
  await answerFiveHundredSecrets(page, org)
  const renderedIn = await renderFiveHundredSecrets(page)
  test.info().annotations.push({ type: 'render-500', description: `${renderedIn} ms` })
  console.log(`[web-07] secrets (${browserName}): 500 rows drawn ${renderedIn} ms after the list's answer`)
  await expect(row(page, 'SECRET_007').locator('[data-secret-expired]')).toHaveText(en('web.settings.secrets.expired'))
  await expect(row(page, 'SECRET_000').locator('[data-secret-hint]')).toHaveText('••••')

  const filter = page.getByRole('searchbox', { name: en('web.settings.secrets.filter') })
  const rows = table(page).locator('tbody tr')
  await filter.pressSequentially('secret_4')
  await expect(rows).toHaveCount(100)
  await filter.pressSequentially('9')
  await expect(rows).toHaveCount(10)
  await filter.pressSequentially('9')
  await expect(rows).toHaveCount(1)
  await expect(rows.first()).toHaveAttribute('data-row-key', 'SECRET_499')
})

// The budget is the built app's (the production bundle people get): CI runs @perf against `cloud:dev --web=dist` in
// Chromium, not on the stack jobs' development version of the app: unbundled modules and React's development build are
// not what the budget measures (CI's Firefox took 557 ms and WebKit 1,151 ms there); on a development version (Vite's
// client script in the page) it skips
test('@perf 500 secrets: the list draws its 500 rows within 500 ms of its answer', async ({ page, org, browserName }, testInfo) => {
  test.skip(browserName !== 'chromium', 'the budget is measured in Chromium')
  await page.goto(secretsPage(org))
  test.skip(await isDevelopmentVersion(page), 'the budget is the built app\'s: run it against `cloud:dev --web=dist`')
  await expect(table(page)).toContainText(en('web.settings.secrets.empty'))
  await answerFiveHundredSecrets(page, org)
  const renderedIn = await renderFiveHundredSecrets(page)
  testInfo.annotations.push({ type: 'render-500', description: `${renderedIn} ms` })
  console.log(`[web-07] secrets render (${testInfo.project.name}): 500 rows drawn ${renderedIn} ms after the list's answer`)
  expect(renderedIn).toBeLessThan(500)
})

test('a save cut off by the network keeps the value and saves one secret on retry; a role lost mid-session says not allowed', async ({ page, org, addMember, signInAs, consoleGuard }) => {
  consoleGuard.allow(/ERR_FAILED|NetworkError|Load failed|Failed to fetch|status of 403/)
  const value = secretValue()
  await page.goto(secretsPage(org))
  await expect(table(page)).toContainText(en('web.settings.secrets.empty'))
  await page.route(`**/api/v1/orgs/${org.id}/secrets/NET_TOKEN`, route => (route.request().method() === 'PUT' ? route.abort('failed') : route.fallback()))
  const dialog = await openAdd(page)
  await nameField(dialog).fill('NET_TOKEN')
  await valueField(dialog).fill(value)
  await saveButton(dialog).click()
  await expect(dialog.getByRole('alert')).toHaveText(en('cloud.common.offline'))
  await expect(valueField(dialog)).toHaveValue(value)
  await page.unroute(`**/api/v1/orgs/${org.id}/secrets/NET_TOKEN`)
  await saveButton(dialog).click()
  await expect(dialog).toHaveCount(0)
  await expect(row(page, 'NET_TOKEN')).toBeVisible()
  expect((await asOwner(org, client => orgSecrets(client, org))).map(s => s.name)).toEqual(['NET_TOKEN'])

  // An admin made an editor while their Secrets page is open: Save says not allowed, and nothing is stored
  const adminId = await addMember(org, 'admin@acme.test', 'admin')
  await signInAs(page, 'admin@acme.test', secretsPage(org))
  await expect(row(page, 'NET_TOKEN')).toBeVisible()
  const again = await openAdd(page)
  await nameField(again).fill('LATE_TOKEN')
  await valueField(again).fill(secretValue())
  await asOwner(org, client => client.call('orgs.members.update', { params: { orgId: org.id, userId: adminId }, body: { role: 'editor' } }))
  await saveButton(again).click()
  await expect(again.getByRole('alert')).toHaveText(en('web.settings.notAllowed'))
  expect((await asOwner(org, client => orgSecrets(client, org))).map(s => s.name)).toEqual(['NET_TOKEN'])
})

test.describe('dark theme', () => {
  test.use({ colorScheme: 'dark' })

  test('the page and the add dialog with a message pass axe', async ({ page, org }) => {
    await asOwner(org, client => client.call('secrets.org.put', { params: { orgId: org.id, name: 'DEPLOY_TOKEN' }, body: { value: secretValue(), kind: 'env', expiresAt: '2099-01-01T00:00:00.000Z' } }))
    await page.goto(secretsPage(org))
    await expect(page.locator('html')).toHaveClass(/dark/)
    await expect(row(page, 'DEPLOY_TOKEN')).toBeVisible()
    await expectNoSeriousViolations(page)
    const add = await openAdd(page)
    await nameField(add).fill('ANTHROPIC_API_KEY')
    await valueField(add).fill('')
    await valueField(add).blur()
    await expect(add.locator('[data-secret-warning]')).toBeVisible()
    await expectNoSeriousViolations(page)
  })
})

test.describe('at 390 px', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('the page, the add and the replace dialogs pass axe', async ({ page, org }) => {
    await asOwner(org, client => client.call('secrets.org.put', { params: { orgId: org.id, name: 'DEPLOY_TOKEN' }, body: { value: secretValue(), kind: 'env' } }))
    await page.goto(secretsPage(org))
    await expect(row(page, 'DEPLOY_TOKEN')).toBeVisible()
    await expectNoSeriousViolations(page)
    const add = await openAdd(page)
    await nameField(add).fill('1BAD')
    await expectNoSeriousViolations(page)
    await add.getByRole('button', { name: en('cloud.common.cancel') }).click()
    await row(page, 'DEPLOY_TOKEN').getByRole('button', { name: en('web.settings.secrets.replaceOf', { name: 'DEPLOY_TOKEN' }) }).click()
    await valueField(replaceDialog(page)).fill(secretValue())
    await saveButton(replaceDialog(page)).click()
    await expect(replaceDialog(page).locator('[data-secret-replace-confirm]')).toBeVisible()
    await expectNoSeriousViolations(page)
  })
})

test.describe("a workspace's secrets", () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  test.afterEach(async ({ org }) => {
    await deleteWorkspaces(org)
  })

  test('the owner adds NPM_TOKEN on the Secrets tab; after a stop and a start the runner got it (secret.delivered, names only); editors, viewers and admins see no tab and are refused', async ({ page, org, fakeGithub, addMember, signInAs }) => {
    const value = secretValue()
    const installed = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
    const ws: Workspace = await createSettledWorkspace(org, { name: 'hello-world', repositoryIds: [installed.repositories[0]!.id] })
    const editorId = await addMember(org, 'editor@acme.test', 'editor')
    const viewerId = await addMember(org, 'viewer@acme.test', 'viewer')
    await addMember(org, 'admin@acme.test', 'admin')
    await asOwner(org, async (client) => {
      await client.call('workspaces.access.set', { params: { orgId: org.id, workspaceId: ws.id, userId: editorId }, body: { role: 'editor' } })
      await client.call('workspaces.access.set', { params: { orgId: org.id, workspaceId: ws.id, userId: viewerId }, body: { role: 'viewer' } })
    })

    const traffic = recordTraffic(page)
    await page.goto(`/o/${org.slug}/settings/workspaces`)
    const wsRow = page.locator(`[data-settings-table="workspaces"] [data-row-key="${ws.id}"]`)
    await wsRow.getByRole('button', { name: en('web.settings.workspaces.secretsOf', { name: ws.name }) }).click()
    const owner = page.locator('dialog[data-settings-dialog="workspace-access"]')
    await expect(owner.getByRole('tab', { name: en('web.settings.workspaces.secrets') })).toHaveAttribute('aria-selected', 'true')
    await expect(owner.getByRole('tab', { name: en('web.settings.workspaces.access') })).toHaveAttribute('aria-selected', 'false')
    await expect(owner.getByText(en('web.settings.secrets.workspaceHelp'))).toBeVisible()
    await expect(owner.getByText(en('web.settings.secrets.deletedWithWorkspace'))).toBeVisible()
    await expect(owner.locator('[data-settings-table="secrets"]')).toContainText(en('web.settings.secrets.workspaceEmpty'))
    await expectNoSeriousViolations(page)

    // Escape closes the add dialog only, not the owner's dialog under it
    await owner.getByRole('button', { name: en('web.settings.secrets.add'), exact: true }).click()
    const dialog = addDialog(page)
    await expect(dialog).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(owner).toBeVisible()
    await owner.getByRole('button', { name: en('web.settings.secrets.add'), exact: true }).click()
    await expect(dialog.getByRole('switch', { name: en('web.settings.secrets.share') })).toHaveCount(0)
    await nameField(dialog).fill('npm_token')
    await valueField(dialog).fill(value)
    const put = page.waitForResponse(r => r.request().method() === 'PUT' && r.url().endsWith(`/workspaces/${ws.id}/secrets/NPM_TOKEN`))
    await saveButton(dialog).click()
    expect((await put).status()).toBe(201)
    await expect(dialog).toHaveCount(0)
    await expect(owner).toBeVisible()
    await expect(owner.locator('[data-settings-table="secrets"] [data-row-key="NPM_TOKEN"] [data-secret-hint]')).toHaveText(`••••${value.slice(-4)}`)
    // The arrow keys move between the tabs
    await owner.getByRole('tab', { name: en('web.settings.workspaces.secrets') }).focus()
    await page.keyboard.press('ArrowLeft')
    await expect(owner.getByRole('tab', { name: en('web.settings.workspaces.access') })).toHaveAttribute('aria-selected', 'true')
    await expect(owner.locator('[data-access-role="owner"]')).toBeVisible()
    await owner.getByRole('button', { name: en('web.settings.workspaces.done') }).click()
    await expect(owner).toHaveCount(0)

    // WEB-04's Stop and Start on the Agents home
    await page.goto(`/o/${org.slug}/agents`)
    const home = page.locator(`tr[data-workspace-id="${ws.id}"]`)
    const state = home.locator('[data-state]').first()
    await expect(state).toHaveText(en('cloud.workspace.state.running'), { timeout: 120_000 })
    await home.getByRole('button', { name: en('cloud.agents.action.stop') }).click()
    await expect(state).toHaveText(en('cloud.workspace.state.stopped'), { timeout: 60_000 })
    await home.getByRole('button', { name: en('cloud.agents.action.start') }).click()
    await expect(state).toHaveText(en('cloud.workspace.state.running'), { timeout: 120_000 })
    await expect.poll(async () => (await secretAudit(org, { targetId: ws.id })).some(e => e.action === 'secret.delivered' && (e.details.names as string[] | undefined)?.includes('NPM_TOKEN')), { timeout: 60_000 }).toBe(true)
    const delivered = (await secretAudit(org, { targetId: ws.id })).filter(e => e.action === 'secret.delivered')
    expect(JSON.stringify(delivered)).not.toContain(value)
    test.info().annotations.push({ type: 'audit', description: JSON.stringify(delivered.map(e => ({ action: e.action, target: e.target, details: e.details }))) })
    expect(traffic.requests.filter(r => r.body.includes(value)).map(r => `${r.method} ${new URL(r.url).pathname}`)).toEqual([`PUT /api/v1/orgs/${org.id}/workspaces/${ws.id}/secrets/NPM_TOKEN`])
    expect(traffic.answers.filter(a => a.body.includes(value))).toEqual([])

    // Nobody else: no Secrets control, and a PUT by hand is refused
    for (const email of ['editor@acme.test', 'viewer@acme.test', 'admin@acme.test']) {
      await signInAs(page, email, `/o/${org.slug}/settings/workspaces`)
      const theirRow = page.locator(`[data-settings-table="workspaces"] [data-row-key="${ws.id}"]`)
      await expect(theirRow).toBeVisible()
      await expect(theirRow.getByRole('button', { name: en('web.settings.workspaces.secretsOf', { name: ws.name }) })).toHaveCount(0)
      await expect(theirRow.getByRole('button', { name: en('web.settings.workspaces.accessOf', { name: ws.name }) })).toHaveCount(0)
      const { request } = await signedInRequestContext(email)
      try {
        const refused = await platformClient(request).call('secrets.workspace.put', { params: { orgId: org.id, workspaceId: ws.id, name: 'NPM_TOKEN' }, body: { value: secretValue(), kind: 'env' } }).catch(e => e)
        expect(refused, email).toMatchObject({ status: 403 })
      } finally {
        await request.dispose()
      }
    }
  })
})
