/**
 * The first page of somebody who has just signed in for the first time, in Chromium, Firefox and WebKit: one form with
 * their name, their area and the terms, and one button.
 *
 * - The first of a company sets it up there (a double click sends one request), and is its owner.
 * - A colleague with an address at the company's verified domain joins it with one press, once an owner lets them. Until
 *   then the page says that the company is here and whom to ask, and "Look again" finds an invitation that came meanwhile.
 * - Somebody who wants to work alone gets a space of their own, on a phone too.
 *
 * Nobody is put in a space of their own without asking for it, and nobody is asked for a workspace.
 */
import { randomBytes } from 'node:crypto'
import type { Page } from '@playwright/test'
import { platformScript } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test } from './support/fixtures.ts'
import { atProvider, pressOnProvider, recordOrg, STAGING_DIR } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { en } from './support/session-checks.ts'
import { stack } from './support/stack.ts'

const hex = () => randomBytes(4).toString('hex')

/** Signs somebody new in without accepting the terms for them: the page asks for that. */
async function arrive(page: Page, email: string): Promise<void> {
  await page.context().clearCookies()
  await page.goto('/api/v1/auth/sign-in?returnTo=%2F')
  await atProvider(page)
  await page.getByLabel('Someone else:').fill(email)
  await pressOnProvider(page, page.getByRole('button', { name: 'Sign in', exact: true }))
  await expect(page.locator('[data-first-run]')).toBeVisible({ timeout: 20_000 })
  await expect(page.getByText(email, { exact: true }).first()).toBeVisible()
}

const nameField = (page: Page) => page.getByLabel(en('web.firstRun.name'), { exact: true })
const terms = (page: Page) => page.getByRole('checkbox')
const press = (page: Page) => page.locator('[data-first-run] button[type="submit"]')

interface Me {
  user: { displayName: string | null; workArea: string | null }
  currentOrgId: string | null
  memberships: Array<{ orgId: string; slug: string; role: string }>
}
const me = async (page: Page) => (await (await page.request.get('/api/v1/me')).json()) as Me

test.describe('the first page after a first sign-in', () => {
  test.beforeEach(({ consoleGuard }) => {
    test.skip(!!STAGING_DIR(), "people of their own come in through the local stack's development sign-in")
    // The session's first look at the person, before the terms are accepted
    consoleGuard.allow(/status of 403/)
  })

  test('the first of a company sets it up on one page and is its owner @smoke', async ({ page }) => {
    const tag = hex()
    const email = `marco@northwind-${tag}.test`
    let creates = 0
    page.on('request', request => {
      if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/v1/orgs') creates += 1
    })
    await arrive(page, email)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(en('web.firstRun.create.heading'))
    // The name comes from the address, and the address of the organisation from the name
    const company = page.getByLabel(en('web.firstRun.create.name'), { exact: true })
    await expect(company).toHaveValue(new RegExp(`northwind.${tag}`, 'i'))
    await expectNoSeriousViolations(page)

    // Nothing is sent while something is missing; the page says what
    await nameField(page).fill('')
    await press(page).click()
    await expect(nameField(page)).toHaveAttribute('aria-invalid', 'true')
    await expect(nameField(page)).toBeFocused()
    await expect(page.getByText(en('web.firstRun.terms.needed'))).toBeVisible()
    expect(creates).toBe(0)

    await company.fill(`Northwind ${tag}`)
    await expect(page.getByText(en('web.firstRun.create.address', { address: `/o/northwind-${tag}` }))).toBeVisible()
    await nameField(page).fill('Marco Ruiz')
    await page.getByRole('radio', { name: new RegExp(en('web.workArea.it.name')) }).check()
    await terms(page).check()
    await press(page).dblclick()
    await expect(page).toHaveURL(url => url.pathname.startsWith(`/o/northwind-${tag}/`), { timeout: 30_000 })
    expect(creates, 'a double click sends one POST /api/v1/orgs').toBe(1)

    const now = await me(page)
    expect(now.user).toMatchObject({ displayName: 'Marco Ruiz', workArea: 'it' })
    // The company alone: no space of their own beside it
    expect(now.memberships).toEqual([expect.objectContaining({ slug: `northwind-${tag}`, role: 'owner' })])
    recordOrg({ id: now.memberships[0]!.orgId, slug: `northwind-${tag}`, owner: { email } })
    await platformClient(page.request).call('orgs.delete', { params: { orgId: now.memberships[0]!.orgId }, body: { confirmSlug: `northwind-${tag}` } })
  })

  test('an address of the organisation that is taken shows its field with the reason, and another one goes through', async ({ page, org, consoleGuard }) => {
    const tag = hex()
    const email = `ada@taken-${tag}.test`
    await arrive(page, email)
    await nameField(page).fill('Ada')
    await terms(page).check()
    await page.getByRole('button', { name: en('web.firstRun.create.changeAddress') }).click()
    const address = page.getByLabel(en('web.orgs.create.slug'), { exact: true })
    await expect(address).toBeFocused()
    await address.fill(org.slug)
    consoleGuard.allow(/status of 409/)
    await press(page).click()
    await expect(address).toHaveAttribute('aria-invalid', 'true')
    await expect(address).toBeFocused()
    await expect(page.getByText(en('web.orgs.create.slugTaken'))).toBeVisible()
    await address.fill(`ada-${tag}`)
    await press(page).click()
    await expect(page).toHaveURL(url => url.pathname.startsWith(`/o/ada-${tag}/`), { timeout: 30_000 })
    const [own] = (await me(page)).memberships
    recordOrg({ id: own!.orgId, slug: own!.slug, owner: { email } })
    await platformClient(page.request).call('orgs.delete', { params: { orgId: own!.orgId }, body: { confirmSlug: own!.slug } })
  })

  test('a colleague finds the company, is invited, and joins with one press once an owner lets them', async ({ page, browser, org, signInAs }) => {
    const domain = `join-${hex()}.test`
    await platformScript(['scripts/plans.ts', 'upsert', '--file', 'test/fixtures/plans/dev-plans.json'])
    await platformScript(['scripts/plans.ts', 'assign', '--org', org.id, '--plan', 'sso-test', '--operator', 'e2e'])
    await signInAs(page, org.owner.email, `/o/${org.slug}/settings/sso`, { fresh: true })
    await expect(page.locator('[data-domain-join]')).toHaveCount(0)
    await page.getByLabel(en('web.sso.domains.addLabel'), { exact: true }).fill(domain)
    await page.locator('[data-sso-domain-add]').click()
    await page.locator(`[data-sso-domain="${domain}"]`).getByRole('button', { name: en('web.sso.domains.verify') }).click()
    // Nobody joins by themselves until an owner says so
    await expect(page.locator('[data-domain-join]')).toHaveAttribute('data-domain-join', 'invitation')

    const context = await browser.newContext()
    try {
      const colleague = await context.newPage()
      await arrive(colleague, `priya@${domain}`)
      await expect(colleague.getByText(en('web.firstRun.closed.title'))).toBeVisible()
      // The company invites its people: its name is not told, and a second one of the same domain is not offered
      await expect(colleague.getByText(org.name)).toHaveCount(0)
      await expect(colleague.locator('[data-first-run-other="create"]')).toHaveCount(0)
      await expectNoSeriousViolations(colleague)

      await page.getByLabel(en('web.sso.domains.join.label')).selectOption('editor')
      await page.locator('[data-domain-join-save]').click()
      await expect(page.locator('[data-domain-join]')).toHaveAttribute('data-domain-join', 'editor')
      await expect(page.locator('[data-domain-join] [role="status"]')).toHaveText(en('web.sso.domains.join.saved'))
      await expectNoSeriousViolations(page)

      await colleague.getByRole('button', { name: en('web.firstRun.closed.look') }).click()
      await expect(colleague.getByRole('heading', { level: 1 })).toHaveText(en('web.firstRun.join.heading', { name: org.name }))
      await expectNoSeriousViolations(colleague)
      await nameField(colleague).fill('Priya Shah')
      await colleague.getByRole('radio', { name: new RegExp(en('web.workArea.product.name')) }).check()
      await terms(colleague).check()
      await press(colleague).click()
      await expect(colleague).toHaveURL(url => url.pathname.startsWith(`/o/${org.slug}/`), { timeout: 30_000 })
      const joined = await me(colleague)
      expect(joined.memberships).toEqual([expect.objectContaining({ slug: org.slug, role: 'editor' })])
      expect(joined.user).toMatchObject({ displayName: 'Priya Shah', workArea: 'product' })
    } finally {
      await context.close()
    }
  })

  test('on a phone: a space of one\'s own, nothing wider than the screen, and the area changes later on the account page', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await arrive(page, `sam@alone-${hex()}.test`)
    await page.locator('[data-first-run-other="personal"]').click()
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(en('web.firstRun.personal.heading'))
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
    await expectNoSeriousViolations(page)
    await nameField(page).fill('Sam')
    await terms(page).check()
    await press(page).click()
    await expect(page).toHaveURL(url => url.pathname.startsWith('/o/personal-'), { timeout: 30_000 })
    expect((await me(page)).user).toMatchObject({ displayName: 'Sam', workArea: null })

    await page.goto('/account')
    const area = page.locator('[data-work-area-form]')
    await area.getByRole('radio', { name: new RegExp(en('web.workArea.engineering.name')) }).check()
    await expect(area.getByRole('status')).toHaveText(en('web.workArea.saved'))
    expect((await me(page)).user.workArea).toBe('engineering')
    await area.getByRole('button', { name: en('web.workArea.none') }).click()
    await expect(area.getByRole('radio', { checked: true })).toHaveCount(0)
    expect((await me(page)).user.workArea).toBeNull()
    expect(stack.web).toBe(new URL(page.url()).origin)
  })
})
