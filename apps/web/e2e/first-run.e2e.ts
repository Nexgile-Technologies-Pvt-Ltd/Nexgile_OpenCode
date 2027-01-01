/**
 * The first page of somebody who has just signed in for the first time, in Chromium, Firefox and WebKit: one form with
 * their name, their area and the terms, and one button.
 *
 * - The first of a company sets it up there (a double click sends one request), and is its owner.
 * - A colleague with an address at the company's verified domain asks its administrators to let them in, and the page goes in
 *   by itself once one did; where an owner lets the whole domain in, one press joins.
 * - Somebody who works in a personal space sees there that their company is here, and asks or joins from it.
 * - A company may keep its people in its organisation: then nobody of its domain starts alone, and its owner sees who does already.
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

/** Takes the organisation away again. The page goes first: what it still reads of the organisation would be not found. */
async function gone(page: Page, which: { params: { orgId: string }; body: { confirmSlug: string } }): Promise<void> {
  await page.goto('about:blank')
  await platformClient(page.request).call('orgs.delete', which)
}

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
    // The tab said "Loading" for as long as somebody filled in the form
    await expect(page).toHaveTitle(`${en('web.titles.welcome')} · ${en('web.shell.productName')}`)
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
    await gone(page, { params: { orgId: now.memberships[0]!.orgId }, body: { confirmSlug: `northwind-${tag}` } })
  })

  test('the server could not say whether the company is here: the page asks again by itself, and leaves what somebody has begun', async ({ page, browser, consoleGuard }) => {
    consoleGuard.allow(/ERR_FAILED/)
    const isCompany = '**/api/v1/me/company'
    const [early, late] = [hex(), hex()]
    await page.route(isCompany, route => route.abort())
    await arrive(page, `marco@northwind-${early}.test`)
    const notice = (of: Page) => of.getByText(en('web.firstRun.lookFailed'))
    await expect(notice(page)).toBeVisible()
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(en('web.firstRun.personal.heading'))
    await page.unroute(isCompany)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(en('web.firstRun.create.heading'), { timeout: 30_000 })
    await expect(notice(page)).toHaveCount(0)
    await expect(page.getByLabel(en('web.firstRun.create.name'), { exact: true })).toHaveValue(new RegExp(`northwind.${early}`, 'i'))

    const context = await browser.newContext()
    try {
      const other = await context.newPage()
      await other.route(isCompany, route => route.abort())
      await arrive(other, `mia@northwind-${late}.test`)
      await nameField(other).fill('Mia')
      await other.unroute(isCompany)
      await expect(notice(other)).toHaveCount(0, { timeout: 30_000 })
      await expect(other.getByRole('heading', { level: 1 })).toHaveText(en('web.firstRun.personal.heading'))
      await expect(nameField(other)).toHaveValue('Mia')
      await expect(nameField(other)).toBeFocused()
      await other.locator('[data-first-run-other="create"]').click()
      await expect(other.getByLabel(en('web.firstRun.create.name'), { exact: true })).toHaveValue(new RegExp(`northwind.${late}`, 'i'))
    } finally {
      await context.close()
    }
  })

  test('an address that the page made up from the name and somebody has already gives way to the next free one', async ({ page, org, consoleGuard }) => {
    const email = `mia@same-${hex()}.test`
    await arrive(page, email)
    await page.getByLabel(en('web.firstRun.create.name'), { exact: true }).fill(org.slug)
    await expect(page.getByText(en('web.firstRun.create.address', { address: `/o/${org.slug}` }))).toBeVisible()
    await nameField(page).fill('Mia')
    await terms(page).check()
    consoleGuard.allow(/status of 409/)
    await press(page).click()
    await expect(page).toHaveURL(url => url.pathname.startsWith(`/o/${org.slug}-2/`), { timeout: 30_000 })
    const [own] = (await me(page)).memberships
    recordOrg({ id: own!.orgId, slug: own!.slug, owner: { email } })
    await gone(page, { params: { orgId: own!.orgId }, body: { confirmSlug: own!.slug } })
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
    await expect(page.getByText(en('web.orgs.create.slugTakenFree', { slug: `${org.slug}-2` }))).toBeVisible()
    await page.locator('[data-take-free-slug]').click()
    await expect(address).toHaveValue(`${org.slug}-2`)
    await expect(address).toBeFocused()
    await address.fill(`ada-${tag}`)
    await press(page).click()
    await expect(page).toHaveURL(url => url.pathname.startsWith(`/o/ada-${tag}/`), { timeout: 30_000 })
    const [own] = (await me(page)).memberships
    recordOrg({ id: own!.orgId, slug: own!.slug, owner: { email } })
    await gone(page, { params: { orgId: own!.orgId }, body: { confirmSlug: own!.slug } })
  })

  test('a colleague finds the company, asks an owner, and goes in once they are let in; the next ones join with one press', async ({ page, browser, org, signInAs }) => {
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
      await expect(colleague.getByRole('heading', { level: 1 })).toHaveText(en('web.firstRun.ask.heading'))
      // The company invites its people: its name is not told, and a second one of the same domain is not offered
      await expect(colleague.getByText(org.name)).toHaveCount(0)
      await expect(colleague.locator('[data-first-run-other="create"]')).toHaveCount(0)
      await expectNoSeriousViolations(colleague)
      await nameField(colleague).fill('Priya Shah')
      await colleague.getByLabel(en('web.firstRun.ask.note')).fill('I work in the billing team')
      await terms(colleague).check()
      await press(colleague).click()
      await expect(colleague.getByText(en('web.firstRun.ask.waitingTitle'))).toBeVisible({ timeout: 20_000 })
      await expect(colleague.getByRole('heading', { level: 1 })).toHaveText(en('web.firstRun.personal.heading'))
      await expectNoSeriousViolations(colleague)

      // The owner reads it on their Home, and decides on the Members page
      await page.goto(`/o/${org.slug}/home`)
      const waits = page.locator('[data-home-wait="join_requests"]')
      await expect(waits).toContainText(en('web.home.waiting.join.one', { name: 'Priya Shah' }))
      await waits.locator('[data-home-act]').click()
      const request = page.locator(`[data-request="priya@${domain}"]`)
      await expect(request.locator('[data-request-note]')).toHaveText('I work in the billing team')
      await expectNoSeriousViolations(page)
      await request.getByLabel(en('web.settings.members.roleOf', { name: 'Priya Shah' })).selectOption('viewer')
      await request.getByRole('button', { name: en('web.settings.joinRequests.letInOf', { name: 'Priya Shah' }) }).click()
      await expect(page.getByText(en('web.settings.joinRequests.letIn', { name: 'Priya Shah', role: en('web.orgs.role.viewer') }))).toBeVisible()
      await expect(page.locator('[data-requests="join-requests"]')).toHaveCount(0)
      await expect(page.locator('[data-member-name]', { hasText: 'Priya Shah' })).toBeVisible()
      // Her page goes in by itself: it hears of it at once, and nobody has to come back to it or press anything
      await expect(colleague).toHaveURL(url => url.pathname.startsWith(`/o/${org.slug}/`), { timeout: 30_000 })
      expect((await me(colleague)).memberships).toEqual([expect.objectContaining({ slug: org.slug, role: 'viewer' })])
    } finally {
      await context.close()
    }

    // Without the bell the page looks by itself when they come back to it, and they are let in while it does
    const unbelled = await browser.newContext()
    try {
      const colleague = await unbelled.newPage()
      await colleague.route('**/api/v1/me/notifications/stream**', route => route.abort())
      await arrive(colleague, `noor@${domain}`)
      await nameField(colleague).fill('Noor Aziz')
      await terms(colleague).check()
      await press(colleague).click()
      await expect(colleague.getByText(en('web.firstRun.ask.waitingTitle'))).toBeVisible({ timeout: 20_000 })
      await page.reload()
      const letIn = page.getByRole('button', { name: en('web.settings.joinRequests.letInOf', { name: 'Noor Aziz' }) })
      await expect(letIn).toBeVisible()
      await colleague.route('**/api/v1/me/company', async (route) => {
        if (await letIn.isVisible()) {
          await letIn.click()
          await expect(letIn).toHaveCount(0)
        }
        await route.continue()
      })
      await colleague.evaluate(() => window.dispatchEvent(new Event('focus')))
      await expect(colleague).toHaveURL(url => url.pathname.startsWith(`/o/${org.slug}/`), { timeout: 20_000 })
    } finally {
      await unbelled.close()
    }

    await page.goto(`/o/${org.slug}/settings/sso`)
    const second = await browser.newContext()
    try {
      const colleague = await second.newPage()
      await arrive(colleague, `arun@${domain}`)
      await expect(colleague.getByRole('heading', { level: 1 })).toHaveText(en('web.firstRun.ask.heading'))
      await page.getByLabel(en('web.sso.domains.join.label')).selectOption('editor')
      await page.locator('[data-domain-join-save]').click()
      await expect(page.locator('[data-domain-join]')).toHaveAttribute('data-domain-join', 'editor')
      await expect(page.locator('[data-domain-join] [role="status"]')).toHaveText(en('web.sso.domains.join.saved'))
      await expectNoSeriousViolations(page)

      await colleague.reload()
      await expect(colleague.getByRole('heading', { level: 1 })).toHaveText(en('web.firstRun.join.heading', { name: org.name }))
      await expectNoSeriousViolations(colleague)
      await nameField(colleague).fill('Arun Mehta')
      await colleague.getByRole('radio', { name: new RegExp(en('web.workArea.product.name')) }).check()
      await terms(colleague).check()
      await press(colleague).click()
      await expect(colleague).toHaveURL(url => url.pathname.startsWith(`/o/${org.slug}/`), { timeout: 30_000 })
      const joined = await me(colleague)
      expect(joined.memberships).toEqual([expect.objectContaining({ slug: org.slug, role: 'editor' })])
      expect(joined.user).toMatchObject({ displayName: 'Arun Mehta', workArea: 'product' })
    } finally {
      await second.close()
    }
  })

  test('a company that keeps its people in its organisation: nobody of its domain starts alone, and the owner invites who works elsewhere', async ({ page, browser, org, signInAs }) => {
    const domain = `keep-${hex()}.test`
    await platformScript(['scripts/plans.ts', 'upsert', '--file', 'test/fixtures/plans/dev-plans.json'])
    await platformScript(['scripts/plans.ts', 'assign', '--org', org.id, '--plan', 'sso-test', '--operator', 'e2e'])

    // Two who were here before their company: one works in a personal space
    const [alone, newcomer] = [await browser.newContext(), await browser.newContext()]
    try {
      const priya = await alone.newPage()
      await arrive(priya, `priya@${domain}`)
      await priya.locator('[data-first-run-other="personal"]').click()
      await nameField(priya).fill('Priya Shah')
      await terms(priya).check()
      await press(priya).click()
      await expect(priya).toHaveURL(/\/home$/, { timeout: 20_000 })

      await signInAs(page, org.owner.email, `/o/${org.slug}/settings/sso`, { fresh: true })
      await page.getByLabel(en('web.sso.domains.addLabel'), { exact: true }).fill(domain)
      await page.locator('[data-sso-domain-add]').click()
      await expect(page.locator('#settings-domain-people')).toHaveCount(0)
      await page.locator(`[data-sso-domain="${domain}"]`).getByRole('button', { name: en('web.sso.domains.verify') }).click()

      // The owner sees her, and keeps everybody here from now on
      const her = page.locator(`[data-domain-person="priya@${domain}"]`)
      await expect(her).toContainText('Priya Shah')
      await expect(her).toContainText(en('web.sso.domainPeople.personalSpace'))
      const keep = page.getByRole('switch', { name: en('web.sso.domains.onlyHere.label') })
      await expect(keep).not.toBeChecked()
      await keep.check()
      await page.locator('[data-domain-join-save]').click()
      await expect(page.getByText(en('web.sso.domains.join.saved'), { exact: true })).toBeVisible()
      await expect(page.locator('[data-domain-only-here]')).toHaveAttribute('data-domain-only-here', 'true')
      for (const width of [1280, 390, 320]) {
        await page.setViewportSize({ width, height: 900 })
        await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
        await expectNoSeriousViolations(page)
        await page.screenshot({ path: test.info().outputPath(`keep-sso-${width}.png`), fullPage: true })
      }
      await page.setViewportSize({ width: 1280, height: 900 })

      // Somebody new can ask, and nothing else; then the page waits with them
      const noah = await newcomer.newPage()
      await arrive(noah, `noah@${domain}`)
      await expect(noah.getByRole('heading', { level: 1 })).toHaveText(en('web.firstRun.ask.heading'))
      await expect(noah.locator('[data-first-run-other]')).toHaveCount(0)
      await noah.screenshot({ path: test.info().outputPath('keep-ask.png'), fullPage: true })
      await nameField(noah).fill('Noah Kim')
      await terms(noah).check()
      await press(noah).click()
      await expect(noah.locator('[data-first-run="wait"]')).toBeVisible({ timeout: 20_000 })
      await expect(noah.getByRole('heading', { level: 1 })).toHaveText(en('web.firstRun.ask.waitingTitle'))
      await expect(noah.locator('[data-first-run-other]')).toHaveCount(0)
      await expect(noah.locator('[data-first-run="wait"]')).toContainText(en('web.company.only.line'))
      await expect(noah.getByText(en('web.firstRun.ask.untilHint'))).toHaveCount(0)
      for (const width of [1280, 390]) {
        await noah.setViewportSize({ width, height: 844 })
        await expect.poll(() => noah.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
        await expectNoSeriousViolations(noah)
        await noah.screenshot({ path: test.info().outputPath(`keep-wait-${width}.png`), fullPage: true })
      }
      // Not by its address either, and the service says the same to whoever asks it
      await noah.goto('/orgs/new')
      await expect(noah.locator('[data-create-org="company-only"]')).toContainText(en('web.company.only.line'))
      await expectNoSeriousViolations(noah)

      // Her own space stays; another organisation she cannot make. She is invited from the list, and joins from her Home
      await priya.goto('/orgs/new')
      await expect(priya.locator('[data-create-org="company-only"]')).toBeVisible()
      await expect(page.locator(`[data-domain-person="noah@${domain}"]`)).toHaveCount(0)
      await page.reload()
      const his = page.locator(`[data-domain-person="noah@${domain}"]`)
      await expect(his).toHaveAttribute('data-open', 'asks')
      await expect(his.getByRole('link', { name: en('web.sso.domainPeople.asks') })).toHaveAttribute('href', `/o/${org.slug}/settings/members`)
      await her.locator('[data-domain-person-invite]').click()
      await expect(her).toHaveAttribute('data-open', 'invited')
      await expect(page.getByText(en('web.sso.domainPeople.sent_one', { count: 1 }))).toBeVisible()
      await page.screenshot({ path: test.info().outputPath('keep-invited.png'), fullPage: true })
      await priya.goto('/')
      await priya.locator('[data-company-press]').click()
      await expect(priya).toHaveURL(new RegExp(`/o/${org.slug}/home$`), { timeout: 20_000 })
      await page.reload()
      await expect(page.locator(`[data-domain-person="noah@${domain}"]`)).toBeVisible()
      await expect(her).toHaveCount(0)
    } finally {
      await Promise.all([alone.close(), newcomer.close()])
    }
  })

  test('several who ask at once are let in with one role; somebody declined learns it in their personal space and may join later', async ({ page, browser, org, signInAs }) => {
    const domain = `many-${hex()}.test`
    await platformScript(['scripts/plans.ts', 'upsert', '--file', 'test/fixtures/plans/dev-plans.json'])
    await platformScript(['scripts/plans.ts', 'assign', '--org', org.id, '--plan', 'sso-test', '--operator', 'e2e'])
    // Dana began alone, before her company was here
    const context = await browser.newContext()
    try {
      const dana = await context.newPage()
      await arrive(dana, `dana@${domain}`)
      await dana.locator('[data-first-run-other="personal"]').click()
      await nameField(dana).fill('Dana Diaz')
      await terms(dana).check()
      await press(dana).click()
      await expect(dana).toHaveURL(url => url.pathname.startsWith('/o/personal-'), { timeout: 30_000 })
      await expect(dana.locator('[data-company-card]')).toHaveCount(0)

      await signInAs(page, org.owner.email, `/o/${org.slug}/settings/sso`, { fresh: true })
      await page.getByLabel(en('web.sso.domains.addLabel'), { exact: true }).fill(domain)
      await page.locator('[data-sso-domain-add]').click()
      await page.locator(`[data-sso-domain="${domain}"]`).getByRole('button', { name: en('web.sso.domains.verify') }).click()
      await expect(page.locator('[data-domain-join]')).toBeVisible()

      const card = dana.locator('[data-company-card]')
      const home = dana.url().replace(/(\/o\/[^/]+)\/.*/, '$1/home')
      await dana.goto(home)
      await expect(card).toHaveAttribute('data-company-card', 'open')
      await expect(card.getByText(org.name)).toHaveCount(0)
      await card.locator('[data-company-press]').click()
      await expectNoSeriousViolations(dana)
      await card.getByRole('button', { name: en('web.company.ask.send') }).click()
      await expect(card).toHaveAttribute('data-company-card', 'waiting')

      await page.goto(`/o/${org.slug}/settings/members`)
      await page.getByRole('button', { name: en('web.settings.joinRequests.declineOf', { name: 'Dana Diaz' }) }).click()
      await expect(page.getByText(en('web.settings.joinRequests.declined', { name: 'Dana Diaz' }))).toBeVisible()
      await dana.reload()
      await expect(card).toHaveAttribute('data-company-card', 'declined')
      // Put away, it stays away until something changes
      await card.locator('[data-company-hide]').click()
      await expect(card).toHaveCount(0)
      await dana.reload()
      await expect(dana.locator('[data-home]')).toBeVisible()
      await expect(card).toHaveCount(0)

      for (const name of ['one', 'two', 'three']) {
        const other = await browser.newContext()
        const colleague = await other.newPage()
        await arrive(colleague, `${name}@${domain}`)
        await nameField(colleague).fill(`Colleague ${name}`)
        await terms(colleague).check()
        await press(colleague).click()
        await expect(colleague.getByText(en('web.firstRun.ask.waitingTitle'))).toBeVisible({ timeout: 20_000 })
        await other.close()
      }
      await page.reload()
      await expect(page.locator('[data-request]')).toHaveCount(3)
      await page.getByLabel(en('web.settings.joinRequests.roleForAll')).selectOption('viewer')
      await page.locator('[data-request-all]').click()
      await expect(page.getByText(en('web.settings.joinRequests.letInMany_other', { count: 3, role: en('web.orgs.role.viewer') }))).toBeVisible()
      await expect(page.locator('[data-request]')).toHaveCount(0)

      // An owner lets the domain in: Dana's card is back with the way in
      await page.goto(`/o/${org.slug}/settings/sso`)
      await page.getByLabel(en('web.sso.domains.join.label')).selectOption('editor')
      await page.locator('[data-domain-join-save]').click()
      await expect(page.locator('[data-domain-join]')).toHaveAttribute('data-domain-join', 'editor')
      await dana.reload()
      await expect(card).toHaveAttribute('data-company-card', 'join')
      await card.locator('[data-company-press]').click()
      await expect(dana).toHaveURL(url => url.pathname.startsWith(`/o/${org.slug}/`), { timeout: 30_000 })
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
    // the radio is empty at the press, the answer of the server comes after it
    await expect.poll(async () => (await me(page)).user.workArea).toBeNull()
    expect(stack.web).toBe(new URL(page.url()).origin)
  })
})
