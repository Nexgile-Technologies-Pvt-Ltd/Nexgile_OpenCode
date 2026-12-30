/**
 * OPS-14 (#475) on the local stack, in Chromium, Firefox and WebKit (WEB-11):
 *
 * - The seven legal pages load without signing in: their title, the date of their version, "Available in English only"
 *   and, until counsel signs a version off, "Draft, not yet reviewed". An unknown one is the not-found page. The notices
 *   page shows LICENSE, NOTICE (with the Craft Agents attribution) and TRADEMARK, and links the third-party list.
 * - They are linked from the bottom of the sign-in and sign-up pages, and from the Help menu ("Terms and privacy", a new
 *   tab with noopener noreferrer).
 * - Someone signing in for the first time gets the acceptance screen, which works with the keyboard alone: focus on its
 *   heading, the checkbox labelled, "Accept and continue" disabled until it is checked; then the page they asked for, and
 *   the platform answers them. Signing out from the screen works without accepting.
 * - axe finds no violation at the failing impacts on the screen and on each page.
 * - A new version with `requiresReacceptance` (WEB-11 case): the screen again at the next page load, listing that
 *   document only; a version published while the screen is open (409) asks again. The platform's versions are compiled
 *   in (LEGAL_VERSIONS), so this suite cannot publish one on the running stack: it answers `GET /api/v1/me`,
 *   `legal.required` and `legal.accept` the way the platform does for such a version, which
 *   apps/platform-api/src/legal/__tests__/acceptance.integration.ts checks against the real platform ("a new version").
 * - The line about a changed document that needs no new acceptance, with its link, until it is closed.
 */
import { randomBytes } from 'node:crypto'
import type { Page, Route } from '@playwright/test'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test } from './support/fixtures.ts'
import { atProvider, pressOnProvider } from './support/people.ts'
import { en } from './support/session-checks.ts'
import { stack } from './support/stack.ts'

const newEmail = () => `ops14-${randomBytes(4).toString('hex')}@example.test`

/** Each page, its title and whether it is still a draft (apps/web/src/legal/*.md). */
const PAGES = [
  { document: 'terms', title: 'Terms of service', draft: true },
  { document: 'acceptable-use', title: 'Acceptable use policy', draft: true },
  { document: 'privacy', title: 'Privacy notice for Cloud and Specs', draft: true },
  { document: 'subprocessors', title: 'Subprocessors', draft: true },
  { document: 'cookies', title: 'Cookie notice', draft: true },
  { document: 'dpa', title: 'Data processing agreement', draft: true },
  { document: 'notices', title: 'Notices', draft: false },
] as const

const LINK_LABELS = ['terms', 'acceptableUse', 'privacy', 'subprocessors', 'cookies', 'dpa', 'notices'].map(key => en(`web.legal.links.${key}`))

/** Presses Tab until `target` has the focus: the keyboard alone. */
async function tabTo(page: Page, target: ReturnType<Page['locator']>, max = 20): Promise<void> {
  for (let i = 0; i < max && !(await target.evaluate(el => el === document.activeElement)); i++) await page.keyboard.press('Tab')
  await expect(target).toBeFocused()
}

/** Signs someone new in through the provider page, without accepting anything: the web app shows the screen. */
async function signInFirstTime(page: Page, email: string, returnTo: string): Promise<void> {
  await page.goto(`/api/v1/auth/sign-in?returnTo=${encodeURIComponent(returnTo)}`)
  await atProvider(page)
  await page.getByLabel('Someone else:').fill(email)
  await pressOnProvider(page, page.getByRole('button', { name: 'Sign in', exact: true }))
  await expect(page).toHaveURL(`${stack.web}${returnTo}`, { timeout: 15_000 })
}

const acceptScreen = (page: Page) => ({
  heading: page.getByRole('heading', { level: 1, name: en('web.legal.accept.title') }),
  checkbox: page.getByRole('checkbox', { name: en('web.legal.accept.checkbox') }),
  submit: page.getByRole('button', { name: en('web.legal.accept.submit') }),
  documents: page.locator('form ul a'),
})

/** The bar at the top is one row: the name of the product at its start, Help at its end, and nothing of them cut off. */
async function expectWholeHeader(page: Page): Promise<void> {
  const before = page.viewportSize()!
  for (const width of [320, 390, 640, before.width]) {
    await page.setViewportSize({ width, height: width < 700 ? 844 : before.height })
    const [bar, name, help] = await Promise.all(['.shell-header', '.shell-brand', '[data-help-menu]'].map(async part => (await page.locator(part).boundingBox())!))
    for (const part of [name!, help!]) {
      expect(part.y, `at ${width}`).toBeGreaterThanOrEqual(0)
      expect(part.y + part.height, `at ${width}`).toBeLessThanOrEqual(bar!.height)
    }
    expect(help!.x + help!.width, `Help at the end at ${width}`).toBeGreaterThan(width - 40)
  }
}

test.describe('the legal pages, signed out @smoke', () => {
  for (const item of PAGES) {
    test(`/legal/${item.document} loads without signing in, says its version, that it is in English only${item.draft ? ' and that it is a draft' : ''}; axe passes`, async ({ page }) => {
      const response = await page.goto(`/legal/${item.document}`)
      expect(response?.status()).toBe(200)
      const heading = page.getByRole('heading', { level: 1, name: item.title })
      await expect(heading).toBeVisible()
      await expect(heading).toBeFocused()
      const article = page.locator(`[data-legal-document="${item.document}"]`)
      await expect(article).toContainText(en('web.legal.page.englishOnly'))
      await expect(article).toContainText(/(Takes effect|Last changed) on \w+ \d{1,2}, \d{4}/)
      await expect(article.getByText(en('web.legal.page.draft'))).toHaveCount(item.draft ? 1 : 0)
      // Its own link in the row of legal links is the current page
      await expect(page.locator('footer [data-legal-links] a[aria-current="page"]')).toHaveAttribute('href', `/legal/${item.document}`)
      expect((await page.request.get(`${stack.web}/api/v1/me`, { failOnStatusCode: false })).status()).toBe(401)
      await expectNoSeriousViolations(page)
    })
  }

  test('an unknown document is the not-found page; a link to a section scrolls to it', async ({ page }) => {
    await page.goto('/legal/unknown')
    await expect(page.getByRole('heading', { level: 1, name: en('web.shell.notFound.title') })).toBeVisible()
    await page.goto('/legal/terms#liability')
    await expect(page.getByRole('heading', { level: 2, name: 'Liability' })).toBeInViewport()
    await expectWholeHeader(page)
  })

  test('the notices page shows LICENSE, NOTICE with the Craft Agents attribution and TRADEMARK, and the third-party list answers', async ({ page }) => {
    await page.goto('/legal/notices')
    const files = page.locator('[data-notice-files]')
    await expect(files.getByRole('heading', { level: 2 })).toHaveText(['LICENSE.txt', 'NOTICE.txt', 'TRADEMARK.txt', 'THIRD_PARTY_LICENSES.txt'])
    await expect(files.locator('pre').nth(0)).toContainText('Apache License')
    await expect(files.locator('pre').nth(1)).toContainText('based on Craft Agents')
    await expect(files.locator('pre').nth(2)).toContainText('Nexgile')
    const list = page.locator('[data-third-party-list]')
    await expect(list).toHaveAttribute('href', '/THIRD_PARTY_LICENSES.txt')
    for (const file of ['/LICENSE.txt', '/NOTICE.txt', '/TRADEMARK.txt', '/THIRD_PARTY_LICENSES.txt']) {
      const r = await page.request.get(`${stack.web}${file}`)
      expect({ file, status: r.status(), type: r.headers()['content-type'] }).toEqual({ file, status: 200, type: expect.stringContaining('text/plain') })
    }
    expect(await (await page.request.get(`${stack.web}/THIRD_PARTY_LICENSES.txt`)).text()).toContain('Nexgile Code: third-party software notices')
    await expectNoSeriousViolations(page)
  })

  test('the pages pass axe in the dark theme too', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' })
    for (const document of ['terms', 'privacy', 'notices']) {
      await page.goto(`/legal/${document}`)
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
      await expectNoSeriousViolations(page)
    }
  })
})

test.describe('the links to the legal pages @smoke', () => {
  for (const path of ['/sign-in', '/sign-up']) {
    test(`${path} links every legal page at its bottom`, async ({ page }) => {
      await page.goto(path)
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
      const links = page.getByRole('navigation', { name: en('web.legal.links.label') }).getByRole('link')
      await expect(links).toHaveText(LINK_LABELS)
      expect(await links.evaluateAll(all => all.map(a => a.getAttribute('href')))).toEqual(PAGES.map(item => `/legal/${item.document}`))
      await links.filter({ hasText: en('web.legal.links.privacy') }).click()
      await expect(page).toHaveURL(`${stack.web}/legal/privacy`)
      await expect(page.getByRole('heading', { level: 1, name: 'Privacy notice for Cloud and Specs' })).toBeVisible()
    })
  }

  test('the Help menu\'s "Terms and privacy" opens the terms in a new tab, with noopener noreferrer', async ({ page }) => {
    await page.goto('/sign-in')
    await page.getByRole('button', { name: en('web.help.menu') }).click()
    const item = page.getByRole('menuitem', { name: en('web.legal.links.menu') })
    await expect(item).toHaveAttribute('href', '/legal/terms')
    await expect(item).toHaveAttribute('target', '_blank')
    expect(((await item.getAttribute('rel')) ?? '').split(/\s+/).sort()).toEqual(['noopener', 'noreferrer'])
    const [tab] = await Promise.all([page.context().waitForEvent('page'), item.click()])
    await expect(tab.getByRole('heading', { level: 1, name: 'Terms of service' })).toBeVisible()
    await tab.close()
  })
})

test.describe('the acceptance screen', () => {
  test('a first sign-in: the screen, with the keyboard alone, then the page asked for; axe passes', async ({ page, consoleGuard }) => {
    // The browser reports the 403 of GET /api/v1/me before the screen shows (guards.ts allows it on every page)
    consoleGuard.allow(/status of 403/)
    await signInFirstTime(page, newEmail(), '/account')
    const screen = acceptScreen(page)
    await expect(screen.heading).toBeFocused()
    await expect(page).toHaveTitle(`${en('web.legal.accept.title')} · ${en('web.shell.productName')}`)
    await expect(screen.documents).toHaveText([en('web.legal.links.terms'), en('web.legal.links.acceptableUse'), en('web.legal.links.privacy')])
    expect(await screen.documents.evaluateAll(all => all.map(a => [a.getAttribute('href'), a.getAttribute('target')]))).toEqual([
      ['/legal/terms', '_blank'],
      ['/legal/acceptable-use', '_blank'],
      ['/legal/privacy', '_blank'],
    ])
    await expect(screen.submit).toBeDisabled()
    expect((await page.request.get(`${stack.web}/api/v1/me`, { failOnStatusCode: false })).status()).toBe(403)
    await expectNoSeriousViolations(page)
    await expectWholeHeader(page)

    await tabTo(page, screen.checkbox)
    await page.keyboard.press('Space')
    await expect(screen.checkbox).toBeChecked()
    await expect(screen.submit).toBeEnabled()
    await tabTo(page, screen.submit)
    const accepted = page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/v1/legal/accept')
    await page.keyboard.press('Enter')
    const answer = await accepted
    expect(answer.status()).toBe(200)
    expect(((await answer.json()) as { accepted: Array<{ document: string }> }).accepted.map(row => row.document)).toEqual(['terms', 'acceptable-use', 'privacy'])
    await expect(page.getByRole('heading', { level: 1, name: en('web.account.title') })).toBeVisible()
    await expect(page).toHaveURL(`${stack.web}/account`)
    expect((await page.request.get(`${stack.web}/api/v1/me`)).status()).toBe(200)
    // Accepted for good: the next load goes straight to the page
    await page.reload()
    await expect(page.getByRole('heading', { level: 1, name: en('web.account.title') })).toBeVisible()
    await expect(screen.heading).toHaveCount(0)
  })

  // its documents bring what the server wants to see before it ends a session: they may be on their way, or not have come at all
  for (const documents of ['there', 'late', 'missing'] as const) {
    test(`signing out from the screen works without accepting (the documents are ${documents})`, async ({ page, consoleGuard }) => {
      consoleGuard.allow(/status of (40[13]|500)/)
      let isPressed = false
      await page.route('**/api/v1/legal/required', async (route) => {
        if (documents === 'there' || isPressed) return route.continue()
        if (documents === 'missing') return route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'made by the test' } } })
      })
      await signInFirstTime(page, newEmail(), '/account')
      const screen = acceptScreen(page)
      await expect(screen.heading).toBeVisible()
      if (documents === 'there') await expect(screen.documents.first()).toBeVisible()
      if (documents === 'missing') await expect(page.getByText(en('web.legal.accept.loadFailed'))).toBeVisible()
      isPressed = true
      await page.getByRole('button', { name: en('web.legal.accept.signOut') }).click()
      await expect(page).toHaveURL(url => url.pathname === '/sign-in', { timeout: 15_000 })
      expect((await page.request.get(`${stack.web}/api/v1/me`, { failOnStatusCode: false })).status()).toBe(401)
      // the answer that the test holds ends with the page. `unrouteAll` in the middle of this navigation took Chrome two minutes, and Firefox said that the page is gone
      await expect(page.getByRole('heading', { level: 1, name: en('web.signIn.title') })).toBeVisible()
    })
  }

  test('a new terms version that asks for a new acceptance shows the screen again with that document; one published meanwhile asks again', async ({ page, signInNew, consoleGuard }) => {
    consoleGuard.allow(/status of 40[39]/)
    await signInNew(page, newEmail(), '/account')
    await expect(page.getByRole('heading', { level: 1, name: en('web.account.title') })).toBeVisible()

    // The platform's answers for a new terms version (see the file comment)
    const terms = (version: string) => ({ document: 'terms', version, url: '/legal/terms' })
    let required = [terms('2027-03-01')]
    const sent: unknown[] = []
    const refuseMe = (route: Route) => route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ error: { code: 'legal_not_accepted', message: 'Accept the legal documents first.', requestId: 'req_e2e_legal', details: { required } } }) })
    await page.route('**/api/v1/me', refuseMe)
    await page.route('**/api/v1/legal/required', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ required, updated: [], csrfToken: 'e2e-csrf' }) }))
    await page.route('**/api/v1/legal/accept', async route => {
      sent.push(route.request().postDataJSON())
      if (sent.length === 1) {
        // Another version was published while the screen was open
        required = [terms('2027-03-02')]
        return route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: { code: 'legal_version_outdated', message: 'outdated', requestId: 'req_e2e_legal', details: { current: required } } }) })
      }
      await page.unroute('**/api/v1/me', refuseMe)
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ accepted: [{ document: 'terms', version: '2027-03-02', acceptedAt: new Date().toISOString() }], required: [] }) })
    })

    await page.reload()
    const screen = acceptScreen(page)
    await expect(screen.heading).toBeVisible()
    await expect(screen.documents).toHaveText([en('web.legal.links.terms')])
    await expect(page.locator('form ul')).toContainText(en('web.legal.accept.version', { date: 'March 1, 2027' }))
    await screen.checkbox.check()
    await screen.submit.click()
    await expect(page.getByText(en('web.legal.accept.outdated'))).toBeVisible()
    await expect(page.locator('form ul')).toContainText(en('web.legal.accept.version', { date: 'March 2, 2027' }))
    await expect(screen.checkbox).not.toBeChecked()
    await expect(screen.submit).toBeDisabled()
    await screen.checkbox.check()
    await screen.submit.click()
    await expect(page.getByRole('heading', { level: 1, name: en('web.account.title') })).toBeVisible()
    expect(sent).toEqual([[{ document: 'terms', version: '2027-03-01' }], [{ document: 'terms', version: '2027-03-02' }]])
  })
})

test('a changed document that needs no new acceptance: the line with its link for a signed-in person, until it is closed', async ({ page, signInNew }) => {
  await page.route('**/api/v1/legal/required', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ required: [], updated: [{ document: 'privacy', version: '2027-02-01', url: '/legal/privacy' }], csrfToken: 'e2e-csrf' }) }))
  await signInNew(page, newEmail(), '/account')
  const line = page.locator('[data-legal-updated]')
  await expect(line).toContainText(en('web.legal.updated'))
  await expect(line.getByRole('link', { name: en('web.legal.links.privacy') })).toHaveAttribute('href', '/legal/privacy')
  await expectNoSeriousViolations(page)
  await line.getByRole('button', { name: en('web.legal.updatedDismiss') }).click()
  await expect(line).toHaveCount(0)
  await page.reload()
  await expect(page.getByRole('heading', { level: 1, name: en('web.account.title') })).toBeVisible()
  await expect(line).toHaveCount(0)
})
