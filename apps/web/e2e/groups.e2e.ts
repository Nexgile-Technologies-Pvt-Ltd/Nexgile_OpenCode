/**
 * Settings > **Groups** (CTL-15, docs/cloud/groups.md) in the browser, for an organisation without Studio:
 *
 * - the normal way: nothing there, a group with people, another name for it, what is given to it and the way there, somebody out of it, deleted with what it had;
 *   light and dark, 1440 to 360 pixels, axe; "there is no group yet" in the dialogs of budgets and sets of rules leads here;
 * - who sees what: an admin, somebody with the right alone, an editor, a viewer, another organisation; a role's rights that somebody does not have;
 * - a group of the company's directory is read here and changed there;
 * - two people at once: a name that is taken, a group and a person that go meanwhile; two presses make one;
 * - an answer that fails, a line that is cut, a sign-in that ends: nothing that was typed is lost;
 * - names of every kind, 500 groups and 1,000 people; with the keyboard only at a zoom of 200 %;
 * - each of the parts that name groups opens the page by itself; with none of them, and in a personal space, there is none.
 */
import type { Locator, Page } from '@playwright/test'
import { GROUP_FLAGS, STUDIO_ACCESS_LIMITS as L } from '@nexgile/platform-client'
import { setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { budgetsOn, seedDirectoryGroup, seedPeople } from './support/budgets.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { localStack } from './support/notifications.ts'
import { signedInRequestContext, signInEnds } from './support/people.ts'
import { budgetCounts, percentile, pressToShown } from './support/perf.ts'
import { platformClient } from './support/platform.ts'
import { giveRole, makeGroup, makeRole, rolesOn } from './support/roles.ts'
import { en } from './support/session-checks.ts'
import { sideways } from './support/sideways.ts'

// Any of the parts that name groups opens this page: each test says which one is on
test.use({ partsOff: GROUP_FLAGS })

test.skip(!localStack(), 'needs the local stack: its scripts set the switches')

const g = (key: string, values?: Record<string, string | number>) => en(`web.groups.${key}`, values)
const groupsPage = (org: TestOrg, group?: string) => `/o/${org.slug}/settings/groups${group ? `?group=${group}` : ''}`
const card = (page: Page) => page.locator('section[data-group]')
const list = (page: Page) => page.locator('[data-group-list]')
const line = (page: Page, name: string) => list(page).getByRole('link', { name })
const people = (page: Page) => card(page).locator('[data-group-person]')
const said = (page: Page) => page.locator('[data-groups-said]')
const use = (page: Page, what: string) => card(page).locator(`[data-group-use="${what}"]`)
const menu = (page: Page) => page.getByRole('link', { name: g('title'), exact: true })
const dialog = (page: Page, name: 'group-form' | 'group-add' | 'group-take' | 'group-delete') => page.locator(`dialog[data-settings-dialog="${name}"]`)
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })
const fits = async (page: Page) => expect(await sideways(page)).toEqual([])
const listed = (page: Page, org: TestOrg) => platformClient(page.request).call('studio.groups.list', { params: { orgId: org.id }, query: {} })
const inside = async (page: Page, org: TestOrg, groupId: string) => (await platformClient(page.request).call('studio.groups.get', { params: { orgId: org.id, groupId }, query: {} })).people.map(person => person.email).sort()

async function open(page: Page, org: TestOrg, group?: string, shown: Locator = card(page)): Promise<void> {
  await expect(async () => {
    await page.goto(groupsPage(org, group))
    await expect(shown).toBeVisible({ timeout: 5_000 })
  }).toPass({ timeout: 40_000 })
}

async function withoutStudio(page: Page, org: TestOrg): Promise<void> {
  await setFlag('studio.enabled', '--deny-org', org.slug)
  await expect.poll(async () => (await platformClient(page.request).call('flags.org', { params: { orgId: org.id } })).flags['studio.enabled'], { timeout: 40_000 }).toBe(false)
}

/** In the dialog that adds people: looks for each, chooses them and adds all of them in one step. */
async function add(page: Page, names: readonly string[]): Promise<void> {
  await card(page).locator('[data-group-add]').click()
  const form = dialog(page, 'group-add')
  for (const name of names) {
    await form.getByRole('searchbox').fill(name)
    await form.getByRole('checkbox', { name }).check()
  }
  await form.locator('[data-group-add-confirm]').click()
}

test('a company without Studio makes a group, fills it, gives it a budget and deletes it with what it had', async ({ page, org, addMember }) => {
  test.setTimeout(240_000)
  await Promise.all([addMember(org, 'member@acme.test', 'editor'), addMember(org, 'editor@acme.test', 'editor'), addMember(org, 'viewer@acme.test', 'viewer')])
  await withoutStudio(page, org)
  await budgetsOn(org)
  const client = platformClient(page.request)

  // the dialog of the budgets says that there is no group, and leads to the page that makes one
  await expect(async () => {
    await page.goto(`/o/${org.slug}/settings/usage`)
    await expect(page.locator('[data-group-budget-add]')).toBeVisible({ timeout: 5_000 })
  }).toPass({ timeout: 40_000 })
  await page.locator('[data-group-budget-add]').click()
  await expect(page.locator('[data-no-groups]')).toHaveText(en('web.budgets.groups.form.noGroups'))
  await page.locator('[data-to-groups]').click()
  await expect(page).toHaveURL(new RegExp(`${groupsPage(org)}$`))
  await expect(page.locator('[data-groups-none]')).toHaveText(g('none'))
  await expect(card(page)).toHaveCount(0)
  await expectNoSeriousViolations(page)
  await shot(page, 'none')

  // without a name nothing is sent
  await page.locator('[data-group-new]').click()
  const form = dialog(page, 'group-form')
  await form.locator('[data-group-save]').click()
  await expect(form.getByText(g('problem.name'))).toBeVisible()
  await expect(form.locator('[data-group-name]')).toBeFocused()
  expect((await listed(page, org)).total).toBe(0)
  await form.locator('[data-group-name]').fill('  Mobile team ')
  await form.locator('[data-group-description]').fill('Everybody who builds the apps.')
  await expectNoSeriousViolations(page)
  await shot(page, 'form')
  await form.locator('[data-group-save]').click()
  await expect(form).toHaveCount(0)
  await expect(said(page)).toHaveText(g('said.made', { group: 'Mobile team' }))
  await expect(card(page).getByRole('heading', { name: 'Mobile team' })).toBeVisible()
  await expect(card(page).locator('[data-group-about]')).toHaveText('Everybody who builds the apps.')
  await expect(card(page).locator('[data-group-nobody]')).toHaveText(g('card.nobody'))
  const group = (await listed(page, org)).groups[0]!
  await expect(page).toHaveURL(new RegExp(`group=${group.id}`))

  // nobody chosen; then two in one step; who is in it cannot be chosen again
  await card(page).locator('[data-group-add]').click()
  const adding = dialog(page, 'group-add')
  await adding.locator('[data-group-add-confirm]').click()
  await expect(adding.locator('[data-group-add-missing]')).toHaveText(g('add.missing'))
  await adding.getByRole('searchbox').fill('no such person')
  await expect(adding.locator('[data-group-add-none]')).toHaveText(g('add.nobody'))
  await adding.getByRole('searchbox').fill('member@acme')
  await adding.getByRole('checkbox').check()
  await adding.getByRole('searchbox').fill('editor@acme')
  // who was chosen stays in sight, above what is found now
  await expect(adding.getByRole('checkbox')).toHaveCount(2)
  await adding.getByRole('checkbox', { name: 'Eddie' }).check()
  await expect(adding.locator('[data-group-add-confirm]')).toHaveText(g('add.confirmOf_other', { number: 2 }))
  await expectNoSeriousViolations(page)
  await shot(page, 'add')
  await adding.locator('[data-group-add-confirm]').click()
  await expect(adding).toHaveCount(0)
  await expect(said(page)).toContainText('Mia')
  await expect(people(page)).toHaveCount(2)
  await expect(line(page, 'Mobile team')).toContainText('2')
  expect(await inside(page, org, group.id)).toEqual(['editor@acme.test', 'member@acme.test'])
  await card(page).locator('[data-group-add]').click()
  await adding.getByRole('searchbox').fill('editor@acme')
  await expect(adding.getByRole('checkbox')).toHaveCount(1)
  await expect(adding.getByRole('checkbox', { name: 'Eddie' })).toBeDisabled()
  await expect(adding).toContainText(g('add.isIn'))
  await adding.getByRole('button', { name: en('common.cancel') }).click()

  // another name; the description stays
  await card(page).locator('[data-group-change]').click()
  await form.locator('[data-group-name]').fill('Apps')
  await form.locator('[data-group-save]').click()
  await expect(card(page).getByRole('heading', { name: 'Apps' })).toBeVisible()
  await expect(line(page, 'Apps')).toBeVisible()
  expect((await listed(page, org)).groups[0]).toMatchObject({ name: 'Apps', description: 'Everybody who builds the apps.' })

  // what it has, and the way to where that is changed
  await expect(card(page).locator('[data-group-uses]')).toContainText(g('card.unused'))
  await client.call('budgets.groups.create', { params: { orgId: org.id }, body: { groupId: group.id, share: 'shared', work: 'all', period: 'month', amountUsd: 10, warnPercent: 80, ownerId: null } })
  await page.reload()
  await expect(use(page, 'budgets')).toHaveText(g('uses.budgets_one', { number: 1 }))
  await expectNoSeriousViolations(page)
  await shot(page, 'light')
  await page.emulateMedia({ colorScheme: 'dark' })
  await expectNoSeriousViolations(page)
  await shot(page, 'dark')
  await page.emulateMedia({ colorScheme: 'light' })
  for (const width of [1440, 1024, 768, 390, 360]) {
    await page.setViewportSize({ width, height: 800 })
    await fits(page)
    if (width === 390) await shot(page, 'phone')
  }
  await page.setViewportSize({ width: 1280, height: 800 })
  await use(page, 'budgets').getByRole('link').click()
  await expect(page.locator('tr[data-group-budget]')).toContainText('Apps')
  await page.goBack()

  // somebody out of it: what they lose is said; the keyboard goes on at the words
  await card(page).getByRole('button', { name: g('card.takeOf', { name: 'Mia Member' }) }).click()
  await expect(dialog(page, 'group-take')).toContainText(g('take.uses', { uses: g('uses.budgets_one', { number: 1 }) }))
  await dialog(page, 'group-take').getByRole('button', { name: g('take.confirm') }).click()
  await expect(said(page)).toHaveText(g('said.taken', { name: 'Mia Member' }))
  await expect(said(page)).toBeFocused()
  await expect(people(page)).toHaveCount(1)
  expect(await inside(page, org, group.id)).toEqual(['editor@acme.test'])

  await card(page).locator('[data-group-delete]').click()
  await expect(dialog(page, 'group-delete')).toContainText(g('delete.people_one', { number: 1 }))
  await expect(dialog(page, 'group-delete')).toContainText(g('delete.uses', { uses: g('uses.budgets_one', { number: 1 }) }))
  await shot(page, 'delete')
  await dialog(page, 'group-delete').getByRole('button', { name: en('common.cancel') }).click()
  expect((await listed(page, org)).total).toBe(1)
  await card(page).locator('[data-group-delete]').click()
  await dialog(page, 'group-delete').getByRole('button', { name: g('delete.confirm') }).click()
  await expect(said(page)).toHaveText(g('said.deleted', { group: 'Apps' }))
  await expect(page.locator('[data-groups-none]')).toBeVisible()
  expect((await client.call('budgets.groups', { params: { orgId: org.id }, query: {} })).items).toEqual([])
})

test('who may do what: an admin, somebody with the right alone who cannot hand on more than they have, an editor, a viewer and another organisation', async ({ page, org, addMember, signInAs, browser, consoleGuard }) => {
  test.setTimeout(180_000)
  consoleGuard.allow(/status of (403|404)/)
  await addMember(org, 'admin@acme.test', 'admin')
  const eddie = await addMember(org, 'editor@acme.test', 'editor')
  await addMember(org, 'viewer@acme.test', 'viewer')
  await rolesOn(org)
  const client = platformClient(page.request)
  const keeper = await makeRole(client, org, { name: 'Keeper of groups', rights: ['studio.people.manage'] })
  const strong = await makeRole(client, org, { name: 'Treasurer', rights: ['budgets.manage'] })
  await giveRole(client, org, keeper.id, [eddie])
  const plain = await makeGroup(client, org, 'Plain', [])
  const treasury = await makeGroup(client, org, 'Treasury', [])
  await client.call('roles.give', { params: { orgId: org.id, roleId: strong.id }, body: { to: [{ kind: 'group', id: treasury }], only: false } })

  const admin = await (await browser.newContext()).newPage()
  await signInAs(admin, 'admin@acme.test')
  await open(admin, org, treasury)
  await expect(use(admin, 'roles').getByRole('link')).toHaveAttribute('href', `/o/${org.slug}/settings/roles`)
  await add(admin, ['Victor'])
  await expect(people(admin)).toHaveCount(1)
  await admin.context().close()

  const eddies = await (await browser.newContext()).newPage()
  await signInAs(eddies, 'editor@acme.test')
  await open(eddies, org, plain)
  await expect(menu(eddies).first()).toBeVisible()
  await add(eddies, ['Victor'])
  await expect(people(eddies)).toHaveCount(1)
  // a group with a role that gives more than Eddie has: nobody gets it through them, and the page says which right it is
  await line(eddies, 'Treasury').click()
  await expect(people(eddies)).toHaveCount(1)
  await add(eddies, ['Eddie'])
  await expect(dialog(eddies, 'group-add').getByRole('alert')).toContainText(`“${en('web.roles.right.budgets.manage.name')}”`)
  await expectNoSeriousViolations(eddies)
  await shot(eddies, 'right-missing')
  await dialog(eddies, 'group-add').getByRole('button', { name: en('common.cancel') }).click()
  expect(await inside(page, org, treasury)).toEqual(['viewer@acme.test'])
  await eddies.context().close()

  const victors = await (await browser.newContext()).newPage()
  await signInAs(victors, 'viewer@acme.test', `/o/${org.slug}/settings/general`)
  await expect(victors.locator('[data-org-settings]')).toBeVisible()
  await expect(menu(victors)).toHaveCount(0)
  await victors.goto(groupsPage(org))
  await expect(victors.getByText(en('web.settings.notAllowed'))).toBeVisible()
  await expect(platformClient(victors.request).call('studio.groups.list', { params: { orgId: org.id }, query: {} })).rejects.toMatchObject({ status: 403 })
  await victors.context().close()

  const grace = await signedInRequestContext('owner@globex.test')
  await expect(platformClient(grace.request).call('studio.groups.get', { params: { orgId: org.id, groupId: plain }, query: {} })).rejects.toMatchObject({ status: 404 })
  await grace.request.dispose()
  // an address with a group that is not there, or is somebody else's
  await open(page, org, crypto.randomUUID(), page.getByText(g('gone')))
  await expect(card(page)).toHaveCount(0)
})

test('a group of the company’s directory is there to be read, and is changed in the directory', async ({ page, org }) => {
  await budgetsOn(org)
  await seedDirectoryGroup(org, 'Payroll', 3)
  await open(page, org)
  await expect(card(page)).toHaveAttribute('data-group-from', 'directory')
  await expect(card(page).locator('[data-group-directory]')).toHaveText(g('card.directory'))
  await expect(people(page)).toHaveCount(3)
  await expect(line(page, 'Payroll')).toContainText(g('fromDirectory'))
  for (const button of ['add', 'change', 'delete', 'take']) await expect(card(page).locator(`[data-group-${button}]`)).toHaveCount(0)
  await expectNoSeriousViolations(page)
  await shot(page, 'directory')
  const group = (await listed(page, org)).groups[0]!
  await expect(platformClient(page.request).call('studio.groups.delete', { params: { orgId: org.id, groupId: group.id }, body: {} })).rejects.toMatchObject({ status: 409 })
  // one with the same name can be made here: both stand in the list and are told apart
  await makeGroup(platformClient(page.request), org, 'Payroll of ours', [])
  await page.reload()
  await expect(list(page).locator('[data-group-link]')).toHaveCount(2)
})

test('two people at once: a name that is taken, a group and a person that go meanwhile, and two presses make one group', async ({ page, org, addMember, consoleGuard }) => {
  consoleGuard.allow(/status of (404|409)/)
  const [mia, eddie] = [await addMember(org, 'member@acme.test', 'editor'), await addMember(org, 'editor@acme.test', 'editor')]
  await budgetsOn(org)
  const client = platformClient(page.request)
  const first = await makeGroup(client, org, 'Apps', [mia])
  await open(page, org, first)
  await page.locator('[data-group-new]').click()
  const form = dialog(page, 'group-form')
  await form.locator('[data-group-name]').fill('apps')
  await form.locator('[data-group-save]').click()
  await expect(form.getByText(g('problem.nameTaken'))).toBeVisible()
  await expect(form.locator('[data-group-name]')).toBeFocused()
  await form.locator('[data-group-name]').fill('Data')
  await form.locator('[data-group-save]').evaluate((button: HTMLButtonElement) => { button.click(); button.click() })
  await expect(form).toHaveCount(0)
  expect((await listed(page, org)).groups.map(group => group.name)).toEqual(['Apps', 'Data'])

  // somebody else took Mia out already: that is what was wanted
  await line(page, 'Apps').click()
  await expect(people(page)).toHaveCount(1)
  await client.call('studio.groups.remove', { params: { orgId: org.id, groupId: first, userId: mia }, body: {} })
  await card(page).locator('[data-group-take]').click()
  await dialog(page, 'group-take').getByRole('button', { name: g('take.confirm') }).click()
  await expect(people(page)).toHaveCount(0)

  // one of two whom somebody adds left the organisation meanwhile: the other one is in, and it is said who is not
  await card(page).locator('[data-group-add]').click()
  const adding = dialog(page, 'group-add')
  for (const name of ['Mia', 'Eddie']) {
    await adding.getByRole('searchbox').fill(name)
    await adding.getByRole('checkbox', { name }).check()
  }
  await client.call('orgs.members.remove', { params: { orgId: org.id, userId: eddie } })
  await adding.locator('[data-group-add-confirm]').click()
  await expect(adding.getByRole('alert')).toHaveText(g('problem.personGone'))
  await expect(people(page)).toHaveCount(1)
  await adding.getByRole('button', { name: en('common.cancel') }).click()
  expect(await inside(page, org, first)).toEqual(['member@acme.test'])

  // somebody else gives it another name while this one is typed: it is said, and whoever saves again means it
  await card(page).locator('[data-group-change]').click()
  await form.locator('[data-group-name]').fill('Phones')
  await client.call('studio.groups.update', { params: { orgId: org.id, groupId: first }, body: { name: 'Watches' } })
  await form.locator('[data-group-save]').click()
  await expect(form.getByRole('alert')).toContainText('“Watches”')
  await expect(form.locator('[data-group-name]')).toHaveValue('Phones')
  expect((await listed(page, org)).groups.map(group => group.name)).toEqual(['Data', 'Watches'])
  await form.locator('[data-group-save]').click()
  await expect(card(page).getByRole('heading', { name: 'Phones' })).toBeVisible()

  // the group goes while its name is changed
  await card(page).locator('[data-group-change]').click()
  await client.call('studio.groups.delete', { params: { orgId: org.id, groupId: first }, body: {} })
  await form.locator('[data-group-name]').fill('Programs')
  await form.locator('[data-group-save]').click()
  await expect(page.getByText(g('gone'))).toBeVisible()
  await expect(line(page, 'Phones')).toHaveCount(0)
  // and another one is still there to work with
  await line(page, 'Data').click()
  await expect(card(page).getByRole('heading', { name: 'Data' })).toBeVisible()
  await expect(page.getByText(g('gone'))).toHaveCount(0)
})

test('an answer that fails can be asked again; a line that is cut and a sign-in that ends lose nothing', async ({ page, org, signInAs, consoleGuard }) => {
  consoleGuard.allow(/status of (401|503)/)
  consoleGuard.allow(/ERR_FAILED|NetworkError|access control checks|Load failed/i)
  await budgetsOn(org)
  const group = await makeGroup(platformClient(page.request), org, 'Apps', [])
  await open(page, org, group)
  const isList = (url: URL) => url.pathname === `/api/v1/orgs/${org.id}/studio/groups`
  const isOne = (url: URL) => url.pathname === `/api/v1/orgs/${org.id}/studio/groups/${group}`
  const fails = (route: Parameters<Parameters<Page['route']>[1]>[0]) => route.fulfill({ status: 503, json: { error: { code: 'unavailable', message: 'Not now.', requestId: 'r-1' } } })
  await page.route(isList, fails)
  await page.reload()
  await expect(page.locator('[data-load-failed="groups"]')).toBeVisible({ timeout: 20_000 })
  await expectNoSeriousViolations(page)
  await page.unroute(isList)
  await page.locator('[data-load-failed="groups"]').getByRole('button').click()
  await expect(card(page)).toBeVisible()

  await card(page).locator('[data-group-change]').click()
  const form = dialog(page, 'group-form')
  await form.locator('[data-group-name]').fill('Applications')
  await page.route(isOne, route => (route.request().method() === 'PATCH' ? route.abort() : route.continue()))
  await form.locator('[data-group-save]').click()
  await expect(form.getByRole('alert')).toBeVisible({ timeout: 20_000 })
  await expect(form.locator('[data-group-name]')).toHaveValue('Applications')
  await page.unroute(isOne)
  await form.locator('[data-group-save]').click()
  await expect(card(page).getByRole('heading', { name: 'Applications' })).toBeVisible()

  const words = 'Everybody who builds the applications for phones and watches.'
  await card(page).locator('[data-group-change]').click()
  await form.locator('[data-group-description]').fill(words)
  const { pathname, search } = new URL(page.url())
  await signInEnds(page, form.locator('[data-group-save]'))
  await signInAs(page, org.owner.email, `${pathname}${search}`)
  await expect(page.locator('[data-kept-typing] [data-kept-words]')).toHaveText([words])
})

test('an answer that gets lost: the next press makes no second group, and who is out or deleted is not "gone"', async ({ page, org, addMember, consoleGuard }) => {
  consoleGuard.allow(/status of 404/)
  consoleGuard.allow(/ERR_FAILED|NetworkError|access control checks|Load failed/i)
  await budgetsOn(org)
  const mia = await addMember(org, 'member@acme.test', 'editor')
  await open(page, org, undefined, page.locator('[data-group-new]'))
  /** The service does it, and the browser never hears of it. */
  // three times: the browser asks twice more by itself before it tells the person
  const loses = (method: string, path: RegExp) => page.route(url => path.test(url.pathname), async route => {
    if (route.request().method() !== method) return route.fallback()
    await route.fetch()
    await route.abort()
  }, { times: 3 })

  await page.locator('[data-group-new]').click()
  const form = dialog(page, 'group-form')
  await form.locator('[data-group-name]').fill('Apps')
  await loses('POST', /\/studio\/groups$/)
  await form.locator('[data-group-save]').click()
  await expect(form.getByRole('alert')).toBeVisible({ timeout: 20_000 })
  await form.locator('[data-group-save]').click()
  await expect(form).toHaveCount(0)
  const { groups } = await listed(page, org)
  expect(groups.map(group => group.name)).toEqual(['Apps'])
  await platformClient(page.request).call('studio.groups.add', { params: { orgId: org.id, groupId: groups[0]!.id, userId: mia }, body: {} })

  await open(page, org, groups[0]!.id)
  await card(page).locator('[data-group-take]').click()
  const taking = dialog(page, 'group-take')
  await loses('DELETE', /\/people\/[^/]+$/)
  await taking.getByRole('button', { name: g('take.confirm') }).click()
  await expect(taking.getByRole('alert')).toBeVisible({ timeout: 20_000 })
  await taking.getByRole('button', { name: g('take.confirm') }).click()
  await expect(taking).toHaveCount(0)
  await expect(said(page)).toContainText('Mia')
  expect(await inside(page, org, groups[0]!.id)).toEqual([])

  await card(page).locator('[data-group-delete]').click()
  const deleting = dialog(page, 'group-delete')
  await loses('DELETE', /\/studio\/groups\/[^/]+$/)
  await deleting.getByRole('button', { name: g('delete.confirm') }).click()
  await expect(deleting.getByRole('alert')).toBeVisible({ timeout: 20_000 })
  await deleting.getByRole('button', { name: g('delete.confirm') }).click()
  await expect(said(page)).toContainText('Apps')
  await expect(page.getByText(g('gone'))).toHaveCount(0)
  await expect(list(page)).toHaveCount(0)
})

test('@speed names of every kind, 500 groups and 1,000 people in one of them', async ({ page, org, consoleGuard }) => {
  test.setTimeout(240_000)
  // one group more than an organisation may have
  consoleGuard.allow(/status of 422/)
  await budgetsOn(org)
  const client = platformClient(page.request)
  const names = ['Zoë Größenwahn 🚀', 'ראובן כהן', '<b>Bold</b> & Partner', 'A'.repeat(L.groupName)]
  const ids: string[] = []
  for (const name of names) ids.push((await client.call('studio.groups.create', { params: { orgId: org.id }, body: { name, description: name.repeat(3).slice(0, L.groupDescription) } })).group.id)
  // 496 more, each with one person and a budget, and one of the directory with all of them
  await seedPeople(org, L.groups - names.length, undefined, 'viewer', 100)
  await seedDirectoryGroup(org, 'Everybody', 1_000)
  await open(page, org)
  await expect(list(page).locator('[data-group-link]')).toHaveCount(100)
  // somebody deletes one of the first hundred meanwhile, so all behind it move up: none of them is left out
  const groups = (offset: number) => client.call('studio.groups.list', { params: { orgId: org.id }, query: { offset } })
  const gone = (await groups(0)).groups[50]!
  await client.call('studio.groups.delete', { params: { orgId: org.id, groupId: gone.id }, body: {} })
  await page.locator('[data-groups-more]').click()
  await expect.poll(() => list(page).locator('[data-group-link]').count()).toBeGreaterThan(190)
  const links = await list(page).locator('[data-group-link]').evaluateAll(all => all.map(one => new URL((one as HTMLAnchorElement).href).searchParams.get('group')))
  expect(links).toEqual([...(await groups(0)).groups, ...(await groups(100)).groups].map(({ id }) => id).slice(0, links.length))
  await client.call('studio.groups.create', { params: { orgId: org.id }, body: { name: gone.name } })
  await list(page).getByRole('searchbox').fill('group 0321')
  await expect(list(page).locator('[data-group-link]')).toHaveCount(1)
  await line(page, 'Group 0321').click()
  await expect(people(page)).toHaveCount(1)
  await list(page).getByRole('searchbox').fill('no such group')
  await expect(list(page)).toContainText(g('nothingFound'))
  await list(page).getByRole('searchbox').fill('')
  // the one that is open stays open while others are looked for; a full organisation says so in the dialog
  await page.locator('[data-group-new]').click()
  await dialog(page, 'group-form').locator('[data-group-name]').fill('One too many')
  await dialog(page, 'group-form').locator('[data-group-save]').click()
  await expect(dialog(page, 'group-form').getByRole('alert')).toContainText('500')
  await dialog(page, 'group-form').getByRole('button', { name: en('common.cancel') }).click()

  for (const [n, id] of ids.entries()) {
    await open(page, org, id)
    await expect(card(page).getByRole('heading').first()).toContainText(names[n]!)
    await fits(page)
    await page.setViewportSize({ width: 360, height: 780 })
    await fits(page)
    if (n === 3) await shot(page, 'long-name-360')
    await page.setViewportSize({ width: 1280, height: 800 })
  }
  const everybody = (await client.call('studio.groups.list', { params: { orgId: org.id }, query: { q: 'Everybody' } })).groups[0]!
  await open(page, org, everybody.id)
  await expect(card(page).locator('[data-group-count]')).toHaveText('1,000')
  await expect(people(page)).toHaveCount(100)
  await card(page).getByRole('searchbox').fill('person 0777')
  await expect(people(page)).toHaveCount(1)
  await card(page).getByRole('searchbox').fill('nobody at all')
  await expect(card(page).locator('[data-group-nobody]')).toHaveText(g('card.nobodyFound'))

  const times: number[] = []
  for (let i = 0; i < 10; i++) {
    await page.locator(`a[href="/o/${org.slug}/settings/general"]`).first().click()
    await expect(list(page)).toHaveCount(0)
    times.push(await pressToShown(page, `a[href="${groupsPage(org)}"]`, '[data-group-link]', 100))
  }
  const p95 = percentile(times, 0.95)
  console.log(`[groups] from the press in the menu to the first 100 of 501 groups: p50 ${percentile(times, 0.5)} ms, p95 ${p95} ms`)
  if (await budgetCounts(page)) expect(p95).toBeLessThan(1_000)
})

test('with the keyboard only, at a browser zoom of 200 %: make, fill, take out and delete; the focus is seen and never lost', async ({ page, org, addMember }) => {
  test.setTimeout(150_000)
  await addMember(org, 'member@acme.test', 'editor')
  await budgetsOn(org)
  // 1280 by 800 at 200 %
  await page.setViewportSize({ width: 640, height: 400 })
  await open(page, org, undefined, page.locator('[data-groups-none]'))
  const focused = page.locator(':focus')
  /** Tab until `wanted` has the focus, and see it. */
  const tabTo = async (wanted: Locator) => {
    for (let i = 0; i < 140; i++) {
      if (await wanted.evaluate(el => el === document.activeElement).catch(() => false)) return expect(focused).toBeInViewport()
      await page.keyboard.press('Tab')
    }
    await expect(wanted).toBeFocused()
  }
  await tabTo(page.locator('[data-group-new]'))
  await page.keyboard.press('Enter')
  await tabTo(dialog(page, 'group-form').locator('[data-group-name]'))
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-group-new]')).toBeFocused()
  await page.keyboard.press('Enter')
  await tabTo(dialog(page, 'group-form').locator('[data-group-name]'))
  await page.keyboard.type('Apps')
  await page.keyboard.press('Enter')
  await expect(card(page)).toBeVisible()
  await fits(page)

  await tabTo(card(page).locator('[data-group-add]'))
  await page.keyboard.press('Enter')
  await tabTo(dialog(page, 'group-add').getByRole('searchbox'))
  await page.keyboard.type('mia')
  await expect(dialog(page, 'group-add').getByRole('checkbox')).toHaveCount(1)
  await tabTo(dialog(page, 'group-add').getByRole('checkbox'))
  await page.keyboard.press('Space')
  await tabTo(dialog(page, 'group-add').locator('[data-group-add-confirm]'))
  await page.keyboard.press('Enter')
  await expect(people(page)).toHaveCount(1)
  await expect(card(page).locator('[data-group-add]')).toBeFocused()

  await tabTo(card(page).locator('[data-group-take]'))
  await page.keyboard.press('Enter')
  await tabTo(dialog(page, 'group-take').getByRole('button', { name: g('take.confirm') }))
  await page.keyboard.press('Enter')
  await expect(people(page)).toHaveCount(0)
  await expect(said(page)).toBeFocused()
  await tabTo(card(page).locator('[data-group-delete]'))
  await page.keyboard.press('Enter')
  await tabTo(dialog(page, 'group-delete').getByRole('button', { name: g('delete.confirm') }))
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-groups-none]')).toBeVisible()
  await expect(said(page)).toBeFocused()
})

test('each part that names groups opens the page by itself; with none of them there is no page, and a personal space has none', async ({ page, org, consoleGuard }) => {
  test.setTimeout(120_000)
  consoleGuard.allow(/status of 403/)
  await withoutStudio(page, org)
  const asked: string[] = []
  page.on('request', request => { if (/\/studio\/groups(\?|\/|$)/.test(request.url())) asked.push(request.url()) })
  await page.goto(groupsPage(org))
  await expect(page.getByText(en('web.flags.disabled'))).toBeVisible()
  await page.goto(`/o/${org.slug}/settings/members`)
  await expect(page.locator('[data-member-name]').first()).toBeVisible()
  await expect(menu(page)).toHaveCount(0)
  expect(asked).toEqual([])
  await expect(listed(page, org)).rejects.toMatchObject({ status: 403, code: 'feature_disabled' })
  for (const flag of GROUP_FLAGS) {
    await setFlag(flag, '--enabled', 'true', '--allow-org', org.slug)
    await open(page, org, undefined, page.locator('[data-group-new]'))
    await expect(menu(page).first(), flag).toBeVisible()
    await setFlag(flag, '--remove-allow-org', org.slug)
  }
  await expect(async () => {
    await page.goto(groupsPage(org))
    await expect(page.getByText(en('web.flags.disabled'))).toBeVisible({ timeout: 5_000 })
  }).toPass({ timeout: 40_000 })
})
