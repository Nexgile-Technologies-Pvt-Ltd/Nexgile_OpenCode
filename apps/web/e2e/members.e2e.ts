/**
 * WEB-07's Members page on the local stack, in Chromium, Firefox and WebKit: inviting a new person shows a link to
 * copy, which they accept in a second browser and then show in the owner's table after its next refresh (no
 * reload); role changes, removals, resends (the old link stops working) and revokes take effect on the server and in
 * the tables; an admin sees no controls on the owner's row and no Owner option; editors and viewers read only; the
 * last owner cannot demote themselves or leave; `#invite` opens "Invite people"; several people at once, each with what
 * they see first, which leads their first page; bad input and conflicts are worded and a double press sends one invitation; the 21st invitation of one person in an hour shows the wait (a 429 answered by
 * the test: the local stack multiplies rate limits by 100). axe on the page
 * and its dialogs at 1280 and 390 px.
 */
import { randomBytes } from 'node:crypto'
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from './support/axe.ts'
import { allowClipboard, copyElsewhere, pasteElsewhere } from './support/clipboard.ts'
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
const invitePage = (page: Page) => page.locator('[data-invite-people]')
const addresses = (page: Page) => invitePage(page).getByLabel(en('web.settings.invite.addresses'), { exact: true })
const send = (page: Page) => page.locator('[data-invite-send]')
const roleCard = (page: Page, role: 'admin' | 'editor' | 'viewer') => page.locator(`[data-invite-role="${role}"]`)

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
  await expect(page.getByRole('heading', { name: en('web.settings.invite.title'), level: 1 })).toBeVisible()
  await expect(addresses(page)).toBeFocused()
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
  await openInvite(page)
  await addresses(page).fill(email)
  await expect(roleCard(page, 'editor').getByRole('radio')).toBeChecked()
  await send(page).click()
  const dialog = page.locator(`[data-invited="${email}"]`)
  await expect(page.locator('[data-invite-sent="1"]')).toBeVisible()
  await expect(dialog).toHaveAttribute('data-emailed', 'true')
  const link = dialog.getByRole('textbox', { name: en('web.settings.invite.done.linkFor', { email }) })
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
  await page.getByRole('button', { name: en('web.settings.members.done') }).click()
  await expect(invitePage(page)).toHaveCount(0)
  await expect(page).toHaveURL(`${stack.web}${membersPath(org)}`)
  await expect(invitationsTable(page)).toContainText(email)

  // The invited person, in a browser of their own: WEB-03's flow
  const guestContext = await browser.newContext()
  const guest = await guestContext.newPage()
  const them = await signInNew(guest, email, '/welcome')
  await guest.goto(acceptUrl)
  await guest.getByRole('button', { name: en('web.invite.accept') }).click()
  await expect(guest).toHaveURL(url => url.pathname === `/o/${org.slug}/home`)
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
  // where the company has roles of its own, one may look at what somebody may do, which changes nothing
  await expect(ownerRow.locator('button:not([data-member-may-do])')).toHaveCount(0)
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

test('#invite opens Invite people, the way back leads to the members, and an editor is told to ask an owner or admin', async ({ page, org, addMember, signInAs }) => {
  await page.goto(`${membersPath(org)}#invite`)
  await expect(addresses(page)).toBeFocused()
  await expectNoSeriousViolations(page)
  await page.locator('[data-invite-back]').click()
  await expect(invitePage(page)).toHaveCount(0)
  // Going back drops the fragment, so a reload does not open it again
  await expect(page).toHaveURL(`${stack.web}${membersPath(org)}`)
  await openInvite(page)
  await page.goBack()
  await expect(invitePage(page)).toHaveCount(0)
  await expect(memberRow(page, org.owner.userId)).toBeVisible()

  await addMember(org, 'editor@acme.test', 'editor')
  await signInAs(page, 'editor@acme.test', membersPath(org))
  await page.goto(`${membersPath(org)}#invite`)
  await expect(page.getByRole('status').filter({ hasText: en('web.settings.members.inviteNotAllowed') })).toBeVisible()
  await expect(invitePage(page)).toHaveCount(0)
})

test('several people at once see a spec first: their page leads to it, they may write in its project, and no two get the same link', async ({ page, browser, org, addMember, signInNew, consoleGuard }) => {
  consoleGuard.allow(/status of 409/)
  const client = platformClient(page.request)
  const project = await client.call('specs.projects.create', { params: { orgId: org.id }, body: { name: 'Shop', key: 'SHOP', visibility: 'private' } })
  const spec = await client.call('specs.specs.create', { params: { orgId: org.id, projectId: project.id }, body: { name: 'Checkout revamp', type: 'feature' } })
  await addMember(org, 'editor@acme.test', 'editor')
  const [priya, lena] = [`priya.shah-${randomBytes(3).toString('hex')}@example.test`, newEmail()]
  await page.goto(`${membersPath(org)}#invite`)

  // a list as a mail program copies it: chips at once, and the picture greets the first by name
  const preview = page.locator('[data-invite-preview]')
  await expect(preview).toContainText(en('web.settings.invite.preview.titleAll'))
  await addresses(page).fill(`Priya Shah <${priya}>; editor@acme.test; ${lena};`)
  await expect(page.locator('[data-invite-address]')).toHaveCount(3)
  await expect(addresses(page)).toHaveValue('')
  await expect(preview.getByRole('heading', { level: 2 }).first()).toHaveText(en('web.settings.invite.preview.title', { name: 'Priya' }))
  await expect(send(page)).toHaveText(en('web.settings.invite.send_other', { count: 3 }))

  // the project is private: nothing is offered by itself, and the form says what comes with the spec
  const first = page.getByLabel(en('web.settings.invite.start.title'))
  await expect(first).toHaveValue('')
  // left like this, they would find an empty page: it is said, also in the picture, and not of an administrator
  await expect(first).toHaveAccessibleDescription(en('web.settings.invite.start.closed'))
  await expect(page.locator('[data-invite-sees-nothing]')).toBeVisible()
  await expect(preview).toContainText(en('web.settings.invite.preview.empty'))
  await expectNoSeriousViolations(page)
  await roleCard(page, 'admin').click()
  await expect(page.locator('[data-invite-sees-nothing]')).toHaveCount(0)
  await expect(preview).toContainText(en('web.settings.invite.preview.nothing'))
  await roleCard(page, 'editor').click()
  await first.selectOption({ label: en('web.settings.invite.start.option', { name: 'Checkout revamp', place: 'Shop' }) })
  await expect(first).toHaveAccessibleDescription(en('web.settings.invite.start.writes', { place: 'Shop' }))
  await expect(preview).toContainText(en('web.home.welcome.spec.writes'))
  await roleCard(page, 'viewer').click()
  await expect(first).toHaveAccessibleDescription(en('web.settings.invite.start.reads', { place: 'Shop' }))
  await expect(preview).toContainText(en('web.home.welcome.spec.reads'))
  await roleCard(page, 'editor').click()
  await expectNoSeriousViolations(page)

  // two go out; who is a member already stays, with the reason
  await send(page).click()
  await expect(page.locator('[data-invite-sent="2"]')).toBeVisible()
  await expect(page.locator('[data-invite-address]')).toHaveCount(1)
  await expect(page.locator('[data-invite-refused]')).toHaveText(en('web.settings.invite.refused', { email: 'editor@acme.test', reason: en('web.settings.members.alreadyMember') }))
  await expectNoSeriousViolations(page)
  const links = await page.locator('[data-invitation-link]').evaluateAll(fields => fields.map(field => (field as HTMLInputElement).value))
  expect(new Set(links.map(tokenOf)).size).toBe(2)

  // Priya: the first page names who invited her and leads to the spec, where she can write
  const theirs = await browser.newContext()
  const guest = await theirs.newPage()
  const them = await signInNew(guest, priya, '/welcome')
  await guest.goto(links[0]!)
  await guest.getByRole('button', { name: en('web.invite.accept') }).click()
  await expect(guest).toHaveURL(url => url.pathname === `/o/${org.slug}/home`)
  await expect(guest.locator('[data-home-line]')).toHaveText(en('web.home.welcome.invitedBy', { name: 'Olivia Owner', org: org.name }))
  const card = guest.locator('[data-welcome="spec"]')
  await expect(card.getByRole('heading')).toHaveText('Checkout revamp')
  await expectNoSeriousViolations(guest)
  await card.getByRole('link', { name: en('web.home.welcome.spec.open') }).click()
  await expect(guest).toHaveURL(url => url.pathname.startsWith(`/o/${org.slug}/specs/SHOP/s/${spec.slug}`))
  await expect(guest.getByRole('heading', { name: 'Checkout revamp' }).first()).toBeVisible()
  const { items } = await client.call('specs.members.list', { params: { orgId: org.id, projectId: project.id } })
  expect(items.find(({ userId }) => userId === them.id)?.role).toBe('editor')
  await theirs.close()
})

test('a page out of Share: a viewer arrives on the page that was open, and reads whom to ask below it (QAL-1)', async ({ page, browser, org, signInNew }) => {
  const client = platformClient(page.request)
  const project = await client.call('specs.projects.create', { params: { orgId: org.id }, body: { name: 'Shop', key: 'SHOP', visibility: 'private' } })
  const doc = await client.call('specs.projectDocs.create', { params: { orgId: org.id, projectId: project.id }, body: { kind: 'product', name: 'on-one-page', title: 'The basket on one page' } })
  // the address that Share leads to; one that is no page of this organisation offers what every invitation offers, here nothing
  await page.goto(`${membersPath(org)}?show=00000000-0000-4000-8000-000000000000#invite`)
  const first = page.getByLabel(en('web.settings.invite.start.title'))
  await expect(invitePage(page)).toContainText(en('web.settings.invite.start.none'))
  await expect(first).toHaveCount(0)
  await page.goto(`${membersPath(org)}?show=${doc.id}#invite`)
  await page.reload()
  await expect(first.locator('option:checked')).toHaveText(en('web.settings.invite.start.option', { name: 'The basket on one page', place: 'Shop' }))
  await expect(page.locator('[data-invite-role="viewer"] input')).toBeChecked()
  await expect(first).toHaveAccessibleDescription(en('web.settings.invite.start.reads', { place: 'Shop' }))
  await expect(page.locator('[data-invite-preview]')).toContainText(en('web.home.welcome.spec.reads'))
  await expectNoSeriousViolations(page)
  const mara = newEmail()
  await addresses(page).fill(mara)
  await send(page).click()
  const link = await page.locator('[data-invitation-link]').inputValue()

  const theirs = await browser.newContext()
  const guest = await theirs.newPage()
  await signInNew(guest, mara, '/welcome')
  await guest.goto(link)
  await guest.getByRole('button', { name: en('web.invite.accept') }).click()
  const card = guest.locator('[data-welcome="document"]')
  await expect(card.getByRole('heading')).toHaveText('The basket on one page')
  await expectNoSeriousViolations(guest)
  // what they came for stands above the way to more rights
  const ask = guest.locator('section[aria-labelledby="ask-for-editor"]')
  await expect(ask).toBeVisible()
  expect((await card.boundingBox())!.y).toBeLessThan((await ask.boundingBox())!.y)
  await card.getByRole('link', { name: en('web.home.welcome.document.read') }).click()
  await expect(guest.getByRole('region', { name: 'The basket on one page' })).toBeVisible({ timeout: 30_000 })
  await theirs.close()

  // closing the form forgets the page
  await expect(page).toHaveURL(`${stack.web}${membersPath(org)}?show=${doc.id}#invite`)
  await page.reload()
  await expect(first.locator('option:checked')).toContainText('The basket on one page')
  await page.locator('[data-invite-back]').click()
  await expect(page).toHaveURL(`${stack.web}${membersPath(org)}`)
  await openInvite(page)
  await expect(page.locator('[data-invite-role="editor"] input')).toBeChecked()
  await expect(invitePage(page)).toContainText(en('web.settings.invite.start.none'))
})

test('links instead of emails: one for each address, and the server sends nothing', async ({ page, org }) => {
  await page.goto(`${membersPath(org)}#invite`)
  const bodies: unknown[] = []
  page.on('request', (request) => { if (request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/invitations')) bodies.push(request.postDataJSON()) })
  const [one, two] = [newEmail(), newEmail()]
  await addresses(page).fill(`${one}, ${two},`)
  await expect(page.locator('[data-invite-address]')).toHaveCount(2)
  await page.locator('[data-invite-links]').click()
  await expect(page.locator('[data-invite-sent="2"]')).toContainText(en('web.settings.invite.done.lineLinks'))
  await expect(page.locator('[data-invited][data-emailed="false"]')).toHaveCount(2)
  expect(bodies).toEqual([{ email: one, role: 'editor', sendEmail: false }, { email: two, role: 'editor', sendEmail: false }])
  await page.locator('[data-invite-more]').click()
  await expect(addresses(page)).toBeFocused()
  await expect(page.locator('[data-invite-address]')).toHaveCount(0)
})

test('the rows of a sheet are pasted: a department at once, all links copied together, and the plan’s seats say when it is full', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of 402/)
  await allowClipboard(page)
  await page.goto(`${membersPath(org)}#invite`)
  const people = Array.from({ length: 40 }, () => newEmail())
  await copyElsewhere(page, ['Name\tEmail\tDepartment', ...people.map((email, i) => `Person ${i}\t${email}\tSales`)].join('\r\n'))
  await addresses(page).focus()
  await page.keyboard.press('ControlOrMeta+V')
  await expect(page.locator('[data-invite-address]')).toHaveCount(40)
  await expect(addresses(page)).toHaveValue('')
  await expectNoSeriousViolations(page)

  await page.locator('[data-invite-links]').click()
  // the plan's seats end it: those who fit are invited, and the others stay in the field with the reason above them
  await expect(page.locator('[data-invite-sent]')).toBeVisible({ timeout: 30_000 })
  const sent = await page.locator('[data-invited]').count()
  expect(sent).toBeGreaterThan(1)
  await expect(page.locator('[data-invite-address]')).toHaveCount(40 - sent)
  await page.locator('[data-invite-copy-all]').getByRole('button', { name: en('web.settings.invite.done.copyAll') }).click()
  await expect(page.locator('[data-invite-copy-all] [role="status"]')).toHaveText(en('cloud.common.copied'))
  const lines = (await pasteElsewhere(page)).split(/\r?\n/)
  expect(lines.map(line => line.split('\t')[0])).toEqual(people.slice(0, sent))
  expect(new Set(lines.map(line => tokenOf(line.split('\t')[1]!))).size).toBe(sent)
  await expectNoSeriousViolations(page)
})

test('Invite: not-an-email sends nothing, a member is "already a member", the same email replaces its invitation, a double press sends one', async ({ page, org, addMember, consoleGuard }) => {
  consoleGuard.allow(/status of 409/)
  await addMember(org, 'editor@acme.test', 'editor')
  await page.goto(membersPath(org))
  const invites = countInvites(page, org)
  await openInvite(page)
  const email = addresses(page)
  const refused = page.locator('[data-invite-refused]')

  await send(page).click()
  await expect(email).toHaveAccessibleDescription(new RegExp(en('web.settings.members.emailRequired')))
  await expect(email).toBeFocused()
  await email.fill('not-an-email')
  await send(page).click()
  await expect(email).toHaveAttribute('aria-invalid', 'true')
  await expect(email).toHaveAccessibleDescription(new RegExp(en('web.settings.invite.notAnAddress')))
  expect(invites.count, 'no request for a bad email').toBe(0)

  // Case and spaces do not make another person (PLT-04 compares emails without case); Enter only makes a chip
  await email.fill('  Editor@ACME.test ')
  await expect(page.locator('[data-invite-address="Editor@ACME.test"]')).toBeVisible()
  await page.keyboard.press('Enter')
  expect(invites.count, 'Enter sends nothing').toBe(0)
  await send(page).click()
  await expect(refused).toContainText(en('web.settings.members.alreadyMember'))
  expect(invites.count).toBe(1)
  await page.getByRole('button', { name: en('web.settings.invite.remove', { email: 'Editor@ACME.test' }) }).click()
  await expect(refused).toHaveCount(0)
  await expect(email).toBeFocused()

  // The same address twice: the second replaces the first, one pending row
  const someone = newEmail()
  await email.fill(someone)
  await send(page).dblclick()
  await expect(page.locator(`[data-invited="${someone}"]`)).toBeVisible()
  expect(invites.count, 'a double press sends one').toBe(2)
  await page.locator('[data-invite-more]').click()
  await email.fill(someone.toUpperCase())
  await roleCard(page, 'viewer').click()
  await send(page).click()
  await expect(page.locator(`[data-invited="${someone.toUpperCase()}"]`)).toBeVisible()
  await page.getByRole('button', { name: en('web.settings.members.done') }).click()
  const rows = invitationsTable(page).locator('tr[data-row-key]')
  await expect(rows).toHaveCount(1)
  await expect(rows.first()).toContainText(someone.toUpperCase())
  await expect(rows.first()).toContainText(en('web.orgs.role.viewer'))
  const { items } = await platformClient(page.request).call('orgs.invitations.list', { params: { orgId: org.id }, query: { limit: 50 } })
  expect(items.map(i => [i.email.toLowerCase(), i.role])).toEqual([[someone, 'viewer']])
})

test('the limit of a minute is waited out by itself; that of an hour says when the others can go out, and Invite stays disabled', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of 429/)
  // The local stack multiplies every rate limit by PLATFORM_RATE_LIMIT_FACTOR (100, for WEB-11's suite), so the limits
  // are answered here the way the server answers them, with their Retry-After
  await page.goto(membersPath(org))
  const invites = countInvites(page, org)
  const waits = [2, 2_400]
  await page.route(`**/api/v1/orgs/${org.id}/invitations`, (route) => {
    const seconds = route.request().method() === 'POST' ? waits.shift() : undefined
    return seconds === undefined
      ? route.fallback()
      : route.fulfill({ status: 429, headers: { 'retry-after': `${seconds}`, 'content-type': 'application/json' }, body: JSON.stringify({ error: { code: 'rate_limited', message: 'Too many requests.', requestId: 'req_e2e_429', details: { retryAfterSeconds: seconds } } }) })
  })
  await openInvite(page)
  await addresses(page).fill(`${newEmail()}, ${newEmail()},`)
  await send(page).click()
  await expect(invitePage(page).getByRole('status').filter({ hasText: en('web.settings.invite.pausing', { done: 0, total: 2 }) })).toBeVisible()
  const wait = invitePage(page).getByRole('alert')
  await expect(wait).toContainText(en('web.settings.invite.wait', { time: '' }).split('.')[0]!)
  await expect(page.locator('[data-invite-address]'), 'both stay in the field').toHaveCount(2)
  await expect(send(page)).toBeDisabled()
  await send(page).click({ force: true })
  expect(invites.count, 'nothing more is sent while it waits').toBe(2)
  await expectNoSeriousViolations(page)
})

test.describe('at 390 px', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('the Members page, Invite people and a confirmation pass axe; wide-only columns fold into the name', async ({ page, org, addMember }) => {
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
    expect(await page.evaluate(() => document.documentElement.scrollWidth), 'nothing wider than the phone').toBeLessThanOrEqual(390)
    await page.locator('[data-invite-back]').click()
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
  // 'person' finds 50 on the first page too: the list without a search comes a moment later, and would begin anew under "Load more"
  const everybody = page.waitForResponse((one) => /\/members\?/.test(one.url()) && !/[?&](q|role)=/.test(one.url()))
  await search.clear()
  await everybody
  await expect(rows).toHaveCount(50)
  const more = page.getByRole('button', { name: en('web.settings.table.loadMore') })
  // Load more with the keyboard: the new rows push the button out of sight, so the first of them has the focus
  // (focus-new-lines.ts). The button is never `disabled`, which would drop the focus to the page. The last page takes
  // the button away: the first new row has the focus then too
  await more.focus()
  await page.keyboard.press('Enter')
  await expect(rows).toHaveCount(100)
  await expect(rows.nth(50)).toBeFocused()
  await expect(rows.nth(50)).toHaveAttribute('tabindex', '0')
  await expect(more).not.toHaveAttribute('disabled')
  await more.focus()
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
  const own = memberRow(page, org.owner.userId).getByRole('button', { name: en('web.settings.members.leave') })
  await own.focus()
  await page.keyboard.press('Enter')
  const dialog = page.locator('[data-settings-dialog="leave"]')
  await expect(dialog).toBeVisible()
  // Tab never reaches the page behind the modal dialog (it is inert): the focus is in the dialog, or has left the
  // document for the browser's own controls after the last button
  for (let i = 0; i < 8; i++) {
    await page.keyboard.press('Tab')
    expect(await dialog.evaluate(d => d.contains(document.activeElement) || document.activeElement === document.body || document.activeElement === null)).toBe(true)
  }
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(own).toBeFocused()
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
