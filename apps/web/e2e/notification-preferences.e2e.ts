/**
 * WEB-15's Notifications tab (`/account/notifications`) on the local stack, in Chromium, Firefox and WebKit, with the
 * stack's Mailpit (`stack.mail`, its API v1: https://mailpit.axllent.org/docs/api-v1/). Each test has a person of
 * its own (`freshOwner`): the switches for "All organisations" are the person's, whatever organisation a test makes.
 *
 * - Email for `thread.failed` turned off for "All organisations" is stored as
 *   `{ orgId: null, type: 'thread.failed', channel: 'email', enabled: false }` (read back with `GET`); the next
 *   `thread.failed` sends no email (a later `quota.warning` email shows the outbox ran) while the in-app item appears.
 * - The email switch of `api_token.expiring` is on and disabled with the reason; a `PUT` crafted to turn it off is
 *   refused with 400, and the page shows no change.
 * - One organisation's own settings: a change there says so, "Reset to my default" removes them.
 * - A failed save puts the switch back with a toast; the tab works with the keyboard only, and at 390 px.
 * - Dark theme: both account tabs (and the create token dialog), the inbox with the bell open and the unsubscribe
 *   page pass axe (colour contrast included).
 */
import type { Locator, Page } from '@playwright/test'
import type { Workspace } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test, type FakeGithubHelpers, type TestOrg } from './support/fixtures.ts'
import { devNotify, freshOwner, localStack, mailTo, NEEDS_LOCAL_STACK, waitForMail } from './support/notifications.ts'
import { platformClient } from './support/platform.ts'
import { en } from './support/session-checks.ts'
import { holds } from './support/waits.ts'
import { createSettledWorkspace, deleteWorkspaces } from './support/workspace.ts'

// Where people have a budget of their own, its tab stands beside the one of these tests
test.use({ orgOwner: freshOwner('prefs'), partsOff: ['cloud.person_budgets'] })
test.skip(!localStack(), NEEDS_LOCAL_STACK)

const tab = (page: Page) => page.locator('[data-preferences]')
const scope = (page: Page) => page.getByRole('button', { name: en('web.notifications.preferences.scope') })
const toggle = (page: Page, type: string, channel: 'in_app' | 'email') => page.locator(`[data-preference-switch="${type}:${channel}"]`)
const title = (type: string) => en(`web.notifications.types.${type}.title`)
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) })

/** The tab, as the test's person (the `org` fixture signs them in), with their organisation in the scope choice. */
async function openTab(page: Page, org: TestOrg): Promise<void> {
  await page.goto('/account/notifications')
  await expect(tab(page)).toBeVisible()
  await expect(toggle(page, 'thread.failed', 'email')).toBeVisible()
  await expect(scope(page)).toHaveText(en('web.notifications.inbox.allOrganisations'))
  await scope(page).press('ArrowDown')
  await expect(page.getByRole('menuitemradio', { name: org.name, exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(scope(page)).toBeFocused()
}

async function chooseScope(page: Page, name: string) {
  await scope(page).click()
  await page.getByRole('menuitemradio', { name, exact: true }).click()
  await expect(scope(page)).toHaveText(name)
}

/**
 * A styled dropdown (`shell/select.css`) opened by key stays open when a scroll from before it opened is told late, and
 * closes when the page is scrolled under it, to be opened again. Where the browser draws its own list (Firefox), there is nothing to check.
 */
async function dropdownAndScroll(page: Page, select: Locator) {
  // Whether the list is on the screen: neither the focus nor `:open` says so in WebKit
  const open = () => select.evaluate((el: HTMLSelectElement) => el.options[0]!.getBoundingClientRect().height > 0)
  if (!(await page.evaluate(() => CSS.supports('selector(select:open)') && CSS.supports('appearance: base-select')))) return
  const chosen = await select.inputValue()
  await select.focus()
  await page.keyboard.press('Space')
  await expect.poll(open, { message: 'the list opened by Space' }).toBe(true)
  await page.evaluate(() => document.dispatchEvent(new Event('scroll')))
  await holds(open, true, 300, 'the open list after a late scroll')
  await page.locator('main').evaluate(el => el.scrollBy(0, 40))
  await expect.poll(open, { message: 'the list after the page moved' }).toBe(false)
  await expect(select).toBeFocused()
  await expect(select).toHaveValue(chosen)
  await page.locator('main').evaluate(el => el.scrollTo(0, 0))
  await page.keyboard.press('Space')
  await expect.poll(open, { message: 'the list opened once more' }).toBe(true)
  await page.keyboard.press('Escape')
  await expect.poll(open, { message: 'the list after Escape' }).toBe(false)
}

async function preferences(page: Page) {
  return (await platformClient(page.request).call('me.notificationPreferences.get', {})).items
}

/** A workspace of the person in the organisation (created, not opened): `thread.*` notifications name it. */
async function ownWorkspace(org: TestOrg, fakeGithub: FakeGithubHelpers): Promise<Workspace> {
  const installed = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
  return createSettledWorkspace(org, { name: 'hello-world', repositoryIds: [installed.repositories[0]!.id] })
}

test('email for thread.failed off for all organisations: stored as one row, and the next one sends no email but shows in the app', async ({ page, org, fakeGithub }) => {
  await ownWorkspace(org, fakeGithub)
  try {
    const email = org.owner.email
    // The email works before the switch: a first thread.failed reaches Mailpit
    await devNotify(org, email, 'thread.failed', { title: 'Before the switch' })
    await waitForMail(email, /Before the switch/)

    await openTab(page, org)
    const emailSwitch = toggle(page, 'thread.failed', 'email')
    await expect(emailSwitch).toHaveAttribute('aria-checked', 'true')
    await expect(emailSwitch).toHaveAccessibleName(en('web.notifications.preferences.emailOf', { title: title('thread.failed') }))
    await expectNoSeriousViolations(page)
    await shot(page, 'account-notifications')
    const saved = page.waitForResponse(r => r.request().method() === 'PUT' && new URL(r.url()).pathname === '/api/v1/me/notification-preferences')
    await emailSwitch.click()
    const put = await saved
    expect(put.status()).toBe(200)
    // Only the changed row is sent: PLT-12's PUT upserts it
    expect(put.request().postDataJSON()).toEqual({ items: [{ orgId: null, type: 'thread.failed', channel: 'email', enabled: false }] })
    await expect(emailSwitch).toHaveAttribute('aria-checked', 'false')
    await expect(page.locator('[data-preferences-saved]')).toHaveText(en('web.notifications.preferences.saved'))
    expect(await preferences(page)).toContainEqual({ orgId: null, type: 'thread.failed', channel: 'email', enabled: false })
    await page.reload()
    await expect(toggle(page, 'thread.failed', 'email')).toHaveAttribute('aria-checked', 'false')

    const after = await devNotify(org, email, 'thread.failed', { title: 'After the switch' })
    expect(after).toMatchObject({ created: 1, queuedEmails: 0 })
    // The outbox has run past it once a later email arrived
    await devNotify(org, email, 'quota.warning')
    await waitForMail(email, /80%/)
    expect((await mailTo(email)).map(m => m.Subject).filter(s => s.includes('After the switch'))).toEqual([])
    // In the app it is there
    const { items } = await platformClient(page.request).call('me.notifications.list', { query: { orgId: org.id, limit: 10 } })
    expect(items.some(i => i.type === 'thread.failed' && (i.payload as { title?: string }).title === 'After the switch')).toBe(true)
  } finally {
    await deleteWorkspaces(org)
  }
})

test('api_token.expiring: the email switch is on and disabled with the reason; a crafted PUT is refused with 400 and nothing changes', async ({ page, org }) => {
  await openTab(page, org)
  const emailSwitch = toggle(page, 'api_token.expiring', 'email')
  await expect(emailSwitch).toHaveAttribute('aria-checked', 'true')
  await expect(emailSwitch).toBeDisabled()
  const describedBy = (await emailSwitch.getAttribute('aria-describedby')) ?? ''
  expect(describedBy).not.toBe('')
  await expect(page.locator(`[id="${describedBy.split(/\s+/)[0]}"]`)).toHaveText(en('web.notifications.mandatory'))

  const refused = await platformClient(page.request)
    .call('me.notificationPreferences.put', { body: { items: [{ orgId: null, type: 'api_token.expiring', channel: 'email', enabled: false }] } })
    .catch((e: unknown) => e)
  expect(refused).toMatchObject({ status: 400 })
  expect((await preferences(page)).some(p => p.type === 'api_token.expiring')).toBe(false)
  await page.reload()
  await expect(toggle(page, 'api_token.expiring', 'email')).toHaveAttribute('aria-checked', 'true')
  await expect(toggle(page, 'api_token.expiring', 'email')).toBeDisabled()
})

test('two kinds with the same title: whoever hears the page is told by each switch what its kind is about', async ({ page, org }) => {
  await openTab(page, org)
  const switches = await tab(page).getByRole('switch').evaluateAll(all => all.map(one => ({
    of: one.getAttribute('data-preference-switch')!,
    name: one.getAttribute('aria-label')!,
    description: (one.getAttribute('aria-describedby') ?? '').split(' ').map(id => document.getElementById(id)?.textContent ?? '').join(' '),
  })))
  const name = (type: string) => switches.find(one => one.of === `${type}:email`)
  expect(name('guest.invitation_received')!.name).toBe(name('specs.document.shared')!.name)
  const said = switches.map(one => `${one.name} ${one.description}`)
  expect(said.filter((one, i) => said.indexOf(one) !== i)).toEqual([])
  expect(switches.filter(one => !one.description.trim())).toEqual([])
})

test('one organisation\'s own settings: a change there says so, and "Reset to my default" removes them', async ({ page, org }) => {
  await openTab(page, org)
  await chooseScope(page, org.name)
  await expect(page.locator('[data-preferences-inherits]')).toHaveText(en('web.notifications.preferences.inherits'))
  const inApp = toggle(page, 'quota.warning', 'in_app')
  await expect(inApp).toHaveAttribute('aria-checked', 'true')
  await inApp.click()
  await expect(inApp).toHaveAttribute('aria-checked', 'false')
  await expect(page.locator('[data-preferences-own]')).toContainText(en('web.notifications.preferences.ownSettings', { org: org.name }))
  await expect.poll(async () => (await preferences(page)).filter(p => p.orgId === org.id)).toEqual([{ orgId: org.id, type: 'quota.warning', channel: 'in_app', enabled: false }])
  // "All organisations" is untouched
  await chooseScope(page, en('web.notifications.inbox.allOrganisations'))
  await expect(toggle(page, 'quota.warning', 'in_app')).toHaveAttribute('aria-checked', 'true')

  await chooseScope(page, org.name)
  await page.getByRole('button', { name: en('web.notifications.preferences.reset'), exact: true }).click()
  await expect(page.locator('[data-preferences-inherits]')).toBeVisible()
  await expect(toggle(page, 'quota.warning', 'in_app')).toHaveAttribute('aria-checked', 'true')
  await expect.poll(async () => (await preferences(page)).filter(p => p.orgId === org.id)).toEqual([])
  await expectNoSeriousViolations(page)
})

test('a failed save puts the switch back and says so', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of 500/)
  await openTab(page, org)
  await page.route('**/api/v1/me/notification-preferences', async (route) => {
    if (route.request().method() !== 'PUT') return route.fallback()
    await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'Broken', requestId: 'req_e2e' } }) })
  })
  const emailSwitch = toggle(page, 'quota.warning', 'email')
  await emailSwitch.click()
  await expect(page.locator('[data-sonner-toast]').filter({ hasText: en('web.notifications.preferences.saveFailed') })).toBeVisible()
  await expect(emailSwitch).toHaveAttribute('aria-checked', 'true')
  expect((await preferences(page)).length).toBe(0)
})

test('emails to the person do not arrive: the bell leads to the settings, and a press there sends them again (#2215)', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of 429/)
  // what the platform says after an email came back. Everything else of its answers is real
  let isHeldBack = true
  const patch = (pattern: string, more: Record<string, unknown>) => page.route(pattern, async (route) => {
    if (route.request().method() !== 'GET' || !isHeldBack) return route.fallback()
    const response = await route.fetch()
    await route.fulfill({ response, json: { ...(await response.json()), ...more } })
  })
  await patch('**/api/v1/me/notifications?*', { emailIsHeldBack: true })
  await patch('**/api/v1/me/notification-preferences', { heldBackAddress: 'prefs@acme.test' })
  let isTooOften = true
  await page.route('**/api/v1/me/notification-preferences/email-again', async (route) => {
    if (isTooOften) return await route.fulfill({ status: 429, contentType: 'application/json', body: JSON.stringify({ error: { code: 'rate_limited', message: 'Too many', requestId: 'req_e2e' } }) })
    isHeldBack = false
    await route.fallback()
  })
  await page.goto(`/o/${org.slug}/home`)
  const bell = page.locator('[data-notification-bell]')
  await bell.click()
  await page.getByRole('menuitem', { name: en('web.notifications.bell.heldBack') }).click()
  await expect(page).toHaveURL(/\/account\/notifications$/)
  const notice = page.locator('[data-preferences-held-back]')
  await expect(notice).toContainText(en('web.notifications.preferences.heldBack.title', { email: 'prefs@acme.test' }))
  await expectNoSeriousViolations(page)

  const again = page.getByRole('button', { name: en('web.notifications.preferences.heldBack.again') })
  await again.click()
  await expect(page.locator('[data-sonner-toast]').filter({ hasText: en('web.notifications.preferences.heldBack.failed') })).toBeVisible()
  await expect(notice).toBeVisible()
  isTooOften = false
  await again.click()
  await expect(page.getByText(en('web.notifications.preferences.heldBack.done', { email: 'prefs@acme.test' }))).toBeVisible()
  await expect(notice).toHaveCount(0)
  await bell.click()
  await expect(page.locator('[data-notification-held-back]')).toHaveCount(0)
})

test('with the keyboard only, and at 390 px: tabs by arrow keys, a switch by Space', async ({ page, org }) => {
  await openTab(page, org)
  // The tabs: arrow keys move between them
  await page.getByRole('tab', { name: en('web.account.tabs.notifications') }).focus()
  await page.keyboard.press('ArrowRight')
  await expect(page).toHaveURL(/\/account\/deputies$/)
  await expect(page.getByRole('tab', { name: en('web.account.tabs.deputies') })).toBeFocused()
  await page.keyboard.press('ArrowLeft')
  await expect(page).toHaveURL(/\/account\/notifications$/)
  await expect(page.getByRole('tab', { name: en('web.account.tabs.notifications') })).toBeFocused()

  const emailSwitch = toggle(page, 'member.joined', 'in_app')
  await emailSwitch.focus()
  await page.keyboard.press('Space')
  await expect(emailSwitch).toHaveAttribute('aria-checked', 'false')
  await expect.poll(async () => (await preferences(page)).filter(p => p.type === 'member.joined')).toEqual([{ orgId: null, type: 'member.joined', channel: 'in_app', enabled: false }])
  await page.keyboard.press('Space')
  await expect(emailSwitch).toHaveAttribute('aria-checked', 'true')

  await page.setViewportSize({ width: 390, height: 844 })
  const tabs = page.locator('[data-account-tab-select]')
  await expect(tabs).toBeVisible()
  await dropdownAndScroll(page, tabs)
  await scope(page).click()
  await expect(scope(page)).toHaveAttribute('aria-expanded', 'true')
  await page.mouse.move(365, 650)
  await page.mouse.wheel(0, 250)
  await expect(scope(page)).toHaveAttribute('aria-expanded', 'false')
  await expect.poll(() => page.locator('main').evaluate(el => el.scrollTop)).toBeGreaterThan(0)
  await expect(toggle(page, 'thread.failed', 'email')).toBeVisible()
  await toggle(page, 'thread.failed', 'email').scrollIntoViewIfNeeded()
  await expect(toggle(page, 'thread.failed', 'email')).toBeInViewport()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await expectNoSeriousViolations(page)
  await shot(page, 'account-notifications-390px')
})

test.describe('dark theme', () => {
  test.use({ colorScheme: 'dark' })

  test('the account tabs, the inbox with the bell open and the unsubscribe page pass axe', async ({ page, org }) => {
    await openTab(page, org)
    await expect(page.locator('html')).toHaveClass(/dark/)
    await expectNoSeriousViolations(page)
    await shot(page, 'account-notifications-dark')

    await page.goto('/account/api-tokens')
    await page.locator('[data-api-tokens]').getByRole('button', { name: en('web.apiTokens.create.open'), exact: true }).click()
    await expect(page.locator('dialog[data-settings-dialog="create-token"]')).toBeVisible()
    await expectNoSeriousViolations(page, { include: 'dialog[data-settings-dialog="create-token"]' })
    await page.keyboard.press('Escape')

    await devNotify(org, org.owner.email, 'quota.warning')
    await page.goto('/inbox')
    await expect(page.locator('[data-inbox-item]')).toHaveCount(1)
    await expectNoSeriousViolations(page)
    await page.locator('[data-notification-bell]').click()
    await expect(page.locator('[data-notification-menu]')).toBeVisible()
    await expectNoSeriousViolations(page, { include: '[data-notification-menu]' })
    await shot(page, 'inbox-dark')

    // No token: the page says the link has expired, without a call
    await page.goto('/unsubscribe')
    await expect(page.locator('[data-unsubscribe-expired]')).toBeVisible()
    await expectNoSeriousViolations(page)
  })
})
