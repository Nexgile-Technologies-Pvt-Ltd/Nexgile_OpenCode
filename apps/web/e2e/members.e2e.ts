/**
 * WEB-07's Members page on the local stack, in Chromium, Firefox and WebKit: inviting a new person shows a link to
 * copy, which they accept in a second browser and then show in the owner's table after its next refresh (no
 * reload); role changes, removals, resends (the old link stops working) and revokes take effect on the server and in
 * the tables; an admin sees no controls on the owner's row and no Owner option; editors and viewers read only; the
 * last owner cannot demote themselves or leave; `#invite` opens the dialog; bad input and conflicts are worded and a
 * double press sends one invitation; the 21st invitation of one person in an hour shows the wait (a 429 answered by
 * the test: the local stack multiplies rate limits by 100). axe on the page
 * and its dialogs at 1280 and 390 px.
 */
import { randomBytes } from 'node:crypto'
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { platformClient } from './support/platform.ts'
import { en } from './support/session-checks.ts'
import { stack } from './support/stack.ts'
import { holds } from './support/waits.ts'

const membersPath = (org: { slug: string }) => `/o/${org.slug}/settings/members`
const newEmail = () => `new-${randomBytes(4).toString('hex')}@example.test`
const tokenOf = (acceptUrl: string) => new URL(acceptUrl).hash.match(/token=([A-Za-z0-9_-]+)/)![1]!

const membersTable = (page: Page) => page.locator('[data-settings-table="members"]')
const invitationsTable = (page: Page) => page.locator('[data-settings-table="invitations"]')
const memberRow = (page: Page, userId: string) => membersTable(page).locator(`tr[data-row-key="${userId}"]`)
const inviteDialog = (page: Page) => page.locator('[data-settings-dialog="invite"]')

/** Counts `POST …/invitations` of the page. */
function countInvites(page: Page, org: { id: string }): { readonly count: number } {
  const counter = { count: 0 }
  page.on('request', (request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === `/api/v1/orgs/${org.id}/invitations`) counter.count += 1
  })
  return counter
}

async function openInvite(page: Page) {
  await page.getByRole('button', { name: en('web.settings.members.invite'), exact: true }).click()
  await expect(inviteDialog(page)).toBeVisible()
  return inviteDialog(page)
}

async function serverRoles(page: Page, org: TestOrg): Promise<Record<string, string>> {
  const { items } = await platformClient(page.request).call('orgs.members.list', { params: { orgId: org.id } })
  return Object.fromEntries(items.map(m => [m.userId, m.role]))
}

test('invite a new person as editor: a copyable link; they accept in a second browser; the owner\'s table shows them after its next refresh', async ({ page, browser, browserName, context, org, signInNew }) => {
  const email = newEmail()
  if (browserName === 'chromium') await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.goto(membersPath(org))
  await expect(memberRow(page, org.owner.userId)).toContainText('Olivia Owner')
  const dialog = await openInvite(page)
  await dialog.getByLabel(en('web.settings.members.email')).fill(email)
  await dialog.getByLabel(en('web.settings.members.role')).selectOption('editor')
  await expect(dialog.getByLabel(en('web.settings.members.role'))).toHaveAccessibleDescription(en('web.settings.members.roleHelp.editor'))
  await dialog.getByRole('button', { name: en('web.settings.members.sendInvite') }).click()
  await expect(dialog).toContainText(en('web.settings.members.invited', { email }))
  const link = dialog.locator('[data-invitation-link]')
  const acceptUrl = await link.inputValue()
  expect(new URL(acceptUrl).pathname).toBe('/invite')
  expect(tokenOf(acceptUrl)).toHaveLength(43)
  await dialog.getByRole('button', { name: en('cloud.common.copyLink') }).click()
  if (browserName === 'chromium') {
    await expect(dialog.getByRole('status').filter({ hasText: en('cloud.common.copied') })).toBeVisible()
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(acceptUrl)
  } else {
    // Firefox and WebKit may refuse the clipboard to an automated page: then the dialog says to select the link
    await expect(dialog.getByRole('status')).toHaveText(new RegExp(`${en('cloud.common.copied')}|${en('web.settings.members.copyFailed').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`))
  }
  await expectNoSeriousViolations(page)
  await dialog.getByRole('button', { name: en('web.settings.members.done') }).click()
  await expect(dialog).toHaveCount(0)
  await expect(invitationsTable(page)).toContainText(email)

  // The invited person, in a browser of their own: WEB-03's flow
  const guestContext = await browser.newContext()
  const guest = await guestContext.newPage()
  const them = await signInNew(guest, email, '/welcome')
  await guest.goto(acceptUrl)
  await guest.getByRole('button', { name: en('web.invite.accept') }).click()
  await expect(guest).toHaveURL(url => url.pathname === `/o/${org.slug}/agents/open`)
  await guestContext.close()

  // The owner's tables, without a reload: the periodic refresh (20 s) brings the new member and drops the invitation
  const theirRow = memberRow(page, them.id)
  await expect(theirRow).toContainText(email, { timeout: 30_000 })
  await expect(theirRow.getByRole('combobox')).toHaveValue('editor')
  await expect(invitationsTable(page)).not.toContainText(email)
  expect((await serverRoles(page, org))[them.id]).toBe('editor')
})

test('role change, remove, resend and revoke take effect on the server and in the tables', async ({ page, org, addMember }) => {
  const editorId = await addMember(org, 'editor@acme.test', 'editor')
  const viewerId = await addMember(org, 'viewer@acme.test', 'viewer')
  const client = platformClient(page.request)
  const first = await client.call('orgs.invitations.create', { params: { orgId: org.id }, body: { email: newEmail(), role: 'viewer' } })
  const second = await client.call('orgs.invitations.create', { params: { orgId: org.id }, body: { email: newEmail(), role: 'editor' } })
  await page.goto(membersPath(org))

  // Role: Eddie becomes a viewer
  await memberRow(page, editorId).getByRole('combobox', { name: en('web.settings.members.roleOf', { name: 'Eddie Editor' }) }).selectOption('viewer')
  await expect(page.getByRole('status').filter({ hasText: en('web.settings.members.roleChanged', { name: 'Eddie Editor', role: en('web.orgs.role.viewer') }) })).toBeVisible()
  expect((await serverRoles(page, org))[editorId]).toBe('viewer')

  // Remove Victor
  await memberRow(page, viewerId).getByRole('button', { name: en('web.settings.members.removeOf', { name: 'Victor Viewer' }) }).click()
  const remove = page.locator('[data-settings-dialog="remove-member"]')
  // the address too: two people can look alike by name (SEC-013)
  await expect(remove.getByRole('heading')).toHaveText(en('web.settings.members.removeTitleEmail', { name: 'Victor Viewer', email: 'viewer@acme.test' }))
  await expectNoSeriousViolations(page)
  await remove.getByRole('button', { name: en('web.settings.members.remove') }).click()
  await expect(memberRow(page, viewerId)).toHaveCount(0)
  expect(await serverRoles(page, org)).not.toHaveProperty(viewerId)

  // Resend the first invitation: a new link; the old one no longer works
  const firstRow = invitationsTable(page).locator(`tr[data-row-key="${first.invitation.id}"]`)
  await firstRow.getByRole('button', { name: en('web.settings.invitations.resendOf', { email: first.invitation.email }) }).click()
  const linkDialog = page.locator('[data-settings-dialog="invitation-link"]')
  await expect(linkDialog).toContainText(en('web.settings.invitations.resent', { email: first.invitation.email }))
  const newLink = await linkDialog.locator('[data-invitation-link]').inputValue()
  expect(newLink).not.toBe(first.acceptUrl)
  await expectNoSeriousViolations(page)
  await linkDialog.getByRole('button', { name: en('web.settings.members.done') }).click()
  const oldLookup = await page.request.post('/api/v1/invitations/lookup', { headers: await csrf(page), data: { token: tokenOf(first.acceptUrl) }, failOnStatusCode: false })
  expect(oldLookup.status(), 'the old link stops working').toBe(404)
  const newLookup = await page.request.post('/api/v1/invitations/lookup', { headers: await csrf(page), data: { token: tokenOf(newLink) }, failOnStatusCode: false })
  expect(newLookup.status(), 'the new link works').toBe(200)

  // Once the address got its emails of the day, the dialog says to send the link by hand
  await page.route('**/invitations/*/resend', async (route) => {
    const answer = await route.fetch()
    await route.fulfill({ response: answer, json: { ...await answer.json(), emailed: false } })
  })
  await firstRow.getByRole('button', { name: en('web.settings.invitations.resendOf', { email: first.invitation.email }) }).click()
  await expect(linkDialog).toContainText(en('web.settings.invitations.resentWithoutEmail', { email: first.invitation.email }))
  await linkDialog.getByRole('button', { name: en('web.settings.members.done') }).click()
  await page.unroute('**/invitations/*/resend')

  // Revoke the second
  const secondRow = invitationsTable(page).locator(`tr[data-row-key="${second.invitation.id}"]`)
  await secondRow.getByRole('button', { name: en('web.settings.invitations.revokeOf', { email: second.invitation.email }) }).click()
  const revoke = page.locator('[data-settings-dialog="revoke-invitation"]')
  await revoke.getByRole('button', { name: en('web.settings.invitations.revoke') }).click()
  await expect(secondRow).toHaveCount(0)
  await expect(page.getByRole('status').filter({ hasText: en('web.settings.invitations.revoked', { email: second.invitation.email }) })).toBeVisible()
  const pending = await client.call('orgs.invitations.list', { params: { orgId: org.id }, query: { limit: 50 } })
  expect(pending.items.map(i => i.id)).toEqual([first.invitation.id])
})

async function csrf(page: Page): Promise<Record<string, string>> {
  const { csrfToken } = (await (await page.request.get('/api/v1/me')).json()) as { csrfToken: string }
  return { origin: new URL(stack.web).origin, 'x-csrf-token': csrfToken }
}

test('an admin sees no controls on the owner\'s row and no Owner option; editors and viewers read only', async ({ page, org, addMember, signInAs }) => {
  const adminId = await addMember(org, 'admin@acme.test', 'admin')
  const editorId = await addMember(org, 'editor@acme.test', 'editor')
  await addMember(org, 'viewer@acme.test', 'viewer')

  // The owner: an Owner option on every other row
  await page.goto(membersPath(org))
  await expect(memberRow(page, adminId).getByRole('combobox').locator('option')).toHaveText([en('web.orgs.role.owner'), en('web.orgs.role.admin'), en('web.orgs.role.editor'), en('web.orgs.role.viewer')])

  await signInAs(page, 'admin@acme.test', membersPath(org))
  const ownerRow = memberRow(page, org.owner.userId)
  await expect(ownerRow).toContainText('Olivia Owner')
  await expect(ownerRow.getByRole('combobox')).toHaveCount(0)
  await expect(ownerRow.getByRole('button')).toHaveCount(0)
  await expect(ownerRow).toContainText(en('web.orgs.role.owner'))
  const editorSelect = memberRow(page, editorId).getByRole('combobox')
  await expect(editorSelect.locator('option')).toHaveText([en('web.orgs.role.admin'), en('web.orgs.role.editor'), en('web.orgs.role.viewer')])
  await expect(memberRow(page, editorId).getByRole('button', { name: en('web.settings.members.removeOf', { name: 'Eddie Editor' }) })).toBeVisible()
  await expect(memberRow(page, adminId).getByRole('button', { name: en('web.settings.members.leave') })).toBeVisible()
  await expect(page.getByRole('button', { name: en('web.settings.members.invite'), exact: true })).toBeVisible()
  await expect(membersTable(page)).toContainText('owner@acme.test')
  await expectNoSeriousViolations(page)

  for (const email of ['editor@acme.test', 'viewer@acme.test']) {
    await signInAs(page, email, membersPath(org))
    await expect(memberRow(page, org.owner.userId)).toContainText('Olivia Owner')
    await expect(membersTable(page).getByRole('combobox')).toHaveCount(0)
    await expect(membersTable(page).getByRole('button', { name: en('web.settings.members.remove') })).toHaveCount(0)
    await expect(membersTable(page).getByRole('button', { name: en('web.settings.members.leave') })).toHaveCount(1)
    await expect(page.getByRole('button', { name: en('web.settings.members.invite'), exact: true })).toHaveCount(0)
    await expect(page.getByRole('heading', { name: en('web.settings.invitations.title') })).toHaveCount(0)
    // Emails only for owners and admins (PLT-04)
    await expect(membersTable(page).getByRole('columnheader', { name: en('web.settings.members.columnEmail') })).toHaveCount(0)
    await expect(membersTable(page)).not.toContainText('owner@acme.test')
    await expectNoSeriousViolations(page)
  }
})

test('the last owner cannot demote themselves or leave: last_owner, nothing changes', async ({ page, org, addMember, consoleGuard }) => {
  consoleGuard.allow(/status of 409/)
  await addMember(org, 'editor@acme.test', 'editor')
  await page.goto(membersPath(org))
  const own = memberRow(page, org.owner.userId)
  await expect(own).toContainText(en('web.settings.members.you'))
  await own.getByRole('combobox').selectOption('admin')
  await expect(page.getByRole('alert')).toHaveText(en('web.settings.members.lastOwner'))
  await expect(own.getByRole('combobox')).toHaveValue('owner')
  expect((await serverRoles(page, org))[org.owner.userId]).toBe('owner')

  await own.getByRole('button', { name: en('web.settings.members.leave') }).click()
  const leave = page.locator('[data-settings-dialog="leave"]')
  await leave.getByRole('button', { name: en('web.settings.general.leaveAction') }).click()
  await expect(leave.getByRole('alert')).toHaveText(en('web.settings.members.lastOwner'))
  await leave.getByRole('button', { name: en('cloud.common.cancel') }).click()
  await expect(page).toHaveURL(`${stack.web}${membersPath(org)}`)
  expect((await serverRoles(page, org))[org.owner.userId]).toBe('owner')
})

test('#invite opens the Invite dialog (and tells an editor to ask an owner or admin)', async ({ page, org, addMember, signInAs }) => {
  await page.goto(`${membersPath(org)}#invite`)
  await expect(inviteDialog(page)).toBeVisible()
  await expect(inviteDialog(page).getByLabel(en('web.settings.members.email'))).toBeFocused()
  await expectNoSeriousViolations(page)
  await page.keyboard.press('Escape')
  await expect(inviteDialog(page)).toHaveCount(0)
  // Closing drops the fragment, so Back or a reload does not open it again
  await expect(page).toHaveURL(`${stack.web}${membersPath(org)}`)

  await addMember(org, 'editor@acme.test', 'editor')
  await signInAs(page, 'editor@acme.test', membersPath(org))
  await page.goto(`${membersPath(org)}#invite`)
  await expect(page.getByRole('status').filter({ hasText: en('web.settings.members.inviteNotAllowed') })).toBeVisible()
  await expect(inviteDialog(page)).toHaveCount(0)
})

test('Invite: not-an-email sends nothing, a member is "already a member", the same email replaces its invitation, a double press sends one', async ({ page, org, addMember, consoleGuard }) => {
  consoleGuard.allow(/status of 409/)
  await addMember(org, 'editor@acme.test', 'editor')
  await page.goto(membersPath(org))
  const invites = countInvites(page, org)
  const dialog = await openInvite(page)
  const email = dialog.getByLabel(en('web.settings.members.email'))
  const send = dialog.getByRole('button', { name: en('web.settings.members.sendInvite') })

  await send.click()
  await expect(email).toHaveAccessibleDescription(en('web.settings.members.emailRequired'))
  await expect(email).toBeFocused()
  await email.fill('not-an-email')
  await send.click()
  await expect(email).toHaveAttribute('aria-invalid', 'true')
  await expect(email).toHaveAccessibleDescription(en('web.settings.members.emailInvalid'))
  expect(invites.count, 'no request for a bad email').toBe(0)

  await email.fill('editor@acme.test')
  await send.click()
  await expect(email).toHaveAccessibleDescription(en('web.settings.members.alreadyMember'))
  expect(invites.count).toBe(1)

  // Case and spaces do not make another person (PLT-04 compares emails without case)
  await email.fill('  Editor@ACME.test ')
  await send.click()
  await expect(email).toHaveAccessibleDescription(en('web.settings.members.alreadyMember'))
  expect(invites.count).toBe(2)

  // The same address twice: the second replaces the first, one pending row
  const someone = newEmail()
  await email.fill(someone)
  await send.dblclick()
  await expect(dialog).toContainText(en('web.settings.members.invited', { email: someone }))
  expect(invites.count, 'a double press sends one').toBe(3)
  await dialog.getByRole('button', { name: en('web.settings.members.inviteAnother') }).click()
  await dialog.getByLabel(en('web.settings.members.email')).fill(someone.toUpperCase())
  await dialog.getByLabel(en('web.settings.members.role')).selectOption('viewer')
  await dialog.getByRole('button', { name: en('web.settings.members.sendInvite') }).click()
  await expect(dialog).toContainText(en('web.settings.members.invited', { email: someone.toUpperCase() }))
  await dialog.getByRole('button', { name: en('web.settings.members.done') }).click()
  const rows = invitationsTable(page).locator('tr[data-row-key]')
  await expect(rows).toHaveCount(1)
  await expect(rows.first()).toContainText(someone.toUpperCase())
  await expect(rows.first()).toContainText(en('web.orgs.role.viewer'))
  const { items } = await platformClient(page.request).call('orgs.invitations.list', { params: { orgId: org.id }, query: { limit: 50 } })
  expect(items.map(i => [i.email.toLowerCase(), i.role])).toEqual([[someone, 'viewer']])
})

test('the 21st invitation of one person within an hour: the 429\'s wait shows and Invite stays disabled, counting down', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of 429/)
  // PLT-04 allows 20 an hour per person; the local stack multiplies every rate limit by PLATFORM_RATE_LIMIT_FACTOR
  // (100, for WEB-11's suite), so the 21st is answered here the way the server answers it, with its Retry-After
  await page.goto(membersPath(org))
  const invites = countInvites(page, org)
  await page.route(`**/api/v1/orgs/${org.id}/invitations`, route => (route.request().method() === 'POST'
    ? route.fulfill({ status: 429, headers: { 'retry-after': '50', 'content-type': 'application/json' }, body: JSON.stringify({ error: { code: 'rate_limited', message: 'Too many requests.', requestId: 'req_e2e_429', details: { retryAfterSeconds: 50 } } }) })
    : route.fallback()))
  const dialog = await openInvite(page)
  await dialog.getByLabel(en('web.settings.members.email')).fill(newEmail())
  const send = dialog.getByRole('button', { name: en('web.settings.members.sendInvite') })
  await send.click()
  await expect(dialog.getByRole('alert')).toHaveText(en('web.common.rateLimited', { seconds: 50 }))
  await expect(send).toBeDisabled()
  await expect(dialog.getByRole('alert')).toHaveText(/Try again in 4\d seconds\./, { timeout: 5_000 })
  await send.click({ force: true })
  expect(invites.count, 'nothing more is sent while it waits').toBe(1)
  await expectNoSeriousViolations(page)
})

test.describe('at 390 px', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('the Members page, its Invite dialog and a confirmation pass axe; wide-only columns fold into the name', async ({ page, org, addMember }) => {
    const editorId = await addMember(org, 'editor@acme.test', 'editor')
    await platformClient(page.request).call('orgs.invitations.create', { params: { orgId: org.id }, body: { email: newEmail(), role: 'viewer' } })
    await page.goto(membersPath(org))
    await expect(memberRow(page, editorId)).toContainText('editor@acme.test')
    await expect(membersTable(page).getByRole('columnheader', { name: en('web.settings.members.columnJoined') })).toBeHidden()
    await expectNoSeriousViolations(page)
    // The row's buttons take their own room: none lies over the role, which could not be read or pressed then
    const row = memberRow(page, editorId)
    const role = (await row.locator('[data-member-role]').boundingBox())!
    for (const button of await row.getByRole('button').all()) {
      const box = (await button.boundingBox())!
      const apart = box.x >= role.x + role.width || box.x + box.width <= role.x || box.y >= role.y + role.height || box.y + box.height <= role.y
      expect(apart, `"${await button.innerText()}" beside the role: ${JSON.stringify({ box, role })}`).toBe(true)
    }
    await openInvite(page)
    await expectNoSeriousViolations(page)
    await page.keyboard.press('Escape')
    await memberRow(page, editorId).getByRole('button', { name: en('web.settings.members.removeOf', { name: 'Eddie Editor' }) }).click()
    await expect(page.locator('[data-settings-dialog="remove-member"]')).toBeVisible()
    await expectNoSeriousViolations(page)
  })
})

test('a long list pages with Load more, names that look like markup stay text, and rows move with the keyboard', async ({ page, org }) => {
  const dialogs: string[] = []
  page.on('dialog', (dialog) => {
    dialogs.push(dialog.message())
    void dialog.dismiss()
  })
  // 110 members from a mocked list (pages of 50, PLT-04's cursor), one named like markup
  const people = Array.from({ length: 110 }, (_, i) => ({
    userId: `00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`,
    displayName: i === 1 ? '<img src=x onerror=alert(1)>' : `Person ${i + 1}`,
    email: `person-${i + 1}@example.test`,
    role: i === 0 ? 'owner' : 'viewer',
    joinedAt: new Date(Date.UTC(2026, 10, 1, 0, i)).toISOString(),
  }))
  await page.route(`**/api/v1/orgs/${org.id}/members?*`, async (route) => {
    const url = new URL(route.request().url())
    const start = Number(url.searchParams.get('cursor') ?? 0)
    const q = (url.searchParams.get('q') ?? '').toLowerCase()
    const wanted = people.filter(p => (p.displayName.toLowerCase().includes(q) || p.email.includes(q)) && [null, p.role].includes(url.searchParams.get('role')))
    await route.fulfill({ json: { items: wanted.slice(start, start + 50), nextCursor: start + 50 < wanted.length ? String(start + 50) : null } })
  })
  await page.goto(membersPath(org))
  const rows = membersTable(page).locator('tbody tr')
  await expect(rows).toHaveCount(50)
  await expect(membersTable(page)).toContainText('<img src=x onerror=alert(1)>')
  expect(await page.locator('img[src="x"]').count()).toBe(0)
  const search = page.getByRole('searchbox', { name: en('web.settings.members.search') })
  const role = page.getByLabel(en('web.settings.members.filterRole'))
  await search.fill(' PERSON-12@EXAMPLE.TEST ')
  await expect(rows).toHaveCount(1)
  await expect(rows.first()).toContainText('Person 12')
  // Somebody on none of the pages read so far
  await search.fill('person-110')
  await expect(rows).toHaveCount(1)
  await expect(rows.first()).toContainText('Person 110')
  await role.selectOption('owner')
  await expect(membersTable(page)).toContainText(en('web.settings.table.noMatch'))
  await search.fill('person')
  await expect(rows).toHaveCount(1)
  await expect(rows.first()).toContainText('person-1@example.test')
  await role.selectOption('')
  await search.clear()
  await expect(rows).toHaveCount(50)
  const more = page.getByRole('button', { name: en('web.settings.table.loadMore') })
  // Load more with the keyboard: the button keeps the focus while there is more (it is never `disabled`, which would
  // drop the focus to the page), and the last page, which takes the button away, moves it to the first new row
  await more.focus()
  await page.keyboard.press('Enter')
  await expect(rows).toHaveCount(100)
  await expect(more).toBeFocused()
  await expect(more).not.toHaveAttribute('disabled')
  await page.keyboard.press('Enter')
  await expect(rows).toHaveCount(110)
  await expect(more).toHaveCount(0)
  await expect(rows.nth(100)).toBeFocused()
  await expect(rows.nth(100)).toHaveAttribute('tabindex', '0')

  // Keyboard: one row in the tab order; arrows, Home and End move between rows
  await rows.first().focus()
  await page.keyboard.press('ArrowDown')
  await expect(rows.nth(1)).toBeFocused()
  await page.keyboard.press('End')
  await expect(rows.last()).toBeFocused()
  await page.keyboard.press('Home')
  await expect(rows.first()).toBeFocused()
  await expect(rows.nth(1)).toHaveAttribute('tabindex', '-1')

  // the last page is slow, and the person goes on to the search meanwhile: the new rows do not take the focus from there
  await page.reload()
  await expect(rows).toHaveCount(50)
  await more.click()
  await expect(rows).toHaveCount(100)
  let answer = () => {}
  const held = new Promise<void>((resolve) => {
    answer = resolve
  })
  await page.route(`**/api/v1/orgs/${org.id}/members?*cursor=100*`, async (route) => {
    await held
    await route.fallback()
  })
  await more.click()
  await search.click()
  answer()
  await expect(rows).toHaveCount(110)
  await expect(more).toHaveCount(0)
  await holds(() => search.evaluate((field) => field === document.activeElement), true, 500, 'the focus in the search')
  expect(dialogs).toEqual([])
})

test('dialogs keep the focus and give it back; an empty invitation list says so', async ({ page, org }) => {
  await page.goto(membersPath(org))
  await expect(page.getByText(en('web.settings.invitations.empty'))).toBeVisible()
  const invite = page.getByRole('button', { name: en('web.settings.members.invite'), exact: true })
  await invite.focus()
  await page.keyboard.press('Enter')
  const dialog = inviteDialog(page)
  await expect(dialog.getByLabel(en('web.settings.members.email'))).toBeFocused()
  // Tab never reaches the page behind the modal dialog (it is inert): the focus is in the dialog, or has left the
  // document for the browser's own controls after the last button
  for (let i = 0; i < 8; i++) {
    await page.keyboard.press('Tab')
    expect(await dialog.evaluate(d => d.contains(document.activeElement) || document.activeElement === document.body || document.activeElement === null)).toBe(true)
  }
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(invite).toBeFocused()
})

test('an admin who makes themselves an editor loses the controls at once', async ({ page, org, addMember, signInAs }) => {
  const adminId = await addMember(org, 'admin@acme.test', 'admin')
  await addMember(org, 'viewer@acme.test', 'viewer')
  await signInAs(page, 'admin@acme.test', membersPath(org))
  await memberRow(page, adminId).getByRole('combobox').selectOption('editor')
  await expect(page.getByRole('status').filter({ hasText: en('web.settings.members.roleChanged', { name: 'Adam Admin', role: en('web.orgs.role.editor') }) })).toBeVisible()
  await expect(membersTable(page).getByRole('combobox')).toHaveCount(0)
  await expect(page.getByRole('button', { name: en('web.settings.members.invite'), exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: `Organisation: ${org.name}, Editor` })).toBeVisible()
  await page.goto(`/o/${org.slug}/settings/general`)
  await expect(page.getByText(en('web.settings.general.readOnly'))).toBeVisible()
})
