/**
 * OPS-14 (#475): the email list of subprocessor changes on the local stack, in Chromium, Firefox and WebKit, signed out,
 * through the real API, the worker's `legal.subprocessor_email` job and the stack's Mailpit (`stack.mail`). The owner
 * decided on #475: "an email list that people join from the subprocessors page, with 30 days' notice before a new
 * subprocessor is used". Each browser has an address of its own.
 *
 * - The form at the end of `/legal/subprocessors`: the field has its label; a bad address is named, marked invalid and
 *   takes the focus, without a request; a good one sends one `POST …/subscribe` and the thanks is announced. axe finds
 *   no violation at the failing impacts on the form, with its error and with its thanks.
 * - The confirmation email's link opens `/legal/subprocessors/confirm`, which takes the token out of the address bar and
 *   sends nothing until Confirm is pressed; then the address is confirmed.
 * - `bun run admin subprocessors notify … --send` (a provider of this test's own, 40 days ahead) emails it the notice,
 *   whose unsubscribe link opens `/legal/subprocessors/unsubscribe`: nothing until Unsubscribe is pressed, then the
 *   address is off the list, so its confirmation link has nothing left to confirm.
 *
 * Neither the admin script nor Mailpit is on staging: the suite skips there (`NEEDS_LOCAL_STACK`).
 */
import { randomBytes } from 'node:crypto'
import type { Page } from '@playwright/test'
import { platformScript } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test } from './support/fixtures.ts'
import { localStack, NEEDS_LOCAL_STACK, waitForMail, type MailMessage } from './support/notifications.ts'
import { en } from './support/session-checks.ts'
import { stack } from './support/stack.ts'

test.skip(!localStack(), NEEDS_LOCAL_STACK)

const SUBSCRIBE = '/api/v1/legal/subprocessors/subscribe'
const CONFIRM = '/api/v1/legal/subprocessors/confirm'
const UNSUBSCRIBE = '/api/v1/legal/subprocessors/unsubscribe'

/** The calls of the list's routes this page made, by path. */
function recordListCalls(page: Page): Record<string, number> {
  const calls: Record<string, number> = { [SUBSCRIBE]: 0, [CONFIRM]: 0, [UNSUBSCRIBE]: 0 }
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname
    if (request.method() === 'POST' && path in calls) calls[path]!++
  })
  return calls
}

/** The link after `label: ` in an email's text part. */
function linkIn(message: MailMessage, label: string): string {
  const line = message.Text.split('\n').find(l => l.startsWith(`${label}: `))
  if (!line) throw new Error(`the email "${message.Subject}" has no "${label}" link in its text`)
  return line.slice(label.length + 2).trim()
}

/** The day `days` from now, YYYY-MM-DD (UTC). */
function daysAhead(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)
}

test('join from the subprocessors page, confirm from the email, get a notice, and leave from its link @smoke', async ({ page, browserName, consoleGuard }) => {
  // The confirmation link of an address that left answers 400, which the browser reports
  consoleGuard.allow(/status of 400/)
  const email = `ops14-list-${browserName}-${randomBytes(4).toString('hex')}@example.test`
  const calls = recordListCalls(page)

  await page.goto('/legal/subprocessors')
  const form = page.getByRole('region', { name: en('web.legal.subprocessorList.title') })
  await expect(form).toBeVisible()
  const field = form.getByLabel(en('web.legal.subprocessorList.address'), { exact: true })
  await expect(field).toHaveAttribute('aria-required', 'true')
  await expectNoSeriousViolations(page)

  // A bad address: named without a request, and the focus is back on the field
  await field.fill('not-an-address')
  await field.press('Enter')
  await expect(form.getByText(en('web.legal.subprocessorList.invalid', { max: 254 }))).toBeVisible()
  await expect(field).toHaveAttribute('aria-invalid', 'true')
  await expect(field).toBeFocused()
  expect(calls[SUBSCRIBE]).toBe(0)
  await expectNoSeriousViolations(page)

  await field.fill(email)
  await form.getByRole('button', { name: en('web.legal.subprocessorList.submit') }).click()
  await expect(form.getByRole('status')).toHaveText(en('web.legal.subprocessorList.received'))
  expect(calls[SUBSCRIBE]).toBe(1)
  await expectNoSeriousViolations(page)

  // The confirmation email: its link opens the confirm page, which sends nothing until Confirm is pressed
  const confirmation = await waitForMail(email, /^Confirm your email for changes to Nexgile's subprocessors$/)
  const confirmLink = linkIn(confirmation, en('web.legal.subprocessorEmail.confirm.action'))
  expect(new URL(confirmLink).origin).toBe(new URL(stack.web).origin)
  expect(new URL(confirmLink).pathname).toBe('/legal/subprocessors/confirm')
  await page.goto(confirmLink)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(en('web.legal.subprocessorList.confirm.title'))
  await expect(page.locator('[data-subprocessor-list-question]')).toHaveText(en('web.legal.subprocessorList.confirm.question', { days: 30 }))
  await expect(page).toHaveURL(`${stack.web}/legal/subprocessors/confirm`)
  expect(await page.evaluate(() => window.location.hash)).toBe('')
  expect(calls[CONFIRM]).toBe(0)
  await expectNoSeriousViolations(page)
  await page.getByRole('button', { name: en('web.legal.subprocessorList.confirm.action') }).click()
  await expect(page.locator('[data-subprocessor-list-done]')).toContainText(en('web.legal.subprocessorList.confirm.done'))
  expect(calls[CONFIRM]).toBe(1)

  // A notice of a provider of this test's own reaches the confirmed address
  const provider = `E2E Provider ${browserName} ${randomBytes(3).toString('hex')}`
  const starts = daysAhead(40)
  const out = await platformScript(['src/admin/cli.ts', 'subprocessors', 'notify', '--provider', provider, '--purpose', 'checks the notice of the end-to-end suite', '--starts', starts, '--operator', 'e2e@example.test', '--send'])
  expect(out).toMatch(/^notice [0-9a-f-]{36}: \d+ emails? queued/m)
  const notice = await waitForMail(email, new RegExp(`^Nexgile will use a new subprocessor: ${provider}$`))
  expect(notice.Text).toContain(`${provider} will process customer data for Nexgile Cloud and Specs: checks the notice of the end-to-end suite.`)

  // Its unsubscribe link: nothing until Unsubscribe is pressed, then the address is off the list
  const leaveLink = linkIn(notice, 'Unsubscribe from these emails')
  expect(new URL(leaveLink).pathname).toBe('/legal/subprocessors/unsubscribe')
  await page.goto(leaveLink)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(en('web.legal.subprocessorList.unsubscribe.title'))
  await expect(page).toHaveURL(`${stack.web}/legal/subprocessors/unsubscribe`)
  expect(calls[UNSUBSCRIBE]).toBe(0)
  await expectNoSeriousViolations(page)
  await page.getByRole('button', { name: en('web.legal.subprocessorList.unsubscribe.action') }).click()
  await expect(page.locator('[data-subprocessor-list-done]')).toContainText(en('web.legal.subprocessorList.unsubscribe.done'))
  expect(calls[UNSUBSCRIBE]).toBe(1)

  // The address is gone: its confirmation link has nothing left to confirm
  await page.goto(confirmLink)
  await page.getByRole('button', { name: en('web.legal.subprocessorList.confirm.action') }).click()
  await expect(page.locator('[data-subprocessor-list-expired]')).toContainText(en('web.legal.subprocessorList.confirm.expired'))
})

test('a link without its token, or to another page, says so and sends nothing', async ({ page }) => {
  const calls = recordListCalls(page)
  await page.goto('/legal/subprocessors/unsubscribe')
  await expect(page.locator('[data-subprocessor-list-expired]')).toContainText(en('web.legal.subprocessorList.unsubscribe.expired'))
  await page.goto('/legal/subprocessors/elsewhere')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(en('web.shell.notFound.title'))
  expect(calls).toEqual({ [SUBSCRIBE]: 0, [CONFIRM]: 0, [UNSUBSCRIBE]: 0 })
})
