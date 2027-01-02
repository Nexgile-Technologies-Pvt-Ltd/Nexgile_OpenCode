/**
 * WEB-15's API tokens tab (`/account/api-tokens`) against PLT-14's real routes, in Chromium, Firefox and WebKit. Each
 * test has a person of its own (`freshOwner`): PLT-14 limits a person to 20 active tokens and 10 creations an hour,
 * and token creation needs a sign-in within the last 15 minutes, which a new person always has.
 *
 * - "CI" with `org:read` for 30 days: the 53-character `ngp_` token shows once with a working Copy button; once the
 *   dialog closes the token is in no DOM node, `localStorage`, `sessionStorage` or IndexedDB; the list shows `ngp_`
 *   and four characters; the token reads the organisation (200), and after Revoke the same request gets 401.
 * - Errors keep what was typed: `token_limit` (by `page.route`: 21 real tokens would pass PLT-14's creation limit)
 *   and a second active "CI" (`name_taken`, under the Name field, from the real route).
 * - The token is never written to the console (C13: the browser's console is where a log line or a crash breadcrumb
 *   would show; WEB-09's breadcrumbs of platform calls name only the service, `crash.test.ts`).
 * - A sign-in older than 15 minutes: PLT-14's `reauth_required` shows why, sends the person to sign in with
 *   `returnTo=/account/api-tokens` and back to the tab, where the dialog starts empty and creating works.
 * - A viewer sees the write scopes disabled with the reason; the tab works with the keyboard only and at 390 px.
 *
 * Without PLT-14's route ids in platform-client's `ROUTES` the tab is not shown and `/account/api-tokens` is the
 * not-found page: the route table is compiled into the app, so that is `account-tabs.test.ts`'s, not this file's.
 */
import { randomBytes } from 'node:crypto'
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { freshOwner } from './support/notifications.ts'
import { atProvider, pressOnProvider } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { browserStorageText, en } from './support/session-checks.ts'
import { stack } from './support/stack.ts'

test.use({ orgOwner: freshOwner('tokens') })

/** A screenshot kept with the test's results (the issue's evidence). */
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) })

const TOKEN = /^ngp_[A-Za-z0-9_-]{49}$/
const tab = (page: Page) => page.locator('[data-api-tokens]')
const createDialog = (page: Page) => page.locator('dialog[data-settings-dialog="create-token"]')
const revealDialog = (page: Page) => page.locator('dialog[data-settings-dialog="token-reveal"]')
const confirmDialog = (page: Page) => page.locator('dialog[data-settings-dialog="token-reveal-confirm"]')
const nameField = (page: Page) => createDialog(page).getByLabel(en('web.apiTokens.create.name'), { exact: true })
const expirySelect = (page: Page) => createDialog(page).getByLabel(en('web.apiTokens.create.expiry'), { exact: true })
const scopeBox = (page: Page, scope: string) => createDialog(page).locator(`[data-create-token-scope="${scope}"] input[type="checkbox"]`)
const submit = (page: Page) => createDialog(page).getByRole('button', { name: en('web.apiTokens.create.submit'), exact: true })

async function openTab(page: Page): Promise<void> {
  await page.goto('/account/api-tokens')
  await expect(tab(page)).toBeVisible()
  await expect(page.getByRole('tab', { name: en('web.account.tabs.apiTokens') })).toHaveAttribute('aria-selected', 'true')
}

async function fillCreate(page: Page, name: string): Promise<void> {
  await tab(page).getByRole('button', { name: en('web.apiTokens.create.open'), exact: true }).click()
  await expect(createDialog(page)).toBeVisible()
  await nameField(page).fill(name)
  await expirySelect(page).selectOption('30')
  await scopeBox(page, 'org:read').check()
}

/** The organisation as a request with `token` sees it: PLT-14's `Authorization: Bearer`, what a curl sends. */
async function readOrgWith(org: TestOrg, token: string): Promise<number> {
  const response = await fetch(`${stack.web}/api/v1/orgs/${org.id}`, { headers: { authorization: `Bearer ${token}` } })
  return response.status
}

test('"CI" with org:read for 30 days: shown once and copied, nowhere after closing, listed by its prefix; revoked, it gets 401', async ({ page, org, browserName, context }) => {
  if (browserName === 'chromium') await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: stack.web })
  const consoleText: string[] = []
  page.on('console', message => consoleText.push(message.text()))
  await openTab(page)
  await expect(tab(page).locator('[data-api-tokens-empty]')).toHaveText(en('web.apiTokens.list.empty', { org: org.name }))
  await expectNoSeriousViolations(page)

  const created = page.waitForResponse(r => r.request().method() === 'POST' && /\/me\/api-tokens$/.test(new URL(r.url()).pathname))
  await fillCreate(page, 'CI')
  await expect(scopeBox(page, 'org:read')).toBeChecked()
  await expectNoSeriousViolations(page, { include: 'dialog[data-settings-dialog="create-token"]' })
  await submit(page).click()
  const answer = await created
  expect(answer.status()).toBe(201)
  // PLT-14 refuses an Idempotency-Key on creation: the page never sends one
  expect(answer.request().headers()['idempotency-key']).toBeUndefined()

  await expect(revealDialog(page)).toBeVisible()
  const value = revealDialog(page).locator('[data-token-reveal-value]')
  const token = await value.inputValue()
  expect(token).toMatch(TOKEN)
  expect(token).toHaveLength(53)
  await expect(value).toHaveAttribute('readonly', '')
  await expect(revealDialog(page).locator('[data-token-reveal-warning]')).toHaveText(en('web.apiTokens.reveal.warning'))
  await revealDialog(page).getByRole('button', { name: en('web.apiTokens.reveal.copy'), exact: true }).click()
  await expect(revealDialog(page).getByText(en('web.apiTokens.reveal.copied'), { exact: true })).toBeVisible()
  // Chromium lets the test read the clipboard back; Firefox and WebKit have no clipboard-read permission in Playwright
  if (browserName === 'chromium') expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(token)
  await expectNoSeriousViolations(page, { include: 'dialog[data-settings-dialog="token-reveal"]' })
  await shot(page, 'api-tokens-new-token-shown-once')

  // The token works while it is active
  expect(await readOrgWith(org, token)).toBe(200)

  // Closing asks first; "Back" returns to the token, "Yes, close" drops it
  await revealDialog(page).getByRole('button', { name: en('web.apiTokens.reveal.close'), exact: true }).click()
  await expect(confirmDialog(page)).toBeVisible()
  await confirmDialog(page).getByRole('button', { name: en('web.apiTokens.reveal.back'), exact: true }).click()
  await expect(revealDialog(page).locator('[data-token-reveal-value]')).toHaveValue(token)
  await revealDialog(page).getByRole('button', { name: en('web.apiTokens.reveal.close'), exact: true }).click()
  await confirmDialog(page).getByRole('button', { name: en('web.apiTokens.reveal.done'), exact: true }).click()
  await expect(page.locator('dialog[open]')).toHaveCount(0)

  // Nowhere afterwards: no DOM node (text or attribute, every input's value), no storage of the tab
  const dom = await page.evaluate(() => {
    const values = Array.from(document.querySelectorAll('input, textarea')).map(e => (e as HTMLInputElement).value)
    return `${document.documentElement.outerHTML}\n${values.join('\n')}`
  })
  expect(dom.includes(token), 'the token in the page after the dialog closed').toBe(false)
  expect((await browserStorageText(page)).includes(token), 'the token in localStorage, sessionStorage or IndexedDB').toBe(false)
  expect(consoleText.some(text => text.includes(token)), 'the token in a console message').toBe(false)

  const row = tab(page).locator('[data-api-token]').filter({ has: page.locator('[data-api-token-name]', { hasText: /^CI$/ }) })
  await expect(row).toHaveCount(1)
  await expect(row.locator('[data-api-token-prefix]')).toHaveText(token.slice(0, 8))
  expect(token.slice(0, 8)).toMatch(/^ngp_.{4}$/)
  await expectNoSeriousViolations(page)

  await row.getByRole('button', { name: en('web.apiTokens.revoke.actionOf', { name: 'CI' }) }).click()
  const revokeDialog = page.locator('dialog[data-settings-dialog="revoke-token"]')
  await expect(revokeDialog).toBeVisible()
  await expectNoSeriousViolations(page, { include: 'dialog[data-settings-dialog="revoke-token"]' })
  await revokeDialog.getByRole('button', { name: en('web.apiTokens.revoke.confirm'), exact: true }).click()
  await expect(row).toHaveCount(0)
  await expect(tab(page).locator('[data-api-tokens-empty]')).toBeVisible()
  expect(await readOrgWith(org, token)).toBe(401)
})

test('token_limit and a second active "CI" are worded, and the dialog keeps what was typed', async ({ page, org, consoleGuard }) => {
  // The browser reports the 409s the test causes
  consoleGuard.allow(/status of 409/)
  await openTab(page)

  // token_limit: PLT-14's answer, by page.route (only 10 creations an hour per person are real)
  const route = /\/api\/v1\/orgs\/[^/]+\/me\/api-tokens$/
  await page.route(route, async (r) => {
    if (r.request().method() !== 'POST') return r.fallback()
    await r.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: { code: 'conflict', message: 'Too many tokens', requestId: 'req_e2e', details: { reason: 'token_limit', max: 20 } } }) })
  })
  await fillCreate(page, 'Deploy script')
  await submit(page).click()
  await expect(createDialog(page).locator('[data-create-token-problem]')).toHaveText(en('web.apiTokens.error.tokenLimit', { max: 20 }))
  await expect(nameField(page)).toHaveValue('Deploy script')
  await expect(expirySelect(page)).toHaveValue('30')
  await expect(scopeBox(page, 'org:read')).toBeChecked()
  await page.unroute(route)
  await createDialog(page).getByRole('button', { name: en('cloud.common.cancel'), exact: true }).click()

  // A real "CI", then a second one: name_taken under the Name field
  const client = platformClient(page.request)
  await client.call('me.apiTokens.create', { params: { orgId: org.id }, body: { name: 'CI', scopes: ['org:read'], expiresInDays: 30 } })
  await page.reload()
  await expect(tab(page).locator('[data-api-token]')).toHaveCount(1)
  await fillCreate(page, 'CI')
  await submit(page).click()
  const field = nameField(page)
  await expect(field).toHaveAttribute('aria-invalid', 'true')
  const describedBy = (await field.getAttribute('aria-describedby')) ?? ''
  const messages = await Promise.all(describedBy.split(/\s+/).filter(Boolean).map(id => page.locator(`[id="${id}"]`).textContent()))
  expect(messages.join(' ')).toContain(en('web.apiTokens.error.nameTaken'))
  await expect(field).toHaveValue('CI')
  await expect(expirySelect(page)).toHaveValue('30')
  await expect(scopeBox(page, 'org:read')).toBeChecked()
  // Nothing was created by the refused tries
  const { items } = await client.call('me.apiTokens.list', { query: { limit: 100 } })
  expect(items.filter(t => t.orgId === org.id && t.revokedAt === null).map(t => t.name)).toEqual(['CI'])
})

test('a token whose answer never came: the list shows it, and its name is not said to be that of another one', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of 409|ERR_CONNECTION_RESET/)
  await openTab(page)
  const route = /\/api\/v1\/orgs\/[^/]+\/me\/api-tokens$/
  await page.route(route, async (r) => {
    if (r.request().method() !== 'POST') return r.fallback()
    await r.fetch()
    await r.abort('connectionreset')
  }, { times: 1 })
  await fillCreate(page, 'Nightly build')
  await submit(page).click()
  await expect(createDialog(page).locator('[data-create-token-problem]')).toHaveText(en('cloud.common.offline'))
  // It was made all the same, and stands in the list behind the dialog
  await expect(tab(page).locator('[data-api-token]')).toHaveCount(1)
  await expect(nameField(page)).toHaveValue('Nightly build')

  await submit(page).click()
  const field = nameField(page)
  await expect(field).toHaveAttribute('aria-invalid', 'true')
  await expect(field).toBeFocused()
  await expect(createDialog(page)).toContainText(en('web.apiTokens.error.nameUnseen'))
  await expect(createDialog(page)).not.toContainText(en('web.apiTokens.error.nameTaken'))
  await expectNoSeriousViolations(page)

  // Another name is made at once; the one whose value nobody saw can be revoked
  await field.fill('Nightly build 2')
  await submit(page).click()
  await expect(revealDialog(page).locator('[data-token-reveal-value]')).toHaveValue(TOKEN)
  const { items } = await platformClient(page.request).call('me.apiTokens.list', { query: { limit: 100 } })
  expect(items.filter(t => t.orgId === org.id).map(t => t.name).sort()).toEqual(['Nightly build', 'Nightly build 2'])
})

test('a sign-in older than 15 minutes: reauth_required says why, signs in again and comes back to the tab, with nothing typed kept', async ({ page, org, consoleGuard }) => {
  // The browser reports the one refused creation
  consoleGuard.allow(/status of 401/)
  await openTab(page)
  // PLT-14's answer when the sign-in is older than RECENT_AUTH_SECONDS (a new person's never is): the app sends no
  // Referer, so the server's returnTo is /, and the page puts itself there
  const route = /\/api\/v1\/orgs\/[^/]+\/me\/api-tokens$/
  await page.route(route, async (r) => {
    if (r.request().method() !== 'POST') return r.fallback()
    await r.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: { code: 'reauth_required', message: 'Sign in again.', requestId: 'req_e2e_reauth', details: { signInUrl: '/api/v1/auth/sign-in?prompt=login&returnTo=%2F' } } }) })
  })
  const signIn = page.waitForRequest(r => new URL(r.url()).pathname === '/api/v1/auth/sign-in')
  await fillCreate(page, 'After sign-in')
  await submit(page).click()
  await expect(page.getByRole('alert').filter({ hasText: en('web.signIn.reauthRequired') })).toBeVisible()
  const address = new URL((await signIn).url())
  expect([address.searchParams.get('prompt'), address.searchParams.get('returnTo')]).toEqual(['login', '/account/api-tokens'])
  await page.unroute(route)

  await atProvider(page)
  await page.getByLabel('Someone else:').fill(org.owner.email)
  await pressOnProvider(page, page.getByRole('button', { name: 'Sign in', exact: true }))
  await expect(page).toHaveURL(`${stack.web}/account/api-tokens`)
  await expect(tab(page)).toBeVisible()
  await expect(page.locator('dialog[open]')).toHaveCount(0)
  // Nothing typed was kept, and with the new sign-in the token is created
  await tab(page).getByRole('button', { name: en('web.apiTokens.create.open'), exact: true }).click()
  await expect(nameField(page)).toHaveValue('')
  await expect(scopeBox(page, 'org:read')).not.toBeChecked()
  await nameField(page).fill('After sign-in')
  await scopeBox(page, 'org:read').check()
  await submit(page).click()
  await expect(revealDialog(page).locator('[data-token-reveal-value]')).toHaveValue(TOKEN)
})

// Found in #1116: the new sign-in knows no organisation, so the token was made in the person's first one
test('signing in again comes back to the organisation that was chosen, and the token is made there', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of 401/)
  const hex = randomBytes(4).toString('hex')
  const { org: second } = await platformClient(page.request).call('orgs.create', { body: { name: `E2E tokens ${hex}`, slug: `e2e-tokens-${hex}` } })
  await openTab(page)
  const choice = tab(page).locator('[data-api-tokens-org]')
  const [first, ...others] = await choice.locator('option').evaluateAll(options => options.map(o => (o as HTMLOptionElement).value))
  const wanted = others.at(-1)!
  expect([first, ...others]).toEqual(expect.arrayContaining([org.id, second.id]))
  await choice.selectOption(wanted)
  await page.route(/\/api\/v1\/orgs\/[^/]+\/me\/api-tokens$/, async (r) => {
    if (r.request().method() !== 'POST') return r.fallback()
    await r.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: { code: 'reauth_required', message: 'Sign in again.', requestId: 'req_e2e_reauth', details: { signInUrl: '/api/v1/auth/sign-in?prompt=login&returnTo=%2F' } } }) })
  })
  const signIn = page.waitForRequest(r => new URL(r.url()).pathname === '/api/v1/auth/sign-in')
  await fillCreate(page, 'In the second')
  await submit(page).click()
  const back = new URL((await signIn).url()).searchParams.get('returnTo')
  expect(back).toBe(`/account/api-tokens?org=${wanted}`)
  await atProvider(page)
  await page.goto(back!)
  await expect(choice).toHaveValue(wanted)
  await tab(page).getByRole('button', { name: en('web.apiTokens.create.open'), exact: true }).click()
  await expect(createDialog(page)).toBeVisible()
  await expect(page).toHaveURL(`${stack.web}/account/api-tokens?org=${wanted}`)
})

test('a viewer sees the scopes their role does not allow disabled, with the reason', async ({ page, org, addMember, signInAs }) => {
  await addMember(org, 'viewer@acme.test', 'viewer')
  await signInAs(page, 'viewer@acme.test', '/account/api-tokens')
  await expect(tab(page)).toBeVisible()
  // The viewer belongs to other organisations too: choose this one
  const select = tab(page).locator('[data-api-tokens-org]')
  if (await select.count()) await select.selectOption(org.id)
  await expect(page.getByRole('table', { name: en('web.apiTokens.list.caption', { org: org.name }) }).or(tab(page).locator('[data-api-tokens-empty]'))).toBeVisible()
  await tab(page).getByRole('button', { name: en('web.apiTokens.create.open'), exact: true }).click()
  await expect(scopeBox(page, 'org:read')).toBeEnabled()
  const write = createDialog(page).locator('[data-create-token-scope]').filter({ has: page.locator('[data-scope-not-allowed]') })
  expect(await write.count()).toBeGreaterThan(0)
  for (const scope of await write.all()) {
    await expect(scope.locator('input[type="checkbox"]')).toBeDisabled()
    await expect(scope.locator('[data-scope-not-allowed]')).toHaveText(en('web.apiTokens.create.roleNotAllowed'))
  }
  await expectNoSeriousViolations(page, { include: 'dialog[data-settings-dialog="create-token"]' })
})

test('with the keyboard only, and at 390 px: create, reveal, close and revoke', async ({ page, org }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await openTabNarrow(page)

  const open = tab(page).getByRole('button', { name: en('web.apiTokens.create.open'), exact: true })
  await open.focus()
  await page.keyboard.press('Enter')
  await expect(createDialog(page)).toBeVisible()
  await expect(nameField(page)).toBeFocused()
  await page.keyboard.type('Keyboard')
  await scopeBox(page, 'org:read').focus()
  await page.keyboard.press('Space')
  await expect(scopeBox(page, 'org:read')).toBeChecked()
  await submit(page).focus()
  await page.keyboard.press('Enter')
  await expect(revealDialog(page)).toBeVisible()
  // The token's field takes the focus, so a screen reader starts at it
  await expect(revealDialog(page).locator('[data-token-reveal-value]')).toBeFocused()
  // Escape asks before closing
  await page.keyboard.press('Escape')
  await expect(confirmDialog(page)).toBeVisible()
  await confirmDialog(page).getByRole('button', { name: en('web.apiTokens.reveal.done'), exact: true }).focus()
  await page.keyboard.press('Enter')
  await expect(page.locator('dialog[open]')).toHaveCount(0)

  const revoke = tab(page).getByRole('button', { name: en('web.apiTokens.revoke.actionOf', { name: 'Keyboard' }) })
  await expect(revoke).toBeInViewport()
  await revoke.focus()
  await page.keyboard.press('Enter')
  const revokeDialog = page.locator('dialog[data-settings-dialog="revoke-token"]')
  await revokeDialog.getByRole('button', { name: en('web.apiTokens.revoke.confirm'), exact: true }).focus()
  await page.keyboard.press('Enter')
  await expect(tab(page).locator('[data-api-tokens-empty]')).toHaveText(en('web.apiTokens.list.empty', { org: org.name }))
  // Nothing of the page is wider than the screen
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await expectNoSeriousViolations(page)
  await shot(page, 'api-tokens-390px')
})

/** At 390 px the tabs are a select (`md:hidden`), which names the API tokens tab. */
async function openTabNarrow(page: Page): Promise<void> {
  await page.goto('/account/notifications')
  const select = page.locator('[data-account-tab-select]')
  await expect(select).toBeVisible()
  await expect(page.locator('[data-account-tabs]')).toBeHidden()
  await select.selectOption('api-tokens')
  await expect(page).toHaveURL(`${stack.web}/account/api-tokens`)
  await expect(tab(page)).toBeVisible()
}
