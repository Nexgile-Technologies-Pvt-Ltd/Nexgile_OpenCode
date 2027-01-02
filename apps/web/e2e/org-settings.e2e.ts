/**
 * WEB-07's settings frame and General page on the local stack, in Chromium, Firefox and WebKit: the pages each role
 * sees (navigation at 1280 px, the page picker at 390 px), the switcher's Settings and the not-found page; General as owner (rename, new URL name, transfer, delete after typing the URL
 * name, `confirm_mismatch` keeping the dialog open), as admin (edit, no owner sections), as editor and viewer (read
 * only), and Leave (the last owner is refused, an editor leaves). axe on each page and dialog at both widths.
 */
import { randomBytes } from 'node:crypto'
import type { Page, TestInfo } from '@playwright/test'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { partsOn } from './support/parts.ts'
import { recordOrg, signedInRequestContext } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { en } from './support/session-checks.ts'
import { stack } from './support/stack.ts'

const settings = (slug: string, page: string) => `/o/${slug}/settings/${page}`

/** The navigation's page names, in order. */
async function navPages(page: Page): Promise<string[]> {
  const nav = page.getByRole('navigation', { name: en('web.settings.navLabel') })
  await expect(nav).toBeVisible()
  return known(await nav.getByRole('link').allTextContents())
}

/** The page picker's choices (under 768 px). */
async function pickerPages(page: Page): Promise<string[]> {
  const picker = page.getByLabel(en('web.settings.pickerLabel'))
  await expect(picker).toBeVisible()
  return known(await picker.locator('option:not([disabled])').allTextContents())
}

/**
 * An organisation of the owner that the test itself deletes (its URL name or existence changes in the test). Its test signs in to /account:
 * "/" may open the organisation of another worker's test, whose end this page would log as a 404.
 */
async function ownOrg(page: Page, testInfo: TestInfo, owner = 'owner@acme.test'): Promise<TestOrg> {
  const me = (await (await page.request.get(`${stack.web}/api/v1/me`)).json()) as { user: { id: string } }
  const hex = randomBytes(4).toString('hex')
  const { org } = await platformClient(page.request).call('orgs.create', { body: { name: `E2E ${testInfo.workerIndex} ${hex}`, slug: `e2e-${testInfo.workerIndex}-${hex}` } })
  const made: TestOrg = { id: org.id, slug: org.slug, name: org.name, owner: { email: owner, userId: me.user.id } }
  recordOrg(made)
  return made
}

/** Deletes it if it still exists (with a fresh sign-in: deleting needs a recent one). */
async function dropOrg(org: { id: string }, owner = 'owner@acme.test'): Promise<void> {
  const { request } = await signedInRequestContext(owner)
  try {
    const client = platformClient(request)
    const found = await client.call('orgs.get', { params: { orgId: org.id } }).catch(() => null)
    if (found) await client.call('orgs.delete', { params: { orgId: org.id }, body: { confirmSlug: found.org.slug } })
  } finally {
    await request.dispose()
  }
}

const t = (id: string) => en(`web.settings.${id}.title`)
/** In the order of the navigation's groups (`SETTINGS_GROUPS`). Editors and viewers: the read-only pages, Automations (SAG-04), Knowledge (SAG-02), Usage (its plan block) and Activity (WEB-18). */
const PAGES = () => [...['general', 'members', 'workspaces', 'git', 'ai'].map(t), en('specs.automations.org.title'), en('specs.knowledge.org.title'), t('usage'), t('activity')]
/**
 * Owners also see Setup (docs/cloud/setup.md), Data (OPS-07, `org.export`), Guests (SGN-2.2), Secrets (`secret.org.manage`), Network access (WEB-16),
 * Single sign-on (PLT-18, owners only), API tokens, Billing and Audit log (WEB-18); admins all but Billing and Single sign-on. Every
 * member sees AI (WEB-17), read only below admin, and SAG-02's Knowledge and SAG-04's Automations.
 */
const MANAGER_PAGES = () => [en('web.setup.title'), t('general'), en('web.privacy.org.title'), t('members'), t('guests'), en('web.sso.title'), t('workspaces'), t('git'), t('ai'), en('specs.automations.org.title'), en('specs.knowledge.org.title'), t('connections'), t('unreadFiles'), ...['secrets', 'network', 'apiTokens', 'audit', 'usage', 'billing', 'activity'].map(t)]
const ADMIN_PAGES = () => MANAGER_PAGES().filter(name => name !== t('billing') && name !== en('web.sso.title'))
/** With every new part on, their pages stand between these, which keep their order. */
const known = (names: string[]) => partsOn().length === 0 ? names : names.filter(name => MANAGER_PAGES().includes(name))

test('pages per role: the owner sees every page, an admin all but Billing, an editor and a viewer the read-only ones with Usage and Activity; the switcher opens Settings', async ({ page, org, addMember, signInAs }) => {
  await page.goto(`/o/${org.slug}/agents`)
  // The shell's switcher shows before the lazily loaded Agents home, which focuses its heading as it mounts: a menu
  // opened before that closes when the focus leaves it (Web end-to-end on 6c8a5603e, twice), so the page comes first
  await expect(page.getByRole('heading', { level: 1, name: en('cloud.agents.title') })).toBeFocused()
  await page.getByRole('button', { name: `Organisation: ${org.name}, Owner` }).click()
  await page.getByRole('menuitem', { name: en('web.orgs.switcher.settings') }).click()
  await expect(page).toHaveURL(`${stack.web}${settings(org.slug, 'general')}`)
  await expect(page.getByRole('heading', { level: 1, name: en('web.settings.general.title') })).toBeFocused()
  expect(await navPages(page)).toEqual(MANAGER_PAGES())
  await expect(page.getByRole('link', { name: en('web.settings.general.title') })).toHaveAttribute('aria-current', 'page')

  // Through the navigation without a reload
  await page.getByRole('navigation', { name: en('web.settings.navLabel') }).getByRole('link', { name: en('web.settings.members.title') }).click()
  await expect(page).toHaveURL(`${stack.web}${settings(org.slug, 'members')}`)
  await expect(page.getByRole('heading', { level: 1, name: en('web.settings.members.title') })).toBeVisible()

  for (const [email, role] of [['admin@acme.test', 'admin'], ['editor@acme.test', 'editor'], ['viewer@acme.test', 'viewer']] as const) {
    await addMember(org, email, role)
    await signInAs(page, email, settings(org.slug, 'general'))
    await expect(page.getByRole('heading', { level: 1, name: en('web.settings.general.title') })).toBeVisible()
    expect(await navPages(page), `${role}'s pages`).toEqual(role === 'admin' ? ADMIN_PAGES() : PAGES())
  }
})

test('an unknown page shows the not-found page (no page of another issue is pending since WEB-17 registered AI)', async ({ page, org }) => {
  await page.goto(settings(org.slug, 'no-such-page'))
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(en('web.shell.notFound.title'))
  // A slug the person is not in: the not-found page, not the frame
  await page.goto(settings(`e2e-not-mine-${randomBytes(3).toString('hex')}`, 'general'))
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(en('web.shell.notFound.title'))
  await expect(page.getByRole('navigation', { name: en('web.settings.navLabel') })).toHaveCount(0)
})

test('desktop settings scroll independently and keep the sidebar position across pages', async ({ page, org }) => {
  await page.setViewportSize({ width: 1180, height: 480 })
  await page.goto(settings(org.slug, 'general'))
  await expect(page.getByRole('heading', { name: t('general'), level: 1 })).toBeVisible()
  const sidebar = page.locator('[data-org-settings] aside')
  const content = page.locator('[data-settings-content]')
  await sidebar.evaluate(el => el.scrollTop = el.scrollHeight)
  const sidebarTop = await sidebar.evaluate(el => el.scrollTop)
  expect(sidebarTop).toBeGreaterThan(0)
  await expect(content).toHaveJSProperty('scrollTop', 0)
  await content.evaluate(el => el.scrollTop = 100)
  await expect(content).toHaveJSProperty('scrollTop', 100)
  await expect(sidebar).toHaveJSProperty('scrollTop', sidebarTop)
  await expect(page.locator('#main')).toHaveJSProperty('scrollTop', 0)

  await sidebar.locator('[data-settings-nav="activity"]').click()
  await expect(page.getByRole('heading', { name: t('activity'), level: 1 })).toBeVisible()
  await expect(sidebar).toHaveJSProperty('scrollTop', sidebarTop)
  await expect(content).toHaveJSProperty('scrollTop', 0)
})

test.describe('at 390 px', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('the page picker replaces the navigation and moves between pages; axe passes', async ({ page, org }) => {
    await page.goto(settings(org.slug, 'general'))
    await expect(page.getByRole('heading', { level: 1, name: en('web.settings.general.title') })).toBeVisible()
    // The picker's own navigation landmark (WEB-12) is the only one: the list of links is hidden
    const nav = page.getByRole('navigation', { name: en('web.settings.navLabel') })
    await expect(nav).toHaveCount(1)
    await expect(nav.getByRole('link')).toHaveCount(0)
    await expect(nav.getByLabel(en('web.settings.pickerLabel'))).toBeVisible()
    expect(await pickerPages(page)).toEqual(MANAGER_PAGES())
    await page.getByLabel(en('web.settings.pickerLabel')).selectOption({ label: en('web.settings.members.title') })
    await expect(page).toHaveURL(`${stack.web}${settings(org.slug, 'members')}`)
    await expect(page.getByRole('heading', { level: 1, name: en('web.settings.members.title') })).toBeVisible()
    await expectNoSeriousViolations(page)
    await page.goto(settings(org.slug, 'general'))
    await expect(page.getByLabel(en('web.orgs.create.name'), { exact: true })).toBeVisible()
    await expectNoSeriousViolations(page)
  })
})

test('General as owner: rename, then a new URL name moves the page, and the old address leads to it', async ({ page, signInAs }, testInfo) => {
  await signInAs(page, 'owner@acme.test', '/unsubscribe')
  const org = await ownOrg(page, testInfo)
  try {
    await page.goto(settings(org.slug, 'general'))
    const name = page.getByLabel(en('web.orgs.create.name'), { exact: true })
    const slug = page.getByLabel(en('web.orgs.create.slug'), { exact: true })
    const save = page.getByRole('button', { name: en('web.settings.general.save') })
    await expect(name).toHaveValue(org.name)
    await expect(slug).toHaveAccessibleDescription(new RegExp('lead to the new one for a year'))
    // Nothing changed: nothing to save
    await expect(save).toBeDisabled()

    // Inline errors send nothing
    let patches = 0
    page.on('request', r => { if (r.method() === 'PATCH' && new URL(r.url()).pathname === `/api/v1/orgs/${org.id}`) patches += 1 })
    await name.fill('')
    await expect(name).toHaveAccessibleDescription(en('web.orgs.create.nameRequired'))
    await expect(save).toBeDisabled()
    await name.fill('x'.repeat(81))
    await expect(name).toHaveAccessibleDescription(en('web.orgs.create.nameTooLong', { max: 80 }))
    await name.fill(org.name)
    await slug.fill('Not A Slug')
    await expect(slug).toHaveAccessibleDescription(new RegExp(en('web.orgs.create.slugInvalid', { max: 40 }).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
    // Discard restores both fields locally, even when one of the edits is invalid.
    await name.fill('Discard this name')
    await expect(page.getByRole('status').filter({ hasText: en('web.settings.general.unsaved') })).toBeVisible()
    await page.getByRole('button', { name: en('web.settings.general.discard') }).click()
    await expect(name).toBeFocused()
    await expect(name).toHaveValue(org.name)
    await expect(slug).toHaveValue(org.slug)
    await expect(slug).not.toHaveAttribute('aria-invalid', 'true')
    await expect(save).toBeDisabled()
    expect(patches).toBe(0)
    await slug.fill('api')
    await save.click()
    await expect(slug).toHaveAccessibleDescription(new RegExp(en('web.orgs.create.slugReserved').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
    expect(patches, 'no request for invalid input').toBe(0)

    // Rename
    const renamed = `${org.name} renamed`
    await slug.fill(org.slug)
    await name.fill(renamed)
    await save.click()
    await expect(page.getByRole('status').filter({ hasText: en('web.settings.general.saved') })).toBeVisible()
    await expect(page.getByRole('button', { name: `Organisation: ${renamed}, Owner` })).toBeVisible()
    expect((await platformClient(page.request).call('orgs.get', { params: { orgId: org.id } })).org.name).toBe(renamed)

    // New URL name: the page moves, the server has it, the old address leads to the same page under the new name
    const moved = `${org.slug}-m`
    await slug.fill(moved)
    await save.click()
    await expect(page).toHaveURL(`${stack.web}${settings(moved, 'general')}`)
    await expect(page.getByLabel(en('web.orgs.create.slug'), { exact: true })).toHaveValue(moved)
    // the page started again at the new address, and still says that it was saved
    await expect(page.getByRole('status').filter({ hasText: en('web.settings.general.saved') })).toBeVisible()
    expect((await platformClient(page.request).call('orgs.get', { params: { orgId: org.id } })).org.slug).toBe(moved)
    await page.goto(`${settings(org.slug, 'general')}?from=an-email#top`)
    await expect(page).toHaveURL(`${stack.web}${settings(moved, 'general')}?from=an-email#top`)
    await expect(page.getByLabel(en('web.orgs.create.slug'), { exact: true })).toHaveValue(moved)
    await expectNoSeriousViolations(page)
  } finally {
    // Close the page first: its requests after the deletion would answer 404, and leaving it for another page would
    // cancel the code it may still be loading (Firefox reports both as errors, and consoleGuard fails the test)
    await page.close()
    await dropOrg(org)
  }
})

test('General as admin edits; as editor and viewer it is read only; only owners transfer and delete; everyone can leave', async ({ page, org, addMember, signInAs }) => {
  await page.goto(settings(org.slug, 'general'))
  for (const title of ['transferTitle', 'leaveTitle', 'deleteTitle']) await expect(page.getByRole('heading', { level: 2, name: en(`web.settings.general.${title}`) })).toBeVisible()

  await addMember(org, 'admin@acme.test', 'admin')
  await addMember(org, 'editor@acme.test', 'editor')
  await addMember(org, 'viewer@acme.test', 'viewer')
  await signInAs(page, 'admin@acme.test', settings(org.slug, 'general'))
  await expect(page.getByLabel(en('web.orgs.create.name'), { exact: true })).toBeEditable()
  await expect(page.getByRole('heading', { level: 2, name: en('web.settings.general.transferTitle') })).toHaveCount(0)
  await expect(page.getByRole('heading', { level: 2, name: en('web.settings.general.deleteTitle') })).toHaveCount(0)
  await expect(page.getByRole('heading', { level: 2, name: en('web.settings.general.leaveTitle') })).toBeVisible()

  for (const email of ['editor@acme.test', 'viewer@acme.test']) {
    await signInAs(page, email, settings(org.slug, 'general'))
    await expect(page.locator('[data-org-name]')).toHaveText(org.name)
    await expect(page.locator('[data-org-slug]')).toHaveText(org.slug)
    await expect(page.getByText(en('web.settings.general.readOnly'))).toBeVisible()
    await expect(page.getByRole('textbox')).toHaveCount(0)
    await expect(page.getByRole('button', { name: en('web.settings.general.save') })).toHaveCount(0)
    await expect(page.getByRole('heading', { level: 2, name: en('web.settings.general.transferTitle') })).toHaveCount(0)
    await expect(page.getByRole('heading', { level: 2, name: en('web.settings.general.deleteTitle') })).toHaveCount(0)
    await expect(page.getByRole('button', { name: en('web.settings.general.leaveAction') })).toBeVisible()
    await expectNoSeriousViolations(page)
  }
})

test('Leave: the only owner is refused with last_owner and stays; an editor leaves and loses the organisation', async ({ page, org, addMember, signInAs, consoleGuard }) => {
  consoleGuard.allow(/status of 409/)
  await page.goto(settings(org.slug, 'general'))
  await page.getByRole('button', { name: en('web.settings.general.leaveAction') }).click()
  const dialog = page.locator('[data-settings-dialog="leave"]')
  await expect(dialog.getByRole('heading', { name: en('web.settings.general.leaveConfirm', { org: org.name }) })).toBeVisible()
  await expectNoSeriousViolations(page)
  await dialog.getByRole('button', { name: en('web.settings.general.leaveAction') }).click()
  await expect(dialog.getByRole('alert')).toHaveText(en('web.settings.members.lastOwner'))
  await dialog.getByRole('button', { name: en('cloud.common.cancel') }).click()
  await expect(dialog).toHaveCount(0)
  const { items } = await platformClient(page.request).call('orgs.members.list', { params: { orgId: org.id } })
  expect(items.map(m => m.role)).toEqual(['owner'])

  const editorId = await addMember(org, 'editor@acme.test', 'editor')
  await signInAs(page, 'editor@acme.test', settings(org.slug, 'general'))
  await page.getByRole('button', { name: en('web.settings.general.leaveAction') }).click()
  await page.locator('[data-settings-dialog="leave"]').getByRole('button', { name: en('web.settings.general.leaveAction') }).click()
  await expect(page).not.toHaveURL(new RegExp(`/o/${org.slug}/`))
  const after = await platformClient(page.request).call('orgs.list', {})
  expect(after.items.map(o => o.id)).not.toContain(org.id)
  const { request } = await signedInRequestContext('owner@acme.test')
  const members = await platformClient(request).call('orgs.members.list', { params: { orgId: org.id } })
  await request.dispose()
  expect(members.items.map(m => m.userId)).not.toContain(editorId)
})

test('Transfer ownership: the chosen member becomes an owner and the owner an admin', async ({ page, org, addMember, signInAs }) => {
  const adminId = await addMember(org, 'admin@acme.test', 'admin')
  // A transfer needs a sign-in within 5 minutes: the run's cached session may be older in a long run
  await signInAs(page, org.owner.email, settings(org.slug, 'general'), { fresh: true })
  const transfer = page.getByRole('button', { name: en('web.settings.general.transferAction') })
  await expect(transfer).toBeDisabled()
  await page.getByLabel(en('web.settings.general.transferTo')).selectOption({ label: 'Adam Admin' })
  await transfer.click()
  const dialog = page.locator('[data-settings-dialog="transfer"]')
  await expect(dialog).toContainText(en('web.settings.general.transferConfirm', { name: 'Adam Admin', org: org.name }))
  await expectNoSeriousViolations(page)
  await dialog.getByRole('button', { name: en('web.settings.general.transferAction') }).click()
  await expect(page.getByRole('status').filter({ hasText: en('web.settings.general.transferred', { name: 'Adam Admin' }) })).toBeVisible()
  await expect(page.getByRole('button', { name: `Organisation: ${org.name}, Admin` })).toBeVisible()
  await expect(page.getByRole('heading', { level: 2, name: en('web.settings.general.transferTitle') })).toHaveCount(0)
  const { items } = await platformClient(page.request).call('orgs.members.list', { params: { orgId: org.id } })
  expect(Object.fromEntries(items.map(m => [m.userId, m.role]))).toEqual({ [org.owner.userId]: 'admin', [adminId]: 'owner' })

  // Back to the fixture's owner, so its teardown can delete the organisation (a transfer needs a recent sign-in)
  const { request } = await signedInRequestContext('admin@acme.test')
  await platformClient(request).call('orgs.transfer', { params: { orgId: org.id }, body: { toUserId: org.owner.userId } })
  await request.dispose()
})

test('Delete: the button waits for the exact URL name, confirm_mismatch keeps the dialog open, then /welcome says so and the organisation is gone', async ({ page, signInAs, consoleGuard }, testInfo) => {
  consoleGuard.allow(/status of 400/)
  // Deleting needs a sign-in within 5 minutes: the run's cached session may be older in a long run
  await signInAs(page, 'owner@acme.test', '/', { fresh: true })
  const org = await ownOrg(page, testInfo)
  try {
    await page.goto(settings(org.slug, 'general'))
    await page.getByRole('button', { name: en('web.settings.general.deleteAction') }).click()
    const dialog = page.locator('[data-settings-dialog="delete-org"]')
    const typed = dialog.getByRole('textbox')
    const confirm = dialog.getByRole('button', { name: en('web.settings.general.deleteAction') })
    await expect(dialog.locator('[data-confirm-expected]')).toHaveText(org.slug)
    await expect(confirm).toBeDisabled()
    for (const wrong of [org.slug.toUpperCase(), `${org.slug} `, org.slug.slice(0, -1)]) {
      await typed.fill(wrong)
      await expect(confirm).toBeDisabled()
    }
    await expectNoSeriousViolations(page)

    // A confirm_mismatch answer (forced): the dialog stays open with the typed text and the message
    let deletes = 0
    page.on('request', r => { if (r.method() === 'DELETE' && new URL(r.url()).pathname === `/api/v1/orgs/${org.id}`) deletes += 1 })
    await page.route(`**/api/v1/orgs/${org.id}`, route => (route.request().method() === 'DELETE'
      ? route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: { code: 'confirm_mismatch', message: 'mismatch', requestId: 'req_e2e_mismatch' } }) })
      : route.fallback()))
    await typed.fill(org.slug)
    await confirm.click()
    await expect(dialog.getByRole('alert')).toHaveText(en('web.settings.general.confirmMismatch'))
    await expect(typed).toHaveValue(org.slug)
    await expect(dialog).toBeVisible()
    await page.unroute(`**/api/v1/orgs/${org.id}`)

    await confirm.click()
    await expect(page).toHaveURL(`${stack.web}/welcome`)
    await expect(page.getByRole('status').filter({ hasText: en('web.settings.general.deleted', { name: org.name }) })).toBeVisible()
    expect(deletes).toBe(2)
    const gone = await page.request.get(`${stack.web}/api/v1/orgs/${org.id}`, { failOnStatusCode: false })
    expect(gone.status()).toBe(404)
    // Shown once: a reload of /welcome no longer says it
    await page.reload()
    await expect(page.getByText(en('web.settings.general.deleted', { name: org.name }))).toHaveCount(0)
  } finally {
    // Close the page first: its requests after the deletion would answer 404, and leaving it for another page would
    // cancel the code it may still be loading (Firefox reports both as errors, and consoleGuard fails the test)
    await page.close()
    await dropOrg(org)
  }
})

test('an answer that gets lost: who handed the organisation over, or deleted it, hears that it is done, not that they may not', async ({ page, addMember, signInAs, consoleGuard }, testInfo) => {
  consoleGuard.allow(/ERR_CONNECTION_RESET|status of 40[34]/)
  await signInAs(page, 'owner@acme.test', '/', { fresh: true })
  const org = await ownOrg(page, testInfo)
  try {
    await addMember(org, 'admin@acme.test', 'admin')
    /** What is sent once is done, and nobody hears so. */
    const loseOne = (method: string, path: string) => page.route(`**/api/v1/orgs/${org.id}${path}`, async (route) => {
      if (route.request().method() !== method) return route.fallback()
      await route.fetch()
      await route.abort('connectionreset')
      await page.unroute(`**/api/v1/orgs/${org.id}${path}`)
    })
    await page.goto(settings(org.slug, 'general'))
    await loseOne('POST', '/transfer')
    await page.getByLabel(en('web.settings.general.transferTo')).selectOption({ label: 'Adam Admin' })
    await page.getByRole('button', { name: en('web.settings.general.transferAction') }).click()
    await page.locator('[data-settings-dialog="transfer"]').getByRole('button', { name: en('web.settings.general.transferAction') }).click()
    await expect(page.getByRole('status').filter({ hasText: en('web.settings.general.transferred', { name: 'Adam Admin' }) })).toBeVisible()
    await expect(page.getByRole('button', { name: `Organisation: ${org.name}, Admin` })).toBeVisible()

    const { request } = await signedInRequestContext('admin@acme.test')
    await platformClient(request).call('orgs.transfer', { params: { orgId: org.id }, body: { toUserId: org.owner.userId } })
    await request.dispose()
    await page.reload()
    await loseOne('DELETE', '')
    await page.getByRole('button', { name: en('web.settings.general.deleteAction') }).click()
    const dialog = page.locator('[data-settings-dialog="delete-org"]')
    await dialog.getByRole('textbox').fill(org.slug)
    await dialog.getByRole('button', { name: en('web.settings.general.deleteAction') }).click()
    await expect(page).toHaveURL(`${stack.web}/welcome`)
    await expect(page.getByRole('status').filter({ hasText: en('web.settings.general.deleted', { name: org.name }) })).toBeVisible()
  } finally {
    await page.close()
    await dropOrg(org)
  }
})

test('/welcome after a delete answered with OPS-07\'s hardDeleteAfter says until when it can be restored, once', async ({ page, signInAs }) => {
  await signInAs(page, 'owner@acme.test', '/unsubscribe')
  // PLT-04's answer is `{ deletedAt }` (a strict schema the client checks) until OPS-07 adds `hardDeleteAfter`; the
  // page then sends the owner here with it (`deletedWelcomePath`, unit-tested), which this opens directly
  await page.goto('/welcome?orgDeleted=E2E%20Restorable&restoreUntil=2027-01-15T12%3A00%3A00.000Z')
  const shown = await page.evaluate(() => new Intl.DateTimeFormat('en', { dateStyle: 'long', timeStyle: 'short' }).format(new Date('2027-01-15T12:00:00.000Z')))
  await expect(page.getByRole('status').filter({ hasText: en('web.settings.general.deletedRestoreUntil', { name: 'E2E Restorable', date: shown }) })).toBeVisible()
  await expect(page).toHaveURL(`${stack.web}/welcome`)
  await expectNoSeriousViolations(page)
  await page.reload()
  await expect(page.getByText('E2E Restorable')).toHaveCount(0)
})

test('names in other scripts: an 80-character name with right-to-left text and emoji is saved and shown whole', async ({ page, signInAs }, testInfo) => {
  await signInAs(page, 'owner@acme.test', '/unsubscribe')
  const org = await ownOrg(page, testInfo)
  try {
    await page.goto(settings(org.slug, 'general'))
    const base = 'Équipe été 🚀 فريق العمل '
    // 80 UTF-16 units, the limit PLT-04's OrgName and the form both count
    const name = (base + 'x'.repeat(80)).slice(0, 80)
    await page.getByLabel(en('web.orgs.create.name'), { exact: true }).fill(name)
    await page.getByRole('button', { name: en('web.settings.general.save') }).click()
    await expect(page.getByRole('status').filter({ hasText: en('web.settings.general.saved') })).toBeVisible()
    const saved = (await platformClient(page.request).call('orgs.get', { params: { orgId: org.id } })).org.name
    expect(saved).toBe(name)
    expect(name).toHaveLength(80)
    await expect(page.getByLabel(en('web.orgs.create.name'), { exact: true })).toHaveValue(name)
    // The navigation's first line and the switcher show it (shortened with its full text in the title)
    await expect(page.getByRole('navigation', { name: en('web.settings.navLabel') }).locator('p').first()).toHaveAttribute('title', name)
    await expectNoSeriousViolations(page)
  } finally {
    // Close the page first: its requests after the deletion would answer 404, and leaving it for another page would
    // cancel the code it may still be loading (Firefox reports both as errors, and consoleGuard fails the test)
    await page.close()
    await dropOrg(org)
  }
})

test('one person, two organisations: each settings page follows that organisation\'s role', async ({ page, org, addMember, signInAs }) => {
  await addMember(org, 'editor@acme.test', 'admin')
  await signInAs(page, 'editor@acme.test', settings(org.slug, 'general'))
  await expect(page.getByLabel(en('web.orgs.create.name'), { exact: true })).toBeEditable()
  await expect(page.getByRole('button', { name: `Organisation: ${org.name}, Admin` })).toBeVisible()
  // In the seeded Acme Dev the same person is an editor: read only there
  await page.goto(settings('acme-dev', 'general'))
  await expect(page.getByRole('button', { name: 'Organisation: Acme Dev, Editor' })).toBeVisible()
  await expect(page.getByText(en('web.settings.general.readOnly'))).toBeVisible()
  await expect(page.locator('[data-org-slug]')).toHaveText('acme-dev')
  await page.goto(settings('acme-dev', 'members'))
  await expect(page.getByRole('button', { name: en('web.settings.members.invite'), exact: true })).toHaveCount(0)
})

test('without a network a page that was not loaded yet says so, and Reload opens it when the network is back', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|ERR_INTERNET_DISCONNECTED|Failed to load resource|NetworkError|network connection|Could not connect/i)
  await page.goto(settings(org.slug, 'general'))
  await expect(page.getByLabel(en('web.orgs.create.name'), { exact: true })).toBeVisible()
  await page.context().setOffline(true)
  await page.getByRole('navigation', { name: en('web.settings.navLabel') }).getByRole('link', { name: t('audit') }).click()
  const heading = page.getByRole('heading', { level: 1 })
  await expect(heading).toHaveText(en('web.shell.crash.notLoadedTitle'))
  await expect(page.getByText(en('web.shell.crash.notLoaded'))).toBeVisible()
  await page.context().setOffline(false)
  await page.getByRole('button', { name: en('web.shell.crash.reload') }).click()
  await expect(heading).toHaveText(t('audit'))
})

test('Pause all automations with the keyboard alone: each step puts the focus on its next button, Escape goes back', async ({ page, org }) => {
  await page.goto(settings(org.slug, 'automations'))
  const pause = page.locator('[data-org-automations-pause]')
  await pause.focus()
  await page.keyboard.press('Enter')
  // the choice that changes nothing first
  await expect(page.getByRole('button', { name: en('common.cancel') })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(pause).toBeFocused()
  await page.keyboard.press('Enter')
  await page.keyboard.press('Shift+Tab')
  await expect(page.locator('[data-org-automations-pause-confirm]')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-org-automations="paused"]')).toBeVisible()
  await expect(page.locator('[data-org-automations-resume]')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(pause).toBeFocused()
})
