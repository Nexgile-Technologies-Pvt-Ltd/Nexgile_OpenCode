/**
 * QAL (#1865): what somebody may do in a project changes while a page of it is open.
 *
 * - An Editor becomes a Viewer: within seconds the buttons go whose press would be refused, also on the pages whose own answer says
 *   what the reader may do, and the page says why. Made an Editor again, they are back. Nobody reloads.
 * - The same when it is their role in the organisation that changes, which no list of the project says: also the buttons that go by the role
 *   in the organisation alone.
 * - The same for a change between the page's reading of the project and the opening of its event stream.
 * - A page whose event stream is refused, because too many are open, finds out by itself.
 * - An approved document, whose text nobody can write in: it takes no more suggestions, and the tree beside it offers nothing that is refused.
 * - In the middle of writing the page stays as it is, says that nothing can be saved, and follows when the person says so: a comment on a
 *   work item and one on a test case. An answer of the page itself may know of the new role a moment sooner: that takes no words away either.
 * - A page that the role does not open says who opens it and whom to ask, and not that there is no such page. It opens by itself once the
 *   person has the role.
 * - The project is archived while it is open: the page says what happened, and opens again by itself once it is restored.
 * - Somebody is taken out of the organisation: every open window says so at once, also Home, which asks the server nothing by itself; the
 *   comment that was being written stands there to copy, and the start page leads on.
 * - The note fits 320 pixels, axe finds nothing serious, and it is worked with the keyboard.
 */
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { editorSpec, lockDocument, openDocument, seedDocument } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, specsPaths, test, userIdOf, type SpecsTeam } from './support/specs-fixtures.ts'

const EDDIE = 'editor@acme.test'
const note = (page: Page) => page.locator('[data-rights-note]')
const nowRole = (role: 'viewer' | 'editor') => en('specs.project.rights.role', { role: en(`specs.members.role.${role}`) })

async function shop(team: SpecsTeam) {
  const project = await createProject(team, { name: 'Web shop', key: 'SHOP' })
  await addProjectMember(team, project.id, EDDIE, 'editor')
  const client = clientOf(team)
  const params = { orgId: team.orgId, projectId: project.id }
  const item = await client.call('specs.workItems.create', { params, body: { title: 'Keep the basket' } })
  const { testCase } = await client.call('specs.testCases.create', { params, body: { title: 'The basket is kept', status: 'active', steps: [{ action: 'Sign in on the phone', expected: 'The basket is there' }] } }, { idempotencyKey: randomUUID() })
  return {
    client, params, item, testCase, base: specsPaths.project(team.orgSlug, 'SHOP'),
    become: (role: 'viewer' | 'editor') => client.call('specs.members.put', { params: { ...params, userId: userIdOf(team, EDDIE) }, body: { role } }),
  }
}

test('an Editor becomes a Viewer and an Editor again while pages are open: the buttons go and come, and the page says why', async ({ browser, specsTeam }) => {
  test.setTimeout(150_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }])
  const { base, become } = await shop(team)
  const { page } = team.people[EDDIE]!
  const places = [
    { path: '/items', button: () => page.locator('#main').getByRole('button', { name: en('specs.workItems.new.title') }) },
    // these two say themselves what the reader may do
    { path: '/tests', button: () => page.locator('[data-new-case-open]') },
    { path: '/automations', button: () => page.locator('#main').getByRole('link', { name: en('specs.automations.new') }) },
  ]
  for (const [n, { path, button }] of places.entries()) {
    await openShown(page, team, base + path, button().first())
    await become('viewer')
    await expect(note(page)).toContainText(nowRole('viewer'))
    await expect(note(page)).toHaveAttribute('data-rights-note', 'less')
    await expect(button()).toHaveCount(0)
    if (n === 0) {
      await expectNoSeriousViolations(page)
      await page.setViewportSize({ width: 320, height: 640 })
      await expect(note(page)).toBeInViewport({ ratio: 1 })
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
      await page.setViewportSize({ width: 1280, height: 900 })
      const close = note(page).getByRole('button', { name: en('specs.project.rights.close') })
      await close.focus()
      await page.keyboard.press('Enter')
      await expect(note(page)).toHaveCount(0)
    }
    await become('editor')
    await expect(note(page)).toContainText(nowRole('editor'))
    await expect(note(page)).toHaveAttribute('data-rights-note', 'more')
    await expect(button().first()).toBeVisible()
  }
})

test('a role in the organisation changes while pages are open: they follow as well, and words in a field stay', async ({ browser, specsTeam }) => {
  test.setTimeout(150_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }])
  const { client, base, item } = await shop(team)
  const person = team.people[EDDIE]!
  const { page } = person
  const inOrganisation = (role: 'viewer' | 'editor' | 'admin') => client.call('orgs.members.update', { params: { orgId: team.orgId, userId: userIdOf(team, EDDIE) }, body: { role } })
  for (const { path, button } of [
    { path: '/items', button: page.locator('#main').getByRole('button', { name: en('specs.workItems.new.title') }) },
    { path: '/automations', button: page.locator('#main').getByRole('link', { name: en('specs.automations.new') }) },
  ]) {
    await openShown(page, team, base + path, button.first())
    await inOrganisation('viewer')
    await expect(note(page)).toContainText(nowRole('viewer'))
    await expect(button).toHaveCount(0)
    await inOrganisation('editor')
    await expect(note(page)).toContainText(nowRole('editor'))
    await expect(button.first()).toBeVisible()
  }
  // an Admin of the organisation is an Admin here, and one of the organisation's own buttons comes with it
  const own = page.locator('[data-approval-template-new]')
  await openShown(page, team, `${base}/settings/approvals`, page.locator('[data-approvals-settings] [data-approval-templates-empty]'))
  await expect(own).toHaveCount(0)
  await inOrganisation('admin')
  await expect(note(page)).toContainText(en('specs.project.rights.role', { role: en('specs.members.role.admin') }))
  await expect(own).toBeVisible()
  await inOrganisation('editor')
  await expect(own).toHaveCount(0)
  // in the middle of a comment
  const box = page.getByRole('textbox', { name: en('specs.workItems.page.addComment') })
  // the page asks as it opens where a ticket can be made, and the role may have gone when the answer comes
  person.consoleGuard.allow(/status of 403 .*\/work-items\/[\w-]+\/ticket\)/)
  await openShown(page, team, `${base}/items/${item.key}`, box)
  await box.fill('The basket was empty on my phone.')
  await inOrganisation('viewer')
  await expect(note(page)).toHaveAttribute('data-rights-note', 'waiting')
  await expect(box).toHaveValue('The basket was empty on my phone.')
  await inOrganisation('editor')
  await expect(note(page)).toHaveCount(0)
  await expect(box).toHaveValue('The basket was empty on my phone.')
})

test('a role that changes while a page is still opening: the page follows once it hears the project', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }])
  const { base, become } = await shop(team)
  const { page } = team.people[EDDIE]!
  let letGo = () => {}
  const isDue = new Promise<void>((resolve) => { letGo = resolve })
  await page.route(/\/spec-projects\/[^/]+\/events(\?|$)/, async (route) => {
    await isDue
    await route.continue()
  })
  const asked = page.waitForRequest(/\/spec-projects\/[^/]+\/events\?role=editor(&|$)/)
  const button = page.locator('[data-new-case-open]')
  await openShown(page, team, `${base}/tests`, button.first())
  await asked
  await become('viewer')
  letGo()
  await expect(note(page)).toContainText(nowRole('viewer'))
  await expect(button).toHaveCount(0)
})

test('a page that is not told anything, because its event stream is refused, follows as well', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }])
  const { base, become } = await shop(team)
  const person = team.people[EDDIE]!
  const { page } = person
  person.consoleGuard.allow(/status of 429/)
  await page.route(/\/spec-projects\/[^/]+\/events(\?|$)/, (route) => route.fulfill({ status: 429, json: { error: { code: 'limit_reached', message: 'Too many open event streams for this project.' } } }))
  // the list says itself what the reader may do
  const button = page.locator('[data-new-case-open]')
  await openShown(page, team, `${base}/tests`, button.first())
  await become('viewer')
  // it asks again after one second, then after two, and so on
  await expect(note(page)).toContainText(nowRole('viewer'), { timeout: 20_000 })
  await expect(button).toHaveCount(0)
})

test('the role goes in the middle of a comment: the words stay to be copied until the person lets the page follow', async ({ browser, specsTeam }) => {
  test.setTimeout(150_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }])
  const { client, params, base, become, item, testCase } = await shop(team)
  const person = team.people[EDDIE]!
  const { page } = person
  // the press below is refused
  person.consoleGuard.allow(/status of 403/)
  for (const at of [
    { path: `/items/${item.key}`, box: page.getByRole('textbox', { name: en('specs.workItems.page.addComment') }), post: page.getByRole('button', { name: en('specs.workItems.page.postComment'), exact: true }) },
    { path: `/tests/cases/${testCase.number}`, box: page.getByRole('textbox', { name: en('specs.tests.page.addComment') }), post: page.locator('[data-case-comment-post]') },
  ]) {
    await openShown(page, team, base + at.path, at.box)
    await at.box.fill('The basket was empty on my phone, twice.')
    await become('viewer')
    await expect(note(page)).toHaveAttribute('data-rights-note', 'waiting')
    await expect(note(page)).toContainText(en('specs.project.rights.waiting'))
    await expect(at.box).toHaveValue('The basket was empty on my phone, twice.')
    // a press is refused and takes nothing away
    await at.post.click()
    await expect(page.getByRole('alert').filter({ hasText: /\S/ }).first()).toBeVisible()
    await expect(at.box).toHaveValue('The basket was empty on my phone, twice.')
    await expect(note(page)).toBeVisible()
    await note(page).getByRole('button', { name: en('specs.project.rights.update') }).click()
    await expect(note(page)).toHaveCount(0)
    await expect(at.box).toHaveCount(0)
    await become('editor')
    await expect(at.box).toBeVisible()
  }
  // the right that comes back before the person did anything leaves the page as it was
  const box = page.getByRole('textbox', { name: en('specs.tests.page.addComment') })
  await box.fill('Once more')
  await become('viewer')
  await expect(note(page)).toHaveAttribute('data-rights-note', 'waiting')
  await become('editor')
  await expect(note(page)).toHaveCount(0)
  await expect(box).toHaveValue('Once more')

  // a colleague changes the case, and the answer to that knows of the new role before the project does
  const answers = page.waitForResponse((one) => one.request().method() === 'GET' && new URL(one.url()).pathname.endsWith(`/test-cases/${testCase.id}`))
  await page.route(new RegExp(`/test-cases/${testCase.id}$`), async (route) => {
    if (route.request().method() !== 'GET') return route.continue()
    const response = await route.fetch()
    await route.fulfill({ response, json: { ...(await response.json()), allowed: ['tests.read'] } })
  })
  await client.call('specs.testCases.update', { params: { orgId: params.orgId, caseId: testCase.id }, body: { version: testCase.version, title: 'The basket is kept for a week' } })
  await answers
  await expect(page.locator('h1')).toContainText('for a week')
  await expect(box).toHaveValue('Once more')
  // without words there is nothing to hold
  await box.fill('')
  await page.reload()
  await expect(page.locator('h1')).toContainText('for a week')
  await expect(box).toHaveCount(0)
})

test('an approved document is open when an Editor becomes a Viewer: it takes no more suggestions, and nothing beside it is offered that is refused', async ({ browser, specsTeam }) => {
  test.setTimeout(150_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }])
  const target = await editorSpec(team, { [EDDIE]: 'editor' }, 'SHOP')
  await seedDocument(team, target.documents.requirements, '# Requirements\n\nA basket is kept for 90 days.\n')
  await lockDocument(team, target.documents.requirements, 'approved')
  const { page } = team.people[EDDIE]!
  const become = (role: 'viewer' | 'editor') => clientOf(team).call('specs.members.put', { params: { orgId: team.orgId, projectId: target.project.id, userId: userIdOf(team, EDDIE) }, body: { role } })
  const text = page.locator('[data-editor-ready="true"] [contenteditable]').first()
  const actions = page.getByRole('button', { name: /^Actions for/ })
  // wide enough that the tree of specs stands beside the document
  await page.setViewportSize({ width: 1600, height: 900 })
  await openDocument(page, team, target, 'requirements')
  await expect(text).toHaveAttribute('contenteditable', 'true')
  await expect(actions.first()).toBeVisible()
  for (const _ of ['once', 'and again']) {
    await become('viewer')
    await expect(text).toHaveAttribute('contenteditable', 'false')
    await expect(actions).toHaveCount(0)
    await become('editor')
    await expect(text).toHaveAttribute('contenteditable', 'true')
    await expect(actions.first()).toBeVisible()
  }
})

test('the tree of pages has no menus any more for who becomes a Viewer, also while it cannot be read again', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }])
  const target = await editorSpec(team, { [EDDIE]: 'editor' }, 'TREE')
  const { page } = team.people[EDDIE]!
  // wide enough that the tree stands beside the document
  await page.setViewportSize({ width: 1600, height: 900 })
  await openDocument(page, team, target, 'requirements')
  const menus = page.locator('[data-document-tree] [data-row-menu]')
  await expect(menus.first()).toBeAttached()
  const tree = '**/spec-projects/*/contents/tree'
  await page.route(tree, () => {})
  const become = (role: 'viewer' | 'editor') => clientOf(team).call('specs.members.put', { params: { orgId: team.orgId, projectId: target.project.id, userId: userIdOf(team, EDDIE) }, body: { role } })
  await become('viewer')
  await expect(page.locator('[data-spec-editor-content]')).toHaveAttribute('contenteditable', 'false')
  await expect(menus).toHaveCount(0)
  await page.unroute(tree)
  await become('editor')
  await expect(menus.first()).toBeAttached()
})

test('the address of a page that the role does not open says who opens it; it opens once the person may', async ({ browser, specsTeam }) => {
  test.setTimeout(150_000)
  const VERA = 'viewer@acme.test'
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }, { email: VERA, orgRole: 'editor' }])
  const { base, client, params } = await shop(team)
  await addProjectMember(team, params.projectId, VERA, 'viewer')
  const { page } = team.people[EDDIE]!
  const closed = (on: Page) => on.locator('[data-closed-to-role]')
  const missing = (on: Page) => on.getByRole('heading', { level: 1, name: en('web.shell.notFound.title') })
  const { items: members } = await client.call('specs.members.list', { params, query: { limit: 100 } })
  const olivia = members.find((one) => one.userId === team.owner.userId)!.displayName!
  const says = (key: 'managers' | 'editors', role: 'editor' | 'viewer') => `${en(`specs.project.closedToRole.${key}`, { role: en(`specs.members.role.${role}`) })} ${en('specs.project.closedToRole.ask', { names: olivia })}`

  for (const [tab, name] of [
    ['general', 'specs.project.settings.general'], ['guests', 'specs.guests.title'], ['pull-requests', 'specs.project.settings.pullRequests'],
    ['design-categories', 'specs.project.settings.designCategories'], ['test-accounts', 'specs.project.settings.testAccounts'],
  ] as const) {
    await openShown(page, team, `${base}/settings/${tab}`, closed(page))
    await expect(closed(page)).toHaveText(says('managers', 'editor'))
    await expect(page.locator('[data-project-settings]').getByRole('heading', { level: 2, name: en(name) })).toBeVisible()
    // the menu has the pages that they do open, and not this one
    await expect(page.locator('[data-settings-tab="members"]')).toBeVisible()
    await expect(page.locator(`[data-settings-tab="${tab}"], [data-settings-tab][aria-current]`)).toHaveCount(0)
    await expect(missing(page)).toHaveCount(0)
  }
  await expectNoSeriousViolations(page)
  await page.setViewportSize({ width: 320, height: 640 })
  const choice = page.locator('select[data-settings-section]')
  await expect(choice.locator('option:checked')).toHaveText(en('specs.project.settings.testAccounts'))
  await expect(closed(page)).toBeInViewport()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  await choice.selectOption('members')
  await expect(closed(page)).toHaveCount(0)
  await expect(page.locator('[data-project-settings="members"]')).toBeVisible()
  await page.setViewportSize({ width: 1280, height: 900 })

  // made an Admin, they have the page at once; an Editor again, they read why it went
  const inProject = (role: 'admin' | 'editor') => client.call('specs.members.put', { params: { ...params, userId: userIdOf(team, EDDIE) }, body: { role } })
  await openShown(page, team, `${base}/settings/general`, closed(page))
  await inProject('admin')
  await expect(page.locator('[data-general-settings]')).toBeVisible()
  await expect(closed(page)).toHaveCount(0)
  await inProject('editor')
  await expect(closed(page)).toHaveText(says('managers', 'editor'))
  await expect(page.locator('[data-general-settings]')).toHaveCount(0)
  await expect(note(page)).toContainText(nowRole('editor'))

  // what Editors open, for a Viewer: a page of the settings, and pages beside them
  const vera = team.people[VERA]!.page
  for (const path of ['/settings/feedback-form', '/question-sets', '/question-sets/new', '/question-sets/answers', '/checks/progress']) {
    await openShown(vera, team, base + path, closed(vera))
    await expect(closed(vera)).toHaveText(says('editors', 'viewer'))
    await expect(missing(vera)).toHaveCount(0)
  }
  await expectNoSeriousViolations(vera)
  // a page that this project has for nobody is still none
  await openShown(vera, team, `${base}/settings/nothing`, missing(vera))
})

test('a project that is archived while its page is open says so there, and the page opens again once it is restored', async ({ browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }])
  const { base, client, params, item } = await shop(team)
  const person = team.people[EDDIE]!
  const { page } = person
  person.consoleGuard.allow(/status of 404/)
  const row = page.locator('#main').getByText(item.title).first()
  await openShown(page, team, `${base}/items`, row)
  await client.call('specs.projects.delete', { params })
  await expect(page.getByRole('heading', { level: 1, name: en('web.shell.notFound.title') })).toBeVisible({ timeout: 15_000 })
  await expect(page.getByText(en('web.shell.notFound.wasOpen'))).toBeVisible()
  await expectNoSeriousViolations(page)
  await client.call('specs.projects.restore', { params })
  // it asks twice a minute, and at once when the network is back
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await expect(row).toBeVisible()
  // opened by a link while it is archived, it is the page of before, which tells nothing
  await client.call('specs.projects.delete', { params })
  await openShown(page, team, `${base}/items`, page.getByRole('heading', { level: 1, name: en('web.shell.notFound.title') }))
  await expect(page.getByText(en('web.shell.notFound.description'))).toBeVisible()
})

test('somebody who is taken out of the organisation reads it at once in every open window, with the comment they were writing', async ({ browser, specsTeam }) => {
  test.setTimeout(150_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }])
  const { base, client, item } = await shop(team)
  const { org: { name: orgName } } = await client.call('orgs.get', { params: { orgId: team.orgId } })
  const person = team.people[EDDIE]!
  const { page, context } = person
  person.consoleGuard.allow(/status of 40[34]/)
  person.consoleGuard.allow(/WebSocket/)
  const box = page.getByRole('textbox', { name: en('specs.workItems.page.addComment') })
  await openShown(page, team, `${base}/items/${item.key}`, box)
  await box.click()
  await page.keyboard.type('The basket was empty on my phone, twice.')
  const [home, account] = [await context.newPage(), await context.newPage()]
  await openShown(home, team, `/o/${team.orgSlug}/home`, home.locator('#main h1').first())
  await openShown(account, team, '/account', account.locator('#main h1').first())
  const accountTitle = await account.locator('#main h1').first().innerText()

  await client.call('orgs.members.remove', { params: { orgId: team.orgId, userId: person.userId } })
  const title = en('web.shell.notMember.title', { name: orgName })
  for (const window of [home, page]) {
    await expect(window.getByRole('heading', { level: 1, name: title })).toBeVisible({ timeout: 10_000 })
    await expect(window.locator('[data-not-member]')).toContainText(en('web.shell.notMember.description'))
    // neither the switcher nor the page speaks of what is there
    await expect(window.locator('header')).not.toContainText(orgName)
    await expect(window.locator('body')).not.toContainText(item.title)
  }
  await expect(page.locator('[data-typed-on-it]')).toContainText('The basket was empty on my phone, twice.')
  await expect(home.locator('[data-typed-on-it]')).toHaveCount(0)
  await expectNoSeriousViolations(page)
  await page.setViewportSize({ width: 320, height: 640 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  // what is their own stays open
  await expect(account.locator('#main h1').first()).toHaveText(accountTitle)

  // the start page is one of theirs; the address opened again tells nothing
  await home.getByRole('link', { name: en('web.shell.notFound.home') }).click()
  await expect(home).not.toHaveURL(new RegExp(`/o/${team.orgSlug}(/|$)`))
  await expect(home.locator('h1').first()).toBeVisible()
  await expect(home.getByText(en('web.shell.notFound.title'))).toHaveCount(0)
  await openShown(page, team, `${base}/items/${item.key}`, page.getByRole('heading', { level: 1, name: en('web.shell.notFound.title') }))
  await expect(page.locator('body')).not.toContainText(orgName)
})
