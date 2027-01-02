/**
 * WEB-03's invitation journeys on the local stack, in Chromium, Firefox and WebKit: an invitation
 * opened signed out keeps its token through the sign-in (never in the address bar or `returnTo`)
 * and is accepted with one request; one for another email address offers "Use another account" and
 * never sends Accept; a revoked or accepted one can no longer be used; a second link opened in the
 * same tab is the one the page shows, and somebody without an account joins with a code by email and
 * gives their name first;
 * names that look like markup stay text in the switcher, on `/welcome` and on `/invite`.
 */
import { randomBytes } from 'node:crypto'
import type { Page } from '@playwright/test'
import type { InvitableRole } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { localStack, NEEDS_LOCAL_STACK, waitForMail } from './support/notifications.ts'
import { atProvider, pressOnProvider, recordOrg, signedInRequestContext } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { en, expectCsrfOnEveryCall, recordUnsafeApiCalls } from './support/session-checks.ts'
import { stack } from './support/stack.ts'
import { holds } from './support/waits.ts'

const PENDING_KEY = 'nexgile.web.pendingInvitation'

/** The owner invites `email` through the platform client (PLT-04 answers 201 with `acceptUrl`). */
async function invite(page: Page, org: { id: string }, email: string, role: InvitableRole = 'editor'): Promise<{ acceptUrl: string; token: string; invitationId: string }> {
  const { invitation, acceptUrl } = await platformClient(page.request).call('orgs.invitations.create', { params: { orgId: org.id }, body: { email, role } })
  const token = new URL(acceptUrl).hash.match(/token=([A-Za-z0-9_-]+)/)?.[1]
  if (!token) throw new Error('the invitation link has no #token=')
  return { acceptUrl, token, invitationId: invitation.id }
}

const pendingOf = (page: Page) => page.evaluate(key => sessionStorage.getItem(key), PENDING_KEY)

test('signed out: the invitation waits through the sign-in, its details show, and one Accept lands in the organisation with the invited role', async ({ page, browser, org }) => {
  const { acceptUrl, token } = await invite(page, org, 'member@acme.test', 'editor')
  expect(new URL(acceptUrl).pathname).toBe('/invite')

  const context = await browser.newContext()
  const guest = await context.newPage()
  const calls = recordUnsafeApiCalls(context)
  const urls: string[] = []
  guest.on('request', request => urls.push(request.url()))
  guest.on('framenavigated', frame => {
    if (frame === guest.mainFrame()) urls.push(frame.url())
  })
  await guest.goto(acceptUrl)
  // who invites to what is said before anybody makes an account for it (QAL-1)
  await expect(guest.getByRole('heading', { level: 1, name: en('web.invite.from', { name: 'Olivia Owner', org: org.name }) })).toBeVisible()
  await expect(guest.getByText(en('web.invite.signInToAccept'))).toBeVisible()
  await expectNoSeriousViolations(guest)
  await expect(guest).toHaveURL(`${stack.web}/invite`)
  expect(JSON.parse((await pendingOf(guest))!)).toMatchObject({ token })

  // The sign-in page, with every way in, and from there the account of the seeded person
  await guest.getByRole('button', { name: en('web.invite.signIn') }).click()
  await expect(guest).toHaveURL(`${stack.web}/sign-in?returnTo=%2Finvite`)
  await expect(guest.locator('[data-sent-by]')).toHaveText(en('web.invite.from', { name: 'Olivia Owner', org: org.name }))
  await expect(guest.getByText(en('web.signIn.descriptionInvited'))).toBeVisible()
  await expectNoSeriousViolations(guest)
  // nobody is signed in yet, so there is no token of a session to send: all that was asked is who sent the link
  expect([...new Set(calls.splice(0).map(call => new URL(call.url).pathname))]).toEqual(['/api/v1/invitations/sender'])
  await guest.getByRole('button', { name: en('web.signIn.continue') }).click()
  await atProvider(guest)
  expect(new URL(guest.url()).toString()).not.toContain(token)
  await pressOnProvider(guest, guest.getByRole('button', { name: /member@acme\.test/ }))
  await expect(guest).toHaveURL(`${stack.web}/invite`)
  const details = guest.locator('[data-invitation]')
  await expect(details.locator('[data-first-run-name]')).toHaveText(org.name)
  await expect(details.locator('[data-invitation-inviter]')).toHaveText('Olivia Owner')
  await expect(details).toContainText(en('web.orgs.role.editor'))
  await expect(guest.getByRole('heading', { level: 1, name: en('web.firstRun.join.heading', { name: org.name }) })).toBeVisible()
  // Read back and removed at once
  expect(await pendingOf(guest)).toBeNull()

  let accepts = 0
  guest.on('request', request => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/v1/invitations/accept') accepts += 1
  })
  await guest.getByRole('button', { name: en('web.invite.accept') }).dblclick()
  await expect(guest).toHaveURL(url => url.pathname === `/o/${org.slug}/home`)
  expect(accepts, 'a double click sends one accept').toBe(1)
  await expect(guest.getByRole('button', { name: `Organisation: ${org.name}, Editor` })).toBeVisible()
  expect(await pendingOf(guest)).toBeNull()
  // The token was only ever in the first address's fragment: never in a path or query (a request,
  // the sign-in's returnTo, the provider's pages), and the address bar dropped it at once
  expect(urls.length).toBeGreaterThan(0)
  for (const url of urls) expect(url.split('#')[0], 'an address without the token').not.toContain(token)
  expect(guest.url()).not.toContain(token)

  const { items } = await platformClient(page.request).call('orgs.members.list', { params: { orgId: org.id } })
  expect(items).toContainEqual(expect.objectContaining({ role: 'editor' }))
  await expectCsrfOnEveryCall(calls, guest.request, call => new URL(call.url).pathname === '/api/v1/invitations/lookup')
  await expectNoSeriousViolations(guest)
  await context.close()
})

test('for another email address: the page says so, never sends Accept, and "Use another account" signs out and leads to the sign-in page and its account chooser', async ({ page, browser, org, signInNew }) => {
  const { acceptUrl } = await invite(page, org, 'member@acme.test', 'viewer')
  const context = await browser.newContext()
  const other = await context.newPage()
  const someone = `new-${randomBytes(4).toString('hex')}@example.test`
  await signInNew(other, someone, '/welcome')
  let accepts = 0
  other.on('request', request => {
    if (new URL(request.url()).pathname === '/api/v1/invitations/accept') accepts += 1
  })
  await other.goto(acceptUrl)
  await expect(other.getByRole('alert')).toContainText(en('web.invite.wrongEmail'))
  await expect(other.getByRole('alert')).toContainText(en('web.invite.signedInAs', { email: someone }))
  await expect(other.getByRole('button', { name: en('web.invite.accept') })).toHaveCount(0)
  await expectNoSeriousViolations(other)

  await other.getByRole('button', { name: en('web.invite.useAnotherAccount') }).click()
  await expect(other).toHaveURL(`${stack.web}/sign-in?returnTo=%2Finvite`)
  await other.getByRole('button', { name: en('web.signIn.anotherAccount') }).click()
  await atProvider(other)
  // The account chooser: the provider's page with its people, not a silent sign-in
  await expect(other.getByRole('button', { name: /member@acme\.test/ })).toBeVisible()
  expect((await context.request.get(`${stack.web}/api/v1/me`, { failOnStatusCode: false })).status(), 'signed out').toBe(401)
  await pressOnProvider(other, other.getByRole('button', { name: /member@acme\.test/ }))
  await expect(other).toHaveURL(`${stack.web}/invite`)
  await expect(other.getByRole('button', { name: en('web.invite.accept') })).toBeVisible()
  expect(accepts, 'accept was never sent for the wrong person').toBe(0)
  await context.close()
})

test('somebody without an account joins with a code by email and gives their name to accept; a second link opened in the same tab is the one the page shows', async ({ page, browser, org, consoleGuard }) => {
  test.skip(!localStack(), NEEDS_LOCAL_STACK)
  const email = `new-${randomBytes(4).toString('hex')}@example.test`
  const first = await invite(page, org, email, 'viewer')
  const second = await invite(page, org, email, 'editor')
  const context = await browser.newContext()
  const invited = await context.newPage()
  // the second one took the place of the first: that is said now, not after they made an account
  consoleGuard.allow(/status of 404/)
  await invited.goto(first.acceptUrl)
  await expect(invited.getByText(en('web.invite.noLongerValid'))).toBeVisible()
  await expect(invited.getByText(en('web.invite.signInToAccept'))).toHaveCount(0)
  await expectNoSeriousViolations(invited)
  // Only the part after # differs, so the browser loads nothing
  await invited.goto(second.acceptUrl)
  await expect(invited.getByText(en('web.invite.signInToAccept'))).toBeVisible()
  await expect(invited).toHaveURL(`${stack.web}/invite`)
  await expect.poll(async () => JSON.parse((await pendingOf(invited))!).token).toBe(second.token)

  await invited.getByRole('button', { name: en('web.invite.signIn') }).click()
  await invited.getByLabel(en('web.signIn.email.labelInvited')).fill(email)
  await invited.getByRole('button', { name: en('web.signIn.email.continue'), exact: true }).click()
  await expect(invited.locator('[data-sign-in-code]')).toBeVisible()
  const code = /\b(\d{4}[ -]?\d{4}|\d{6,8})\b/.exec((await waitForMail(email, /code/i)).Text)?.[1]
  await invited.locator('[data-sign-in-code] input').fill(code!)
  await invited.locator('[data-sign-in-code] button[type="submit"]').click()
  await invited.getByRole('checkbox').check()
  await invited.getByRole('button', { name: en('web.legal.accept.submit') }).click()
  await expect(invited.locator('[data-invitation]')).toContainText(en('web.orgs.role.editor'))

  // The replaced link, opened now, says what became of it, and the good one works again after it
  await invited.goto(first.acceptUrl)
  await expect(invited.getByRole('alert')).toHaveText(en('web.invite.noLongerValid'))
  await invited.goto(second.acceptUrl)
  await expect(invited).toHaveURL(`${stack.web}/invite`)
  // Nothing to accept with until there is a name: a member without one is nobody to the others
  const accept = invited.getByRole('button', { name: en('web.invite.accept') })
  await expect(accept).toBeDisabled()
  await expectNoSeriousViolations(invited)
  await invited.getByLabel(en('web.welcome.name.label')).fill('Dora Decker')
  await invited.getByRole('radio', { name: new RegExp(`^${en('web.workArea.product.name')}`) }).check()
  await invited.setViewportSize({ width: 320, height: 900 })
  expect(await invited.evaluate(() => document.documentElement.scrollWidth - innerWidth), 'the page moves sideways at 320 px').toBeLessThanOrEqual(0)
  await accept.click()
  await expect(invited).toHaveURL(url => url.pathname === `/o/${org.slug}/home`)
  // Both are kept: the home page follows what they mostly do
  expect((await platformClient(invited.request).call('me.get', {})).user).toMatchObject({ displayName: 'Dora Decker', workArea: 'product' })

  await page.goto(`${stack.web}/o/${org.slug}/settings/members`)
  await expect(page.getByRole('row', { name: /Dora Decker/ })).toBeVisible()
  await context.close()
})

test('a second guest link opened in the same tab is looked up and leaves the address bar as the first one did', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of 404/)
  await page.goto(`${stack.web}/o/${org.slug}/agents`)
  const lookedUp: string[] = []
  page.on('request', request => {
    if (new URL(request.url()).pathname === '/api/v1/guest-invitations/lookup') lookedUp.push((request.postDataJSON() as { token: string }).token)
  })
  const [first, second] = [randomBytes(32).toString('base64url'), randomBytes(32).toString('base64url')]
  for (const token of [first, second]) {
    await page.goto(`${stack.web}/guest-invite#token=${token}`)
    await expect(page).toHaveURL(`${stack.web}/guest-invite`)
    await expect(page.getByRole('alert')).toHaveText(en('web.guest.invite.noLongerValid'))
  }
  expect(lookedUp).toEqual([first, second])
})

test('a revoked or an accepted invitation can no longer be used, and offers no Accept', async ({ page, browser, org }) => {
  const revoked = await invite(page, org, 'viewer@acme.test', 'viewer')
  await platformClient(page.request).call('orgs.invitations.revoke', { params: { orgId: org.id, invitationId: revoked.invitationId } })
  // An invitation accepted already: the same link again
  const used = await invite(page, org, 'editor@acme.test', 'editor')
  const { request } = await signedInRequestContext('editor@acme.test')
  await platformClient(request).call('invitations.accept', { body: { token: used.token } })
  await request.dispose()

  for (const [email, link] of [['viewer@acme.test', revoked.acceptUrl], ['editor@acme.test', used.acceptUrl]] as const) {
    const context = await browser.newContext()
    const invited = await context.newPage()
    const { request: r } = await signedInRequestContext(email)
    await context.addCookies(await r.storageState().then(s => s.cookies))
    await r.dispose()
    await invited.goto(link)
    await expect(invited.getByRole('alert')).toHaveText(en('web.invite.noLongerValid'))
    await expect(invited.getByRole('button', { name: en('web.invite.accept') })).toHaveCount(0)
    await expect(invited.getByRole('button', { name: en('web.shell.retry') })).toHaveCount(0)
    expect(await pendingOf(invited)).toBeNull()
    await expectNoSeriousViolations(invited)
    await context.close()
  }
})

test('names that look like markup stay text in the switcher, on /welcome and on /invite', async ({ page, browser, signInAs }) => {
  const owner = await signInAs(page, 'owner@acme.test', '/unsubscribe')
  const hex = randomBytes(4).toString('hex')
  const orgName = '<img src=x onerror=alert(1)>'
  const inviterName = '"><script>alert(1)</script>'
  const { org } = await platformClient(page.request).call('orgs.create', { body: { name: orgName, slug: `e2e-xss-${hex}` } })
  const created: TestOrg = { id: org.id, slug: org.slug, name: org.name, owner: { email: owner.email, userId: owner.id } }
  recordOrg(created)
  try {
    const { acceptUrl } = await invite(page, created, 'member@acme.test', 'editor')
    const context = await browser.newContext()
    const member = await context.newPage()
    const dialogs: string[] = []
    member.on('dialog', dialog => {
      dialogs.push(dialog.message())
      void dialog.dismiss()
    })
    const { request } = await signedInRequestContext('member@acme.test')
    await context.addCookies(await request.storageState().then(s => s.cookies))
    await request.dispose()
    // The development sign-in names people after their email, so the inviter's name comes in the lookup answer
    await member.route('**/api/v1/invitations/lookup', async route => {
      const response = await route.fetch()
      await route.fulfill({ response, json: { ...(await response.json()), inviterName } })
    })
    await member.goto(acceptUrl)
    await expect(member.locator('[data-invitation] [data-first-run-name]')).toHaveText(orgName)
    await expect(member.locator('[data-invitation-inviter]')).toHaveText(inviterName)
    await member.getByRole('button', { name: en('web.invite.accept') }).click()
    await expect(member).toHaveURL(url => url.pathname === `/o/${created.slug}/home`)
    await expect(member.getByRole('button', { name: `Organisation: ${orgName}, Editor` })).toContainText(`${orgName} · Editor`)
    await expect(member.locator('[data-home]')).toBeVisible()
    await member.goto('/welcome')
    await expect(member.getByRole('list', { name: en('web.welcome.yourOrgs') })).toContainText(orgName)
    await member.getByRole('button', { name: `Organisation: ${orgName}, Editor` }).click()
    await expect(member.getByRole('menu')).toContainText(orgName)
    expect(await member.locator('img[src="x"]').count()).toBe(0)
    expect(await member.locator('script:text-is("alert(1)")').count()).toBe(0)
    await holds(() => dialogs.length, 0, 500, 'dialogs')
    await context.close()
  } finally {
    const { request } = await signedInRequestContext(owner.email)
    await platformClient(request).call('orgs.delete', { params: { orgId: created.id }, body: { confirmSlug: created.slug } }).finally(() => request.dispose())
  }
})

test('a second invitation link opened in the tab that shows the first one is the one that shows', async ({ page, browser, org, signInAs }) => {
  const forSomebodyElse = await invite(page, org, 'member@acme.test', 'editor')
  const mine = await invite(page, org, 'viewer@acme.test', 'viewer')
  const context = await browser.newContext()
  const invited = await context.newPage()
  await signInAs(invited, 'viewer@acme.test')
  await invited.goto(forSomebodyElse.acceptUrl)
  await expect(invited.getByRole('button', { name: en('web.invite.useAnotherAccount') })).toBeVisible()
  // The same page with another fragment: the browser loads nothing
  await invited.goto(mine.acceptUrl)
  await expect(invited.getByRole('button', { name: en('web.invite.accept') })).toBeVisible()
  await expect(invited.locator('[data-invitation]')).toContainText(en('web.orgs.role.viewer'))
  await expect(invited).toHaveURL(`${stack.web}/invite`)
  await context.close()
})
