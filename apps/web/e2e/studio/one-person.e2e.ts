/**
 * What one person sees and why (FIN-3, docs/agents/project-members.md, "One person") on the local stack:
 *
 * - An Admin looks for Eddie before Eddie leaves: the projects with each reason, what needs somebody else, and the ways to where it is changed.
 *   They give the private project another manager, and it needs nobody else any more. With axe in both themes and with the keyboard.
 * - Whoever may not look, somebody who has left, errors and slow answers, and the switch.
 * - Names of any kind at every width.
 *
 * That each answer is right for made-up organisations is held by apps/platform-api/src/studio/access/__tests__/one-person.integration.ts.
 */
import type { APIRequestContext, Browser, Locator, Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, test } from '../support/fixtures.ts'
import { chooseForMember } from '../support/member-row.ts'
import { STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { example } from './support/projects.ts'
import { nameOf, note, registryOf } from './support/registry.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps, type StudioOrg } from './support/studio.ts'

const [ADMIN, EDITOR, MIA] = ['admin@acme.test', 'editor@acme.test', 'member@acme.test']
const GAPS = ['org', 'lib'] as const

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  for (const group of GAPS) await setGaps(page.request, org, group, true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  for (const group of GAPS) await setGaps(page.request, org, group, false)
  await leaveStudio(page, org)
})

const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })
async function as<T>(browser: Browser, email: string, use: (page: Page) => Promise<T>): Promise<T> {
  const context = await browser.newContext()
  try {
    const page = await context.newPage()
    await signInAs(page, email)
    return await use(page)
  } finally {
    await context.close()
  }
}
async function expectAccessible(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}
/** A project whose place is said, because a new one goes by itself into the only unit of the person who makes it. */
const makeProject = (request: APIRequestContext, org: StudioOrg, title: string, unitId: string | null = null, access: 'everyone' | 'people' = 'everyone') =>
  platformClient(request).call('studio.projects.create', { params: { orgId: org.id }, body: { title, files: example('refund'), unitId, access } })
async function choosePerson(scope: Locator, label: string, typed: string, name: string): Promise<void> {
  const field = scope.getByLabel(label, { exact: true })
  await field.fill(typed)
  await expect(scope.getByRole('option', { name })).toBeVisible()
  await field.press('Enter')
  await expect(field).toHaveValue(name)
}
const personPath = (org: StudioOrg, userId: string) => `/o/${org.slug}/studio/access/people/${userId}`
const ready = (page: Page) => page.locator('[data-studio-person][data-ready]')
const project = (page: Page, name: string) => page.locator('[data-person-project]').filter({ has: page.getByRole('link', { name, exact: true }) })
const things = (page: Page, name: string) => page.locator(`[data-person-things="${name}"]`)

test('before Eddie leaves, an Admin sees what Eddie sees and why, and gives what needs somebody else to Mia', async ({ page, org, addMember, browser, consoleGuard }) => {
  consoleGuard.allow(/status of 404/)
  test.slow()
  await addMember(org, ADMIN, 'admin')
  const [eddie, mia] = [await addMember(org, EDITOR, 'editor'), await addMember(org, MIA, 'editor')]
  const client = platformClient(page.request)
  const ofOrg = { orgId: org.id }
  // Olivia's: one for everybody, one of Europe, and one that is shut to Adam
  await makeProject(page.request, org, 'Letters')
  const { unit } = await client.call('studio.units.create', { params: ofOrg, body: { name: 'Europe', parentId: null } })
  await client.call('studio.units.addPerson', { params: { ...ofOrg, unitId: unit.id }, body: { kind: 'person', id: eddie, may: 'manage' } })
  await makeProject(page.request, org, 'Invoices', unit.id)
  const { group } = await client.call('studio.groups.create', { params: ofOrg, body: { name: 'Refund desk' } })
  await client.call('studio.groups.add', { params: { ...ofOrg, groupId: group.id, userId: eddie } })
  const salaries = await makeProject(page.request, org, 'Salaries', null, 'people')
  await client.call('studio.access.add', { params: { ...ofOrg, projectId: salaries.id }, body: { kind: 'group', id: group.id, may: 'release' } })
  const answers = (await registryOf(page.request, org)).map(nameOf)
  await note(page.request, org, answers, { owner: { kind: 'person', id: eddie } })

  // Eddie's own private project, and a program that works for Eddie
  const refunds = await as(browser, EDITOR, async (theirs) => {
    const own = await makeProject(theirs.request, org, 'Refunds', unit.id, 'people')
    await platformClient(theirs.request).call('me.apiTokens.create', { params: ofOrg, body: { name: 'Nightly build', scopes: ['org:read'], expiresInDays: 30 } })
    return own
  })

  await as(browser, ADMIN, async (theirs) => {
    await theirs.goto(`/o/${org.slug}/studio/access`)
    const card = theirs.locator('[data-access-person]')
    await expect(card).toBeVisible()
    // with the keyboard: the name, and on to the person
    await card.getByRole('searchbox', { name: en('studio.person.find.label') }).focus()
    await theirs.keyboard.type('nobody like this')
    await expect(card.locator('[data-person-none]')).toBeVisible()
    await theirs.keyboard.press('ControlOrMeta+a')
    await theirs.keyboard.type('eddie')
    await expect(card.locator('[data-person-row]')).toHaveCount(1)
    await shot(theirs, 'access')
    await expectAccessible(theirs)
    await theirs.keyboard.press('Tab')
    await expect(card.getByRole('link', { name: 'Eddie Editor' })).toBeFocused()
    await theirs.keyboard.press('Enter')
    await expect(theirs).toHaveURL(new RegExp(`${personPath(org, eddie)}$`))
    await expect(theirs.getByRole('heading', { level: 1, name: 'Eddie Editor' })).toBeFocused()

    await expect(theirs.locator('[data-person-about]')).toContainText('editor@acme.test · Editor')
    await expect(theirs.locator('[data-person-projects="4"]')).toBeVisible()
    await expect(project(theirs, 'Letters')).toContainText(en('studio.person.why.everyone'))
    await expect(project(theirs, 'Letters').locator('[data-role-forbids]')).toHaveCount(0)
    await expect(project(theirs, 'Invoices')).toContainText('By their place in the unit Europe: Manage the project')
    await expect(project(theirs, 'Salaries')).toContainText(/By the group Refund desk, since .*, from Olivia Owner: Approve releases/)
    // an editor approves nothing without the mark
    await expect(project(theirs, 'Salaries').locator('[data-person-may]')).toHaveText(en('studio.access.right.change'))
    await expect(project(theirs, 'Salaries').locator('[data-role-forbids]')).toContainText('Approve releases')
    await expect(project(theirs, 'Refunds')).toContainText('They made it')

    await expect(things(theirs, 'manages')).toContainText('Refunds')
    await expect(things(theirs, 'alone')).toContainText('Europe')
    await expect(things(theirs, 'groups')).toContainText('Refund desk')
    await expect(things(theirs, 'units')).toContainText('Manage everything')
    await expect(things(theirs, 'keys')).toContainText(/Nightly build\s*Never used/)
    await expect(things(theirs, 'answers')).toContainText('Salaries')
    await expect(theirs.locator('[data-person-pass-on]')).toBeVisible()
    await shot(theirs, 'person')
    await expectAccessible(theirs)

    // the project is shut to Adam: its title stands here, and nothing opens
    await things(theirs, 'manages').getByRole('link', { name: 'Refunds' }).click()
    await expect(theirs.locator('main')).toContainText(en('web.shell.notFound.description'))
    await theirs.goBack()
    await expect(ready(theirs)).toBeVisible()
    await theirs.locator('[data-person-way="members"]').click()
    await expect(theirs).toHaveURL(new RegExp(`/o/${org.slug}/settings/members`))

    // all that Eddie answers for goes to Mia in one step, also the agent in the project that is shut to Adam
    const row = theirs.locator(`[data-settings-table="members"] tr[data-row-key="${eddie}"]`)
    await chooseForMember(row, 'pass-on', row.locator('[data-pass-on]'))
    const dialog = theirs.locator('[data-settings-dialog="pass-on"]')
    const agents = dialog.locator('[data-handover-group="studio_agent"]')
    await expect(agents).toContainText(`${answers.length} agents in Studio`)
    await agents.locator('summary').click()
    await expect(agents.locator('[data-handover-thing]')).toHaveCount(answers.length)
    await expect(agents.locator('[data-handover-thing]').filter({ hasText: 'Salaries' })).toHaveCount(1)
    await shot(theirs, 'pass-on')
    await expectAccessible(theirs)
    await dialog.locator('[data-pass-on-all] select').selectOption('person')
    await choosePerson(dialog.locator('[data-pass-on-all]'), en('specs.handover.newPerson'), 'mia', 'Mia Member')
    await dialog.locator('[data-pass-on-submit]').click()
    await expect(theirs.locator('[data-settings-dialog="pass-on-result"]')).toContainText(`${answers.length} things have a new person.`)
  })
  expect((await registryOf(page.request, org)).map(({ owner }) => owner)).toEqual(answers.map(() => ({ kind: 'person', id: mia, name: 'Mia Member' })))

  // Eddie gives Mia the project, and Olivia gives Mia the unit
  await as(browser, EDITOR, (theirs) => platformClient(theirs.request).call('studio.access.add', { params: { ...ofOrg, projectId: refunds.id }, body: { kind: 'person', id: mia, may: 'manage' } }))
  await client.call('studio.units.addPerson', { params: { ...ofOrg, unitId: unit.id }, body: { kind: 'person', id: mia, may: 'manage' } })
  await page.goto(personPath(org, eddie))
  await expect(ready(page)).toBeVisible()
  await expect(things(page, 'manages')).toHaveCount(0)
  await expect(things(page, 'alone')).toHaveCount(0)
  await expect(things(page, 'answers')).toHaveCount(0)
  await expect(page.locator('[data-person-needs-none]')).toBeVisible()
  await expect(page.locator('[data-person-pass-on]')).toHaveCount(0)

  // Eddie is taken out of the organisation while the page is open: nothing of Eddie stays
  await client.call('orgs.members.remove', { params: { ...ofOrg, userId: eddie } })
  await page.reload()
  await expect(page.locator('[data-person-gone]')).toBeVisible()
  await expect(page.locator('main')).not.toContainText('Nightly build')
  await expectNoSeriousViolations(page)
})

test('an editor may not look, errors and a slow answer are said, and with the switch off there is no page', async ({ page, org, addMember, browser, consoleGuard }) => {
  consoleGuard.allow(/ERR_FAILED|status of (?:403|404|500)/)
  const eddie = await addMember(org, EDITOR, 'editor')
  const own = (await platformClient(page.request).call('me.get', {})).user.id
  await makeProject(page.request, org, 'Letters')
  await as(browser, EDITOR, async (theirs) => {
    await theirs.goto(personPath(org, eddie))
    await expect(theirs.locator('main')).toContainText(en('studio.errors.notAllowed'))
    await expect(theirs.locator('[data-person-projects]')).toHaveCount(0)
  })

  // the projects do not come, and everything else is there; then they do
  let fails = true
  await page.route('**/studio/access/people/*/projects*', async (route) => {
    if (fails) return route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'The words of the service', requestId: 'r' } } })
    await new Promise((done) => setTimeout(done, 1_500))
    return route.continue()
  })
  await page.goto(personPath(org, own))
  await expect(ready(page)).toBeVisible()
  await expect(page.locator('main')).not.toContainText('The words of the service')
  const again = page.locator('main').getByRole('button', { name: en('common.retry') })
  await expect(again).toBeVisible()
  // nobody is told what to do when they leave themselves
  await expect(page.locator('[data-person-card="leaves"]')).toHaveCount(0)
  await expectNoSeriousViolations(page)
  fails = false
  await again.click()
  await expect(page.locator('[data-person-projects="1"]')).toBeVisible()
  await expect(project(page, 'Letters')).toContainText(en('studio.person.why.role'))
  await page.unroute('**/studio/access/people/*/projects*')

  // nobody with this id, and no id at all
  await page.goto(personPath(org, '0198a000-0000-7000-8000-000000000001'))
  await expect(page.locator('[data-person-gone]')).toBeVisible()

  await setGaps(page.request, org, 'org', false)
  await page.goto(personPath(org, eddie))
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(page.locator('main')).not.toContainText('Eddie Editor')
})

test('names of any kind fit at every width, and what somebody typed is shown as text', async ({ page, org, addMember }) => {
  test.slow()
  const eddie = await addMember(org, EDITOR, 'editor')
  const long = `Rückerstattung für größere Beträge 🧾💶 <b>fett</b> {{name}} مشروع الرواتب ${'Überprüfungsverantwortlichkeit'.repeat(6)}`.slice(0, 200)
  const [client, ofOrg] = [platformClient(page.request), { orgId: org.id }]
  const { group } = await client.call('studio.groups.create', { params: ofOrg, body: { name: long.slice(0, 100) } })
  await client.call('studio.groups.add', { params: { ...ofOrg, groupId: group.id, userId: eddie } })
  const { unit } = await client.call('studio.units.create', { params: ofOrg, body: { name: long.slice(0, 60), parentId: null } })
  await client.call('studio.units.addPerson', { params: { ...ofOrg, unitId: unit.id }, body: { kind: 'group', id: group.id, may: 'manage' } })
  const made = await makeProject(page.request, org, long, unit.id, 'people')
  await client.call('studio.access.add', { params: { ...ofOrg, projectId: made.id }, body: { kind: 'group', id: group.id, may: 'look' } })
  await page.goto(personPath(org, eddie))
  // 1280 pixels at 200 % are 640
  for (const width of [1440, 1280, 640, 390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await expect(page.locator('[data-person-projects="1"]')).toContainText('<b>fett</b> {{name}} مشروع الرواتب')
    await expect(things(page, 'alone')).toContainText('<b>fett</b>')
    await expectNoSidewaysScroll(page, `the page of a person at ${width}`)
    await shot(page, `long-${width}`)
  }
  // a place in the name of the group is text, and does not take the name of who gave the right
  await expect(page.locator('[data-person-project]')).toContainText(/By the group .*\{\{name\}\} مشروع الرواتب .*, from Olivia Owner: Look at it/)
  await expectNoSeriousViolations(page)
})
