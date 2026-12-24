/**
 * WEB-18's API tokens page (`/o/<slug>/settings/api-tokens`) against PLT-14's real routes, in Chromium, Firefox and
 * WebKit, in a fresh organisation of the `org` fixture.
 *
 * - An admin (signed in within the last 15 minutes, as PLT-14 asks): the Role select offers Admin, Editor and Viewer
 *   and nothing above; a Viewer token's write scopes are disabled with the reason. "Deploy" with role Editor shows its
 *   53-character `ngs_` secret once, in no DOM node or storage after the dialog closes; the list shows its prefix,
 *   role and creator. The token reads the organisation (200); after Revoke the same request gets 401.
 * - Members' tokens: the owner's personal token is listed with its owner, and the admin revokes it (401 afterwards).
 * - Worded refusals keep what was typed: a second active "CI" (`name_taken`, the real route) under Name; the
 *   service-token limit as PLT-14's 409 `token_limit` and as PLT-11's 402 `quota_exceeded` with a link to Usage, and
 *   `role_above_creator` under the Role select (both by `page.route`: PLT-14 allows 10 creations an hour per person,
 *   and only owners and admins may create, so no real request can carry a role above its sender's; an editor's
 *   request sent by hand is refused before that check, 403 `forbidden`, which the last test shows).
 * - An editor: the page is not listed, its address shows `web.settings.notAllowed`.
 * - A new organisation: both tabs show their empty text. axe on the page and each dialog at 1280 px and 390 px.
 */
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { signedInRequestContext } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { browserStorageText, en } from './support/session-checks.ts'
import { stack } from './support/stack.ts'

const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })

const SERVICE_TOKEN = /^ngs_[A-Za-z0-9_-]{49}$/
const tokensPage = (org: TestOrg) => `/o/${org.slug}/settings/api-tokens`
const panel = (page: Page, kind: 'service' | 'personal') => page.locator(`[data-org-tokens-panel="${kind}"]`)
const createDialog = (page: Page) => page.locator('dialog[data-settings-dialog="create-token"]')
const revealDialog = (page: Page) => page.locator('dialog[data-settings-dialog="token-reveal"]')
const confirmDialog = (page: Page) => page.locator('dialog[data-settings-dialog="token-reveal-confirm"]')
const revokeDialog = (page: Page) => page.locator('dialog[data-settings-dialog="revoke-org-token"]')
const nameField = (page: Page) => createDialog(page).getByLabel(en('web.apiTokens.create.name'), { exact: true })
const roleSelect = (page: Page) => createDialog(page).locator('[data-create-token-role]')
const scopeBox = (page: Page, scope: string) => createDialog(page).locator(`[data-create-token-scope="${scope}"] input[type="checkbox"]`)
const submit = (page: Page) => createDialog(page).getByRole('button', { name: en('web.apiTokens.create.submit'), exact: true })
const tokenRow = (page: Page, kind: 'service' | 'personal', name: string) =>
  panel(page, kind).locator('tr[data-row-key]').filter({ has: page.locator('[data-org-token-name]', { hasText: new RegExp(`^${name}$`) }) })

async function openPage(page: Page, org: TestOrg): Promise<void> {
  await page.goto(tokensPage(org))
  await expect(page.getByRole('heading', { level: 1, name: en('web.settings.apiTokens.title') })).toBeVisible()
  await expect(page.locator('[data-org-tokens-tab="service"]')).toHaveAttribute('aria-selected', 'true')
}

async function fillCreate(page: Page, name: string, role: 'admin' | 'editor' | 'viewer'): Promise<void> {
  await page.locator('[data-org-tokens-create]').click()
  await expect(createDialog(page)).toBeVisible()
  await nameField(page).fill(name)
  await roleSelect(page).selectOption(role)
  await createDialog(page).getByLabel(en('web.apiTokens.create.expiry'), { exact: true }).selectOption('30')
  await scopeBox(page, 'org:read').check()
}

/** The organisation as a request with `token` sees it (`Authorization: Bearer`, what a script sends). */
async function readOrgWith(org: TestOrg, token: string): Promise<number> {
  const response = await fetch(`${stack.web}/api/v1/orgs/${org.id}`, { headers: { authorization: `Bearer ${token}` } })
  return response.status
}

test('an admin creates "Deploy" with role Editor: the secret shows once and works; Revoke makes it 401; the Role select stops at Admin', async ({ page, org, addMember, signInAs }) => {
  await addMember(org, 'admin@acme.test', 'admin')
  // Creating needs a sign-in within 15 minutes: the run's cached session may be older
  await signInAs(page, 'admin@acme.test', tokensPage(org), { fresh: true })
  await expect(page.getByRole('heading', { level: 1, name: en('web.settings.apiTokens.title') })).toBeVisible()
  await expect(panel(page, 'service').locator('[data-org-tokens-empty="service"]')).toHaveText(en('web.settings.apiTokens.serviceEmpty'))
  await expectNoSeriousViolations(page)

  await page.locator('[data-org-tokens-create]').click()
  await expect(createDialog(page)).toBeVisible()
  // Nothing above the admin's own role, never Owner; the lowest is the default
  await expect(roleSelect(page).locator('option')).toHaveText([en('web.orgs.role.admin'), en('web.orgs.role.editor'), en('web.orgs.role.viewer')])
  await expect(roleSelect(page)).toHaveValue('viewer')
  // A Viewer token cannot be given a write scope
  await expect(scopeBox(page, 'workspaces:write')).toBeDisabled()
  await expect(createDialog(page).locator('[data-create-token-scope="workspaces:write"] [data-scope-not-allowed]')).toHaveText(en('web.settings.apiTokens.scopeAboveRole'))
  await roleSelect(page).selectOption('editor')
  await expect(scopeBox(page, 'workspaces:write')).toBeEnabled()
  await expectNoSeriousViolations(page, { include: 'dialog[data-settings-dialog="create-token"]' })
  await page.keyboard.press('Escape')
  await expect(createDialog(page)).toHaveCount(0)
  // The form starts at the lowest role each time it opens, not at the one chosen the last time (#1137): the second
  // token of a visit must not silently get the rights of the first
  await page.locator('[data-org-tokens-create]').click()
  await expect(roleSelect(page)).toHaveValue('viewer')
  await expect(scopeBox(page, 'workspaces:write')).toBeDisabled()
  await page.keyboard.press('Escape')
  await expect(createDialog(page)).toHaveCount(0)

  const consoleText: string[] = []
  page.on('console', message => consoleText.push(message.text()))
  const created = page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname === `/api/v1/orgs/${org.id}/api-tokens`)
  await fillCreate(page, 'Deploy', 'editor')
  await submit(page).click()
  const answer = await created
  expect(answer.status()).toBe(201)
  expect(answer.request().headers()['idempotency-key']).toBeUndefined()
  expect(answer.request().postDataJSON()).toMatchObject({ name: 'Deploy', role: 'editor', scopes: ['org:read'], expiresInDays: 30 })

  await expect(revealDialog(page)).toBeVisible()
  const value = revealDialog(page).locator('[data-token-reveal-value]')
  const token = await value.inputValue()
  expect(token).toMatch(SERVICE_TOKEN)
  expect(token).toHaveLength(53)
  await expect(revealDialog(page).locator('[data-token-reveal-warning]')).toHaveText(en('web.apiTokens.reveal.warning'))
  await expectNoSeriousViolations(page, { include: 'dialog[data-settings-dialog="token-reveal"]' })
  await shot(page, 'service-token-shown-once')

  // A token-enabled route answers it while it is active
  expect(await readOrgWith(org, token)).toBe(200)

  await revealDialog(page).getByRole('button', { name: en('web.apiTokens.reveal.close'), exact: true }).click()
  await expect(confirmDialog(page)).toBeVisible()
  await expectNoSeriousViolations(page, { include: 'dialog[data-settings-dialog="token-reveal-confirm"]' })
  await confirmDialog(page).getByRole('button', { name: en('web.apiTokens.reveal.done'), exact: true }).click()
  await expect(page.locator('dialog[open]')).toHaveCount(0)
  await expect(page.locator('[data-org-tokens-create]')).toBeFocused()
  const dom = await page.evaluate(() => {
    const values = Array.from(document.querySelectorAll('input, textarea')).map(e => (e as HTMLInputElement).value)
    return `${document.documentElement.outerHTML}\n${values.join('\n')}`
  })
  expect(dom.includes(token), 'the secret in the page after the dialog closed').toBe(false)
  expect((await browserStorageText(page)).includes(token), 'the secret in localStorage, sessionStorage or IndexedDB').toBe(false)
  expect(consoleText.some(text => text.includes(token)), 'the secret in a console message').toBe(false)

  const row = tokenRow(page, 'service', 'Deploy')
  await expect(row).toHaveCount(1)
  await expect(row.locator('[data-org-token-prefix]')).toHaveText(token.slice(0, 8))
  await expect(row.locator('[data-org-token-role]')).toHaveText(en('web.orgs.role.editor'))
  await expect(row).toContainText('Adam Admin')
  await expectNoSeriousViolations(page)

  await row.getByRole('button', { name: en('web.apiTokens.revoke.actionOf', { name: 'Deploy' }) }).click()
  await expect(revokeDialog(page).getByRole('heading', { name: en('web.apiTokens.revoke.title', { name: 'Deploy' }) })).toBeVisible()
  await expectNoSeriousViolations(page, { include: 'dialog[data-settings-dialog="revoke-org-token"]' })
  await revokeDialog(page).getByRole('button', { name: en('web.apiTokens.revoke.confirm'), exact: true }).click()
  await expect(row).toHaveCount(0)
  await expect(panel(page, 'service').locator('[data-org-tokens-empty="service"]')).toBeVisible()
  expect(await readOrgWith(org, token)).toBe(401)
})

test('Members\' tokens: the owner\'s personal token is listed with its owner, and an admin revokes it', async ({ page, org, addMember, signInAs }) => {
  // A personal token needs a sign-in within 15 minutes: a context of the owner's own, signed in now
  const owner = await signedInRequestContext(org.owner.email)
  let secret: string
  try {
    secret = (await platformClient(owner.request).call('me.apiTokens.create', { params: { orgId: org.id }, body: { name: 'Laptop', scopes: ['org:read'], expiresInDays: 30 } })).token
  } finally {
    await owner.request.dispose()
  }
  expect(await readOrgWith(org, secret)).toBe(200)

  await addMember(org, 'admin@acme.test', 'admin')
  await signInAs(page, 'admin@acme.test', tokensPage(org))
  await page.locator('[data-org-tokens-tab="personal"]').click()
  await expect(page.locator('[data-org-tokens-tab="personal"]')).toHaveAttribute('aria-selected', 'true')
  await expect(panel(page, 'service')).toBeHidden()
  const row = tokenRow(page, 'personal', 'Laptop')
  await expect(row).toHaveCount(1)
  await expect(row.locator('[data-org-token-owner]')).toHaveText('Olivia Owner')
  await expect(row.locator('[data-org-token-prefix]')).toHaveText(secret.slice(0, 8))
  await expectNoSeriousViolations(page)
  await shot(page, 'members-tokens')

  await row.getByRole('button', { name: en('web.apiTokens.revoke.actionOf', { name: 'Laptop' }) }).click()
  await expect(revokeDialog(page)).toContainText(en('web.settings.apiTokens.revokePersonalBody', { owner: 'Olivia Owner' }))
  await revokeDialog(page).getByRole('button', { name: en('web.apiTokens.revoke.confirm'), exact: true }).click()
  await expect(row).toHaveCount(0)
  await expect(panel(page, 'personal').locator('[data-org-tokens-empty="personal"]')).toHaveText(en('web.settings.apiTokens.personalEmpty'))
  expect(await readOrgWith(org, secret)).toBe(401)
})

test('Members\' tokens: a token a member makes while the page is open is there when the tab opens', async ({ page, org }) => {
  await openPage(page, org)
  const owner = await signedInRequestContext(org.owner.email)
  try {
    await platformClient(owner.request).call('me.apiTokens.create', { params: { orgId: org.id }, body: { name: 'Night job', scopes: ['org:read'], expiresInDays: 30 } })
  } finally {
    await owner.request.dispose()
  }
  await page.locator('[data-org-tokens-tab="personal"]').click()
  await expect(tokenRow(page, 'personal', 'Night job')).toHaveCount(1)
})

test('refusals are worded and keep what was typed: name_taken, the service-token limit (409 and 402), role_above_creator', async ({ page, org, signInAs, consoleGuard }) => {
  // The browser reports the refusals the test causes
  consoleGuard.allow(/status of (402|403|409)/)
  await signInAs(page, org.owner.email, tokensPage(org), { fresh: true })
  await expect(page.getByRole('heading', { level: 1, name: en('web.settings.apiTokens.title') })).toBeVisible()
  await expect(panel(page, 'service').locator('[data-org-tokens-empty="service"]')).toBeVisible()
  await shot(page, 'api-tokens-owner-1280')

  // A second active "CI": PLT-14's own answer, under Name
  await fillCreate(page, 'CI', 'viewer')
  await submit(page).click()
  await expect(revealDialog(page)).toBeVisible()
  await revealDialog(page).getByRole('button', { name: en('web.apiTokens.reveal.close'), exact: true }).click()
  await confirmDialog(page).getByRole('button', { name: en('web.apiTokens.reveal.done'), exact: true }).click()
  await fillCreate(page, 'CI', 'admin')
  await submit(page).click()
  await expect(nameField(page)).toHaveAccessibleDescription(new RegExp(en('web.apiTokens.error.nameTaken').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
  await expect(nameField(page)).toHaveValue('CI')
  await expect(roleSelect(page)).toHaveValue('admin')
  await expect(scopeBox(page, 'org:read')).toBeChecked()

  const route = `**/api/v1/orgs/${org.id}/api-tokens`
  const refuse = (status: number, code: string, details: Record<string, unknown>) =>
    page.route(route, r => (r.request().method() === 'POST'
      ? r.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ error: { code, message: `${code} (e2e)`, requestId: 'req_e2e_tokens', details } }) })
      : r.fallback()))

  // PLT-14's fixed limit: 409 token_limit
  await refuse(409, 'conflict', { reason: 'token_limit' })
  await nameField(page).fill('Fifty-first')
  await submit(page).click()
  const problem = createDialog(page).locator('[data-create-token-problem="web.settings.apiTokens.error.serviceLimit"]')
  await expect(problem).toHaveText(en('web.settings.apiTokens.error.serviceLimit', { max: 50 }))
  await expect(createDialog(page).locator('[data-create-token-usage]')).toHaveCount(0)
  await expect(nameField(page)).toHaveValue('Fifty-first')
  await expect(roleSelect(page)).toHaveValue('admin')
  await expect(scopeBox(page, 'org:read')).toBeChecked()
  await page.unroute(route)

  // PLT-11's quota in its place: 402 for api_tokens.service.max, with a link to Usage
  await refuse(402, 'quota_exceeded', { limitKey: 'api_tokens.service.max', limit: 50, used: 50, resetsAt: null })
  await submit(page).click()
  await expect(problem).toHaveText(en('web.settings.apiTokens.error.serviceLimit', { max: 50 }))
  const usage = createDialog(page).locator('[data-create-token-usage]')
  await expect(usage).toHaveAttribute('href', `/o/${org.slug}/settings/usage`)
  await expect(nameField(page)).toHaveValue('Fifty-first')
  await expectNoSeriousViolations(page, { include: 'dialog[data-settings-dialog="create-token"]' })
  await shot(page, 'service-token-limit')
  await page.unroute(route)

  // role_above_creator: under the Role select
  await refuse(403, 'forbidden', { reason: 'role_above_creator' })
  await submit(page).click()
  const roleError = createDialog(page).locator('[data-create-token-role-error]')
  await expect(roleError).toHaveText(en('web.settings.apiTokens.error.roleAboveCreator'))
  await expect(roleSelect(page)).toHaveAttribute('aria-invalid', 'true')
  await expect(roleSelect(page)).toHaveAccessibleDescription(new RegExp(en('web.settings.apiTokens.error.roleAboveCreator').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
  await expect(nameField(page)).toHaveValue('Fifty-first')
  await page.unroute(route)

  // The Usage link moves to the usage page in the same tab
  await refuse(402, 'quota_exceeded', { limitKey: 'api_tokens.service.max', limit: 50, used: 50, resetsAt: null })
  await submit(page).click()
  await usage.click()
  await expect(page).toHaveURL(`${stack.web}/o/${org.slug}/settings/usage`)
  await expect(page.getByRole('heading', { level: 1, name: en('web.settings.usage.title') })).toBeVisible()
})

test('an editor: the page is not listed, its address says not allowed, and a create sent by hand is refused', async ({ page, org, addMember, signInAs }) => {
  await addMember(org, 'editor@acme.test', 'editor')
  await signInAs(page, 'editor@acme.test', `/o/${org.slug}/settings/general`, { fresh: true })
  const nav = page.getByRole('navigation', { name: en('web.settings.navLabel') })
  await expect(nav.getByRole('link', { name: en('web.settings.general.title') })).toBeVisible()
  await expect(nav.getByRole('link', { name: en('web.settings.apiTokens.title') })).toHaveCount(0)
  await page.goto(tokensPage(org))
  await expect(page.getByText(en('web.settings.notAllowed'))).toBeVisible()
  await expect(page.locator('[data-org-tokens-create]')).toHaveCount(0)
  await shot(page, 'api-tokens-editor-1280')
  // By hand: the server decides (PLT-04's authorize() refuses an editor before any role check)
  const answer = await page.request.post(`${stack.web}/api/v1/orgs/${org.id}/api-tokens`, {
    headers: { origin: stack.web, 'x-csrf-token': await csrf(page) },
    data: { name: 'By hand', scopes: ['org:read'], role: 'admin', expiresInDays: 30 },
    failOnStatusCode: false,
  })
  expect(answer.status()).toBe(403)
  expect(((await answer.json()) as { error: { code: string } }).error.code).toBe('forbidden')
  const list = await page.request.get(`${stack.web}/api/v1/orgs/${org.id}/api-tokens?kind=service`, { failOnStatusCode: false })
  expect(list.status()).toBe(403)
})

test.describe('at 390 px', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('a new organisation: both tabs show their empty text; the page and the create dialog pass axe', async ({ page, org }) => {
    await openPage(page, org)
    await expect(panel(page, 'service').locator('[data-org-tokens-empty="service"]')).toHaveText(en('web.settings.apiTokens.serviceEmpty'))
    await expectNoSeriousViolations(page)
    // The tabs move with the arrow keys
    await page.locator('[data-org-tokens-tab="service"]').focus()
    await page.keyboard.press('ArrowRight')
    await expect(page.locator('[data-org-tokens-tab="personal"]')).toBeFocused()
    await expect(page.locator('[data-org-tokens-tab="personal"]')).toHaveAttribute('aria-selected', 'true')
    await expect(panel(page, 'personal').locator('[data-org-tokens-empty="personal"]')).toHaveText(en('web.settings.apiTokens.personalEmpty'))
    await shot(page, 'api-tokens-390')
    await page.keyboard.press('ArrowLeft')
    await page.locator('[data-org-tokens-create]').click()
    await expect(createDialog(page)).toBeVisible()
    await expectNoSeriousViolations(page, { include: 'dialog[data-settings-dialog="create-token"]' })
  })

  test('as an editor: the address says not allowed; axe passes and nothing is wider than the screen', async ({ page, org, addMember, signInAs }) => {
    await addMember(org, 'editor@acme.test', 'editor')
    await signInAs(page, 'editor@acme.test', tokensPage(org))
    await expect(page.getByText(en('web.settings.notAllowed'))).toBeVisible()
    await expectNoSeriousViolations(page)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
    await shot(page, 'api-tokens-editor-390')
  })
})

/** The tab's CSRF token (PLT-03: `/api/v1/me` hands it out). */
async function csrf(page: Page): Promise<string> {
  const me = (await (await page.request.get(`${stack.web}/api/v1/me`)).json()) as { csrfToken?: string }
  if (!me.csrfToken) throw new Error('/api/v1/me gave no csrfToken')
  return me.csrfToken
}
