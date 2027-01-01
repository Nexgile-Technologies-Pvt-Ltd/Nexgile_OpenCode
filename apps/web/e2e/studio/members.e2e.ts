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
 *
 * And who may lock it (ORG-4, docs/agents/project-locks.md):
 *
 * - The project is locked for an audit while somebody has a change open: the save is refused, they ask, the lock ends, the save goes through.
 * - Parts of it: the canvas and a table wait for the end of the lock, and what is refused can be saved as a new project.
 * - Two people lock at once; whoever only looks; whoever locked it has left; a lock that ends by itself.
 * - 1,000 files and as many locks as there can be; words of any kind at every width; slow answers, errors, a lost line, a sign-in that ends.
 *
 * A commit from Git that waits for the end of a lock is in git.e2e.ts, and every way to change a project in
 * apps/platform-api/src/studio/locks/__tests__.
 */
import type { APIRequestContext, Browser, Page } from '@playwright/test'
import type { StudioAccessEntry, StudioLockNew, StudioProjectAccess, StudioProjectRight } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, signInEnds, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { pickWithArrow } from '../support/select.ts'
import { en } from '../support/session-checks.ts'
import { holds } from '../support/waits.ts'
import { bar, codePath, colleagueSaves, cursorBehind, filesOf, REFUND, saved, text } from './support/code.ts'
import { Hands } from './support/hands.ts'
import { example, makeProject, projectPath } from './support/projects.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps, type StudioOrg } from './support/studio.ts'
import { active, APPROVERS, approvers, editor, ROWS, tablesPath } from './support/tables.ts'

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

const AUDIT = 'The audit looks at version 12'
const LETTERS = example('refund').find(({ path }) => path === 'agents/letter-reader.yaml')!
/** Without the page: Olivia, or whoever asks, locks the project or a part of it. */
const lock = (request: APIRequestContext, org: StudioOrg, project: { id: string }, body: Partial<StudioLockNew> = {}) =>
  platformClient(request).call('studio.locks.lock', { params: { orgId: org.id, projectId: project.id }, body: { path: '', reason: AUDIT, until: null, ...body } })
const unlock = async (request: APIRequestContext, org: StudioOrg, project: { id: string }, path = '') => {
  const [client, params] = [platformClient(request), { orgId: org.id, projectId: project.id }]
  const { open } = await client.call('studio.locks.list', { params })
  await client.call('studio.locks.unlock', { params: { ...params, lockId: open.find((one) => one.path === path)!.id } })
}
const banner = (page: Page) => page.locator('[data-lock-banner]')
const locks = (page: Page, count: number) => page.locator(`[data-locks="${count}"][data-ready]`)
const dialog = (page: Page, name: 'studio-lock' | 'studio-ask-to-unlock' | 'studio-unlock' | 'studio-save-copy') => page.locator(`dialog[data-settings-dialog="${name}"]`)
/** An open page asks for the project every few seconds. */
const SOON = { timeout: 12_000 }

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
      await expect(theirs.locator('main')).toContainText(en('web.shell.notFound.description'))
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
    await expect(theirs.locator('main')).toContainText(en('web.shell.notFound.description'))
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

test('a group is deleted, and who goes back to the first page of Studio before the answer comes stays there', async ({ page, org }) => {
  const group = await makeGroup(page.request, org, 'Support team', [])
  await page.goto(`/o/${org.slug}/studio`)
  const toAccess = page.locator('[data-studio-access-link]')
  await toAccess.click()
  await page.getByRole('link', { name: 'Support team' }).click()
  await page.locator('[data-group-delete]').click()
  let go = () => {}
  const until = new Promise<void>((resolve) => (go = resolve))
  await page.route(`**/groups/${group.id}`, async (route) => {
    if (route.request().method() === 'DELETE') await until
    await route.continue()
  })
  const sent = page.waitForRequest((request) => request.method() === 'DELETE')
  await page.getByRole('dialog').getByRole('button', { name: en('studio.access.group.delete') }).click()
  const request = await sent
  // two pages back, past the one where the answer would lead
  await page.evaluate(() => history.go(-2))
  await expect(toAccess).toBeVisible()
  go()
  expect((await request.response())?.ok()).toBe(true)
  await holds(() => page.evaluate(() => location.pathname), `/o/${org.slug}/studio`, 1_000, 'the page that they went to')
  await toAccess.click()
  await expect(page.locator('[data-groups-none]')).toBeVisible()
})

test('whoever gives or takes a right can say why: it goes with the next change alone, stays after a refusal, and the audit log shows it', async ({ page, org, addMember, consoleGuard }) => {
  consoleGuard.allow(/ERR_FAILED/)
  await addMember(org, EDITOR, 'editor')
  const project = await makeProject(page.request, org, 'Refunds', example('refund'))
  const group = await makeGroup(page.request, org, 'Support team', [])
  const [folded, why] = [page.locator('[data-access-why]'), page.locator('[data-access-why-field]')]
  await openMembers(page, org, project)
  await expect(why).toBeHidden()
  await folded.getByText(en('studio.access.why.open')).press('Enter')
  await why.fill('The pilot begins <b>on Monday</b>')
  await expectAccessible(page)

  // The line is gone while it is sent: the words stay, and go with the next press
  await page.route('**/access', (route) => (route.request().method() === 'PUT' ? route.abort() : route.continue()))
  await page.locator('[data-access-who]').selectOption('people')
  await expect(page.getByText(en('cloud.common.offline'))).toBeVisible()
  await expect(why).toHaveValue('The pilot begins <b>on Monday</b>')
  await page.unroute('**/access')
  await page.locator('[data-access-who]').selectOption('people')
  await expect(said(page)).toHaveText(en('studio.access.said.shut'))
  await expect(why).toHaveValue('')

  await pick(page, 'edd', 'Eddie Editor')
  await page.locator('[data-access-may]').selectOption('change')
  await why.fill('He writes the letters')
  await page.locator('[data-access-send]').click()
  await expect(row(page, 'Eddie Editor').locator('[data-access-right]')).toHaveValue('change')
  await expect(why).toHaveValue('')
  // Without a word the record has none, and what is typed for the next change while one is on its way stays
  let go = () => {}
  await page.route('**/access/people/*', async (route) => { await new Promise<void>((resolve) => { go = resolve }); await route.continue() }, { times: 1 })
  await row(page, 'Eddie Editor').locator('[data-access-right]').selectOption('look')
  await why.fill('The pilot is over')
  go()
  await expect(said(page)).toHaveText(say('studio.access.said.changed', { name: 'Eddie Editor', right: en('studio.access.right.look') }))
  await expect(why).toHaveValue('The pilot is over')
  await shot(page, 'why')
  await row(page, 'Eddie Editor').locator('[data-access-take]').click()
  await expect(page.locator('[data-access-entries="1"]')).toBeVisible()

  await page.goto(`/o/${org.slug}/studio/access/groups/${group.id}`)
  await pick(page, 'edd', 'Eddie Editor')
  await folded.getByText(en('studio.access.why.open')).click()
  await why.fill('He helps until June')
  await page.locator('[data-group-send]').click()
  await expect(page.locator('[data-group-people="1"]')).toBeVisible()
  await expect(why).toHaveValue('')

  await page.goto(`/o/${org.slug}/settings/audit`)
  await expect(page.locator('[data-audit-summary]').filter({ hasText: 'He helps until June' })).toBeVisible()
  await page.locator('[data-audit-summary]').filter({ hasText: 'on Monday' }).scrollIntoViewIfNeeded()
  await shot(page, 'why-in-the-audit-log')
  const { items } = await platformClient(page.request).call('audit.list', { params: { orgId: org.id }, query: { limit: 100 } })
  const kept = items.filter(({ action }) => /^studio\.(?:access\.(?:set|given|taken_away)|group\.person_added)$/.test(action)).map(({ action, details }) => [action, (details as { reason?: string }).reason ?? null])
  expect(kept.reverse().slice(-5)).toEqual([
    ['studio.access.set', 'The pilot begins <b>on Monday</b>'], ['studio.access.given', 'He writes the letters'], ['studio.access.given', null], ['studio.access.taken_away', 'The pilot is over'],
    ['studio.group.person_added', 'He helps until June'],
  ])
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

  // A page with several lists: when the line is back, one press brings all of them, not only the one beside the button
  const PARTS = /\/api\/v1\/orgs\/[^/]+\/studio\//
  await page.route(PARTS, (route) => route.abort())
  await page.goto(`/o/${org.slug}/studio/access`)
  const retries = page.locator('main').getByRole('button', { name: en('common.retry') })
  await expect(retries).toHaveCount(4)
  await page.unroute(PARTS)
  await retries.first().click()
  await expect(retries).toHaveCount(0)
  await expect(page.locator('main')).not.toContainText(en('cloud.common.offline'))
  await expect(page.locator('[data-access-new-projects]')).toBeVisible()
  await expect(page.locator('[data-access-groups]')).toBeVisible()

  // The sign-in ends by itself while a reason is written, and while a group gets its name
  await shutFor(page.request, org, project)
  await as(browser, ADMIN, async (theirs) => {
    const access = `/o/${org.slug}/studio/access`
    await theirs.goto(access)
    await theirs.locator('[data-group-new]').click()
    await theirs.locator('[data-group-name]').fill('Quality')
    await signInEnds(theirs, theirs.getByRole('dialog').locator('button[type="submit"]'))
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
  await tabTo('[data-access-who]')
  await pickWithArrow(page.locator('[data-access-who]'), 'ArrowDown')
  await expect(said(page)).toHaveText(en('studio.access.said.shut'))
  await tabTo('[data-who]')
  await page.keyboard.type('eddie')
  await expect(page.locator('[data-who-option]').filter({ hasText: 'Eddie Editor' })).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-who]')).toHaveValue('Eddie Editor')
  await tabTo('[data-access-may]')
  await pickWithArrow(page.locator('[data-access-may]'), 'ArrowDown')
  await expect(page.locator('[data-access-may]')).toHaveValue('release')
  await tabTo('[data-access-send]')
  await page.keyboard.press('Enter')
  await expect(row(page, 'Eddie Editor').locator('[data-access-right]')).toHaveValue('release')
  await expect(page.locator('[data-who]')).toBeFocused()

  // Open to everybody asks first. Escape closes the question, and the focus is where it was
  await tabTo('[data-access-who]', true)
  await pickWithArrow(page.locator('[data-access-who]'), 'ArrowUp')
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
  await lock(page.request, org, project)
  await setGaps(page.request, org, 'org', false)
  await page.goto(`/o/${org.slug}/studio`)
  await expect(page.locator('main')).toContainText('Refunds of the pilot')
  await expect(page.locator('[data-studio-access-link]')).toHaveCount(0)
  await page.goto(projectPath(org, project))
  await page.getByRole('button', { name: en('studio.project.menu'), exact: true }).click()
  await expect(page.locator('[data-project-action="copy"]')).toBeVisible()
  await expect(page.locator('[data-project-action="members"]')).toHaveCount(0)
  // nobody could unlock now, so what is locked holds nothing and is not shown
  await expect(banner(page)).toHaveCount(0)
  await colleagueSaves(page, org, project, 1, [{ path: 'policies/new.cedar', content: 'forbid (principal, action, resource);\n' }])
  await as(browser, EDITOR, async (theirs) => {
    await theirs.goto(projectPath(org, project))
    await expect(theirs.locator('main')).toContainText(en('web.shell.notFound.description'))
  })
  await setGaps(page.request, org, 'org', true)
})

test('locked for an audit while Eddie has a change open: his save waits, he asks, Olivia unlocks, and nothing is lost', async ({ page, org, addMember, browser }) => {
  test.slow()
  const eddie = await addMember(org, EDITOR, 'editor')
  const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
  for (let version = 1; version < 12; version++) await colleagueSaves(page, org, project, version, [{ ...LETTERS, content: `${LETTERS.content}# Edition ${version + 1}\n` }])
  await shutFor(page.request, org, project, [{ id: eddie, may: 'change' }])
  await as(browser, EDITOR, async (theirs) => {
    await theirs.goto(codePath(org, project, REFUND))
    await cursorBehind(theirs, REFUND, 'title: ')
    await theirs.keyboard.type(' again')
    await expect(bar(theirs)).toBeVisible()

    // Olivia locks it. Without a reason the form says so
    await openMembers(page, org, project)
    await expect(locks(page, 0)).toBeVisible()
    await shot(page, 'not-locked')
    await page.locator('[data-lock-project]').click()
    await page.locator('[data-lock-send]').click()
    await expect(page.locator('[data-lock-reason]')).toBeFocused()
    await expect(dialog(page, 'studio-lock')).toContainText(en('studio.locks.new.reasonMissing'))
    await page.locator('[data-lock-reason]').fill(AUDIT)
    await page.locator('[data-lock-until]').fill('2020-01-01T10:00')
    await page.locator('[data-lock-send]').click()
    await expect(dialog(page, 'studio-lock')).toContainText(en('studio.locks.new.past'))
    await shot(page, 'lock')
    await expectAccessible(page)
    await page.locator('[data-lock-until]').fill('')
    await page.locator('[data-lock-send]').click()
    await expect(page.locator('[data-lock-said]')).toBeVisible()
    const card = page.locator('[data-lock-card="locked"]')
    for (const words of [say('studio.locks.by', { name: 'Olivia Owner' }), AUDIT, 'version 12']) await expect(card).toContainText(words)
    // whoever locked it has nobody to ask
    await expect(card.locator('[data-lock-ask]')).toHaveCount(0)
    await expectAccessible(page)

    // Eddie hears it on the page that he has open. What he typed is there, and stays there when the save is refused
    await expect(banner(theirs)).toContainText(AUDIT, SOON)
    await expect(text(theirs, REFUND)).toContainText(' again')
    await theirs.locator('[data-save-code]').click()
    await expect(theirs.locator('[data-locked-save=""]')).toContainText(AUDIT)
    await expect(text(theirs, REFUND)).toContainText(' again')
    await shot(theirs, 'refused')
    await expectAccessible(theirs)
    expect((await filesOf(page, org, project)).version).toBe(12)

    await banner(theirs).locator('[data-lock-ask]').click()
    await theirs.locator('[data-ask-words]').fill('The limit is wrong since Monday')
    await expectAccessible(theirs)
    await theirs.locator('[data-ask-send]').click()
    await expect(dialog(theirs, 'studio-ask-to-unlock')).toHaveCount(0)
    await expect(banner(theirs)).toContainText(en('studio.locks.said.asked'))
    // After another look at the page he has asked already
    const second = await theirs.context().newPage()
    await second.goto(projectPath(org, project))
    await banner(second).locator('[data-lock-ask]').click()
    await expect(second.locator('[data-asked-before]')).toBeVisible()
    await expect(second.locator('[data-ask-words]')).toHaveCount(0)
    await second.close()

    await expect(card.locator('[data-lock-asks="1"]')).toContainText('The limit is wrong since Monday', SOON)
    const notes = async (request: APIRequestContext) => (await platformClient(request).call('me.notifications.list', { query: { limit: 20 } })).items.filter(({ payload }) => payload.projectId === project.id).map(({ type }) => type)
    expect(await notes(page.request)).toContain('studio.lock.asked')
    await shot(page, 'locked')
    await card.locator('[data-lock-unlock]').click()
    await dialog(page, 'studio-unlock').getByRole('button', { name: en('studio.locks.unlock.button') }).click()
    await expect(page.locator('[data-lock-card="open"]')).toBeVisible()
    await page.locator('[data-locks-ended="1"] summary').click()
    await expect(page.locator('[data-lock-ended=""]')).toContainText('Olivia Owner')
    await expectAccessible(page)

    await expect(banner(theirs)).toHaveCount(0, SOON)
    await theirs.locator('[data-save-code]').click()
    await saved(theirs, 13)
    expect(await notes(theirs.request)).toContain('studio.lock.ended')
  })
  const { version, files } = await filesOf(page, org, project)
  expect([version, files.get(REFUND)!.includes(' again')]).toEqual([13, true])
  // The list of versions says which one was looked at
  await page.goto(`${projectPath(org, project)}/versions`)
  await expect(page.locator('[data-version-locks]')).toHaveCount(1)
  await expect(page.locator('[data-version-locks]')).toContainText('Olivia Owner')
  await shot(page, 'versions')
  await expectAccessible(page)
})

test('a file and a folder are locked: the canvas and a table wait for the end, and what is refused can go into a new project', async ({ page, org, addMember, browser }) => {
  test.slow()
  await addMember(org, EDITOR, 'editor')
  const project = await makeProject(page.request, org, 'Invoices', [...example('refund'), approvers(ROWS)])
  await lock(page.request, org, project, { path: REFUND, reason: 'Finance checks the steps' })
  await as(browser, EDITOR, async (theirs) => {
    const title = theirs.locator('[data-step-form] [data-field="title"]').getByRole('textbox')
    const state = theirs.locator('[data-save-state]')
    await theirs.goto(projectPath(org, project))
    await expect(banner(theirs)).toContainText(REFUND)
    await theirs.locator('[data-step="book"]').click()
    await title.fill('Give the money back')
    await title.press('Tab')
    await expect(theirs.locator(`[data-locked-save="${REFUND}"]`)).toContainText('Finance checks the steps')
    // a second change is not sent only to be refused again, and is on the page like the first one
    let sent = 0
    theirs.on('request', (request) => { if (request.method() === 'POST' && request.url().endsWith('/versions')) sent++ })
    await title.fill('Give all the money back')
    await title.press('Tab')
    await expect(theirs.locator('[data-step="book"]')).toContainText('Give all the money back')
    await shot(theirs, 'canvas')
    await expectAccessible(theirs)
    expect([sent, (await filesOf(page, org, project)).version]).toEqual([0, 1])
    await unlock(page.request, org, project, REFUND)
    await expect(theirs.locator('[data-locked-save]')).toHaveCount(0, SOON)
    await expect(state).toHaveAttribute('data-save-state', 'saved')
    const now = await filesOf(page, org, project)
    expect([now.version, now.files.get(REFUND)!.includes('Give all the money back')]).toEqual([2, true])

    // The table is in a locked folder. It becomes a project of its own, and the locked one stays as it is
    await lock(page.request, org, project, { path: 'ontology/rules/', reason: 'Only finance changes the rules' })
    await theirs.goto(tablesPath(org, project, { rule: 'who-approves' }))
    await expect(editor(theirs)).toBeVisible()
    await theirs.locator('[data-table-row="middle"] [role="gridcell"]').nth(4).click()
    await expect(active(theirs)).toBeVisible()
    await theirs.keyboard.type('9')
    await theirs.keyboard.press('Enter')
    await theirs.locator('[data-save-table]').click()
    await expect(theirs.locator('[data-locked-save="ontology/rules/"]')).toContainText('Only finance changes the rules')
    await shot(theirs, 'table')
    await theirs.locator('[data-save-copy]').click()
    const form = dialog(theirs, 'studio-save-copy')
    await expect(form.getByRole('textbox')).toBeFocused()
    await form.getByRole('textbox').fill('Invoices with nine days')
    await expectAccessible(theirs)
    await theirs.locator('[data-copy-send]').dblclick()
    await expect(form).toHaveCount(0)
    await expect(theirs).not.toHaveURL(new RegExp(project.id))
    await expect(theirs.getByRole('heading', { level: 1, name: 'Invoices with nine days' })).toBeVisible()
    await expect(theirs).toHaveURL(/\/tables\?/)
    await expect(banner(theirs)).toHaveCount(0)
    const copy = await filesOf(theirs, org, { id: /projects\/([0-9a-f-]{36})/.exec(theirs.url())![1]! })
    expect([copy.version, copy.files.get(APPROVERS)!.includes('days: 9')]).toEqual([2, true])
  })
  expect((await filesOf(page, org, project)).files.get(APPROVERS)).not.toContain('days: 9')
  const { projects } = await platformClient(page.request).call('studio.projects.list', { params: { orgId: org.id }, query: {} })
  expect(projects.map(({ title }) => title).sort()).toEqual(['Invoices', 'Invoices with nine days'])
})

test('two people lock the same at once: one lock, and the second one reads whose it is', async ({ page, org, addMember, browser, consoleGuard }) => {
  consoleGuard.allow(/status of 409/)
  await addMember(org, ADMIN, 'admin')
  const project = await makeProject(page.request, org, 'Refunds', example('refund'))
  await openMembers(page, org, project)
  await page.locator('[data-lock-project]').click()
  await page.locator('[data-lock-reason]').fill('Mine')
  await as(browser, ADMIN, async (theirs) => {
    await openMembers(theirs, org, project)
    await theirs.locator('[data-lock-project]').click()
    await theirs.locator('[data-lock-reason]').fill('The one that was faster')
    await theirs.locator('[data-lock-send]').dblclick()
    await expect(theirs.locator('[data-lock-card="locked"]')).toContainText('Adam Admin')
    await page.locator('[data-lock-send]').click()
    await expect(page.locator('[data-lock-refused="studio.locks.refused.already"]')).toBeVisible()
    await expect(page.locator('[data-lock-reason]')).toHaveValue('Mine')
    await page.keyboard.press('Escape')
    await expect(page.locator('[data-lock-card="locked"]')).toContainText('The one that was faster', SOON)
    // Both unlock it: it ends once, and neither page is wrong
    for (const one of [page, theirs]) await one.locator('[data-lock-card="locked"] [data-lock-unlock]').click()
    await Promise.all([page, theirs].map((one) => dialog(one, 'studio-unlock').getByRole('button', { name: en('studio.locks.unlock.button') }).click()))
    for (const one of [page, theirs]) await expect(one.locator('[data-lock-card="open"]')).toBeVisible(SOON)
    for (const one of [page, theirs]) await expect(one.locator('[data-locks-ended="1"]')).toBeAttached()
  })
})

test('whoever only looks reads who locked it and why, and changes nothing, also not through the service', async ({ page, org, addMember, browser }) => {
  await addMember(org, VIEWER, 'viewer')
  const project = await makeProject(page.request, org, 'Refunds', example('refund'))
  await lock(page.request, org, project)
  await lock(page.request, org, project, { path: REFUND, reason: 'Finance checks the steps' })
  await as(browser, VIEWER, async (theirs) => {
    await openMembers(theirs, org, project)
    await expect(locks(theirs, 2)).toContainText(AUDIT)
    await expect(locks(theirs, 2)).toContainText('Finance checks the steps')
    await expect(theirs.locator('[data-locks]').getByRole('button')).toHaveCount(0)
    await theirs.goto(projectPath(org, project))
    await expect(banner(theirs)).toContainText(AUDIT)
    await expect(banner(theirs).getByRole('button')).toHaveCount(0)
    await shot(theirs, 'looks')
    const lockId = (await platformClient(theirs.request).call('studio.locks.list', { params: { orgId: org.id, projectId: project.id } })).open[0]!.id
    const params = { orgId: org.id, projectId: project.id }
    for (const call of [
      () => lock(theirs.request, org, project, { path: 'policies/' }), () => platformClient(theirs.request).call('studio.locks.unlock', { params: { ...params, lockId } }),
      () => platformClient(theirs.request).call('studio.locks.ask', { params: { ...params, lockId }, body: { words: '' } }),
    ]) expect(await call().then(() => 'done', ({ code }: { code: string }) => code)).toBe('forbidden')
  })
})

test('whoever locked it has left: the page says that nobody can unlock it, and an administrator does', async ({ page, org, addMember, browser }) => {
  const [adam, eddie] = [await addMember(org, ADMIN, 'admin'), await addMember(org, EDITOR, 'editor')]
  const project = await makeProject(page.request, org, 'Salaries', example('refund'))
  // Adam manages it alone, locks it and leaves
  await shutFor(page.request, org, project, [{ id: adam, may: 'manage' }, { id: eddie, may: 'change' }])
  const [client, params] = [platformClient(page.request), { orgId: org.id, projectId: project.id }]
  await as(browser, ADMIN, async (theirs) => { await lock(theirs.request, org, project, { reason: 'Until I am back' }) })
  const own = (await client.call('studio.access.get', { params })).entries.find(({ who }) => who.name === 'Olivia Owner')!
  await client.call('studio.access.remove', { params: { ...params, entryId: own.id } })
  await client.call('orgs.members.remove', { params: { orgId: org.id, userId: adam } })
  await as(browser, EDITOR, async (theirs) => {
    await openMembers(theirs, org, project)
    await expect(theirs.locator('[data-lock-card="locked"] [data-nobody-unlocks]')).toBeVisible()
    await shot(theirs, 'nobody')
    await expectAccessible(theirs)
    await page.goto(`/o/${org.slug}/studio/access`)
    await page.locator(`[data-shut-project="${project.id}"] [data-let-in]`).click()
    await page.locator('[data-release-words="let-in"]').fill('Adam has left')
    await page.getByRole('dialog').getByRole('button', { name: en('studio.access.letIn.button') }).click()
    // To look is not enough to unlock. Who only looks takes more on the page itself
    await expect(page.locator('[data-lock-card="locked"]')).toBeVisible()
    await expect(page.locator('[data-lock-unlock]')).toHaveCount(0)
    await page.locator('[data-let-in-more]').click()
    await expect(page.locator('[data-let-in-may]')).toHaveValue('manage')
    await expect(page.locator('[data-let-in-may] option')).toHaveCount(3)
    await expectAccessible(page)
    await page.locator('[data-release-words="let-in"]').fill('Somebody has to unlock it')
    await page.getByRole('dialog').getByRole('button', { name: en('studio.access.letIn.buttonMore') }).click()
    await expect(said(page)).toHaveText(en('studio.access.said.more'))
    await expect(page.locator('[data-let-in-more]')).toHaveCount(0)
    await page.locator('[data-lock-card="locked"] [data-lock-unlock]').click()
    await dialog(page, 'studio-unlock').getByRole('button', { name: en('studio.locks.unlock.button') }).click()
    await expect(page.locator('[data-lock-card="open"]')).toBeVisible()
    await expect(theirs.locator('[data-lock-card]')).toHaveCount(0, SOON)
  })
})

test('a lock with an end is over at its time, on every open page and without anybody', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Refunds', example('refund'))
  await openMembers(page, org, project)
  await lock(page.request, org, project, { until: new Date(Date.now() + 15_000).toISOString() })
  await expect(page.locator('[data-lock-card="locked"]')).toBeVisible(SOON)
  const canvas = await page.context().newPage()
  await canvas.goto(projectPath(org, project))
  await expect(banner(canvas)).toBeVisible()
  await expect(banner(canvas)).toHaveCount(0, { timeout: 30_000 })
  await canvas.close()
  await expect(page.locator('[data-lock-card="open"]')).toBeVisible(SOON)
  await page.locator('[data-locks-ended="1"] summary').click()
  await expect(page.locator('[data-lock-ended=""]')).toContainText('It ended by itself')
  await colleagueSaves(page, org, project, 1, [{ ...LETTERS, content: `${LETTERS.content}# After the audit\n` }])
})

test('of 1,000 files the right one is found, and as many locks as there can be are read at once', async ({ page, org }) => {
  test.slow()
  const many = Array.from({ length: 1_000 }, (_, n) => ({ path: `skills/skill-${String(n).padStart(4, '0')}/SKILL.md`, content: `---\nname: skill-${n}\ndescription: Number ${n}\n---\nDo ${n}.\n` }))
  const project = await makeProject(page.request, org, 'Many', [...example('refund'), ...many])
  await openMembers(page, org, project)
  await expect(page.locator('[data-no-parts]')).toBeVisible()
  await page.locator('[data-lock-another]').click()
  const form = dialog(page, 'studio-lock')
  await expect(form.locator('[data-lock-parts="100"]')).toBeVisible()
  await page.locator('[data-lock-send]').click()
  await expect(form.locator('[data-lock-part-missing]')).toBeVisible()
  await expect(form.locator('[data-lock-find]')).toBeFocused()
  await form.locator('[data-lock-find]').fill('nothing like it')
  await expect(form.locator('[data-lock-found="0"]')).toHaveText(en('studio.locks.new.foundNone'))
  await form.locator('[data-lock-find]').fill('0777')
  await expect(form.locator('[data-lock-found="2"]')).toBeAttached()
  await expectAccessible(page)
  await form.locator('[data-lock-part="skills/skill-0777/"]').check()
  await page.locator('[data-lock-reason]').fill('Checked by hand')
  await page.locator('[data-lock-send]').click()
  await expect(locks(page, 1)).toContainText('skills/skill-0777/')
  // the folder is taken, its file is not
  await page.locator('[data-lock-another]').click()
  await form.locator('[data-lock-find]').fill('0777')
  await expect(form.locator('[data-lock-part="skills/skill-0777/"]')).toBeDisabled()
  await expect(form.locator('[data-lock-part="skills/skill-0777/SKILL.md"]')).toBeEnabled()
  await page.keyboard.press('Escape')

  for (let n = 1; n < 50; n++) await lock(page.request, org, project, { path: many[n]!.path, reason: `Number ${n}` })
  const took: number[] = []
  for (let look = 0; look < 5; look++) {
    const from = performance.now()
    await page.goto(membersPath(org, project))
    await expect(locks(page, 50)).toBeVisible()
    took.push(performance.now() - from)
  }
  test.info().annotations.push({ type: 'opening the page with 1,000 files and 50 locks', description: `${took.map(Math.round).join(', ')} ms` })
  await expect(page.locator('[data-locks-full]')).toBeVisible()
  await expect(page.locator('[data-lock-another]')).toHaveCount(0)
  await expectAccessible(page)
  await page.goto(projectPath(org, project))
  await expect(banner(page)).toContainText('50')
})

test('words of any kind fit at every width, and what somebody typed is shown as text', async ({ page, org, addMember, browser }) => {
  test.slow()
  await addMember(org, EDITOR, 'editor')
  const long = `Prüfung der größeren Beträge 🧾💶 <b>fett</b> مشروع الرواتب ${'Überprüfungsverantwortlichkeit'.repeat(6)}`.slice(0, 200)
  // The longest name that a file can have
  const path = `policies/${'verylong'.repeat(8)}.cedar`
  const project = await makeProject(page.request, org, long, [...example('refund'), { path, content: '// Nothing yet\n' }])
  await lock(page.request, org, project, { reason: long, until: new Date(Date.now() + 86_400_000).toISOString() })
  await lock(page.request, org, project, { path, reason: long })
  const { open } = await platformClient(page.request).call('studio.locks.list', { params: { orgId: org.id, projectId: project.id } })
  await as(browser, EDITOR, async (theirs) => {
    for (const { id } of open) await platformClient(theirs.request).call('studio.locks.ask', { params: { orgId: org.id, projectId: project.id, lockId: id }, body: { words: long } })
  })
  const places = [[membersPath(org, project), locks(page, 2)], [projectPath(org, project), banner(page)], [`${projectPath(org, project)}/versions`, page.locator('[data-version-locks]')]] as const
  for (const [address, ready] of places) {
    await page.goto(address)
    // 1280 pixels at 200 % are 640
    for (const width of [1440, 1280, 640, 390, 320]) {
      await page.setViewportSize({ width, height: 800 })
      await expect(ready).toBeVisible()
      await expect(ready).toContainText('<b>fett</b> مشروع الرواتب')
      await expectNoSidewaysScroll(page, `${address} at ${width}`)
      if (width !== 1280) await shot(page, `${address.split('/').at(-1)!.slice(0, 8)}-${width}`)
    }
    await expectNoSeriousViolations(page)
  }
  await page.goto(membersPath(org, project))
  for (const selector of ['[data-lock-card="locked"] [data-lock-unlock]', '[data-lock-another]']) {
    await page.locator(selector).click()
    await expectNoSidewaysScroll(page, `the dialog of ${selector} at 320`)
    await expect(page.getByRole('dialog').getByRole('button').last()).toBeInViewport()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.locator(selector)).toBeFocused()
  }
})

test('locking with slow answers, errors and a lost line: it is said, it happens once, and what was typed stays', async ({ page, org, addMember, browser, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/ERR_FAILED|status of (?:401|500)/)
  await addMember(org, EDITOR, 'editor')
  const project = await makeProject(page.request, org, 'Refunds', example('refund'))
  const [own, anywhere] = [/\/locks$/, /\/locks(\/.*)?$/]
  await page.route(own, async (route) => { await new Promise((resolve) => setTimeout(resolve, 5_000)); await route.continue().catch(() => {}) })
  await page.goto(membersPath(org, project))
  await expect(page.locator('[data-locks=""]').getByText(en('studio.locks.loading'))).toBeAttached()
  await expect(locks(page, 0)).toBeVisible({ timeout: 12_000 })
  await page.unroute(own)
  await page.route(own, (route) => route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'a word of the service', requestId: 'r-1' } } }))
  await page.reload()
  const retry = page.locator('[data-locks=""]').getByRole('button', { name: en('common.retry') })
  await expect(retry).toBeVisible()
  await expect(page.locator('main')).not.toContainText('a word of the service')
  await page.unroute(own)
  await retry.click()
  await expect(locks(page, 0)).toBeVisible()

  await page.locator('[data-lock-project]').click()
  await page.locator('[data-lock-reason]').fill(AUDIT)
  await page.route(own, (route) => (route.request().method() === 'POST' ? route.abort() : route.continue()))
  await page.locator('[data-lock-send]').click()
  await expect(dialog(page, 'studio-lock').getByText(en('cloud.common.offline'))).toBeVisible()
  await expect(page.locator('[data-lock-reason]')).toHaveValue(AUDIT)
  await page.unroute(own)
  // The answer gets lost, and the second press is the same lock
  let lost = 0
  await page.route(own, async (route) => {
    if (route.request().method() !== 'POST' || lost++ > 0) return route.continue()
    await route.fetch()
    await route.abort()
  })
  await page.locator('[data-lock-send]').click()
  await expect.poll(() => lost).toBeGreaterThan(0)
  await expect(async () => {
    if (await dialog(page, 'studio-lock').isVisible()) await page.locator('[data-lock-send]').click({ timeout: 500 })
    await expect(locks(page, 1)).toBeVisible({ timeout: 1_000 })
  }).toPass()
  await page.unroute(own)
  const { open, ended } = await platformClient(page.request).call('studio.locks.list', { params: { orgId: org.id, projectId: project.id } })
  expect([open.length, ended.length]).toEqual([1, 0])

  // Back, Forward and a second tab show the same
  await page.goto(projectPath(org, project))
  await page.goBack()
  await expect(locks(page, 1)).toBeVisible()
  const tab = await page.context().newPage()
  await openMembers(tab, org, project)
  await tab.locator('[data-lock-card="locked"] [data-lock-unlock]').click()
  await dialog(tab, 'studio-unlock').getByRole('button', { name: en('studio.locks.unlock.button') }).dblclick()
  await expect(locks(tab, 0)).toBeVisible()
  await tab.close()
  await expect(locks(page, 0)).toBeVisible(SOON)

  // The sign-in ends while a reason and the words of an ask are written
  await lock(page.request, org, project)
  await as(browser, EDITOR, async (theirs) => {
    await theirs.goto(projectPath(org, project))
    await banner(theirs).locator('[data-lock-ask]').click()
    await theirs.locator('[data-ask-words]').fill('The limit is wrong')
    await theirs.route(anywhere, (route) => (route.request().method() === 'POST' ? route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'no', requestId: 'r-2' } } }) : route.continue()))
    await theirs.locator('[data-ask-send]').click()
    await expect(dialog(theirs, 'studio-ask-to-unlock').locator('[data-lock-refused]')).toBeVisible()
    await theirs.unroute(anywhere)
    await signInEnds(theirs, theirs.locator('[data-ask-send]'))
    await signInAs(theirs, EDITOR, projectPath(org, project), { fresh: true })
    await theirs.goto(projectPath(org, project))
    await banner(theirs).locator('[data-lock-ask]').click()
    await expect(theirs.locator('[data-ask-words]')).toHaveValue('The limit is wrong')
    await theirs.locator('[data-ask-words]').press('Enter')
    await expect(banner(theirs)).toContainText(en('studio.locks.said.asked'))
  })
})

test('locking, asking and unlocking with the keyboard alone', async ({ page, org, addMember, browser }) => {
  await addMember(org, EDITOR, 'editor')
  const project = await makeProject(page.request, org, 'Refunds', example('refund'))
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await openMembers(page, org, project)
  const hands = new Hands(page, false)
  await hands.press(page.locator('[data-lock-project]'))
  // Escape closes what was opened last, and the focus is where it was
  await expect(dialog(page, 'studio-lock')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-lock-project]')).toBeFocused()
  await hands.press(page.locator('[data-lock-another]'))
  await hands.write(page.locator('[data-lock-find]'), 'policies')
  await hands.reach(page.locator('[data-lock-part]').first())
  await page.keyboard.press('Space')
  await hands.write(page.locator('[data-lock-reason]'), 'Only finance changes these')
  await page.keyboard.press('Enter')
  await expect(locks(page, 1)).toBeVisible()
  await expect(dialog(page, 'studio-lock')).toHaveCount(0)
  await as(browser, EDITOR, async (theirs) => {
    await openMembers(theirs, org, project)
    const hands = new Hands(theirs, false)
    // an editor of a project that is open to everybody approves its releases too, so Eddie may also unlock
    await hands.press(theirs.locator('[data-lock] [data-lock-ask]'))
    await expect(theirs.locator('[data-ask-words]')).toBeFocused()
    await theirs.keyboard.type('One more rule')
    await theirs.keyboard.press('Enter')
    await expect(theirs.locator('[data-lock] [data-lock-asked]')).toBeVisible()
  })
  await expect(page.locator('[data-lock-asks="1"]')).toBeVisible(SOON)
  await hands.press(page.locator('[data-lock] [data-lock-unlock]'))
  await hands.press(dialog(page, 'studio-unlock').getByRole('button', { name: en('studio.locks.unlock.button') }))
  await expect(locks(page, 0)).toBeVisible()
  await expect(dialog(page, 'studio-unlock')).toHaveCount(0)
  // the button that opened it is gone: the focus is at its place in the list, not at the top of the page
  await expect.poll(() => page.evaluate(() => document.activeElement?.closest('[data-locks]') !== null)).toBe(true)
})
