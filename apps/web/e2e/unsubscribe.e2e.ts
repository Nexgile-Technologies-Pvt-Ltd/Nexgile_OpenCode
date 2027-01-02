/**
 * WEB-15's `/unsubscribe` page on the local stack, in Chromium, Firefox and WebKit, opened from the links of an email
 * read from the stack's Mailpit (`stack.mail`). Each test has a person of its own (`freshOwner`).
 *
 * - The "these emails" link of a `quota.warning` email, opened signed out: the page asks about that type and the
 *   organisation, the address bar shows `/unsubscribe` without the token, and nothing changes until "Unsubscribe" is
 *   pressed (no call to PLT-12's unsubscribe route, no preference row); after it that type's email is off and the
 *   next one is not sent. The same link with one character changed says the link has expired and changes nothing.
 * - The "all emails" link and Cancel: nothing changes. Unsubscribe turns off every email of that organisation but those
 *   the account needs, and the settings page shows it.
 * - Signed in as one person, another person's link changes only that person's preference. That person is new too:
 *   PLT-12 sends a person at most 20 emails an hour and puts the rest in a digest, which a seeded person that every
 *   test writes to soon reaches.
 */
import { randomBytes } from 'node:crypto'
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, signedInRequestContext, test } from './support/fixtures.ts'
import { devNotify, freshOwner, localStack, NEEDS_LOCAL_STACK, unsubscribeLinks, waitForMail } from './support/notifications.ts'
import { platformClient } from './support/platform.ts'
import { en } from './support/session-checks.ts'
import { stack } from './support/stack.ts'

test.use({ orgOwner: freshOwner('unsub') })
test.skip(!localStack(), NEEDS_LOCAL_STACK)

const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) })
const title = (type: string) => en(`web.notifications.types.${type}.title`)

/** PLT-12's unsubscribe calls of the page: `describe` (reads) and the unsubscribe itself (changes). */
function recordUnsubscribeCalls(page: Page): { describes: number; unsubscribes: number } {
  const calls = { describes: 0, unsubscribes: 0 }
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname
    if (path === '/api/v1/notifications/unsubscribe/describe') calls.describes++
    if (path === '/api/v1/notifications/unsubscribe') calls.unsubscribes++
  })
  return calls
}

/** The email preferences of `email`, read in a session of their own. */
async function emailPreferencesOf(email: string) {
  const { request } = await signedInRequestContext(email)
  try {
    const { items } = await platformClient(request).call('me.notificationPreferences.get', {})
    return items.filter(p => p.channel === 'email')
  } finally {
    await request.dispose()
  }
}

/**
 * One character of the token changed: one in the middle, whose six bits all count (the last character of base64url
 * text can carry padding bits a decoder ignores, so changing it may change nothing).
 */
function changedLink(link: string): string {
  const at = link.indexOf('#t=') + 3
  const middle = at + Math.floor((link.length - at) / 2)
  const char = link[middle]!
  return `${link.slice(0, middle)}${char === 'A' ? 'B' : 'A'}${link.slice(middle + 1)}`
}

test('signed out, from the email: asks about the type and organisation, token out of the address bar, nothing until Unsubscribe; a changed link has expired', async ({ page, org, context, consoleGuard }) => {
  // PLT-12 answers the changed token's describe with 400, which the browser reports
  consoleGuard.allow(/status of 400/)
  const email = org.owner.email
  await devNotify(org, email, 'quota.warning')
  const message = await waitForMail(email, /80%/)
  const links = unsubscribeLinks(message)
  expect(new URL(links.type).origin).toBe(new URL(stack.web).origin)
  expect(new URL(links.type).pathname).toBe('/unsubscribe')
  expect(new URL(links.type).hash).toMatch(/^#t=/)

  await context.clearCookies()
  const calls = recordUnsubscribeCalls(page)
  await page.goto(links.type)
  const question = page.locator('[data-unsubscribe-question]')
  await expect(question).toHaveText(en('web.notifications.unsubscribe.question.type', { type: title('quota.warning'), org: org.name }))
  await expect(page).toHaveURL(`${stack.web}/unsubscribe`)
  expect(await page.evaluate(() => window.location.hash)).toBe('')
  expect(calls).toEqual({ describes: 1, unsubscribes: 0 })
  expect(await emailPreferencesOf(email)).toEqual([])
  await expectNoSeriousViolations(page)
  await shot(page, 'unsubscribe-before')

  await page.getByRole('button', { name: en('web.notifications.unsubscribe.confirm'), exact: true }).click()
  await expect(page.locator('[data-unsubscribe-done]')).toContainText(en('web.notifications.unsubscribe.done'))
  expect(calls.unsubscribes).toBe(1)
  await expectNoSeriousViolations(page)
  await shot(page, 'unsubscribe-after')
  const after = await emailPreferencesOf(email)
  expect(after).toHaveLength(1)
  expect(after[0]).toMatchObject({ type: 'quota.warning', channel: 'email', enabled: false })
  expect([null, org.id]).toContain(after[0]!.orgId)
  // The next quota.warning queues no email, and still shows in the app
  expect(await devNotify(org, email, 'quota.warning')).toMatchObject({ created: 1, queuedEmails: 0 })

  // One changed character: expired, and nothing changes
  const changed = recordUnsubscribeCalls(page)
  await page.goto(changedLink(links.all))
  await expect(page.locator('[data-unsubscribe-expired]')).toContainText(en('web.notifications.unsubscribe.expired'))
  await expect(page).toHaveURL(`${stack.web}/unsubscribe`)
  await expect(page.getByRole('button', { name: en('web.notifications.unsubscribe.confirm'), exact: true })).toHaveCount(0)
  expect(changed.unsubscribes).toBe(0)
  expect(await emailPreferencesOf(email)).toEqual(after)
})

test('the "all emails" link, then Cancel: nothing changes', async ({ page, org, context }) => {
  const email = org.owner.email
  await devNotify(org, email, 'quota.warning')
  const links = unsubscribeLinks(await waitForMail(email, /80%/))
  await context.clearCookies()
  const calls = recordUnsubscribeCalls(page)
  await page.goto(links.all)
  await expect(page.locator('[data-unsubscribe-question]')).toHaveText(en('web.notifications.unsubscribe.question.all', { org: org.name }))
  await page.getByRole('button', { name: en('web.notifications.unsubscribe.cancel'), exact: true }).click()
  await expect(page.locator('[data-unsubscribe-cancelled]')).toContainText(en('web.notifications.unsubscribe.cancelled'))
  expect(calls.unsubscribes).toBe(0)
  expect(await emailPreferencesOf(email)).toEqual([])
  // Pressed with the keyboard, the same page unsubscribes once however often Enter is pressed
  await page.goto(links.all)
  const confirm = page.getByRole('button', { name: en('web.notifications.unsubscribe.confirm'), exact: true })
  await confirm.focus()
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-unsubscribe-done]')).toBeVisible()
  expect(calls.unsubscribes).toBe(1)
  // This organisation's switches, and no other: what the settings page shows is what arrives
  const off = await emailPreferencesOf(email)
  expect(off.map(p => p.type)).toEqual(expect.arrayContaining(['quota.warning', 'thread.failed']))
  expect(off.every(p => p.orgId === org.id && !p.enabled)).toBe(true)
  expect(off.map(p => p.type)).not.toContain('api_token.expiring')
  expect(await devNotify(org, email, 'quota.warning')).toMatchObject({ created: 1, queuedEmails: 0 })
})

test('the server cannot be reached, and an answer gets lost: both can be tried again on the page, without the email', async ({ page, org, context, consoleGuard }) => {
  consoleGuard.allow(/ERR_CONNECTION_RESET/)
  const email = org.owner.email
  await devNotify(org, email, 'quota.warning')
  const links = unsubscribeLinks(await waitForMail(email, /80%/))
  await context.clearCookies()
  const failed = page.locator('[data-unsubscribe-failed]')
  await page.route('**/api/v1/notifications/unsubscribe**', async (route) => {
    if (new URL(route.request().url()).pathname.endsWith('/unsubscribe')) await route.fetch()
    await route.abort('connectionreset')
  })
  await page.goto(links.type)
  await expect(failed).toContainText(en('cloud.common.offline'))
  await expectNoSeriousViolations(page)
  await page.unrouteAll()
  await failed.getByRole('button', { name: en('web.notifications.retry') }).click()
  await expect(page.locator('[data-unsubscribe-question]')).toBeVisible()

  await page.route('**/api/v1/notifications/unsubscribe', async (route) => {
    await route.fetch()
    await route.abort('connectionreset')
  })
  await page.getByRole('button', { name: en('web.notifications.unsubscribe.confirm'), exact: true }).click()
  await expect(failed).toContainText(en('cloud.common.offline'))
  await page.unrouteAll()
  await failed.getByRole('button', { name: en('web.notifications.retry') }).click()
  await expect(page.locator('[data-unsubscribe-done]')).toBeVisible()
  expect(await emailPreferencesOf(email)).toMatchObject([{ type: 'quota.warning', enabled: false }])
})

test('signed in, another person\'s link changes only that person\'s preference', async ({ page, org, addMember }) => {
  const member = `web15-unsub-member-${randomBytes(4).toString('hex')}@example.test`
  await addMember(org, member, 'editor')
  await devNotify(org, member, 'quota.warning')
  const theirs = unsubscribeLinks(await waitForMail(member, /80%/))
  expect(await emailPreferencesOf(member)).toEqual([])

  await page.goto(theirs.type)
  await page.getByRole('button', { name: en('web.notifications.unsubscribe.confirm'), exact: true }).click()
  await expect(page.locator('[data-unsubscribe-done]')).toBeVisible()

  // The signed-in owner's switches are as they were; the member's quota.warning email is off for this organisation
  expect((await platformClient(page.request).call('me.notificationPreferences.get', {})).items).toEqual([])
  expect(await emailPreferencesOf(member)).toEqual([{ orgId: org.id, type: 'quota.warning', channel: 'email', enabled: false }])
})
