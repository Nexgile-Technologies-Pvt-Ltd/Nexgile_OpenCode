/**
 * OPS-16 (#494) acceptance criterion 13, the WEB-11 cases of the beta waitlist form, in Chromium, Firefox and WebKit.
 *
 * The form is on `/sign-in?error=not_in_beta`, where the platform sends the first sign-in of someone who is not on the
 * beta allow-list. This suite opens that address directly: turning `cloud.beta_allowlist` on in the shared stack would
 * refuse every other test's new people (the sign-in redirect itself is checked in apps/platform-api's
 * flags.integration.ts).
 *
 * Checked: every field has its label; with the keyboard alone, a bad address sent from the next field is refused before
 * any request, the form's problem is announced (`role="alert"`), the field is marked invalid, takes the focus back and
 * names its problem through `aria-describedby`; a good address sends one real `POST /api/v1/waitlist`, and the thanks
 * is announced (`role="status"`); axe finds no violation at the failing impacts on the form, with its error and with its
 * thanks.
 *
 * The route allows 5 requests an hour per address (one IP for the whole local stack), and each browser sends one. A
 * stack reused within the hour may answer 429: the form then announces the wait instead of the thanks, which this
 * case accepts and notes.
 */
import { randomBytes } from 'node:crypto'
import type { Locator, Page } from '@playwright/test'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test } from './support/fixtures.ts'
import { en } from './support/session-checks.ts'

/** Presses Tab until `target` has the focus: the keyboard alone. */
async function tabTo(page: Page, target: Locator, max = 30): Promise<void> {
  for (let i = 0; i < max && !(await target.evaluate(el => el === document.activeElement)); i++) await page.keyboard.press('Tab')
  await expect(target).toBeFocused()
}

test.describe('the beta waitlist form @smoke', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/sign-in?error=not_in_beta')
    await expect(page.getByText(en('web.beta.notInBeta'))).toBeVisible()
    await expect(page.getByRole('heading', { name: en('web.waitlist.title') })).toBeVisible()
  })

  test('every field has a label; with the keyboard alone a bad address is named and announced, a good one thanked; axe', async ({ page, consoleGuard }) => {
    // The section the form is in (named by its heading); the page has a "Work email" field of its own (SSO)
    const waitlist = page.getByRole('region', { name: en('web.waitlist.title') })
    const email = waitlist.getByLabel(en('web.waitlist.email'), { exact: true })
    for (const key of ['web.waitlist.name', 'web.waitlist.company', 'web.waitlist.useCase']) await expect(waitlist.getByLabel(en(key), { exact: true })).toBeVisible()
    await expect(email).toHaveAttribute('aria-required', 'true')
    await expectNoSeriousViolations(page)

    // A bad address: the client refuses it before sending (the route's schema), so no request is made
    const posts: string[] = []
    page.on('request', r => {
      if (r.method() === 'POST' && new URL(r.url()).pathname === '/api/v1/waitlist') posts.push(r.url())
    })
    await tabTo(page, email)
    await page.keyboard.type('not-an-address')
    // Sent from the next field, so the focus has to come back to the field that is wrong
    await page.keyboard.press('Tab')
    await expect(waitlist.getByLabel(en('web.waitlist.name'), { exact: true })).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(waitlist.getByRole('alert').filter({ hasText: en('web.waitlist.error.fields') })).toBeVisible()
    await expect(email).toHaveAttribute('aria-invalid', 'true')
    await expect(email).toBeFocused()
    const described = (await email.getAttribute('aria-describedby')) ?? ''
    expect(described).not.toBe('')
    const descriptions = await Promise.all(described.split(/\s+/).map(id => page.locator(`[id="${id}"]`).textContent()))
    expect(descriptions.join(' ')).toContain(en('web.waitlist.error.email'))
    expect(posts).toEqual([])
    await expectNoSeriousViolations(page)

    // A good address: one real request; the thanks is announced (or, on a stack reused within the hour, the wait)
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.type(`waitlist-${randomBytes(4).toString('hex')}@example.test`)
    const answer = page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/v1/waitlist')
    await page.keyboard.press('Enter')
    const status = (await answer).status()
    expect([202, 429]).toContain(status)
    expect(posts).toHaveLength(1)
    if (status === 202) {
      await expect(waitlist.getByRole('status').filter({ hasText: en('web.waitlist.thanks') })).toBeVisible()
      await expect(email).toHaveCount(0)
    } else {
      consoleGuard.allow(/status of 429/)
      test.info().annotations.push({ type: 'note', description: 'POST /api/v1/waitlist answered 429: this stack already took 5 requests from this address within the hour' })
      await expect(waitlist.getByRole('alert')).toContainText(en('web.common.rateLimited').split('{{')[0]!.trim())
    }
    await expectNoSeriousViolations(page)
  })
})
