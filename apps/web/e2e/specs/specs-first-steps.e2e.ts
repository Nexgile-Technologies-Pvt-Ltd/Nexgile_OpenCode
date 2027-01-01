/**
 * HLP-1 in the browser: **Get started**, the six steps to the first change that is built, beside every page of a project on the new
 * screens (docs/specs/getting-started.md, "Get started, in six steps").
 *
 * - They stand on every page, the same after a reload, in a second tab and on another page; closed, they stay closed until they are opened.
 * - Each step: its button leads to the exact control in one press, or puts the first sentence into the agent's box without sending it.
 * - A step that another person or a program does is ticked within five seconds, said once, and loses its tick when it is undone.
 * - The card of a page nobody wrote yet puts the same request into the agent's box; the form of the page's menu has the whole tab.
 * - Beside a document in a window of a usual width they wait for a press, also when the agent closes, and then take turns with its panel.
 * - Who has them; an answer that fails, is late, or is asked for twice; the end after six of six; and how they look at every width.
 * - With runner containers: all six in a new project, up to the pull request that Cowork makes.
 */
import type { Locator, Page } from '@playwright/test'
import { FIRST_STEPS_CONNECTORS, PROJECT_FIRST_STEPS, type ProjectFirstStep, type ProjectFirstSteps } from '@nexgile/platform-client'
import { autoModeVerdict, lastMessageRole, offeredToolName } from '../../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { againWhenRescued } from '../support/load.ts'
import { NEEDS_LOCAL_STACK, localStack } from '../support/notifications.ts'
import { signedInRequestContext, signInNew } from '../support/people.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from '../support/runners.ts'
import { askedBy, gate, startThreadsWithoutAsking } from '../support/scripted.ts'
import { en } from '../support/session-checks.ts'
import { sideways } from '../support/sideways.ts'
import { holds, steady } from '../support/waits.ts'
import { createReadyWorkspace, deleteWorkspaces, shareModels } from '../support/workspace.ts'
import { shareConnection } from './support/chat-turns.ts'
import { runDocumentAction } from './support/document-actions.ts'
import { projectTabs } from './support/project-tabs.ts'
import { editorContent, pasteHtml, seedDocument } from './support/spec-editor.ts'
import { closeGuests, newAddress, newGuest, signedInNow } from './support/specs-guests.ts'
import { addProjectMember, clientOf, createProject, createSpec, expect, isInDepth, KEY_IS_FREE, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { openPanel, showTab } from './support/side-panel.ts'

const ADMIN = 'admin@acme.test'
const EDITOR = 'editor@acme.test'
const MEMBER = 'member@acme.test'
const VIEWER = 'viewer@acme.test'

test.skip(!localStack(), NEEDS_LOCAL_STACK)
test.afterEach(closeGuests)

const drawer = (page: Page) => page.locator('aside[data-first-steps]')
const entry = (page: Page) => page.locator('nav[data-project-menu] [data-place="getStarted"]')
const count = (page: Page) => entry(page).locator('[data-get-started-count]')
const step = (page: Page, id: ProjectFirstStep) => drawer(page).locator(`[data-first-step="${id}"]`)
const go = (page: Page, id: ProjectFirstStep) => step(page, id).locator('[data-first-step-go]')
const next = (page: Page) => drawer(page).locator('[aria-current="step"]')
const said = (page: Page) => drawer(page).locator('[data-first-steps-said]')
const built = (page: Page) => drawer(page).locator('[data-first-steps-built]')
const question = (page: Page) => page.locator('[data-agent-drawer] [data-chat-question]')
const helpEntry = (page: Page) => page.locator('[data-help-entry="getStarted"]')
const doneSteps = (page: Page) => drawer(page).locator('[data-first-step][data-done="true"]').evaluateAll((all) => all.map((e) => e.getAttribute('data-first-step')))
const title = (id: ProjectFirstStep) => en(`specs.firstSteps.${id === 'work_items' ? 'workItems' : id}`)
const home = (team: SpecsTeam, key = 'SHOP') => specsPaths.project(team.orgSlug, key)

const REQUIREMENTS = ['# Requirements Document', '', '## Introduction', '', 'Buyers keep their basket.', '', '## Requirements', '', '### Requirement 1', '', '**User Story:** As a buyer, I want to keep my basket, so that I can come back.', '', '#### Acceptance Criteria', '', '1. WHEN a buyer signs in THEN THE shop SHALL show the basket', ''].join('\n')
const DESIGN = '# Design Document\n\n## Overview\n\nThe basket is kept in a table of its own.\n'
const TASKS = '# Implementation Plan\n\n- [ ] 1. Make the table\n  - _Requirements: 1.1_\n- [ ] 2. Show the basket\n  - _Requirements: 1.1_\n'

/** A project; with a model, the agent can be asked. */
async function shop(team: SpecsTeam, key = 'SHOP') {
  return createProject(team, { name: 'The shop', key })
}
const note = (team: SpecsTeam, projectId: string, as?: Page, name = 'decisions.md') =>
  clientOf(team, as).call('specs.knowledge.project.createNote', { params: { orgId: team.orgId, projectId }, body: { name, markdown: '# Decisions\n\nA basket is kept for thirty days.' } })
const docOf = (spec: { documents: Array<{ kind: string; id: string }> }, kind: string) => spec.documents.find((d) => d.kind === kind)!.id

async function openSteps(page: Page, team: SpecsTeam, url = home(team)): Promise<void> {
  await openShown(page, team, url, entry(page))
  if (!(await drawer(page).isVisible())) await entry(page).click()
  await expect(step(page, 'documents')).toBeVisible()
}

/** The answer of the server as this test wants it. */
const answerOf = (done: readonly ProjectFirstStep[], over: Partial<ProjectFirstSteps> = {}): ProjectFirstSteps => ({
  steps: PROJECT_FIRST_STEPS.map((one) => ({ step: one, done: done.includes(one) })),
  files: done.includes('documents') ? 3 : 0,
  next: { requirement: null, design: null, workItems: null, build: null },
  connectors: [],
  ...over,
})
const FIRST_STEPS = /\/first-steps$/

test('the steps stand beside every page of the project, and are the same after a reload', async ({ page, browser, specsTeam }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [])
  const project = await shop(team)
  await note(team, project.id)
  const spec = await createSpec(team, project.id, { name: 'Keep the basket', type: 'feature' })
  const item = await clientOf(team).call('specs.workItems.create', { params: { orgId: team.orgId, projectId: project.id }, body: { title: 'Make the table' } })
  const base = home(team)
  await page.setViewportSize({ width: 1440, height: 900 })

  await openShown(page, team, base, count(page))
  await expect(drawer(page)).toHaveCount(0)
  await expect(entry(page)).toHaveAccessibleName(`${en('specs.menu.place.getStarted')} ${en('specs.menu.count.steps', { done: 2, total: 6 })}`)
  await expect(entry(page)).toHaveAttribute('aria-expanded', 'false')
  await entry(page).click()
  await expect(entry(page)).toHaveAttribute('aria-expanded', 'true')
  await expect(drawer(page).getByRole('heading', { level: 2 })).toBeFocused()
  await expect(page.getByRole('complementary', { name: en('specs.menu.place.getStarted') })).toBeVisible()
  await expect(drawer(page).locator('[data-first-steps-count]')).toHaveText('2 of 6')
  expect(await doneSteps(page)).toEqual(['documents', 'work_items'])

  // by the menu, without a new load
  for (const id of ['items', 'knowledge', 'tests', 'home']) {
    await page.locator(`nav[data-project-menu] [data-place="${id}"]`).click()
    await expect(page.locator('nav[data-project-menu] [aria-current="page"]')).toHaveAttribute('data-place', id)
    await expect(drawer(page), id).toBeVisible()
    await expect(drawer(page).locator('[data-first-steps-count]'), id).toHaveText('2 of 6')
  }
  // by address, each place of the project and the pages below them
  const places = (await projectTabs(page)).map(({ path }) => path)
  expect(places.length).toBeGreaterThan(15)
  const document = specsPaths.spec(team.orgSlug, 'SHOP', spec.slug, 'requirements')
  const below = [specsPaths.item(team.orgSlug, 'SHOP', item.key), specsPaths.settings(team.orgSlug, 'SHOP', 'members'), `${base}/tools`]
  for (const path of [...places, ...below]) {
    await openShown(page, team, path, step(page, 'documents'))
    await expect(drawer(page), path).toHaveAttribute('data-first-steps', '2')
    expect(await doneSteps(page), path).toEqual(['documents', 'work_items'])
  }
  await reloadShown(page, team, step(page, 'documents'))
  expect(await doneSteps(page)).toEqual(['documents', 'work_items'])
  // beside a document where the window has room for its panel too
  await page.setViewportSize({ width: 1720, height: 900 })
  await openShown(page, team, document, step(page, 'documents'))
  expect(await doneSteps(page)).toEqual(['documents', 'work_items'])
})

// a test of its own: after the thirty pages of the one above, Firefox stood still for a minute once the second tab was closed
test('the steps are the same in a second tab; closed there they are closed here and stay closed, and Help opens them', async ({ page, browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  const project = await shop(team)
  await note(team, project.id)
  const spec = await createSpec(team, project.id, { name: 'Keep the basket', type: 'feature' })
  await clientOf(team).call('specs.workItems.create', { params: { orgId: team.orgId, projectId: project.id }, body: { title: 'Make the table' } })
  const base = home(team)
  const document = specsPaths.spec(team.orgSlug, 'SHOP', spec.slug, 'requirements')
  await page.setViewportSize({ width: 1440, height: 900 })
  await openSteps(page, team)
  await expect(drawer(page).locator('[data-first-steps-count]')).toHaveText('2 of 6')

  // a second tab shows the same, and closing them there closes them here
  const second = await page.context().newPage()
  await openShown(second, team, `${base}/knowledge`, step(second, 'documents'))
  expect(await doneSteps(second)).toEqual(['documents', 'work_items'])
  await second.locator('[data-first-steps-close]').click()
  await expect(drawer(second)).toHaveCount(0)
  await expect(entry(second)).toBeFocused()
  await expect(drawer(page)).toHaveCount(0)
  await second.close()
  for (const path of [base, `${base}/items`, document]) {
    await openShown(page, team, path, count(page))
    await expect(count(page)).toHaveAttribute('data-get-started-count', '2')
    await expect(drawer(page), path).toHaveCount(0)
  }
  // another project has its own
  await createProject(team, { name: 'The till', key: 'TILL' })
  await openSteps(page, team, home(team, 'TILL'))
  expect(await doneSteps(page)).toEqual([])
  await openShown(page, team, base, count(page))
  await expect(drawer(page)).toHaveCount(0)

  // from Help, and closed with Escape
  await page.locator('[data-help-menu]').click()
  await expect(helpEntry(page)).toHaveText(en('specs.firstSteps.help'))
  await helpEntry(page).click()
  await expect(helpEntry(page)).toHaveCount(0)
  await expect(drawer(page).getByRole('heading', { level: 2 })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(drawer(page)).toHaveCount(0)
  await expect(entry(page)).toBeFocused()
  // the address that the home had for them
  await openShown(page, team, `${base}#get-started`, step(page, 'documents'))
  await expect.poll(() => new URL(page.url()).hash).toBe('')
  // Help has the entry on a project's page alone
  await openShown(page, team, `/o/${team.orgSlug}/specs`, page.locator('[data-help-menu]'))
  await page.locator('[data-help-menu]').click()
  await expect(page.locator('[data-help-link]').first()).toBeVisible()
  await expect(helpEntry(page)).toHaveCount(0)
})

test('each button leads to the exact control in one press, or to the document with the first sentence in the agent\'s box, which is not sent', async ({ page, browser, specsTeam, scriptedModel, fakeGithub }) => {
  test.setTimeout(420_000)
  const team = await specsTeam(browser, [])
  await shareConnection(team, await scriptedModel(() => undefined, { reply: 'ok' }))
  const project = await shop(team)
  const client = clientOf(team)
  const params = { orgId: team.orgId, projectId: project.id }
  const base = home(team)
  await page.setViewportSize({ width: 1440, height: 900 })
  /** Presses the button of a step once, from the project's page of releases. */
  const press = async (id: ProjectFirstStep) => {
    await openSteps(page, team, `${base}/releases`)
    await go(page, id).click()
  }
  const leadsTo = (id: ProjectFirstStep, path: string, control: Locator) => againWhenRescued(page, () => press(id), async () => {
    await expect(page, id).toHaveURL((url) => url.pathname === path)
    await expect(control, id).toBeFocused({ timeout: 30_000 })
    await expect(control, id).toBeInViewport()
    await expect(control, id).toHaveAttribute('data-led-here', '')
  })
  const asks = async (id: ProjectFirstStep, path: string, words: string) => {
    await press(id)
    await expect(page, id).toHaveURL((url) => url.pathname === path)
    // the agent answers before the document does, and moves into the document's panel
    await expect(page.locator('[data-document-frame]'), id).toBeVisible({ timeout: 30_000 })
    await expect(question(page), id).toHaveValue(words, { timeout: 30_000 })
    await expect(question(page), id).toBeFocused()
    // below 1680 pixels the agent has the room
    await expect(drawer(page)).toHaveCount(0)
    // the box is emptied for the next step
    await question(page).fill('')
    // on a document's page the agent lies in the panel, where another tab takes its place; the steps wait in the menu
    await showTab(page, 'comments')
    await holds(() => drawer(page).count(), 0, 500, `${id}: the steps`)
    await entry(page).click()
    await expect(step(page, 'documents')).toBeVisible()
  }

  // an empty project: every step leads to where it begins
  await openSteps(page, team)
  await expect(next(page)).toHaveAttribute('data-first-step', 'documents')
  await expect(go(page, 'documents')).toHaveText(en('specs.firstSteps.goOn'))
  await expect(go(page, 'code')).toHaveText(en('specs.firstSteps.open'))
  await leadsTo('documents', `${base}/knowledge`, page.locator('[data-knowledge-home] [data-piece-action="main"]'))
  // no Git server is connected to the organisation yet: that comes first
  await leadsTo('code', specsPaths.settings(team.orgSlug, 'SHOP', 'repositories'), page.locator('[data-repositories-settings] [data-git-settings-link]'))
  // WLK-1: of a product that is new the first requirement comes from the plan that the agent makes with this person
  if (await isInDepth(team)) await leadsTo('requirement', base, page.locator('button[data-get-started]'))
  else await leadsTo('requirement', `${base}/new`, page.locator('[data-change-form] textarea'))
  const begins: ReadonlyArray<[ProjectFirstStep, string, Locator]> = [
    ['design', `${base}/design`, page.locator('[data-map-empty] [data-piece-action="main"]')],
    ['work_items', `${base}/items`, page.locator('[data-place-empty] [data-piece-action="main"]')],
    ['build', `${base}/items`, page.locator('[data-place-empty] [data-piece-action="main"]')],
  ]
  for (const [id, path, control] of begins) {
    await leadsTo(id, path, control)
    // pressed once more on that page, where the address does not change: it still says where to begin
    await go(page, id).focus()
    await expect(page.locator('[data-led-here]'), id).toHaveCount(0)
    await go(page, id).click()
    await expect(control, id).toBeFocused()
    await expect(control, id).toHaveAttribute('data-led-here', '')
  }

  await fakeGithub.installApp(team.org, { repositories: ['shop-demo'] })
  await leadsTo('code', specsPaths.settings(team.orgSlug, 'SHOP', 'repositories'), page.locator('[data-repository-select]'))

  // a spec that somebody began; one whose requirements are written; and one that has all of it
  const at = (spec: { slug: string }, doc: string) => specsPaths.spec(team.orgSlug, 'SHOP', spec.slug, doc)
  const begun = await createSpec(team, project.id, { name: 'Keep the "basket"', type: 'feature' })
  await asks('requirement', at(begun, 'requirements'), en('specs.firstSteps.ask.requirement', { title: begun.title }))
  const wanted = await createSpec(team, project.id, { name: 'Pay by invoice', type: 'feature' })
  await seedDocument(team, docOf(wanted, 'requirements'), REQUIREMENTS)
  await asks('design', at(wanted, 'design'), en('specs.firstSteps.ask.design', { title: wanted.title }))
  await asks('work_items', at(wanted, 'tasks'), en('specs.firstSteps.ask.workItems', { title: wanted.title }))
  const planned = await createSpec(team, project.id, { name: 'Send it back', type: 'feature' })
  for (const [kind, markdown] of [['requirements', REQUIREMENTS], ['design', DESIGN], ['tasks', TASKS]] as const) await seedDocument(team, docOf(planned, kind), markdown)
  await leadsTo('work_items', at(planned, 'tasks'), page.locator('[data-create-work-items-button]'))
  // also where the agent stands before it, and where the panel it stands in is folded
  const makes = page.locator('[data-create-work-items-button]')
  await page.setViewportSize({ width: 1720, height: 900 })
  await openShown(page, team, at(planned, 'requirements'), page.locator('[data-frame-tab="agent"]'))
  await page.locator('[data-frame-tab="agent"]').click()
  await expect(question(page)).toBeVisible()
  await leadsTo('work_items', at(planned, 'tasks'), makes)
  await expect(page.locator('[data-frame-tab="connections"]')).toHaveAttribute('aria-selected', 'true')
  await page.setViewportSize({ width: 800, height: 900 })
  await leadsTo('work_items', at(planned, 'tasks'), makes)
  await page.setViewportSize({ width: 1440, height: 900 })
  // an item that says nothing yet has no run: what has to be done comes first
  const item = await client.call('specs.workItems.create', { params, body: { title: 'Make the table', status: 'ready' } })
  await leadsTo('build', specsPaths.item(team.orgSlug, 'SHOP', item.key), page.locator('[data-item-say="purpose"]'))
  await client.call('specs.workItems.update', { params: { orgId: team.orgId, key: item.key }, body: { version: item.version, description: { purpose: 'The shop keeps each basket in a table.' } } })
  await leadsTo('build', specsPaths.item(team.orgSlug, 'SHOP', item.key), page.locator('[data-run-in-cloud]'))
  // nothing was asked of the agent
  expect((await client.call('specs.agentChats.list', { params, query: {} })).items).toEqual([])
  // the outline goes when the person goes on
  await page.keyboard.press('Tab')
  await expect(page.locator('[data-led-here]')).toHaveCount(0)
})

test('a page that learns late that it has no files offers its button anew: that one has the focus, unless the person went on meanwhile', async ({ page, browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  await shop(team)
  await page.setViewportSize({ width: 1440, height: 900 })
  const fromBar = page.locator('[data-bar-action="add-files"]')
  const main = page.locator('[data-knowledge-home] [data-piece-action="main"]')
  for (const goesOn of [false, true]) {
    const late = gate()
    await page.route(/\/knowledge-places\/[^/]+\/tree(\?|$)/, async (route) => {
      await late.promise
      await route.continue()
    })
    await againWhenRescued(page, async () => {
      await openSteps(page, team, `${home(team)}/releases`)
      await go(page, 'documents').click()
    }, () => expect(fromBar).toBeFocused())
    // longer than a heading takes that wants the focus too
    await holds(() => fromBar.evaluate((one) => document.activeElement === one), true, 1_200, 'the button of the bar')
    if (goesOn) await page.keyboard.press('Shift+Tab')
    late.open()
    await expect(main).toBeVisible()
    await expect(fromBar).toHaveCount(0)
    if (goesOn) await holds(() => main.evaluate((one) => document.activeElement === one), false, 1_200, 'the button after the person went on')
    else {
      await expect(main).toBeFocused()
      await expect(main).toHaveAttribute('data-led-here', '')
      await expect(main).toBeInViewport()
    }
    await page.unrouteAll({ behavior: 'wait' })
  }
})

test('a step that another person or a program does is ticked within five seconds, said once, and loses its tick without a word when it is undone', async ({ page, browser, specsTeam, fakeGithub, specsPrs }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const project = await shop(team)
  await addProjectMember(team, project.id, EDITOR, 'editor')
  const editor = team.people[EDITOR]!.page
  const params = { orgId: team.orgId, projectId: project.id }
  const { repositories } = await fakeGithub.installApp(team.org, { repositories: ['shop-demo'] })
  const repository = repositories[0]!
  await openSteps(page, team, `${home(team)}/releases`)
  await openSteps(editor, team)
  const took: string[] = []
  /** What the other one does; both see it within five seconds of the answer, and no page was loaded again. */
  const ticks = async (id: ProjectFirstStep, does: () => Promise<unknown>, done = true) => {
    await does()
    const from = performance.now()
    await Promise.all([page, editor].map((one) => expect(step(one, id), id).toHaveAttribute('data-done', String(done), { timeout: 5_000 })))
    took.push(`${id} ${Math.round(performance.now() - from)} ms`)
  }
  for (const one of [page, editor]) await one.evaluate(() => { (window as unknown as { same: boolean }).same = true })

  // the third step first: it is ticked, the first is still open and is still the next
  const spec = await createSpec(team, project.id, { name: 'Keep the basket', type: 'feature' }, { as: editor })
  await holds(() => step(page, 'requirement').getAttribute('data-done'), 'false', 1_500, 'a starter text')
  await ticks('requirement', () => seedDocument(team, docOf(spec, 'requirements'), REQUIREMENTS))
  await expect(next(page)).toHaveAttribute('data-first-step', 'documents')
  await expect(said(page)).toHaveText(en('specs.firstSteps.saidDone', { steps: title('requirement'), next: title('documents') }))
  await expect(count(page)).toHaveAttribute('data-get-started-count', '1')

  let file = ''
  await ticks('documents', async () => { file = (await note(team, project.id, editor)).file.id })
  await expect(said(page)).toHaveText(en('specs.firstSteps.saidDone', { steps: title('documents'), next: title('code') }))
  await expect(step(page, 'documents')).toContainText(en('specs.firstSteps.files_one', { count: 1 }))
  await ticks('code', () => clientOf(team).call('specs.repositories.connect', { params, body: { gitRepositoryId: repository.id } }))
  await expect(step(page, 'code').locator('[data-code-read]')).toBeVisible()
  await ticks('design', () => seedDocument(team, docOf(spec, 'design'), DESIGN))
  let item = { id: '', key: '', version: 0 }
  await ticks('work_items', async () => { item = await clientOf(team, editor).call('specs.workItems.create', { params, body: { title: 'Make the table', status: 'ready' } }) })
  await expect(next(page)).toHaveAttribute('data-first-step', 'build')

  // undone: the only file is deleted. Nothing is said of it, and the step is open again. The change that is begun goes on
  const before = await said(page).textContent()
  await ticks('documents', () => clientOf(team, editor).call('specs.knowledge.delete', { params: { orgId: team.orgId, fileId: file } }), false)
  await expect(next(page)).toHaveAttribute('data-first-step', 'build')
  await expect(count(page)).toHaveAttribute('data-get-started-count', '4')
  expect(await said(page).textContent()).toBe(before)
  // two people at the same moment
  await ticks('documents', () => Promise.all([note(team, project.id, page, 'one.md'), note(team, project.id, editor, 'two.md')]))
  await expect(step(page, 'documents')).toContainText(en('specs.firstSteps.files_other', { count: 2 }))

  // a pull request that names the item: the sixth, on both pages
  await specsPrs.openPullRequest(repository.fullName, { title: `${item.key}: Make the table`, head: 'basket' })
  await expect.poll(async () => (await clientOf(team).call('specs.projects.firstSteps', { params })).steps.at(-1), { timeout: 60_000 }).toEqual({ step: 'build', done: true })
  await Promise.all([page, editor].map((one) => expect(built(one)).toBeVisible({ timeout: 5_000 })))
  await expect(said(page)).toHaveText(en('specs.firstSteps.saidAll', { steps: title('build') }))
  for (const one of [page, editor]) expect(await one.evaluate(() => (window as unknown as { same?: boolean }).same)).toBe(true)
  console.log(`[hlp-1] ticked on both pages after ${took.join(', ')}`)
})

test('who has the steps: whoever may write in the whole project; an editor who may not connect code reads who can; nobody else, and nothing for another organisation', async ({ page, browser, specsTeam }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: ADMIN, orgRole: 'admin' }, { email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }, { email: MEMBER, orgRole: 'editor' }])
  const project = await shop(team)
  const params = { orgId: team.orgId, projectId: project.id }
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  await addProjectMember(team, project.id, MEMBER, 'commenter')
  const [admin, editor, viewer, member] = [ADMIN, EDITOR, VIEWER, MEMBER].map((email) => team.people[email]!.page) as [Page, Page, Page, Page]
  for (const own of [page, admin]) {
    await openSteps(own, team)
    await expect(go(own, 'code')).toBeVisible()
  }
  await openSteps(editor, team)
  await expect(go(editor, 'code')).toHaveCount(0)
  await expect(step(editor, 'code')).toContainText(/^.*Ask .+\. They can connect it$/)
  const { connectors } = await clientOf(team, editor).call('specs.projects.firstSteps', { params })
  expect(connectors.length).toBeGreaterThan(0)
  expect(connectors.length).toBeLessThanOrEqual(FIRST_STEPS_CONNECTORS)
  for (const name of connectors) await expect(step(editor, 'code')).toContainText(name)
  await expectNoSeriousViolations(editor)

  const hasNone = async (own: Page, who: string) => {
    await openShown(own, team, `${home(team)}#get-started`, own.locator('nav[data-project-menu]'))
    await expect(own.locator('nav[data-project-menu] [aria-current="page"]')).toBeVisible()
    await expect(entry(own), who).toHaveCount(0)
    await expect(drawer(own), who).toHaveCount(0)
  }
  // A viewer; one who may comment; then the same person with one document, and a guest
  await hasNone(viewer, 'viewer')
  await viewer.locator('[data-help-menu]').click()
  await expect(viewer.locator('[data-help-link]').first()).toBeVisible()
  await expect(helpEntry(viewer)).toHaveCount(0)
  await hasNone(member, 'commenter')
  await member.goto('about:blank')
  await clientOf(team).call('specs.members.remove', { params: { ...params, userId: team.people[MEMBER]!.userId } })
  const feature = await clientOf(team).call('specs.projectDocs.create', { params, body: { kind: 'feature', title: 'Shipping', name: 'shipping' } })
  await clientOf(team).call('specs.areas.put', { params: { ...params, userId: team.people[MEMBER]!.userId }, body: { role: 'editor', documentIds: [feature.id] } })
  await hasNone(member, 'a part of the project')
  const email = newAddress('ada')
  const invited = await clientOf(team).call('specs.guests.invite', { params, body: { email, wholeProject: true, role: 'viewer', endsOn: new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10) } })
  if (invited.result !== 'invited') throw new Error('the guest was one already')
  const guest = await newGuest(browser, email)
  await signInNew(guest.page, email, '/account')
  await guest.page.goto(invited.acceptUrl)
  await guest.page.locator('[data-guest-open]').click()
  await expect(guest.page.locator('[data-project-guest], [data-guest-project-link]').first()).toBeVisible()
  signedInNow(guest)
  await hasNone(guest.page, 'guest')
  expect(guest.refused).toEqual([])

  // The right goes while the steps show: they go too, and the page stays
  await addProjectMember(team, project.id, EDITOR, 'viewer')
  await expect(drawer(editor)).toHaveCount(0, { timeout: 30_000 })

  const { request } = await signedInRequestContext('member@globex.test')
  try {
    const answer = await request.get(`/api/v1/orgs/${team.orgId}/spec-projects/${project.id}/first-steps`)
    expect(answer.status()).toBe(404)
    expect(await answer.text()).not.toMatch(/shop/i)
  } finally {
    await request.dispose()
  }
})

test('an answer that fails, one that is late, and a button that is pressed twice', async ({ page, browser, specsTeam, scriptedModel }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [])
  await shareConnection(team, await scriptedModel(() => undefined, { reply: 'ok' }))
  const project = await shop(team)
  const spec = await createSpec(team, project.id, { name: 'Keep the basket', type: 'feature' })
  team.owner.consoleGuard.allow(/status of 500/)
  let how: 'fails' | 'held' | 'late' | 'well' = 'fails'
  const pressed = Promise.withResolvers<void>()
  await page.route(FIRST_STEPS, async (route) => {
    if (how === 'fails') return route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'Something went wrong' } } })
    if (how === 'held') await pressed.promise
    if (how === 'late') await new Promise((done) => setTimeout(done, 3_000))
    return route.continue().catch(() => {})
  })

  await openShown(page, team, home(team), entry(page))
  await entry(page).click()
  const failed = drawer(page).locator('[data-first-steps-failed]')
  await expect(failed).toContainText(en('specs.firstSteps.failed'))
  await expect(count(page)).toHaveCount(0)
  await expect(drawer(page).locator('[data-first-step]')).toHaveCount(0)
  await expectNoSeriousViolations(page)
  // the page also asks again by itself, and the button would be gone before the press: nothing is answered until then
  how = 'held'
  await failed.getByRole('button', { name: en('specs.firstSteps.retry') }).click()
  how = 'well'
  pressed.resolve()
  await expect(step(page, 'documents')).toBeVisible()
  await expect(failed).toHaveCount(0)
  await expect(count(page)).toHaveAttribute('data-get-started-count', '0')
  // it fails later: what was known stays, and says that it can be old; then it mends itself
  how = 'fails'
  await expect(failed).toContainText(en('specs.firstSteps.failedOld'), { timeout: 15_000 })
  await expect(step(page, 'documents')).toBeVisible()
  await expect(count(page)).toHaveCount(0)
  how = 'well'
  await expect(failed).toHaveCount(0, { timeout: 15_000 })

  // three seconds: the room of the steps, and no number that is not known
  how = 'late'
  await openShown(page, team, home(team), drawer(page).locator('[data-first-steps-waiting]'))
  await expect(drawer(page).locator('[data-first-steps-waiting]')).toContainText(en('specs.firstSteps.waiting'))
  await expect(count(page)).toHaveCount(0)
  await expect(step(page, 'requirement')).toBeVisible({ timeout: 20_000 })
  how = 'well'
  // twice: the sentence stands there once, and nothing is sent
  await go(page, 'requirement').dblclick()
  await expect(page).toHaveURL((url) => url.pathname === specsPaths.spec(team.orgSlug, 'SHOP', spec.slug, 'requirements'))
  const words = en('specs.firstSteps.ask.requirement', { title: spec.title })
  await expect(question(page)).toHaveValue(words, { timeout: 30_000 })
  await holds(() => question(page).inputValue(), words, 1_500, 'the sentence')
  const chats = async () => (await clientOf(team).call('specs.agentChats.list', { params: { orgId: team.orgId, projectId: project.id }, query: {} })).items
  expect(await chats()).toEqual([])

  // its page takes three seconds, and the question is sent the moment it stands there: it goes with that document (#1954)
  const documentId = docOf(spec, 'requirements')
  await page.route((url) => url.pathname.endsWith(`/documents/${documentId}`), async (route) => {
    await new Promise((done) => setTimeout(done, 3_000))
    return route.continue().catch(() => {})
  })
  await openSteps(page, team)
  await go(page, 'requirement').click()
  await expect(question(page)).toHaveValue(words, { timeout: 30_000 })
  await page.locator('[data-agent-drawer] [data-chat-send]').click()
  await expect.poll(async () => (await chats()).map((chat) => chat.context), { timeout: 15_000 }).toEqual([expect.objectContaining({ kind: 'document', documentId })])
})

test('six of six: "Your first change is built" with three ways on; then they are gone for good, also when a step is undone, and Help opens them again', async ({ page, browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [])
  await shop(team)
  const base = home(team)
  let done: readonly ProjectFirstStep[] = PROJECT_FIRST_STEPS.slice(0, 5)
  let asked = 0
  await page.context().route(FIRST_STEPS, (route) => {
    asked += 1
    return route.fulfill({ json: answerOf(done) })
  })
  await openSteps(page, team, `${base}/items`)
  await expect(next(page)).toHaveAttribute('data-first-step', 'build')
  // in a low window the steps scroll by themselves, and the page beside them is not taller for it: "Go on" scrolled its first line away
  await page.setViewportSize({ width: 1440, height: 480 })
  expect(await drawer(page).locator('.first-steps-body').evaluate((e) => e.scrollHeight > e.clientHeight)).toBe(true)
  expect(await page.locator('#main').evaluate((e) => e.scrollHeight - e.clientHeight)).toBe(0)
  await page.setViewportSize({ width: 1440, height: 900 })
  done = PROJECT_FIRST_STEPS
  await expect(built(page)).toBeVisible({ timeout: 5_000 })
  await expect(built(page)).toContainText(en('specs.firstSteps.built'))
  await expect(count(page)).toHaveAttribute('data-get-started-count', '6')
  await expect(drawer(page).locator('[data-first-steps-old]')).toHaveCount(0)
  const ways = built(page).getByRole('link')
  expect(await ways.evaluateAll((all) => all.map((e) => (e as HTMLAnchorElement).pathname))).toEqual([`${base}/new`, `/o/${team.orgSlug}/specs/connect-agent`, specsPaths.settings(team.orgSlug, 'SHOP', 'members')])
  await expectNoSeriousViolations(page)
  // a reload does not take it away before the person has read it; the next page does
  await reloadShown(page, team, built(page))
  await page.locator('nav[data-project-menu] [data-place="knowledge"]').click()
  await expect(drawer(page)).toHaveCount(0)
  await expect(entry(page)).toHaveCount(0)
  // nothing is asked any more, on any page, and a step that is undone brings nothing back
  done = PROJECT_FIRST_STEPS.slice(1)
  const before = asked
  for (const path of [base, `${base}/items`]) {
    await openShown(page, team, path, page.locator('nav[data-project-menu] [data-place="settings"]'))
    await expect(entry(page)).toHaveCount(0)
    await expect(drawer(page)).toHaveCount(0)
  }
  await holds(() => asked, before, 5_000, 'the number of times that the steps were asked for')

  // Help opens them again, and the way to people is one press
  done = PROJECT_FIRST_STEPS
  await page.locator('[data-help-menu]').click()
  await helpEntry(page).click()
  await expect(built(page)).toBeVisible()
  await page.locator('[data-first-steps-close]').click()
  await expect(drawer(page)).toHaveCount(0)
  await expect(entry(page)).toHaveCount(0)
  await page.locator('[data-help-menu]').click()
  await helpEntry(page).click()
  await built(page).locator('[data-first-steps-way="people"]').click()
  await expect(page).toHaveURL((url) => url.pathname === specsPaths.settings(team.orgSlug, 'SHOP', 'members'))
  await expect(entry(page)).toHaveCount(0)
})

test('done while the steps are closed: the entry goes by itself, and nothing opens', async ({ page, browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  await shop(team)
  let done: readonly ProjectFirstStep[] = PROJECT_FIRST_STEPS.slice(0, 5)
  await page.route(FIRST_STEPS, (route) => route.fulfill({ json: answerOf(done) }))
  await openShown(page, team, home(team), count(page))
  await expect(count(page)).toHaveAttribute('data-get-started-count', '5')
  done = PROJECT_FIRST_STEPS
  await page.locator('nav[data-project-menu] [data-place="items"]').click()
  await expect(entry(page)).toHaveCount(0)
  await expect(drawer(page)).toHaveCount(0)
  await reloadShown(page, team, page.locator('nav[data-project-menu] [data-place="settings"]'))
  await expect(entry(page)).toHaveCount(0)
})

test('two steps go through the settings of the organisation: one press leads back from there, also after the trip to GitHub', async ({ page, browser, specsTeam, fakeGithub }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const project = await shop(team)
  await addProjectMember(team, project.id, EDITOR, 'admin')
  const repositories = specsPaths.settings(team.orgSlug, 'SHOP', 'repositories')
  const settings = `/o/${team.orgSlug}/settings`
  const link = (at: Page) => at.locator('[data-repositories-settings] [data-git-settings-link]')
  const back = (at: Page) => at.locator('[data-way-back]')
  const isAt = (at: Page, path: string) => expect(at).toHaveURL((url) => url.pathname === path)
  const bySwitcher = async () => {
    await page.locator('[data-org-switcher]').click()
    await page.locator('[data-org-settings-link]').click()
    await isAt(page, `${settings}/general`)
  }

  // the usual way stands out, the rarer ones are quiet
  await openShown(page, team, repositories, link(page))
  await expect(link(page)).toHaveText(en('specs.project.repositories.connectGit'))
  const look = (at: Locator) => at.evaluate((e) => getComputedStyle(e).backgroundColor)
  expect(await look(link(page))).not.toBe(await look(page.locator('[data-upload-open]')))
  expect(await look(page.locator('[data-upload-open]'))).toBe(await look(page.locator('[data-import-choose]')))
  await expectNoSeriousViolations(page, { include: '[data-repositories-settings]' })

  // by keyboard there, after a reload, and back
  await link(page).focus()
  await page.keyboard.press('Enter')
  await isAt(page, `${settings}/git`)
  await expect(back(page)).toHaveText(en('specs.firstSteps.wayBack'))
  await expectNoSeriousViolations(page, { include: '[data-org-settings]' })
  await page.reload()
  await expect(back(page)).toBeVisible()
  await back(page).focus()
  await page.keyboard.press('Enter')
  await isAt(page, repositories)

  // an admin of the project who may not connect the organisation reads who can, and finds the way back too
  const eddie = team.people[EDITOR]!.page
  await openShown(eddie, team, repositories, link(eddie))
  await expect(eddie.locator('[data-specs-empty="no-installation"]')).toContainText(en('specs.project.repositories.connectGitWho'))
  await expect(link(eddie)).toHaveText(en('specs.project.repositories.gitSettings'))
  await link(eddie).click()
  await isAt(eddie, `${settings}/git`)
  await back(eddie).click()
  await isAt(eddie, repositories)

  // over another page of the settings, and once GitHub has sent the person back
  await link(page).click()
  await isAt(page, `${settings}/git`)
  await page.locator(`a[href="${settings}/ai"]`).first().click()
  await isAt(page, `${settings}/ai`)
  await expect(back(page)).toHaveAttribute('href', repositories)
  await fakeGithub.installApp(team.org, { repositories: ['shop-demo'] })
  await page.goto(`${settings}/git?installed=1&account=acme`)
  const installed = page.locator('[data-git-installed]')
  await expect(installed).toContainText(en('specs.firstSteps.installed'))
  await expect(installed.getByRole('button')).toHaveText([en('specs.firstSteps.wayBack')])
  await installed.getByRole('button').click()
  await isAt(page, repositories)
  await expect(page.locator('[data-repository-select]')).toBeVisible({ timeout: 30_000 })

  // whoever goes there from anywhere else is offered no project
  await bySwitcher()
  await expect(back(page)).toHaveAttribute('href', repositories)
  await page.goto(`/o/${team.orgSlug}/specs`)
  await bySwitcher()
  await expect(page.locator('[data-settings-content] h1, [data-settings-content] h2').first()).toBeVisible()
  await expect(back(page)).toHaveCount(0)
})

test('a page that nobody has written yet is no mistake: nothing is underlined and no file is named; the first sentence brings the checks, without their codes', async ({ page, browser, specsTeam }) => {
  test.setTimeout(150_000)
  const team = await specsTeam(browser, [])
  const project = await shop(team)
  const spec = await createSpec(team, project.id, { name: 'Visit reminders', type: 'feature' })
  const at = (doc: string) => specsPaths.spec(team.orgSlug, 'SHOP', spec.slug, doc)
  const underlined = editorContent(page).locator('[data-check-code]')
  const atCaret = page.locator('[data-check-at-caret]')

  await openShown(page, team, at('requirements'), page.locator('[data-editor-ready="true"]'))
  // the list has what the checks found; the page does not
  await openPanel(page, 'checks')
  await expect(page.locator('[data-checks-panel] li[data-check-code="ANALYZE_STRUCTURE"]').first()).toBeVisible({ timeout: 20_000 })
  await editorContent(page).click()
  await holds(async () => [await underlined.count(), await atCaret.textContent()], [0, ''], 1_500, 'what the page says about itself')

  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.press('Enter')
  await page.keyboard.type('Patients forget their visits. ')
  await expect(underlined.first()).toBeVisible({ timeout: 20_000 })
  await editorContent(page).locator('h1').click()
  await expect(atCaret).toContainText('The introduction is empty')
  await expect(atCaret).not.toContainText('ANALYZE_')

  // the reason stands right below the words that were pressed too, where the person looks; what is under it can still be pressed, and
  // it goes with the next key, with another place and with words that are chosen (QAL-1)
  const card = page.locator('[data-check-card]')
  const title = editorContent(page).locator('h1 .spec-check')
  await title.click()
  await expect(card).toContainText('The introduction is empty')
  const [line, says] = [(await underlined.first().boundingBox())!, (await card.boundingBox())!]
  expect(says.y - (line.y + line.height)).toBeLessThan(24)
  expect(says.y).toBeGreaterThan(line.y)
  await page.screenshot({ path: test.info().outputPath('why-underlined.png') })
  await page.mouse.click(says.x + 20, says.y + says.height / 2)
  await expect(card).toHaveCount(0)
  await title.click()
  await expect(card).toBeVisible()
  await page.keyboard.press('ArrowLeft')
  await expect(card).toHaveCount(0)
  await expect(atCaret).toContainText('The introduction is empty')
  await title.dblclick()
  await expect(card).toHaveCount(0)
  // on another word: a third quick press on the same one marks the whole line, and then there is no card either
  await title.click({ position: { x: 12, y: 8 } })
  await expect(card).toBeVisible()
  // on a phone it stays inside the page
  await page.setViewportSize({ width: 390, height: 800 })
  await expect.poll(async () => { const box = await card.boundingBox(); return box ? box.x >= 0 && box.x + box.width <= 390 : true }).toBe(true)
  await page.setViewportSize({ width: 1280, height: 720 })
  await title.click()

  // the line goes with the first press on another place, and the text stays under the pointer: at the end of the page as well,
  // where a page that got shorter moved down by a line, and the second press of a double click marked another word (QAL-1)
  const size = page.viewportSize()!
  // low enough to scroll, and high enough for the place that is pressed: a press on one out of sight scrolls by itself
  await page.setViewportSize({ width: 1280, height: 480 })
  const scrolled = await atCaret.evaluate((line) => {
    let box = line.parentElement!
    while (box.scrollHeight <= box.clientHeight + 40 || !/auto|scroll/.test(getComputedStyle(box).overflowY)) box = box.parentElement!
    box.scrollTop = box.scrollHeight
    return box.scrollTop
  })
  expect(scrolled).toBeGreaterThan(20)
  // a place where nothing was found
  const heading = editorContent(page).getByText('Acceptance Criteria', { exact: true }).last()
  await expect(heading).toBeInViewport({ ratio: 1 })
  const before = (await heading.boundingBox())!
  await heading.dblclick({ position: { x: 20, y: before.height / 2 } })
  await expect(atCaret).toHaveText('')
  expect((await heading.boundingBox())!.y).toBeCloseTo(before.y, 0)
  expect(await page.evaluate(() => getSelection()!.toString().trim())).toBe('Acceptance')
  await page.setViewportSize(size)

  // the design and the tasks go by their names, and the note of the template is no code
  await openShown(page, team, at('design'), page.locator('[data-editor-ready="true"]'))
  await expect(page.locator('main')).not.toContainText(/\b(requirements|design|tasks)\.md\b/)
  await openShown(page, team, at('tasks'), page.locator('[data-editor-ready="true"]'))
  const note = editorContent(page).locator('[data-type="raw-block"]')
  const words = editorContent(page).locator('.spec-start-note')
  // an empty plan says so in plain words; the comment for whoever writes the file, full of signs, shows only while it is selected
  await expect(words).toContainText(en('specs.editor.startNote.none'))
  await expect(note).toBeHidden()
  await expect(note).toHaveAttribute('data-comment', 'true')
  await editorContent(page).locator('h1').click()
  await page.keyboard.press('ControlOrMeta+a')
  await expect(note).toBeVisible()
  await expect(words).toHaveCount(0)
  await expect(note).toContainText(en('specs.editor.rawBlock.comment'))
  expect(await note.locator('code').evaluate((code: HTMLElement) => code.innerText)).toMatch(/^<!--[\s\S]*-->$/)
  // the end of the page is below the comment: what is typed there is a line of its own, never a part of what nobody sees
  await editorContent(page).locator('h1').click()
  await expect(words).toBeVisible()
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.type('Written below')
  await expect(editorContent(page).locator(':scope > p').last()).toHaveText('Written below')
  await expect(note).toBeHidden()
  await expect(words).toBeVisible()
  for (let n = 0; n < 'Written below'.length; n++) await page.keyboard.press('Backspace')
  // the button writes the first one, and Enter the next; with a task the words have done their work
  await words.getByRole('button', { name: en('specs.editor.startNote.write') }).click()
  await page.keyboard.type('Send the reminder')
  await page.keyboard.press('Enter')
  await page.keyboard.type('Say who gets it')
  await expect(editorContent(page).locator('[data-task-id]')).toHaveCount(2)
  await expect(editorContent(page).locator('[data-task-id="2"]')).toContainText('Say who gets it')
  await expect(words).toHaveCount(0)
  await expect(note).toBeHidden()
  await expect(page.locator('main')).not.toContainText(/\b(requirements|design|tasks)\.md\b/)
  await expectNoSeriousViolations(page, { include: '[data-editor-ready="true"]' })
})

test('"Draft with agent" on the card of an empty page sends the request once, and leaves it in the box beside words of the person; the form of the menu has the whole tab until it is cancelled', async ({ page, browser, specsTeam, scriptedModel }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [])
  await shareConnection(team, await scriptedModel(() => undefined, { reply: 'ok' }))
  const project = await shop(team)
  const card = page.locator('[data-document-alert="start-draft"]').getByRole('button', { name: en('specs.agent.actions.draft') })
  const form = page.locator('[data-agent-instruction="draft"]')
  const send = page.locator('[data-agent-drawer] [data-chat-send]')
  const asked = page.locator('[data-chat-message="person"]').filter({ visible: true })
  const fresh = async (name: string, type: 'feature' | 'bugfix', doc: string, flow?: 'design-first') => {
    const spec = await createSpec(team, project.id, { name, type, ...(flow ? { flow } : {}) })
    await openShown(page, team, specsPaths.spec(team.orgSlug, 'SHOP', spec.slug, doc), card)
    return spec.title
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  for (const [name, type, doc, words, flow] of [
    ['Keep the "basket" & <more>', 'feature', 'requirements', 'specs.firstSteps.ask.requirement'],
    ['The basket is lost', 'bugfix', 'bugfix', 'specs.firstSteps.ask.bugfix'],
    ['Pay later', 'feature', 'design', 'specs.firstSteps.ask.design', 'design-first'],
  ] as const) {
    const title = await fresh(name, type, doc, flow)
    // twice: it is asked once
    await card.dblclick()
    await expect(asked).toHaveCount(1, { timeout: 20_000 })
    await expect(asked).toContainText(en(words, { title }))
    await expect(question(page)).toHaveValue('')
    // the agent answers in a container; without one the question itself is looked at
    if (runnerContainers()) await expect(page.locator('[data-chat-message="agent"][data-answer-status="done"]').filter({ visible: true })).toHaveCount(1, { timeout: 60_000 })
    await expect(form).toHaveCount(0)
  }

  // the person's own words stand in the box: they do not go with the request unseen
  const title = await fresh('Give back', 'feature', 'requirements')
  await showTab(page, 'agent')
  await question(page).fill('Only what was paid by card')
  await card.click()
  await expect(question(page)).toHaveValue(`${en('specs.firstSteps.ask.requirement', { title })}\n\nOnly what was paid by card`)
  await expect(question(page)).toBeFocused()
  await expect(asked).toHaveCount(0)
  // all of it is in sight, however many lines it takes, and so is Send
  expect(await question(page).evaluate(box => box.scrollHeight - box.clientHeight)).toBeLessThanOrEqual(1)
  await expect(send).toBeInViewport({ ratio: 1 })

  // with its sources, from the menu of the page: all of the form is in sight, and the chat comes back with what was typed
  const typed = await question(page).inputValue()
  await runDocumentAction(page, 'agent.draft')
  await expect(form.locator('textarea')).toBeFocused()
  await expect(page.locator('[data-agent-submit]')).toBeInViewport({ ratio: 1 })
  await expect(question(page)).toBeHidden()
  await expectNoSeriousViolations(page)
  await page.locator('[data-agent-instruction-cancel]').click()
  await expect(form).toHaveCount(0)
  await expect(page.locator('[data-side-section="agent"]')).toHaveCount(0)
  await expect(page.locator('[data-frame-tab="agent"]')).toBeFocused()
  await expect(question(page)).toHaveValue(typed)

  // the chat may not write here: the card opens the form
  await setFlag('specs.agent_writes', '--deny-org', team.orgSlug)
  try {
    await expect(async () => {
      await reloadShown(page, team, card)
      await card.click()
      await expect(form).toBeVisible({ timeout: 3_000 })
    }).toPass({ timeout: 90_000 })
  } finally {
    await setFlag('specs.agent_writes', '--remove-deny-org', team.orgSlug)
  }
})

test('whoever makes a project meets the steps there; a copy of a project begins with its own steps, and one that is imported from a repository with what it brought', async ({ page, browser, specsTeam, fakeGithub, consoleGuard }) => {
  test.setTimeout(180_000)
  consoleGuard.allow(KEY_IS_FREE)
  const team = await specsTeam(browser, [])
  const project = await shop(team)
  await note(team, project.id)
  const spec = await createSpec(team, project.id, { name: 'Keep the basket', type: 'feature' })
  await seedDocument(team, docOf(spec, 'requirements'), REQUIREMENTS)
  await openSteps(page, team)
  expect(await doneSteps(page)).toEqual(['documents', 'requirement'])

  // the copy has neither the files nor the specs, and nobody opened its steps
  await clientOf(team).call('specs.projects.copy', { params: { orgId: team.orgId, projectId: project.id }, body: { name: 'The copy', key: 'COPY', visibility: 'private', parts: ['product', 'steering', 'labels'] } })
  await openShown(page, team, home(team, 'COPY'), count(page))
  await expect(count(page)).toHaveAttribute('data-get-started-count', '0')
  await expect(drawer(page)).toHaveCount(0)

  // its specs come with their texts from the repository
  const { repositories } = await fakeGithub.installApp(team.org, { repositories: ['specs-demo'] })
  const imported = await createProject(team, { name: 'From the repository', key: 'REPO' })
  const into = { orgId: team.orgId, projectId: imported.id }
  const connected = await clientOf(team).call('specs.repositories.connect', { params: into, body: { gitRepositoryId: repositories[0]!.id } })
  const plan = await clientOf(team).call('specs.imports.create', { params: into, body: { repositoryId: connected.id } })
  await clientOf(team).call('specs.imports.apply', { params: { orgId: team.orgId, importId: plan.id }, body: {} })
  await openSteps(page, team, home(team, 'REPO'))
  await expect.poll(() => doneSteps(page)).toEqual(['code', 'requirement', 'design'])
  await expect(next(page)).toHaveAttribute('data-first-step', 'work_items')

  await openShown(page, team, `/o/${team.orgSlug}/specs/new`, page.getByLabel(en('specs.project.form.name')))
  await page.getByLabel(en('specs.project.form.name')).fill('The till')
  await page.getByRole('button', { name: en('specs.project.new.create') }).click()
  await expect(step(page, 'documents')).toBeVisible({ timeout: 30_000 })
  await expect(next(page)).toHaveAttribute('data-first-step', 'documents')
})

/** What is wrong with the drawer: something cut, outside of it, or too small for a thumb. */
const wrongIn = (page: Page, thumb: boolean) =>
  drawer(page).evaluate((aside, forThumb) => {
    const wrong: string[] = []
    const own = aside.getBoundingClientRect()
    if (own.right > window.innerWidth + 0.5 || own.left < -0.5) wrong.push(`from ${own.left} to ${own.right} of ${window.innerWidth}`)
    for (const e of aside.querySelectorAll<HTMLElement>('h2, h3, h4, p:not(.sr-only), a, button, .first-step')) {
      if (e.closest('.sr-only')) continue
      const box = e.getBoundingClientRect()
      const name = e.textContent!.trim().slice(0, 40) || e.getAttribute('aria-label')
      if (box.left < own.left - 0.5 || box.right > own.right + 0.5) wrong.push(`${name} stands outside`)
      if (e.scrollWidth > e.clientWidth + 1 && e.clientWidth > 0) wrong.push(`${name} is cut`)
      if (forThumb && e.matches('a, button') && box.height < 44) wrong.push(`${name} is ${box.height} high`)
    }
    return wrong
  }, thumb)

test('at every width and in both themes: nothing is cut or scrolls sideways, the agent and the steps make room for each other, and a phone', async ({ page, browser, specsTeam, scriptedModel }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [])
  await shareConnection(team, await scriptedModel(() => undefined, { reply: 'ok' }))
  const project = await shop(team)
  await note(team, project.id)
  const spec = await createSpec(team, project.id, { name: 'Keep the basket', type: 'feature' })
  const document = specsPaths.spec(team.orgSlug, 'SHOP', spec.slug, 'requirements')
  await page.setViewportSize({ width: 1440, height: 900 })
  await openSteps(page, team)
  for (const url of [home(team), document]) {
    await openShown(page, team, url, entry(page))
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      for (const width of [1720, 1440, 1280, 640, 390, 320]) {
        await page.setViewportSize({ width, height: 800 })
        // beside the panel of a document there is no room: they wait for a press, and stay from there on
        if (url === document && width === 1440) {
          await expect(drawer(page)).toHaveCount(0)
          await entry(page).click()
        }
        await expect(step(page, 'documents')).toBeVisible()
        expect(await sideways(page), `${url} at ${width}`).toEqual([])
        expect(await wrongIn(page, false), `${url} at ${width}`).toEqual([])
      }
      await expectNoSeriousViolations(page)
      await page.setViewportSize({ width: 1440, height: 800 })
      await expectNoSeriousViolations(page)
    }
    await page.emulateMedia({ colorScheme: null })
  }

  // beside the page there is room for one of them below 1680 pixels: the later one has it
  await openShown(page, team, home(team), step(page, 'documents'))
  await page.locator('[data-page-bar]').getByRole('button', { name: /Ask the agent/ }).click()
  await expect(question(page)).toBeVisible()
  await expect(drawer(page)).toHaveCount(0)
  await expect(entry(page)).toHaveAttribute('aria-expanded', 'false')
  await entry(page).click()
  await expect(drawer(page)).toBeVisible()
  await expect(question(page)).toHaveCount(0)
  await page.setViewportSize({ width: 1720, height: 900 })
  await page.locator('[data-page-bar]').getByRole('button', { name: /Ask the agent/ }).click()
  await expect(question(page)).toBeVisible()
  await expect(drawer(page)).toBeVisible()
  expect(await sideways(page)).toEqual([])
  await page.locator('[data-agent-drawer-close]').first().click()
  await expect(question(page)).toHaveCount(0)

  // an item that opens beside its list has the room first, as before the agent, and gives it back; from 1440 pixels all of them stand there
  const item = await clientOf(team).call('specs.workItems.create', { params: { orgId: team.orgId, projectId: project.id }, body: { title: 'Make the table' } })
  const sheet = page.locator(`[data-side-sheet="item:${item.key}"]`)
  for (const [width, stays] of [[1300, false], [1440, true]] as const) {
    await page.setViewportSize({ width, height: 900 })
    await openShown(page, team, `${home(team)}/items`, step(page, 'documents'))
    await page.locator(`[data-work-item-row="${item.key}"] [data-work-item-title]`).click()
    await expect(sheet).toBeVisible()
    await expect(drawer(page), `beside a sheet at ${width}`).toHaveCount(stays ? 1 : 0)
    expect(await sideways(page), `a sheet at ${width}`).toEqual([])
    await page.locator('[data-sheet-close]').click()
    await expect(sheet).toHaveCount(0)
    await expect(drawer(page)).toBeVisible()
  }

  // a phone: from the menu, over the whole window, with room for a thumb; the button of a step closes it
  const phone = await browser.newContext({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true, storageState: await page.context().storageState() })
  try {
    const small = await phone.newPage()
    await small.goto(home(team))
    await expect(small.locator('[data-project-menu-open]')).toBeVisible({ timeout: 45_000 })
    if (await drawer(small).isVisible()) await small.locator('[data-first-steps-close]').tap()
    await small.locator('[data-project-menu-open]').tap()
    await expect(count(small)).toHaveAttribute('data-get-started-count', '2')
    await entry(small).tap()
    await expect(step(small, 'documents')).toBeVisible()
    await expect(drawer(small).getByRole('heading', { level: 2 })).toBeFocused()
    await expect(small.locator('nav[data-project-menu]')).toHaveCount(0)
    expect(await wrongIn(small, true)).toEqual([])
    expect(await drawer(small).evaluate((e) => [e.getBoundingClientRect().width, e.getBoundingClientRect().height])).toEqual([390, 780])
    await go(small, 'code').tap()
    await expect(small).toHaveURL((url) => url.pathname === specsPaths.settings(team.orgSlug, 'SHOP', 'repositories'))
    await expect(drawer(small)).toHaveCount(0)
    await small.locator('[data-project-menu-open]').tap()
    await entry(small).tap()
    await small.locator('[data-first-steps-close]').tap()
    await expect(small.locator('[data-project-menu-open]')).toBeFocused()
  } finally {
    await phone.close()
  }
})

test('beside a document they do not come back by themselves: not when the agent closes, not after a reload; opened there, they take turns with its panel', async ({ page, browser, specsTeam, scriptedModel }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [])
  await shareConnection(team, await scriptedModel(() => undefined, { reply: 'ok' }))
  const project = await shop(team)
  const file = (await note(team, project.id)).file
  const spec = await createSpec(team, project.id, { name: 'Keep the basket', type: 'feature' })
  await seedDocument(team, docOf(spec, 'requirements'), REQUIREMENTS)
  const requirements = specsPaths.spec(team.orgSlug, 'SHOP', spec.slug, 'requirements')
  const place = (id: string) => page.locator(`nav[data-project-menu] [data-place="${id}"]`)
  const comments = page.locator('.frame-panel [data-frame-tab="comments"]')
  /** Which of the two stands beside the text: never both, never a page that scrolls sideways. */
  const beside = async (which: 'steps' | 'panel' | 'neither', when: string) => {
    await expect(drawer(page), when).toHaveCount(which === 'steps' ? 1 : 0)
    await expect(page.locator('.frame-panel'), when).toBeVisible({ visible: which === 'panel' })
    await expect(entry(page), when).toHaveAttribute('aria-expanded', String(which === 'steps'))
    expect(await sideways(page), when).toEqual([])
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  await openSteps(page, team)

  // by the menu, from a page where they are open
  await place('knowledge').click()
  await expect(step(page, 'documents')).toBeVisible()
  // no file is open yet: they give way to a tab that the person opens, and come back when it is folded
  const connections = page.locator('[data-frame-edge] [data-frame-open="connections"]')
  await connections.click()
  await beside('panel', 'Connections of Knowledge')
  await page.locator('[data-frame-close-panel]').click()
  await beside('steps', 'Connections of Knowledge, folded')
  await connections.click()
  await beside('panel', 'Connections of Knowledge once more')
  await page.locator('[data-frame-part="tree"] [role="treeitem"]').filter({ hasText: 'decisions.md' }).locator('.tree-name').first().click()
  await expect(page).toHaveURL((url) => url.pathname.endsWith(file.id))
  await beside('panel', 'a file')
  await showTab(page, 'comments')
  await openShown(page, team, requirements, editorContent(page))
  await beside('panel', 'the requirements')
  await expect(count(page)).toHaveAttribute('data-get-started-count', '2')

  // F7: the agent was open, and the person goes on with the comments
  await showTab(page, 'agent')
  await expect(question(page)).toBeVisible()
  await showTab(page, 'comments')
  await holds(() => drawer(page).count(), 0, 1_500, 'the agent closed')
  await beside('panel', 'after the agent')
  await reloadShown(page, team, editorContent(page))
  await holds(() => drawer(page).count(), 0, 1_500, 'a reload')
  await beside('panel', 'after a reload')
  // more room for the text is room for the text
  await page.locator('[data-frame-close-panel]').click()
  await holds(() => drawer(page).count(), 0, 1_500, 'the panel folded')
  await beside('neither', 'the panel folded')
  // from there on by turns too: whoever opens a tab has the panel, and not only until the steps are gone
  for (const width of [1440, 1300]) {
    await page.setViewportSize({ width, height: 900 })
    await entry(page).click()
    await beside('steps', `opened with the panel folded at ${width}`)
    await showTab(page, 'comments')
    await beside('panel', `a tab with the panel folded at ${width}`)
    await holds(() => page.locator('.frame-panel').isVisible(), true, 500, `the panel at ${width}`)
    await page.locator('[data-frame-close-panel]').click()
    await beside('neither', `folded again at ${width}`)
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  await showTab(page, 'comments')

  // opened there: the panel folds for them, and stays the choice of the person
  await entry(page).click()
  await expect(drawer(page).getByRole('heading', { level: 2 })).toBeFocused()
  await beside('steps', 'opened beside the requirements')
  await page.locator('[data-phase]').getByRole('link', { name: 'Design' }).click()
  await expect(page).toHaveURL((url) => url.pathname === specsPaths.spec(team.orgSlug, 'SHOP', spec.slug, 'design'))
  await beside('steps', 'the next document')
  await showTab(page, 'history')
  await beside('panel', 'a tab took the room')
  await entry(page).click()
  await beside('steps', 'opened a second time')
  await page.keyboard.press('Alt+J')
  await expect(question(page)).toBeVisible()
  await beside('panel', 'the agent took the room')
  await showTab(page, 'comments')
  await beside('panel', 'the agent left again')
  await entry(page).click()
  await beside('steps', 'opened a third time')
  // Escape closes them from within, and the focus is there a moment after they are
  await expect(drawer(page).getByRole('heading', { level: 2 })).toBeFocused()
  await page.keyboard.press('Escape')
  await beside('panel', 'closed: the panel is as it was')
  await expect(comments).toHaveAttribute('aria-selected', 'true')

  // on the other pages they are as they were left
  await entry(page).click()
  await place('home').click()
  await expect(step(page, 'documents')).toBeVisible()
  await openShown(page, team, requirements, editorContent(page))
  await beside('panel', 'back at the document')
  // with room for both, both; the window made small again: the text and its panel
  await page.setViewportSize({ width: 1720, height: 900 })
  await expect(drawer(page)).toBeVisible()
  await expect(comments).toBeVisible()
  await page.setViewportSize({ width: 1440, height: 900 })
  await beside('panel', 'made small again')
})

test('all six in a new project, from the first document to the pull request that Cowork makes', async ({ page, org, fakeGithub, scriptedModel, consoleGuard }) => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.setTimeout(900_000)
  consoleGuard.allow(KEY_IS_FREE)
  const model = await scriptedModel((body) => {
    if (askedBy(body) === 'reviewer') return { content: autoModeVerdict('allow') }
    if (askedBy(body) === 'coordinator') return { content: 'NO_REPLY' }
    if (askedBy(body) !== 'thread') return undefined
    const messages = (body as { messages: Array<{ role: string; content: unknown }> }).messages
    const task = JSON.stringify(messages.find((m) => m.role === 'user')?.content ?? '')
    const answers = messages.slice(messages.findLastIndex((m) => m.role === 'user')).filter((m) => m.role === 'tool').length
    const branch = /on the branch `([^`]+)`/.exec(task)?.[1]
    const key = /[A-Z0-9]{2,6}-1\b/.exec(task)?.[0]
    const bash = offeredToolName(body, /(^|_)bash$/)!
    const commands = [
      "echo ok > basket.txt && git add basket.txt && git commit -qm 'Keep the basket'",
      `git push -u origin ${branch}`,
      `echo 'Adds basket.txt.' | gh pr create --base main --head ${branch} --title '${key}: Make the table' --body-file -`,
    ]
    const command = commands[lastMessageRole(body) === 'user' ? 0 : answers]
    if (command) return { toolCalls: [{ name: bash, arguments: { command } }] }
    if (answers === commands.length) return { toolCalls: [{ name: offeredToolName(body, /report_to_project$/)!, arguments: { outcome: 'finished', summary: 'Opened the pull request.', did: 'Opened the pull request.' } }] }
    return { content: 'Reported.' }
  }, { reply: 'OK.' })
  try {
    const { workspace, installed, route } = await createReadyWorkspace(page, org, { fakeGithub, model })
    await startThreadsWithoutAsking(page, route)
    // a limit in dollars is only asked for where the model has a price
    await shareModels(org, model, { [model.model]: { inputPrice: 1, outputPrice: 2 } }, model.model)
    const team = { orgId: org.id, orgSlug: org.slug, owner: { page } } as unknown as SpecsTeam
    const next = drawer(page).locator('[aria-current="step"]')
    /** What **Go on** leads to, once `id` is the next one. */
    const goOn = async (id: ProjectFirstStep, control: Locator) => {
      await expect(next).toHaveAttribute('data-first-step', id, { timeout: 15_000 })
      await next.locator('[data-first-step-go]').click()
      await expect(control).toBeFocused({ timeout: 45_000 })
      // the page that is still loading gives the focus to its heading once more, and the control gets it back
      expect(await steady(() => control.evaluate((e) => document.activeElement === e), 700, { what: 'who has the focus' })).toBe(true)
    }
    await page.setViewportSize({ width: 1720, height: 900 })

    // whoever makes a project meets the steps there
    await openShown(page, team, `/o/${org.slug}/specs/new`, page.getByLabel(en('specs.project.form.name')))
    await page.getByLabel(en('specs.project.form.name')).fill('The shop')
    await page.getByRole('button', { name: en('specs.project.new.create') }).click()
    await expect(step(page, 'documents')).toBeVisible({ timeout: 30_000 })
    const project = (await clientOf(team).call('specs.projects.list', { params: { orgId: org.id }, query: {} })).items[0]!

    // 1. a document
    // asked for before the button is there: a key right after the question opens a window that the browser does not hand over yet
    const chooser = page.waitForEvent('filechooser', { timeout: 60_000 })
    await goOn('documents', page.locator('[data-knowledge-home] [data-piece-action="main"]'))
    await page.keyboard.press('Enter')
    await (await chooser).setFiles({ name: 'basket.md', mimeType: 'text/markdown', buffer: Buffer.from('# The basket\n\nBuyers lose it when they sign in.\n') })
    // 2. the code
    const connectCode = async () => {
      await goOn('code', page.locator('[data-repository-select]'))
      await page.locator('[data-repository-select]').selectOption({ index: 1 })
      await page.locator('[data-connect-button]').click()
    }
    // 3. what to build. WLK-1: of a product that is new it comes before the code, from a plan or, as here, by hand
    const inDepth = await isInDepth(team)
    if (inDepth) {
      await goOn('requirement', page.locator('button[data-get-started]'))
      await page.locator('[data-new-change-door]').click()
      await page.locator('[data-change-form] textarea').click({ timeout: 45_000 })
    } else {
      await connectCode()
      await goOn('requirement', page.locator('[data-change-form] textarea'))
    }
    await page.keyboard.type('Buyers should keep their basket when they sign in.')
    await page.getByRole('button', { name: en('specs.newChange.ways.write') }).click()
    await expect(page.locator('[data-spec-page]')).toBeVisible({ timeout: 60_000 })
    const spec = (await clientOf(team).call('specs.specs.list', { params: { orgId: org.id, projectId: project.id }, query: {} })).items[0]!
    const { documents } = await clientOf(team).call('specs.specs.get', { params: { orgId: org.id, specId: spec.id } })
    const inSpec = (doc: string) => specsPaths.spec(org.slug, project.key, spec.slug, doc)
    /** The person writes the whole document. */
    const writes = async (html: string) => {
      await expect(page.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 45_000 })
      await editorContent(page).click()
      await page.keyboard.press('ControlOrMeta+a')
      await pasteHtml(page, html)
    }
    await writes('<h1>Requirements</h1><h2>Introduction</h2><p>Buyers keep their basket.</p><h3>Requirement 1: Keep it</h3><p>As a buyer, I want to keep my basket, so that I can come back.</p>')
    if (inDepth) await connectCode()
    // 4. the design: the agent's box has the first sentence, and the person writes it
    await expect(next).toHaveAttribute('data-first-step', 'design', { timeout: 30_000 })
    await next.locator('[data-first-step-go]').click()
    await expect(page).toHaveURL((url) => url.pathname === inSpec('design'))
    await expect(question(page)).toHaveValue(en('specs.firstSteps.ask.design', { title: spec.title }), { timeout: 45_000 })
    await writes('<h1>Design</h1><h2>Overview</h2><p>The basket is kept in a table of its own.</p>')
    // 5. the work items, from a plan
    // a write past the page tells it nothing: it reads the steps every four seconds
    const planned = page.waitForResponse(async (answer) => FIRST_STEPS.test(answer.url()) && ((await answer.json()) as ProjectFirstSteps).next.workItems?.hasTasks === true, { timeout: 30_000 })
    await seedDocument(team, docOf({ documents }, 'tasks'), TASKS)
    await planned
    await goOn('work_items', page.locator('[data-create-work-items-button]'))
    await page.keyboard.press('Enter')
    // 6. Cowork builds the first
    const items = async () => (await clientOf(team).call('specs.workItems.list', { params: { orgId: org.id, projectId: project.id }, query: {} })).items.map(({ key }) => key).sort()
    await expect.poll(async () => (await items()).length, { timeout: 30_000 }).toBe(2)
    const [first] = await items()
    await goOn('build', page.locator('[data-run-in-cloud]'))
    await expect(page).toHaveURL((url) => url.pathname === specsPaths.item(org.slug, project.key, first!))
    await page.keyboard.press('Enter')
    const dialog = page.locator('dialog[data-settings-dialog="run-in-cloud"]')
    await expect(dialog.locator('[data-run-field="workspace"]')).toHaveValue(workspace.id, { timeout: 30_000 })
    await dialog.locator('[data-run-field="budget"]').fill('2')
    await dialog.locator('[data-run-start]').click()
    await expect(built(page)).toBeVisible({ timeout: 300_000 })
    expect((await fakeGithub.pullRequests(installed.repositories[0]!.fullName)).length).toBe(1)
    await expect(said(page)).toHaveText(en('specs.firstSteps.saidAll', { steps: title('build') }))
    await page.locator('[data-first-steps-close]').click()
    await expect(entry(page)).toHaveCount(0)
  } finally {
    await page.close()
    await deleteWorkspaces(org)
  }
})
