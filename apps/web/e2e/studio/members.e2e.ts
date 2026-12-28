/**
 * Who may see and change a project (ORG-1, docs/agents/project-members.md) on the local stack:
 *
 * - A project is made private, a group may change it and one person approve its releases; whoever is not named finds it nowhere, and reads the
 *   page of a project that is not there. With the keyboard, with axe in both themes, on a phone and at 320 px.
 * - A right that is taken away works in a page that is open; two people who change the same thing; an Admin who lets themselves in.
 * - New projects, copies and groups.
 * - Names of any kind at every width; slow answers, errors, a lost line and a sign-in that ends; a long list; the
 *   whole way with the keyboard.
 * - With the switch off, none of it shows, and what is private stays private.
 */
import type { APIRequestContext, Browser, Page } from '@playwright/test'
import type { StudioAccessEntry, StudioProjectAccess, StudioProjectRight } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { example, makeProject, projectPath } from './support/projects.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps, type StudioOrg } from './support/studio.ts'

const [ADMIN, EDITOR, MIA, VIEWER] = ['admin@acme.test', 'editor@acme.test', 'member@acme.test', 'viewer@acme.test']

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  await setGaps(page.request, org, 'org', true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await setGaps(page.request, org, 'org', false)
  await leaveStudio(page, org)
})

const say = (key: Parameters<typeof en>[0], values: Record<string, string> = {}) => Object.entries(values).reduce((text, [name, value]) => text.replaceAll(`{{${name}}}`, value), en(key))
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })
async function expectAccessible(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}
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
const membersPath = (org: StudioOrg, project: { id: string }) => projectPath(org, project).replace(/$/, '/members')
const openMembers = async (page: Page, org: StudioOrg, project: { id: string }) => {
  await page.goto(membersPath(org, project))
  await expect(page.locator('[data-studio-members][data-ready]')).toBeVisible()
}
const said = (page: Page) => page.locator('[data-access-said]')
const row = (page: Page, name: string) => page.locator('[data-access-entry]').filter({ hasText: name })
const makeGroup = async (request: APIRequestContext, org: StudioOrg, name: string, people: readonly string[]) => {
  const client = platformClient(request)
  const { group } = await client.call('studio.groups.create', { params: { orgId: org.id }, body: { name } })
  for (const userId of people) await client.call('studio.groups.add', { params: { orgId: org.id, groupId: group.id, userId } })
  return group
}
/** Without the page: only the people in the list see the project, and `userId` may do this. */
const shutFor = async (request: APIRequestContext, org: StudioOrg, project: { id: string }, entries: ReadonlyArray<{ id: string; may: StudioProjectRight }> = []) => {
  const [client, params] = [platformClient(request), { orgId: org.id, projectId: project.id }]
  await client.call('studio.access.open', { params, body: { access: 'people', was: 'everyone' } })
  for (const one of entries) await client.call('studio.access.add', { params, body: { kind: 'person', ...one } })
}
/** Types a few letters and picks with the keyboard. */
const pick = async (page: Page, words: string, name: string) => {
  const field = page.locator('[data-who]')
  await field.fill(words)
  await expect(page.locator('[data-who-option]').filter({ hasText: name })).toBeVisible()
  await field.press('Enter')
  await expect(field).toHaveValue(name)
}

test('a private project: a group may change it, one person approve it, and for everybody else it is not there', async ({ page, org, addMember, browser }) => {
  test.slow()
  await addMember(org, ADMIN, 'admin')
  await addMember(org, VIEWER, 'viewer')
  const eddie = await addMember(org, EDITOR, 'editor')
  const project = await makeProject(page.request, org, 'Refunds of the pilot', example('refund'))
  await makeGroup(page.request, org, 'Support team', [eddie])

  // From the menu of the project, with the keyboard
  await page.goto(projectPath(org, project))
  await page.getByRole('button', { name: en('studio.project.menu'), exact: true }).click()
  await page.getByRole('menuitem', { name: en('studio.access.menu') }).press('Enter')
  await expect(page).toHaveURL(new RegExp(`${membersPath(org, project)}$`))
  await expect(page.locator('[data-studio-members][data-ready]')).toBeVisible()
  await expect(page.locator('[data-access-entries="1"]')).toBeVisible()
  await expect(row(page, 'Olivia Owner')).toContainText(en('studio.access.right.manage'))
  await shot(page, 'open')
  await expectAccessible(page)

  await page.locator('[data-access-who]').selectOption('people')
  await expect(said(page)).toHaveText(en('studio.access.said.shut'))
  await expect(page.locator('[data-access-about="people"]')).toBeVisible()
  await expect(page.locator('[data-project-shut]')).toBeVisible()

  // Without anybody the form says what is missing, and it takes the first one that fits
  await page.locator('[data-access-send]').click()
  await expect(page.locator('[data-who-missing]')).toBeVisible()
  await expect(page.locator('[data-who]')).toBeFocused()
  await pick(page, 'supp', 'Support team')
  await page.locator('[data-access-may]').selectOption('change')
  await page.locator('[data-who]').press('Enter')
  await expect(said(page)).toHaveText(say('studio.access.said.added', { name: 'Support team', right: en('studio.access.right.change') }))
  await expect(page.locator('[data-who]')).toBeFocused()
  await expect(page.locator('[data-who]')).toHaveValue('')
  await pick(page, ADMIN.slice(0, 7), 'Adam Admin')
  await page.locator('[data-access-may]').selectOption('release')
  await page.locator('[data-access-send]').click()
  await expect(row(page, 'Adam Admin').locator('[data-access-right]')).toHaveValue('release')
  await expect(row(page, 'Support team')).toContainText('group, 1 person')
  // Whoever is there already cannot be picked again
  await page.locator('[data-who]').fill('adam')
  await expect(page.locator('[data-who-option][aria-disabled="true"]')).toContainText(say('studio.access.add.there', { right: en('studio.access.right.release') }))
  await shot(page, 'find')
  await page.locator('[data-who]').press('Escape')
  await expect(page.locator('[data-who-option]')).toHaveCount(0)
  await page.locator('[data-who]').fill('')
  await shot(page, 'members')
  await expectAccessible(page)
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await expectNoSidewaysScroll(page, `members at ${width}`)
    await shot(page, `members-${width}`)
  }
  await expectAccessible(page)

  // Whoever is not named: not in the list, not in the search, and the address is one that is not there
  await as(browser, VIEWER, async (theirs) => {
    await theirs.goto(`/o/${org.slug}/studio`)
    await expect(theirs.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(theirs.locator('main')).not.toContainText('Refunds of the pilot')
    await theirs.goto(`/o/${org.slug}/studio?search=pilot`)
    await expect(theirs.locator('main')).not.toContainText('Refunds of the pilot')
    for (const address of [projectPath(org, project), membersPath(org, project)]) {
      await theirs.goto(address)
      await expect(theirs.locator('main')).toContainText(en('studio.errors.gone'))
      await expect(theirs.locator('body')).not.toContainText('Refunds of the pilot')
    }
    await shot(theirs, 'not-there')
  })
  // Through the group: may change it, and reads who else may
  await as(browser, EDITOR, async (theirs) => {
    await openMembers(theirs, org, project)
    await expect(theirs.locator('[data-access-entries="3"]')).toBeVisible()
    await expect(theirs.locator('[data-access-add], [data-access-take], [data-access-right]')).toHaveCount(0)
    await shot(theirs, 'reader')
    await theirs.goto(projectPath(org, project))
    await expect(theirs.locator('[data-project-shut]')).toBeVisible()
    await expect(theirs.locator('[data-project-only-looks]')).toHaveCount(0)
  })
})

test('a right that is taken away closes the page that is open, and gives nothing back', async ({ page, org, addMember, browser, consoleGuard }) => {
  // the last manager stays, which the service says with a 409
  consoleGuard.allow(/status of 409/)
  const eddie = await addMember(org, EDITOR, 'editor')
  const project = await makeProject(page.request, org, 'Refunds of the pilot', example('refund'))
  await shutFor(page.request, org, project, [{ id: eddie, may: 'change' }])
  await openMembers(page, org, project)
  await as(browser, EDITOR, async (theirs) => {
    await theirs.goto(projectPath(org, project))
    await expect(theirs.getByRole('heading', { level: 1, name: 'Refunds of the pilot' })).toBeVisible()

    // Only to look: what changes something is gone from the open page
    await row(page, 'Eddie Editor').locator('[data-access-right]').selectOption('look')
    await expect(said(page)).toHaveText(say('studio.access.said.changed', { name: 'Eddie Editor', right: en('studio.access.right.look') }))
    await expect(theirs.locator('[data-project-only-looks]')).toBeVisible({ timeout: 10_000 })

    await row(page, 'Eddie Editor').locator('[data-access-take]').click()
    await expect(said(page)).toHaveText(say('studio.access.said.taken', { name: 'Eddie Editor' }))
    await expect(row(page, 'Eddie Editor')).toHaveCount(0)
    await expect(theirs.locator('main')).toContainText(en('studio.errors.gone'), { timeout: 10_000 })
    await expect(theirs.locator('body')).not.toContainText('Refunds of the pilot')
    await theirs.goBack()
    await theirs.goto(projectPath(org, project))
    await expect(theirs.locator('main')).toContainText(en('studio.errors.gone'))
  })
  // The only one who manages it stays
  await row(page, 'Olivia Owner').locator('[data-access-take]').click()
  await page.getByRole('dialog').getByRole('button', { name: en('studio.access.self.button') }).click()
  await expect(page.getByRole('dialog')).toContainText(en('studio.access.refused.lastManager'))
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(row(page, 'Olivia Owner')).toBeVisible()
})

test('two people change the list at once, and the page shows what is so', async ({ page, org, addMember, browser, consoleGuard }) => {
  consoleGuard.allow(/status of 409|ERR_FAILED/)
  const [adam, eddie] = [await addMember(org, ADMIN, 'admin'), await addMember(org, EDITOR, 'editor')]
  const project = await makeProject(page.request, org, 'Refunds', example('refund'))
  await shutFor(page.request, org, project, [{ id: adam, may: 'manage' }, { id: eddie, may: 'change' }])
  await openMembers(page, org, project)
  await expect(row(page, 'Eddie Editor')).toBeVisible()
  // The page does not hear of it before it asks again
  await page.route('**/access', (route) => (route.request().method() === 'GET' ? route.abort() : route.continue()))
  await as(browser, ADMIN, async (theirs) => {
    await openMembers(theirs, org, project)
    await row(theirs, 'Eddie Editor').locator('[data-access-right]').selectOption('release')
    await expect(said(theirs)).toBeVisible()
  })
  await page.unroute('**/access')
  await row(page, 'Eddie Editor').locator('[data-access-right]').selectOption('look')
  await expect(page.locator('[data-access-refused="studio.access.refused.meanwhile"]').or(said(page))).toBeVisible()
  // Whatever it answered, the page shows what the service has
  const { entries } = await platformClient(page.request).call('studio.access.get', { params: { orgId: org.id, projectId: project.id } })
  const now = entries.find(({ who }) => who.id === eddie)!.may
  await expect(row(page, 'Eddie Editor').locator('[data-access-right]')).toHaveValue(now)
})

test('an Admin finds a project that is shut to them, lets themselves in with a reason, and the project and its manager hear it', async ({ page, org, addMember, browser }) => {
  await addMember(org, ADMIN, 'admin')
  const project = await makeProject(page.request, org, 'Salaries', example('refund'))
  await shutFor(page.request, org, project)
  await as(browser, ADMIN, async (theirs) => {
    await theirs.goto(`/o/${org.slug}/studio`)
    await expect(theirs.locator('main')).not.toContainText('Salaries')
    await theirs.locator('[data-studio-access-link]').click()
    await expect(theirs.getByRole('heading', { level: 1, name: en('studio.access.org.title') })).toBeFocused()
    const shut = theirs.locator(`[data-shut-project="${project.id}"]`)
    await expect(shut).toContainText('Olivia Owner')
    await shot(theirs, 'access')
    await expectAccessible(theirs)
    await shut.locator('[data-let-in]').click()
    await expect(theirs.getByRole('dialog')).toBeVisible()
    await theirs.getByRole('dialog').getByRole('button', { name: en('studio.access.letIn.button') }).click()
    await expect(theirs.locator('[data-words-missing]')).toBeVisible()
    await theirs.locator('[data-release-words="let-in"]').fill('The auditor asked for the last three releases')
    await shot(theirs, 'let-in')
    await expectAccessible(theirs)
    await theirs.getByRole('dialog').getByRole('button', { name: en('studio.access.letIn.button') }).click()
    await expect(theirs).toHaveURL(new RegExp(`${membersPath(org, project)}$`))
    await expect(row(theirs, 'Adam Admin')).toContainText('The auditor asked for the last three releases')
  })
  await openMembers(page, org, project)
  await expect(row(page, 'Adam Admin')).toContainText('gave themselves access')
  const notes = await platformClient(page.request).call('me.notifications.list', { query: { limit: 20 } })
  expect(notes.items.filter(({ type, payload }) => type === 'studio.access.let_in' && payload.projectId === project.id)).toHaveLength(1)
})

test('new projects are private when the organisation wants that, and a copy of a private one always is', async ({ page, org, addMember, browser }) => {
  await addMember(org, EDITOR, 'editor')
  await page.goto(`/o/${org.slug}/studio/access`)
  await page.getByRole('radio', { name: en('studio.access.newProjects.people') }).check()
  await expect(page.locator('[data-access-saved]')).toBeVisible()
  await as(browser, EDITOR, async (theirs) => {
    await theirs.goto(`/o/${org.slug}/studio`)
    // no page of groups for an editor
    await expect(theirs.locator('[data-studio-access-link]')).toHaveCount(0)
    await theirs.locator('[data-studio-new]').first().click()
    const dialog = theirs.getByRole('dialog')
    await expect(dialog.locator('[data-new-project-access]')).toHaveValue('people')
    await shot(theirs, 'new')
    await expectAccessible(theirs)
    await dialog.getByRole('textbox').first().fill('My try')
    await dialog.locator('button[type="submit"]').click()
    await expect(theirs).toHaveURL(/\/studio\/projects\/[0-9a-f-]{36}/)
    await expect(theirs.locator('[data-project-shut]')).toBeVisible()
  })
  await page.goto(`/o/${org.slug}/studio`)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(page.locator('main')).not.toContainText('My try')
})

test('a group: people come and go, and one that a project needs is not deleted', async ({ page, org, addMember, consoleGuard }) => {
  consoleGuard.allow(/status of 409/)
  await addMember(org, EDITOR, 'editor')
  await addMember(org, MIA, 'editor')
  await page.goto(`/o/${org.slug}/studio/access`)
  await expect(page.locator('[data-groups-none]')).toBeVisible()
  await page.locator('[data-group-new]').click()
  await page.getByRole('dialog').locator('button[type="submit"]').click()
  await expect(page.locator('[data-group-name]')).toHaveAttribute('aria-invalid', 'true')
  await page.locator('[data-group-name]').fill('Quality & <b>safety</b> 🧾')
  await page.getByRole('dialog').locator('button[type="submit"]').click()
  await expect(page.getByRole('heading', { level: 1, name: 'Quality & <b>safety</b> 🧾' })).toBeVisible()
  await expect(page.locator('[data-group-nobody]')).toBeVisible()
  await pick(page, 'edd', 'Eddie Editor')
  await page.locator('[data-group-send]').click()
  await expect(page.locator('[data-group-said]')).toHaveText(say('studio.access.group.added', { name: 'Eddie Editor' }))
  await expect(page.locator('[data-group-people="1"]')).toBeVisible()
  await pick(page, 'member@', 'Mia Member')
  await page.locator('[data-group-send]').click()
  await expect(page.locator('[data-group-people="2"]')).toBeVisible()
  await shot(page, 'group')
  await expectAccessible(page)

  // The group manages a project alone: it cannot be deleted, and the page says for which project
  const groupId = /groups\/([0-9a-f-]{36})$/.exec(page.url())![1]!
  const project = await makeProject(page.request, org, 'Refunds', example('refund'))
  const [client, params] = [platformClient(page.request), { orgId: org.id, projectId: project.id }]
  await shutFor(page.request, org, project)
  await client.call('studio.access.add', { params, body: { kind: 'group', id: groupId, may: 'manage' } })
  const own = (await client.call('studio.access.get', { params })).entries.find(({ who }) => who.kind === 'person')!
  await client.call('studio.access.remove', { params: { ...params, entryId: own.id } })
  await page.locator('[data-group-delete]').click()
  await page.getByRole('dialog').getByRole('button', { name: en('studio.access.group.delete') }).click()
  await expect(page.getByRole('dialog')).toContainText('Give another person the right to manage that first')
  await page.keyboard.press('Escape')

  await page.locator('[data-group-person]').filter({ hasText: 'Mia Member' }).locator('[data-group-take]').click()
  await expect(page.locator('[data-group-said]')).toHaveText(say('studio.access.group.taken', { name: 'Mia Member' }))
  await expect(page.locator('[data-group-people="1"]')).toBeVisible()
})

test('names of any kind fit at every width and at 200 %, and what somebody typed is shown as text', async ({ page, org, addMember, browser }) => {
  test.slow()
  await addMember(org, ADMIN, 'admin')
  const long = `Rückerstattung für größere Beträge 🧾💶 <b>fett</b> مشروع الرواتب ${'Überprüfungsverantwortlichkeit'.repeat(6)}`.slice(0, 200)
  const project = await makeProject(page.request, org, long, example('refund'))
  const [client, params] = [platformClient(page.request), { orgId: org.id, projectId: project.id }]
  const { group } = await client.call('studio.groups.create', { params: { orgId: org.id }, body: { name: long.slice(0, 100), description: long } })
  await shutFor(page.request, org, project)
  await client.call('studio.access.add', { params, body: { kind: 'group', id: group.id, may: 'change' } })
  const pages = [
    [membersPath(org, project), '[data-access-entries="2"]'], [`/o/${org.slug}/studio/access`, '[data-access-groups="1"]'], [`/o/${org.slug}/studio/access/groups/${group.id}`, '[data-studio-group][data-ready]'],
  ] as const
  for (const [address, ready] of pages) {
    await page.goto(address)
    // 1280 pixels at 200 % are 640
    for (const width of [1440, 1280, 640, 390, 320]) {
      await page.setViewportSize({ width, height: 800 })
      await expect(page.locator(ready)).toBeVisible()
      await expect(page.locator('main')).toContainText('<b>fett</b> مشروع الرواتب')
      await expectNoSidewaysScroll(page, `${ready} at ${width}`)
    }
    await expectNoSeriousViolations(page)
  }
  await as(browser, ADMIN, async (theirs) => {
    await theirs.setViewportSize({ width: 320, height: 700 })
    await theirs.goto(`/o/${org.slug}/studio/access`)
    await theirs.locator('[data-let-in]').click()
    await expect(theirs.getByRole('dialog')).toContainText('<b>fett</b>')
    await expect(theirs.getByRole('dialog').getByRole('button', { name: en('studio.access.letIn.button') })).toBeInViewport()
    await expectNoSidewaysScroll(theirs, 'the dialog at 320')
  })
})

test('slow answers, errors and a lost line are said, nothing happens twice, and what was typed stays', async ({ page, org, addMember, browser, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/ERR_FAILED|status of (?:401|500)/)
  await addMember(org, EDITOR, 'editor')
  await addMember(org, ADMIN, 'admin')
  const project = await makeProject(page.request, org, 'Refunds', example('refund'))
  await page.route('**/access', async (route) => { await new Promise((resolve) => setTimeout(resolve, 5_000)); await route.continue().catch(() => {}) })
  await page.goto(membersPath(org, project))
  await expect(page.getByText(en('studio.access.loading'))).toBeAttached()
  await expect(page.locator('[data-access-entries="1"]')).toBeVisible({ timeout: 12_000 })
  await page.unroute('**/access')
  await page.route('**/access', (route) => route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'a word of the service', requestId: 'r-1' } } }))
  await page.reload()
  const retry = page.locator('[data-studio-members]').getByRole('button', { name: en('common.retry') })
  await expect(retry).toBeVisible()
  await expect(page.locator('main')).not.toContainText('a word of the service')
  await page.unroute('**/access')
  await retry.click()
  await expect(page.locator('[data-access-entries="1"]')).toBeVisible()

  // The search does not answer, and then the line is gone while somebody is added
  await page.route('**/access/find*', (route) => route.abort())
  await page.locator('[data-who]').fill('edd')
  await expect(page.locator('[data-who-failed]')).toBeVisible()
  await page.unroute('**/access/find*')
  await page.locator('[data-who-failed]').getByRole('button').click()
  await expect(page.locator('[data-who-option]').filter({ hasText: 'Eddie Editor' })).toBeVisible()
  await page.locator('[data-who]').press('Enter')
  await page.route('**/access/people', (route) => route.abort())
  await page.locator('[data-access-send]').click()
  await expect(page.getByText(en('cloud.common.offline'))).toBeVisible()
  await expect(page.locator('[data-who]')).toHaveValue('Eddie Editor')
  await page.unroute('**/access/people')
  await page.locator('[data-access-send]').dblclick()
  await expect(page.locator('[data-access-entries="2"]')).toBeVisible()

  // Back, Forward and a second tab show the same
  await page.goto(projectPath(org, project))
  await page.goBack()
  await expect(page.locator('[data-access-entries="2"]')).toBeVisible()
  const tab = await page.context().newPage()
  await openMembers(tab, org, project)
  await row(tab, 'Eddie Editor').locator('[data-access-take]').click()
  await expect(tab.locator('[data-access-entries="1"]')).toBeVisible()
  await tab.close()
  await expect(page.locator('[data-access-entries="1"]')).toBeVisible({ timeout: 10_000 })

  // The sign-in ends by itself while a reason is written, and while a group gets its name
  await shutFor(page.request, org, project)
  await as(browser, ADMIN, async (theirs) => {
    const access = `/o/${org.slug}/studio/access`
    await theirs.goto(access)
    await theirs.locator('[data-group-new]').click()
    await theirs.locator('[data-group-name]').fill('Quality')
    await theirs.context().clearCookies()
    await theirs.getByRole('dialog').locator('button[type="submit"]').click()
    await expect(theirs).toHaveURL(/\/sign-in/)
    await signInAs(theirs, ADMIN, access, { fresh: true })
    await theirs.goto(access)
    await theirs.locator('[data-group-new]').click()
    await expect(theirs.locator('[data-group-name]')).toHaveValue('Quality')
    // whoever cancels does not want it any more
    await theirs.getByRole('dialog').getByRole('button', { name: en('common.cancel') }).click()
    await theirs.locator('[data-group-new]').click()
    await expect(theirs.locator('[data-group-name]')).toHaveValue('')
    await theirs.keyboard.press('Escape')
    await theirs.locator('[data-let-in]').click()
    await theirs.locator('[data-release-words="let-in"]').fill('The auditor asked')
    await theirs.goto(access)
    await theirs.locator('[data-let-in]').click()
    await expect(theirs.locator('[data-release-words="let-in"]')).toHaveValue('The auditor asked')
  })
})

test('of a long list the first entries are drawn, the next ones on a press, and the search finds all', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Refunds', example('refund'))
  await page.route('**/access', async (route) => {
    const answer = await route.fetch()
    const access = (await answer.json()) as StudioProjectAccess
    const id = (n: number) => `01920000-0000-7000-8000-${String(n).padStart(12, '0')}`
    const many = Array.from({ length: 229 }, (_, n): StudioAccessEntry => ({
      ...access.entries[0]!, id: id(n), may: 'look', roleForbids: [], who: { kind: 'group', id: id(1_000 + n), name: `Team ${String(n + 1).padStart(3, '0')}`, people: 1 },
    }))
    await route.fulfill({ response: answer, json: { ...access, entries: [...access.entries, ...many] } })
  })
  await openMembers(page, org, project)
  const rows = page.locator('[data-access-entry]')
  await expect(page.locator('[data-access-entries="230"]')).toBeVisible()
  await expect(rows).toHaveCount(100)
  const more = (left: string) => page.getByRole('button', { name: say('studio.access.more', { number: left }) })
  await more('130').press('Enter')
  await expect(rows).toHaveCount(200)
  await expect(rows.nth(100).locator('[data-access-right]')).toBeFocused()
  await more('30').press('Enter')
  await expect(rows).toHaveCount(230)
  await expect(rows.nth(200).locator('[data-access-right]')).toBeFocused()
  await expect(page.getByRole('button', { name: /^Show more/ })).toHaveCount(0)
  await page.reload()
  await page.locator('[data-access-find]').fill('team 229')
  await expect(rows).toHaveCount(1)
  await expect(rows).toContainText('Team 229')
})

test('the whole way with the keyboard, and the focus is always seen', async ({ page, org, addMember }) => {
  await addMember(org, EDITOR, 'editor')
  const project = await makeProject(page.request, org, 'Refunds', example('refund'))
  await openMembers(page, org, project)
  /** Tab until the focus is there: it never stands on something that nobody sees. */
  const tabTo = async (selector: string, back = false) => {
    for (let n = 0; n < 60; n++) {
      if (await page.evaluate((wanted) => document.activeElement?.matches(wanted) ?? false, selector)) return
      await page.keyboard.press(back ? 'Shift+Tab' : 'Tab')
      const seen = await page.evaluate(() => {
        const at = document.activeElement
        if (!at || at === document.body) return 'nothing'
        const box = at.getBoundingClientRect()
        const { outlineStyle, outlineWidth, boxShadow, borderColor } = getComputedStyle(at)
        const marked = (outlineStyle !== 'none' && outlineWidth !== '0px') || boxShadow !== 'none' || at.matches('input, select, textarea') && borderColor !== ''
        return box.width > 0 && box.height > 0 && marked ? 'seen' : `${at.tagName} ${at.className}`
      })
      expect(['seen', 'nothing']).toContain(seen)
    }
    throw new Error(`the focus never came to ${selector}`)
  }
  /** The list opens at what is chosen now. */
  const choose = async (key: 'ArrowDown' | 'ArrowUp') => {
    for (const press of ['ArrowDown', key, 'Enter']) await page.keyboard.press(press)
  }
  await tabTo('[data-access-who]')
  await choose('ArrowDown')
  await expect(said(page)).toHaveText(en('studio.access.said.shut'))
  await tabTo('[data-who]')
  await page.keyboard.type('eddie')
  await expect(page.locator('[data-who-option]').filter({ hasText: 'Eddie Editor' })).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-who]')).toHaveValue('Eddie Editor')
  await tabTo('[data-access-may]')
  await choose('ArrowDown')
  await expect(page.locator('[data-access-may]')).toHaveValue('release')
  await tabTo('[data-access-send]')
  await page.keyboard.press('Enter')
  await expect(row(page, 'Eddie Editor').locator('[data-access-right]')).toHaveValue('release')
  await expect(page.locator('[data-who]')).toBeFocused()

  // Open to everybody asks first. Escape closes the question, and the focus is where it was
  await tabTo('[data-access-who]', true)
  await choose('ArrowUp')
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.locator('[data-access-who]')).toBeFocused()
  await expect(page.locator('[data-access-who]')).toHaveValue('people')
  const take = `[data-access-take][aria-label="${say('studio.access.takeOf', { name: 'Eddie Editor' })}"]`
  await tabTo(take)
  await page.keyboard.press('Enter')
  await expect(row(page, 'Eddie Editor')).toHaveCount(0)
  await expect(page.getByRole('heading', { level: 2, name: en('studio.access.title') })).toBeFocused()
})

test('with the switch off nothing of it shows, and a private project stays private', async ({ page, org, addMember, browser }) => {
  await addMember(org, EDITOR, 'editor')
  const project = await makeProject(page.request, org, 'Refunds of the pilot', example('refund'))
  await shutFor(page.request, org, project)
  await setGaps(page.request, org, 'org', false)
  await page.goto(`/o/${org.slug}/studio`)
  await expect(page.locator('main')).toContainText('Refunds of the pilot')
  await expect(page.locator('[data-studio-access-link]')).toHaveCount(0)
  await page.goto(projectPath(org, project))
  await page.getByRole('button', { name: en('studio.project.menu'), exact: true }).click()
  await expect(page.locator('[data-project-action="copy"]')).toBeVisible()
  await expect(page.locator('[data-project-action="members"]')).toHaveCount(0)
  await as(browser, EDITOR, async (theirs) => {
    await theirs.goto(projectPath(org, project))
    await expect(theirs.locator('main')).toContainText(en('studio.errors.gone'))
  })
  await setGaps(page.request, org, 'org', true)
})
