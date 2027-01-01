/**
 * OPS-10 step 9 (#422): the "Beta" badge in the shell's header and "Send feedback" in the Help menu, in Chromium,
 * Firefox and WebKit.
 *
 * - Both follow `cloud.beta_allowlist` in the signed-in person's `GET /api/v1/me/flags`. The first case takes the
 *   platform's own answer, so it runs in every stack mode (the flag is off by default on the local stack and on for
 *   everyone on staging). The others answer the route with the platform's answer and the beta key set on or off
 *   (`page.route`), since this suite does not change a flag every other test reads.
 * - With the beta on: the badge reads "Beta" right after the product name, as plain text that is not hidden from
 *   screen readers; "Send feedback" comes after "Documentation", "Service status" and "Report a problem" and before
 *   "Terms and privacy", opens the feedback
 *   address in a new tab with `rel="noopener noreferrer"`, and axe finds no violation at the failing impacts with the
 *   menu open. With it off: neither. Signed out: neither, whatever the answer would say.
 *
 * The item needs `NEXGILE_WEB_PUBLIC_FEEDBACK_URL` in the web build: the stack this suite starts gets `E2E_FEEDBACK_URL`
 * (playwright.config.ts `webServer.env`; CI's "Start the local stack" step in web-e2e.yml sets the same). Against a
 * stack started without it the feedback checks skip and say why. When a later answer says off, the badge goes within a
 * minute: apps/web/src/shell/__tests__/beta-badge.test.ts checks that.
 */
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test } from './support/fixtures.ts'
import { en } from './support/session-checks.ts'
import { stack } from './support/stack.ts'

/** The feedback address the suite's stack is started with (a placeholder: the tests never open it). */
export const E2E_FEEDBACK_URL = 'http://127.0.0.1:5180/feedback-e2e'
const FEEDBACK_URL = process.env.NEXGILE_WEB_PUBLIC_FEEDBACK_URL || E2E_FEEDBACK_URL

const BETA_FLAG = 'cloud.beta_allowlist'
const PERSON = 'owner@acme.test'
// an organisation that stays: the one the person was in last may be another test's, which is deleted while this page asks for it
const HOME = '/o/acme-dev/home'

/** Answers `GET /api/v1/me/flags` with the platform's own answer and the beta flag set to `on`. */
async function answerBeta(page: Page, on: boolean): Promise<void> {
  await page.route('**/api/v1/me/flags', async route => {
    const response = await route.fetch()
    const body = (await response.json()) as { flags: Record<string, boolean> }
    await route.fulfill({ response, json: { flags: { ...body.flags, [BETA_FLAG]: on } } })
  })
}

const badge = (page: Page) => page.locator('[data-beta-badge]')
const helpIds = async (page: Page) => ((await page.locator('[data-help-menu]').getAttribute('data-help-links')) ?? '').split(' ')

/** Waits for the shell's header and for the person's flags to have been answered. */
async function headerLoaded(page: Page, flags: Promise<unknown>): Promise<void> {
  await expect(page.locator('[data-help-menu]')).toBeVisible()
  await flags
}

test.describe('the beta badge and "Send feedback" @smoke', () => {
  test('follow the platform\'s own answer for the signed-in person', async ({ page, signInAs }) => {
    const flags = page.waitForResponse(r => new URL(r.url()).pathname === '/api/v1/me/flags' && r.status() === 200)
    await signInAs(page, PERSON, HOME)
    await headerLoaded(page, flags)
    const answer = (await (await page.request.get(`${stack.web}/api/v1/me/flags`)).json()) as { flags: Record<string, boolean> }
    expect(Object.keys(answer.flags)).toContain(BETA_FLAG)
    const on = answer.flags[BETA_FLAG] === true
    await expect(badge(page)).toHaveCount(on ? 1 : 0)
    if (!on) expect(await helpIds(page)).not.toContain('feedback')
  })

  test('with the beta on: "Beta" after the product name, and "Send feedback" before "Terms and privacy"', async ({ page, signInAs }) => {
    await answerBeta(page, true)
    const flags = page.waitForResponse(r => new URL(r.url()).pathname === '/api/v1/me/flags')
    await signInAs(page, PERSON, HOME)
    await headerLoaded(page, flags)

    const header = page.getByRole('banner')
    await expect(badge(page)).toHaveText(en('web.beta.badge'))
    expect(await badge(page).getAttribute('aria-hidden')).toBeNull()
    await expect(header.getByText(en('web.beta.badge'), { exact: true })).toBeVisible()
    const afterName = await header.getByRole('link', { name: en('web.shell.productName') }).evaluate(el => el.nextElementSibling?.hasAttribute('data-beta-badge') ?? false)
    expect(afterName).toBe(true)

    const ids = await helpIds(page)
    test.skip(!ids.includes('feedback'), 'the web app was started without NEXGILE_WEB_PUBLIC_FEEDBACK_URL (a reused stack): no feedback item to test')
    expect(ids.slice(ids.indexOf('feedback'))).toEqual(['feedback', 'legal'])
    // After "Documentation", "Service status" and "Report a problem" (OPS-09), whichever the build has
    expect(ids.slice(0, ids.indexOf('feedback'))).toEqual(['documentation', 'status', 'report'].filter(id => ids.includes(id)))

    await page.getByRole('button', { name: 'Help' }).click()
    const menu = page.getByRole('menu')
    await expect(menu).toBeVisible()
    const item = menu.getByRole('menuitem', { name: en('web.beta.feedback') })
    await expect(item).toHaveAttribute('href', new URL(FEEDBACK_URL).href)
    await expect(item).toHaveAttribute('target', '_blank')
    expect(((await item.getAttribute('rel')) ?? '').split(/\s+/).sort()).toEqual(['noopener', 'noreferrer'])
    const labels = await menu.getByRole('menuitem').allTextContents()
    expect(labels.slice(labels.indexOf(en('web.beta.feedback')))).toEqual([en('web.beta.feedback'), en('web.legal.links.menu')])
    await expectNoSeriousViolations(page)
  })

  test('with the beta off: no badge and no "Send feedback"', async ({ page, signInAs }) => {
    await answerBeta(page, false)
    const flags = page.waitForResponse(r => new URL(r.url()).pathname === '/api/v1/me/flags')
    await signInAs(page, PERSON, HOME)
    await headerLoaded(page, flags)
    await expect(page.locator('[data-help-menu]')).toHaveAttribute('data-help-links', /\blegal\b/)
    await expect(badge(page)).toHaveCount(0)
    expect(await helpIds(page)).not.toContain('feedback')
  })

  test('signed out: no badge and no "Send feedback", and the flags are not asked for', async ({ page }) => {
    let asked = 0
    await page.route('**/api/v1/me/flags', route => {
      asked++
      return route.fulfill({ status: 200, json: { flags: { [BETA_FLAG]: true } } })
    })
    await page.goto('/sign-in')
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(page.locator('[data-help-menu]')).toHaveAttribute('data-help-links', /\blegal\b/)
    await expect(badge(page)).toHaveCount(0)
    expect(await helpIds(page)).not.toContain('feedback')
    expect(asked).toBe(0)
  })
})
