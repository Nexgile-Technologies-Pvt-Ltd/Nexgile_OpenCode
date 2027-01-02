/**
 * Own roles (CTL-3, docs/cloud/roles.md) in the browser: Settings > Roles, "What may this person do?" and the buttons of the web app that follow the rights.
 * What a right opens inside of a workspace is `roles-in-a-workspace.e2e.ts`; every route with and without each right is in platform-api's tests.
 *
 * - the normal way: make a role from Editor, turn rights on and off with what goes along, save, give it to a person, a group and a service token, see what
 *   the person may do and through what, take it away, delete it with another role in its place; light and dark, 1440 to 360 pixels, axe;
 * - who sees what: an admin, somebody who manages roles only through an own role and cannot give what they do not have, an editor, another organisation;
 * - a changed role holds in a page that is open, without loading it again;
 * - two people at one role; a role deleted meanwhile; two presses; what is not saved is not lost on the page and is asked about when it is left;
 * - an answer that fails, and a line that is cut while saving;
 * - names that are long, written from right to left or look like HTML; 200 roles; 1,000 people with one role;
 * - with the keyboard only, at a zoom of 200 %;
 * - the switch off: no page, and the page of the members as before.
 */
import type { Locator, Page } from '@playwright/test'
import { OWN_ROLE_LIMITS, RIGHT_IDS, type RightId } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from './support/axe.ts'
import { seedPeople } from './support/budgets.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { chooseForMember } from './support/member-row.ts'
import { localStack } from './support/notifications.ts'
import { signedInRequestContext, signInEnds } from './support/people.ts'
import { budgetCounts, percentile, pressToShown } from './support/perf.ts'
import { platformClient } from './support/platform.ts'
import { giveRole, makeGroup, makeRole, rolesOn } from './support/roles.ts'
import { en } from './support/session-checks.ts'
import { sideways } from './support/sideways.ts'

test.skip(!localStack(), 'needs the local stack: its scripts set the switch')

const r = (key: string, values?: Record<string, string | number>) => en(`web.roles.${key}`, values)
const nameOf = (right: RightId) => r(`right.${right}.name`)
const rolesPage = (org: TestOrg, role?: string) => `/o/${org.slug}/settings/roles${role ? `?role=${role}` : ''}`
const card = (page: Page) => page.locator('[data-role-card]')
const right = (page: Page, id: RightId) => card(page).locator(`[data-role-right="${id}"]`)
const toggle = (page: Page, id: RightId) => right(page, id).getByRole('switch')
const save = (page: Page) => page.locator('[data-role-save]')
const holders = (page: Page) => page.locator('[data-role-holders]')
const person = (page: Page) => page.locator('[data-role-person]')
const dialog = (page: Page, name: string) => page.locator(`dialog[data-settings-dialog="${name}"]`)
const notice = (page: Page) => page.locator('[data-roles-notice]')
const link = (page: Page, name: string) => page.locator('[data-role-list]').getByRole('link', { name })
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })
const fits = async (page: Page) => expect(await sideways(page)).toEqual([])

async function openRoles(page: Page, org: TestOrg, role?: string): Promise<void> {
  await expect(async () => {
    await page.goto(rolesPage(org, role))
    await expect(card(page)).toBeVisible({ timeout: 5_000 })
  }).toPass({ timeout: 40_000 })
}

const listed = (page: Page, org: TestOrg) => platformClient(page.request).call('roles.list', { params: { orgId: org.id } })

test('an owner puts a role together, gives it, sees what somebody may do through it, and deletes it with another in its place', async ({ page, org, addMember }) => {
  test.setTimeout(200_000)
  const eddie = await addMember(org, 'editor@acme.test', 'editor')
  const [mia, victor] = [await addMember(org, 'member@acme.test', 'editor'), await addMember(org, 'viewer@acme.test', 'viewer')]
  await rolesOn(org)
  const client = platformClient(page.request)
  await makeGroup(client, org, 'Release', [mia, victor])
  await client.call('orgs.apiTokens.create', { params: { orgId: org.id }, body: { name: 'deploy-bot', scopes: ['workspaces:read'], role: 'viewer', expiresInDays: 30 } })
  await openRoles(page, org)

  // nothing of their own yet: Editor, to look at
  await expect(page.locator('[data-roles-none]')).toHaveText(r('list.none'))
  await expect(card(page)).toHaveAttribute('data-role-card', 'editor')
  await expect(card(page).getByRole('switch')).toHaveCount(0)
  await expect(holders(page)).toContainText('Eddie Editor')
  await expect(person(page)).toContainText(r('person.title', { name: 'Eddie Editor' }))
  await expectNoSeriousViolations(page)
  await shot(page, 'built-in')

  await page.locator('[data-role-new]').click()
  const making = dialog(page, 'role-new')
  await expect(making.locator('[data-role-from]')).toHaveValue('editor')
  await making.locator('[data-role-create]').click()
  await expect(making).toContainText(r('problem.name'))
  await expect(making.locator('[data-role-name]')).toBeFocused()
  await making.locator('[data-role-name]').fill('owner')
  await expect(making).toContainText(r('problem.nameTaken'))
  await making.locator('[data-role-name]').fill('Release lead')
  await making.locator('[data-role-description]').fill('May merge and start releases. Changes no settings.')
  await making.locator('[data-role-from]').selectOption('viewer')
  await expect(making.locator('[data-role-start]')).toHaveText(r('new.starts_other', { count: 0 }))
  await expectNoSeriousViolations(page)
  await shot(page, 'new-role')
  await making.locator('[data-role-create]').click()
  await expect(making).toHaveCount(0)
  await expect(notice(page)).toHaveText(r('new.made', { role: 'Release lead' }))
  await expect(link(page, 'Release lead')).toHaveAttribute('aria-current', 'true')
  await expect(card(page)).toContainText(r('card.madeFrom', { role: en('web.orgs.role.viewer') }))
  const id = (await listed(page, org)).own[0]!.id
  await expect(page).toHaveURL(new RegExp(`role=${id}$`))

  // Merge takes Approve along, and Approve off takes Merge off
  await expect(save(page)).toBeDisabled()
  await toggle(page, 'cowork.merge').click()
  await expect(toggle(page, 'cowork.approve')).toBeChecked()
  await expect(page.locator('[data-role-along]')).toHaveText(r('rights.turnedOnToo_one', { rights: '“Approve”', right: 'Merge' }))
  await toggle(page, 'cowork.approve').click()
  await expect(toggle(page, 'cowork.merge')).not.toBeChecked()
  await toggle(page, 'cowork.merge').click()
  await toggle(page, 'cowork.comment').click()
  await toggle(page, 'cowork.threads.start').click()
  await save(page).click()
  await expect(page.locator('[data-role-saved]')).toHaveText(r('card.savedForNobody'))
  await expect(save(page)).toBeDisabled()
  expect((await listed(page, org)).own[0]!.rights).toEqual(['cowork.threads.start', 'cowork.comment', 'cowork.approve', 'cowork.merge'])

  // to a person, a group and a program in one step
  await page.locator('[data-role-give]').click()
  const giving = dialog(page, 'role-give')
  await giving.locator('[data-role-give-confirm]').click()
  await expect(giving).toContainText(r('give.missing'))
  await giving.locator('[data-role-give-search]').fill('eddie')
  await expect(giving.locator('[data-role-candidate]')).toHaveCount(1)
  await giving.locator(`[data-role-candidate="person:${eddie}"]`).check()
  await expect(giving.locator('[data-role-only]')).toBeVisible()
  await giving.locator('[data-role-give-search]').fill('release')
  await giving.locator('[data-role-candidate^="group:"]').check()
  // "This role only" is for people
  await expect(giving.locator('[data-role-only]')).toHaveCount(0)
  await giving.locator('[data-role-give-search]').fill('deploy')
  await giving.locator('[data-role-candidate^="token:"]').check()
  await expect(giving.locator('[data-role-chosen]')).toHaveAttribute('data-role-chosen', '3')
  await expectNoSeriousViolations(page)
  await shot(page, 'give')
  await giving.locator('[data-role-give-confirm]').click()
  await expect(giving).toHaveCount(0)
  await expect(notice(page)).toHaveText(r('give.done_other', { count: 3, role: 'Release lead' }))
  await expect(holders(page).locator('[data-role-holder]')).toHaveCount(3)
  await expect(holders(page)).toContainText(r('holder.group_other', { count: 2 }))
  await expect(link(page, 'Release lead')).toContainText('3')

  // what Eddie may do and through what
  await holders(page).locator(`[data-role-holder="person:${eddie}"] [data-role-holder-rights]`).click()
  const eddies = person(page).locator('[data-person-rights]')
  await expect(eddies.locator('[data-person-right="cowork.merge"]')).toContainText('Editor and Release lead')
  await person(page).locator('[data-person-rights-group="money"] summary').click()
  await expect(eddies.locator('[data-person-right="budgets.manage"]')).toContainText(r('person.no'))
  await person(page).locator('[data-role-person-other]').click()
  await person(page).getByRole('combobox').fill('Victor')
  await person(page).getByRole('option').first().click()
  await expect(person(page)).toContainText(r('person.title', { name: 'Victor Viewer' }))
  await expect(person(page).locator('[data-person-right="cowork.merge"]')).toContainText(r('person.throughGroup', { role: 'Release lead', group: 'Release' }))
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
    await shot(page, `roles-${colorScheme}`)
  }
  for (const width of [1440, 1024, 768, 390, 360]) {
    await page.setViewportSize({ width, height: 844 })
    await expect(card(page)).toBeVisible()
    await fits(page)
    if (width === 390) await expectNoSeriousViolations(page)
    await shot(page, `roles-${width}`)
  }
  await page.locator('[data-role-choose]').selectOption('owner')
  await expect(card(page)).toHaveAttribute('data-role-card', 'owner')
  await page.goBack()
  await expect(card(page)).toHaveAttribute('data-role-card', id)
  await page.setViewportSize({ width: 1440, height: 900 })

  // the members page says the same
  await page.goto(`/o/${org.slug}/settings/members`)
  const row = page.locator('tr, li').filter({ has: page.locator('[data-member-name]', { hasText: 'Eddie Editor' }) }).first()
  await expect(row.locator('[data-member-own-role]')).toHaveText('Release lead')
  await chooseForMember(row, 'may-do', row.locator('[data-member-may-do]'))
  await expect(dialog(page, 'person-rights').locator('[data-person-right="cowork.merge"]')).toContainText('Release lead')
  await expectNoSeriousViolations(page)
  await shot(page, 'members-may-do')
  await page.keyboard.press('Escape')
  await expect(row.locator('[data-member-may-do], [data-people-menu]')).toBeFocused()

  // take it from the token, then delete it: who has it gets another one
  await openRoles(page, org, id)
  await holders(page).locator('[data-role-holder^="token:"] [data-role-take]').click()
  await dialog(page, 'role-take').getByRole('button', { name: r('take.confirm') }).click()
  await expect(notice(page)).toHaveText(r('take.done', { role: 'Release lead', name: 'deploy-bot' }))
  await expect(holders(page).locator('[data-role-holder]')).toHaveCount(2)
  const other = await makeRole(client, org, { name: 'Reviewer', rights: ['cowork.comment', 'cowork.approve'] })
  await page.reload()
  await page.locator('[data-role-delete]').click()
  const deleting = dialog(page, 'role-delete')
  await deleting.locator('[data-role-delete-confirm]').click()
  await expect(deleting).toContainText(r('delete.missing'))
  await deleting.locator('[data-role-instead]').selectOption(other.id)
  await expectNoSeriousViolations(page)
  await shot(page, 'delete')
  await deleting.locator('[data-role-delete-confirm]').click()
  await expect(notice(page)).toHaveText(r('delete.done', { role: 'Release lead' }))
  await expect(card(page)).toHaveAttribute('data-role-card', other.id)
  await expect(holders(page).locator('[data-role-holder]')).toHaveCount(2)
})

test('who may do what: an admin; somebody who manages roles only through an own role gives nothing that they do not have; an editor and another organisation see nothing', async ({ page, org, addMember, signInAs, browser, consoleGuard }) => {
  test.setTimeout(150_000)
  consoleGuard.allow(/status of (403|404)/)
  await addMember(org, 'admin@acme.test', 'admin')
  const eddie = await addMember(org, 'editor@acme.test', 'editor')
  await addMember(org, 'member@acme.test', 'editor')
  await rolesOn(org)
  const client = platformClient(page.request)
  const keeper = await makeRole(client, org, { name: 'Keeper of roles', rights: ['roles.manage', 'usage.read'] })
  const strong = await makeRole(client, org, { name: 'Treasurer', rights: ['budgets.manage'] })
  await giveRole(client, org, keeper.id, [eddie])

  const admin = await (await browser.newContext()).newPage()
  await signInAs(admin, 'admin@acme.test')
  await openRoles(admin, org, strong.id)
  await expect(admin.locator('[data-role-right-locked]')).toHaveCount(0)
  await expect(admin.locator('[data-role-give]')).toBeEnabled()
  await admin.context().close()

  const context = await browser.newContext()
  const eddies = await context.newPage()
  await signInAs(eddies, 'editor@acme.test')
  await openRoles(eddies, org, strong.id)
  // Use is theirs, Change budgets not: it can only be turned off, and the role cannot be given
  await expect(right(eddies, 'budgets.manage')).toContainText(r('rights.notYours'))
  await expect(toggle(eddies, 'budgets.manage')).toBeChecked()
  await expect(right(eddies, 'audit.read').locator('[data-role-right-locked]')).toBeVisible()
  await expect(right(eddies, 'audit.read').getByRole('switch')).toHaveCount(0)
  await expect(eddies.locator('[data-role-give]')).toBeDisabled()
  await expect(eddies.locator('[data-role-give-lacked]')).toContainText('Change budgets')
  await expectNoSeriousViolations(eddies)
  await shot(eddies, 'keeper')
  // turned off and on again before it is saved: nothing is given
  await toggle(eddies, 'budgets.manage').click()
  await toggle(eddies, 'budgets.manage').click()
  await expect(save(eddies)).toBeDisabled()
  // a new role leaves out what they do not have
  await eddies.locator('[data-role-new]').click()
  await dialog(eddies, 'role-new').locator('[data-role-from]').selectOption('admin')
  await expect(dialog(eddies, 'role-new').locator('[data-role-start]')).toContainText('Read the audit log')
  await dialog(eddies, 'role-new').locator('[data-role-name]').fill('Copy of admin')
  await dialog(eddies, 'role-new').locator('[data-role-create]').click()
  await expect(dialog(eddies, 'role-new')).toHaveCount(0)
  const copy = (await listed(page, org)).own.find(role => role.name === 'Copy of admin')!
  expect(copy.rights).not.toContain('audit.read')
  expect(copy.rights).toContain('roles.manage')
  // and the platform refuses it, however it is asked
  const api = platformClient(eddies.request)
  await expect(giveRole(api, org, strong.id, [eddie])).rejects.toMatchObject({ status: 403 })
  await expect(makeRole(api, org, { name: 'Sly', rights: ['audit.read'] })).rejects.toMatchObject({ status: 403 })
  await expect(api.call('roles.update', { params: { orgId: org.id, roleId: keeper.id }, body: { expectedVersion: keeper.version, rights: [...keeper.rights, 'audit.read'] as RightId[] } })).rejects.toMatchObject({ status: 403 })

  // the role is taken away while the page is open: the next press says so, and the page is gone from the menu
  const grant = (await client.call('roles.holders', { params: { orgId: org.id, roleId: keeper.id }, query: {} })).items[0]!.grantId!
  await client.call('roles.take', { params: { orgId: org.id, roleId: keeper.id, grantId: grant } })
  await expect(eddies.getByRole('link', { name: r('title'), exact: true })).toHaveCount(0, { timeout: 60_000 })
  await context.close()

  const mias = await browser.newContext()
  const mia = await mias.newPage()
  await signInAs(mia, 'member@acme.test')
  await mia.goto(rolesPage(org))
  await expect(mia.getByRole('heading', { level: 1, name: en('web.settings.notAllowedTitle') })).toBeVisible()
  await expect(card(mia)).toHaveCount(0)
  await mia.goto(`/o/${org.slug}/settings/members`)
  // of themselves they see it, of others not
  await expect(mia.locator('[data-member-may-do]')).toHaveCount(1)
  await expect(platformClient(mia.request).call('orgs.members.rights', { params: { orgId: org.id, userId: eddie } })).rejects.toMatchObject({ status: 403 })
  await expect(listed(mia, org)).rejects.toMatchObject({ status: 403 })
  await mias.close()

  const grace = await signedInRequestContext('owner@globex.test')
  await expect(platformClient(grace.request).call('roles.list', { params: { orgId: org.id } })).rejects.toMatchObject({ status: 404 })
  await grace.request.dispose()
})

test('a changed role holds in a page that is open: its menu and its buttons follow without loading it again', async ({ page, org, addMember, signInAs, browser }) => {
  test.setTimeout(150_000)
  const victor = await addMember(org, 'viewer@acme.test', 'viewer')
  await rolesOn(org)
  const client = platformClient(page.request)
  const role = await makeRole(client, org, { name: 'Outside help', rights: ['usage.read'] })
  await giveRole(client, org, role.id, [victor])
  const context = await browser.newContext()
  const theirs = await context.newPage()
  await signInAs(theirs, 'viewer@acme.test')
  await theirs.goto(`/o/${org.slug}/settings/members`)
  const audit = theirs.getByRole('link', { name: en('web.settings.audit.title'), exact: true })
  await expect(theirs.locator('[data-member-name]').first()).toBeVisible()
  await expect(audit).toHaveCount(0)
  await expect(theirs.locator('[data-invite-button]')).toHaveCount(0)

  await openRoles(page, org, role.id)
  await toggle(page, 'audit.read').click()
  await toggle(page, 'people.invite').click()
  await save(page).click()
  await expect(page.locator('[data-role-saved]')).toContainText('1 person')
  const saved = Date.now()
  await expect(audit).toBeVisible({ timeout: 60_000 })
  await expect(theirs.locator('[data-invite-button]')).toBeVisible()
  console.log(`[roles] a new right was there in an open page after ${Date.now() - saved} ms`)

  await toggle(page, 'audit.read').click()
  await toggle(page, 'people.invite').click()
  await save(page).click()
  const taken = Date.now()
  await expect(audit).toHaveCount(0, { timeout: 60_000 })
  await expect(theirs.locator('[data-invite-button]')).toHaveCount(0)
  console.log(`[roles] a right taken away was gone from an open page after ${Date.now() - taken} ms`)
  await context.close()
})

test('two people at one role: the second is told who changed it and loses nothing; a role deleted meanwhile; two presses make one; what is not saved is asked about', async ({ page, org, addMember, consoleGuard }) => {
  test.setTimeout(150_000)
  consoleGuard.allow(/status of (404|409)/)
  await addMember(org, 'admin@acme.test', 'admin')
  await rolesOn(org)
  const client = platformClient(page.request)
  const [lead, help] = [await makeRole(client, org, { name: 'Release lead', rights: ['cowork.merge'] }), await makeRole(client, org, { name: 'Outside help', rights: [] })]
  await openRoles(page, org, lead.id)
  // two presses at once
  await page.locator('[data-role-new]').click()
  await dialog(page, 'role-new').locator('[data-role-name]').fill('Twice')
  await dialog(page, 'role-new').locator('[data-role-create]').evaluate((button: HTMLButtonElement) => { button.click(); button.click() })
  await expect(dialog(page, 'role-new')).toHaveCount(0)
  expect((await listed(page, org)).own.filter(role => role.name === 'Twice')).toHaveLength(1)

  // what is changed stays with its role while another one is looked at
  await link(page, 'Release lead').click()
  await card(page).locator('[data-role-description]').fill('Mine')
  await toggle(page, 'cowork.terminal').click()
  await link(page, 'Outside help').click()
  await expect(card(page)).toHaveAttribute('data-role-card', help.id)
  await expect(link(page, 'Release lead').locator('[data-role-unsaved]')).toBeAttached()
  await link(page, 'Release lead').click()
  await expect(card(page).locator('[data-role-description]')).toHaveValue('Mine')

  // Adam saves first: a new name, and one right less
  const adam = await signedInRequestContext('admin@acme.test')
  const adams = platformClient(adam.request)
  const theirs = await adams.call('roles.update', { params: { orgId: org.id, roleId: lead.id }, body: { expectedVersion: lead.version, name: 'Release captain', rights: ['cowork.approve', 'usage.read'] } })
  await save(page).click()
  const conflict = page.locator('[data-role-conflict]')
  await expect(conflict).toContainText(r('card.changedBy', { name: 'Adam Admin' }))
  await expect(save(page)).toBeDisabled()
  await expectNoSeriousViolations(page)
  await shot(page, 'conflict')
  await page.locator('[data-role-keep-mine]').click()
  await expect(conflict).toHaveCount(0)
  await expect(card(page).locator('[data-role-name]')).toHaveValue('Release captain')
  await expect(card(page).locator('[data-role-description]')).toHaveValue('Mine')
  await expect(toggle(page, 'cowork.merge')).not.toBeChecked()
  await expect(toggle(page, 'usage.read')).toBeChecked()
  await expect(toggle(page, 'cowork.terminal')).toBeChecked()
  await save(page).click()
  await expect(page.locator('[data-role-saved]')).toHaveText(r('card.savedForNobody'))
  expect((await listed(page, org)).own.find(role => role.id === lead.id)).toMatchObject({ version: theirs.version + 1, name: 'Release captain', description: 'Mine', rights: ['cowork.approve', 'cowork.terminal', 'usage.read'] })

  // leaving with something unsaved is asked about
  await card(page).locator('[data-role-description]').fill('Not saved')
  await page.getByRole('link', { name: en('web.settings.members.title'), exact: true }).first().click()
  const leaving = page.locator('dialog', { hasText: r('unsaved') })
  await expect(leaving).toBeVisible()
  await expectNoSeriousViolations(page)
  await page.keyboard.press('Escape')
  await expect(card(page).locator('[data-role-description]')).toHaveValue('Not saved')
  // on a phone the menu is a field
  await page.setViewportSize({ width: 390, height: 844 })
  const menu = page.getByLabel(en('web.settings.pickerLabel'), { exact: true })
  await menu.selectOption('members')
  await expect(leaving).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(menu).toHaveValue('roles')
  await expect(card(page).locator('[data-role-description]')).toHaveValue('Not saved')
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.locator('[data-role-discard]').click()
  await expect(card(page).locator('[data-role-description]')).toHaveValue('Mine')

  // Adam deletes the role that is open here
  const now = (await listed(page, org)).own.find(role => role.id === lead.id)!
  await adams.call('roles.delete', { params: { orgId: org.id, roleId: lead.id }, query: { expectedVersion: now.version } })
  await adam.request.dispose()
  await card(page).locator('[data-role-description]').fill('Too late')
  await save(page).click()
  await expect(page.getByText(r('goneRole'))).toBeVisible()
  await expect(link(page, 'Release captain')).toHaveCount(0)
})

test('an answer that fails says so and can be asked again; a line that is cut while saving, and a sign-in that ends, lose nothing', async ({ page, org, signInAs, consoleGuard }) => {
  consoleGuard.allow(/status of 401/)
  consoleGuard.allow(/status of 503/)
  consoleGuard.allow(/ERR_FAILED|NetworkError|access control checks|Load failed/i)
  await rolesOn(org)
  const role = await makeRole(platformClient(page.request), org, { name: 'Release lead', rights: [] })
  await openRoles(page, org, role.id)
  const isList = (url: URL) => url.pathname === `/api/v1/orgs/${org.id}/roles`
  await page.route(isList, route => route.fulfill({ status: 503, json: { error: { code: 'unavailable', message: 'Not now.', requestId: 'r-1' } } }))
  await page.reload()
  const failed = page.locator('[data-load-failed="roles"]')
  await expect(failed).toBeVisible({ timeout: 20_000 })
  await expectNoSeriousViolations(page)
  await page.unroute(isList)
  await failed.getByRole('button').click()
  await expect(card(page)).toBeVisible()

  const isOne = (url: URL) => url.pathname === `/api/v1/orgs/${org.id}/roles/${role.id}`
  await toggle(page, 'cowork.comment').click()
  await page.route(isOne, route => route.abort())
  await save(page).click()
  await expect(card(page).getByRole('alert')).toBeVisible({ timeout: 20_000 })
  await expect(toggle(page, 'cowork.comment')).toBeChecked()
  await page.unroute(isOne)
  await save(page).click()
  await expect(page.locator('[data-role-saved]')).toHaveText(r('card.savedForNobody'))
  expect((await listed(page, org)).own[0]!.rights).toEqual(['cowork.comment'])

  // the sign-in ends while it is changed: nothing is saved, and signed in again the words can be put back
  const words = 'Merges what was approved, and looks after the day of the release.'
  await card(page).locator('[data-role-description]').fill(words)
  const { pathname, search } = new URL(page.url())
  await signInEnds(page, save(page))
  await signInAs(page, org.owner.email, `${pathname}${search}`)
  const kept = page.locator('[data-kept-typing]')
  await expect(kept.locator('[data-kept-words]')).toHaveText([words])
  await expect(card(page).locator('[data-role-description]')).toHaveValue('')
  await kept.getByRole('button', { name: en('web.keptTyping.putBack'), exact: true }).click()
  await expect(card(page).locator('[data-role-description]')).toHaveValue(words)
  await expect(kept).toHaveCount(0)
  await save(page).click()
  await expect(page.locator('[data-role-saved]')).toHaveText(r('card.savedForNobody'))
  expect((await listed(page, org)).own[0]!.description).toBe(words)
})

test('@speed names of every kind, 200 roles and 1,000 people with one of them', async ({ page, org }) => {
  test.setTimeout(200_000)
  await rolesOn(org)
  const client = platformClient(page.request)
  const names = ['Zoë Größenwahn 🚀', 'ראובן כהן', '<b>Bold</b> & Partner', 'A'.repeat(OWN_ROLE_LIMITS.name)]
  for (const name of names) await makeRole(client, org, { name, description: name, rights: ['cowork.comment'] })
  for (let i = names.length; i < OWN_ROLE_LIMITS.roles; i += 20) await Promise.all(Array.from({ length: Math.min(20, OWN_ROLE_LIMITS.roles - i) }, (_, n) => makeRole(client, org, { name: `Role ${i + n}`, rights: i + n === 100 ? [...RIGHT_IDS] : [] })))
  await seedPeople(org, 1_000)
  const people: string[] = []
  for (let cursor: string | undefined; ;) {
    const answer = await client.call('orgs.members.list', { params: { orgId: org.id }, query: { limit: 100, ...(cursor ? { cursor } : {}) } })
    people.push(...answer.items.filter(member => member.displayName?.startsWith('Person ')).map(member => member.userId))
    if (!answer.nextCursor) break
    cursor = answer.nextCursor
  }
  expect(people).toHaveLength(1_000)
  const all = (await listed(page, org)).own
  const popular = all.find(role => role.name === 'Role 100')!
  for (let i = 0; i < people.length; i += OWN_ROLE_LIMITS.give) await giveRole(client, org, popular.id, people.slice(i, i + OWN_ROLE_LIMITS.give))

  await openRoles(page, org, popular.id)
  await expect(page.locator('[data-role-new]')).toBeDisabled()
  await expect(page.getByText(r('full', { max: OWN_ROLE_LIMITS.roles }))).toBeVisible()
  await expect(holders(page).locator('[data-role-holders-count]')).toHaveText('1,000')
  await expect(holders(page).locator('[data-role-holder]')).toHaveCount(OWN_ROLE_LIMITS.page)
  await holders(page).locator('[data-role-holders-more]').click()
  // the last row of the first page comes once more with the second, which shows whether one before it was taken away
  await expect(holders(page).locator('[data-role-holder]')).toHaveCount(2 * OWN_ROLE_LIMITS.page - 1)
  // the three cards are narrow beside each other: no field stands out over its card
  for (const width of [1024, 1280, 1440]) {
    await page.setViewportSize({ width, height: 800 })
    expect(await page.locator('[data-role-list], [data-role-holders], [data-role-card]').evaluateAll((cards) => cards.flatMap((one) => [...one.querySelectorAll('input')].filter((field) => {
      const [inside, around] = [field.getBoundingClientRect(), one.getBoundingClientRect()]
      return inside.width > 0 && (inside.left < around.left || inside.right > around.right)
    }).map((field) => field.getAttribute('aria-label')))), `fields that stand out at ${width} pixels`).toEqual([])
  }
  await page.setViewportSize({ width: 1280, height: 800 })
  await holders(page).getByRole('searchbox').fill('person 0777')
  await expect(holders(page).locator('[data-role-holder]')).toHaveCount(1)
  await holders(page).getByRole('searchbox').fill('nobody at all')
  await expect(holders(page).locator('[data-role-nobody]')).toHaveText(r('holders.nobodyFound'))
  await page.locator('[data-role-list]').getByRole('searchbox').fill('größen')
  await expect(page.locator('[data-role-list] [data-role-link]:not([data-role-link="owner"], [data-role-link="admin"], [data-role-link="editor"], [data-role-link="viewer"], [data-role-link="auditor"], [data-role-link="studio_approver"])')).toHaveCount(1)
  await page.locator('[data-role-list]').getByRole('searchbox').fill('')
  for (const name of names) {
    await openRoles(page, org, all.find(role => role.name === name)!.id)
    await expect(card(page).locator('[data-role-name]')).toHaveValue(name)
    await fits(page)
    await page.setViewportSize({ width: 360, height: 780 })
    await fits(page)
    if (name === names[3]) await shot(page, 'long-name-360')
    await page.setViewportSize({ width: 1280, height: 800 })
  }

  // saved for 1,000 people
  await openRoles(page, org, popular.id)
  await toggle(page, 'audit.read').click()
  const pressed = Date.now()
  await save(page).click()
  await expect(page.locator('[data-role-saved]')).toContainText('1,000')
  const took = Date.now() - pressed
  const times: number[] = []
  for (let i = 0; i < 10; i++) {
    await page.locator(`a[href="/o/${org.slug}/settings/general"]`).first().click()
    await expect(card(page)).toHaveCount(0)
    times.push(await pressToShown(page, `a[href="${rolesPage(org)}"]`, '[data-role-link]', 206))
  }
  const p95 = percentile(times, 0.95)
  console.log(`[roles] saved for 1,000 people in ${took} ms; from the press in the menu to 200 roles: p50 ${percentile(times, 0.5)} ms, p95 ${p95} ms`)
  if (await budgetCounts(page)) {
    expect(p95).toBeLessThan(1_000)
    expect(took).toBeLessThan(3_000)
  }
})

test('with the keyboard only, at a browser zoom of 200 %: make, change, give and delete; the focus is seen and never lost', async ({ page, org, addMember }) => {
  test.setTimeout(150_000)
  await addMember(org, 'member@acme.test', 'editor')
  await rolesOn(org)
  // 1280 by 800 at 200 %
  await page.setViewportSize({ width: 640, height: 400 })
  await openRoles(page, org)
  await fits(page)
  const focused = page.locator(':focus')
  /** Tab until `wanted` has the focus. */
  const tabTo = async (wanted: Locator, key = 'Tab') => {
    for (let i = 0; i < 140; i++) {
      if (await wanted.evaluate(el => el === document.activeElement).catch(() => false)) return
      await page.keyboard.press(key)
    }
    await expect(wanted).toBeFocused()
  }
  await tabTo(page.locator('[data-role-new]'))
  await expect(focused).toBeInViewport()
  await page.keyboard.press('Enter')
  await tabTo(dialog(page, 'role-new').locator('[data-role-name]'))
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-role-new]')).toBeFocused()
  await page.keyboard.press('Enter')
  await tabTo(dialog(page, 'role-new').locator('[data-role-name]'))
  await page.keyboard.type('Reviewer')
  await page.keyboard.press('Enter')
  await expect(dialog(page, 'role-new')).toHaveCount(0)
  await expect(card(page).locator('[data-role-name]')).toHaveValue('Reviewer')

  await tabTo(toggle(page, 'cowork.merge'))
  await expect(focused).toBeInViewport()
  await expect(focused).toHaveAccessibleName('Merge')
  await page.keyboard.press('Space')
  await tabTo(save(page), 'Shift+Tab')
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-role-saved]')).toHaveText(r('card.savedForNobody'))
  await expect(save(page)).toBeFocused()

  await tabTo(page.locator('[data-role-give]'))
  await page.keyboard.press('Enter')
  await tabTo(dialog(page, 'role-give').locator('[data-role-give-search]'))
  await page.keyboard.type('mia')
  await expect(dialog(page, 'role-give').locator('[data-role-candidate]')).toHaveCount(1)
  await tabTo(dialog(page, 'role-give').locator('[data-role-candidate]'))
  await page.keyboard.press('Space')
  await tabTo(dialog(page, 'role-give').locator('[data-role-give-confirm]'))
  await expect(focused).toBeInViewport()
  await fits(page)
  await page.keyboard.press('Enter')
  await expect(dialog(page, 'role-give')).toHaveCount(0)
  await expect(holders(page)).toContainText('Mia Member')
  await expect(page.locator('[data-role-give]')).toBeFocused()

  await tabTo(page.locator('[data-role-delete]'), 'Shift+Tab')
  await page.keyboard.press('Enter')
  await tabTo(dialog(page, 'role-delete').locator('[data-role-instead]'))
  await dialog(page, 'role-delete').locator('[data-role-instead]').selectOption('nothing')
  await tabTo(dialog(page, 'role-delete').locator('[data-role-delete-confirm]'))
  await page.keyboard.press('Enter')
  await expect(notice(page)).toHaveText(r('delete.done', { role: 'Reviewer' }))
  await expect(notice(page)).toBeFocused()
})

test('with the switch off there is no page of the roles, the members are as before, and nothing asks for roles', async ({ page, org, addMember, consoleGuard }) => {
  consoleGuard.allow(/status of 403/)
  await addMember(org, 'editor@acme.test', 'editor')
  const asked: string[] = []
  page.on('request', request => { if (/\/orgs\/[^/]+\/(roles|members\/[^/]+\/rights)(\?|\/|$)/.test(request.url())) asked.push(request.url()) })
  await page.goto(`/o/${org.slug}/settings/members`)
  await expect(page.locator('[data-member-name]').first()).toBeVisible()
  await expect(page.getByRole('link', { name: en('web.settings.guests.title'), exact: true }).first()).toBeVisible()
  await expect(page.getByRole('link', { name: r('title'), exact: true })).toHaveCount(0)
  await expect(page.locator('[data-member-may-do]')).toHaveCount(0)
  await page.goto(rolesPage(org))
  await expect(page.locator('main')).toBeVisible()
  await expect(card(page)).toHaveCount(0)
  expect(asked).toEqual([])
  await expect(listed(page, org)).rejects.toMatchObject({ status: 403, code: 'feature_disabled' })
})
