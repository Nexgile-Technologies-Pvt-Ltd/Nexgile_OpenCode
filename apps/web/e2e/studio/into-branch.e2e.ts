/**
 * A change that was tried after real work goes into another branch (END-2, docs/agents/improve.md) on the local stack. The Runtime is made up and speaks the real messages.
 *
 * - The project is protected: whoever may not release it takes the change over into a new branch, and the finding is repaired when that branch is brought in.
 * - Nothing is protected: into the project or into a branch that is there. Somebody else saves meanwhile, the change does not fit, the branch goes.
 * - Both pages that show a change, the keyboard alone, 390 px, axe in both themes, and the switch.
 */
import type { APIRequestContext, Browser, Page } from '@playwright/test'
import type { StudioBranch } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { card, connectFor, findingOf, findingPath, isOpen, look, mistake, refunds, repairs, state, WHOLE_INVOICE } from './support/findings.ts'
import { answers, fourGroups, ImproveRuntime, improvePath, isShown, lookedAt, said, triedChange } from './support/improve.ts'
import { makeProject } from './support/projects.ts'
import { EDITOR, filesOf } from './support/releases.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps, type StudioOrg } from './support/studio.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  await setGaps(page.request, org, 'qua', true)
  await setGaps(page.request, org, 'lib', true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await setGaps(page.request, org, 'lib', false)
  await setGaps(page.request, org, 'qua', false)
  await leaveStudio(page, org)
})

type Of = { id: string }
const AGENT_FILE = 'agents/refunds.yaml'
const SAYS = 'divide it by the number of pieces'
const press = (page: Page, name: string) => page.locator(`[data-${name}]`)
const dialog = (page: Page) => page.locator('[data-settings-dialog="take-into"]')
const events = (page: Page) => card(page, 'history').locator('[data-finding-event] p')
if (process.env.SHOTS) test.use({ deviceScaleFactor: 2 })
/** For the closing comment and the guide: `SHOTS=<folder>`. */
async function shot(page: Page, name: string): Promise<void> {
  const folder = process.env.SHOTS
  if (folder) await page.screenshot({ path: `${folder}/${name}.png`, fullPage: true })
}
async function inBothThemes(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}
async function as(browser: Browser, email: string, use: (page: Page) => Promise<void>): Promise<void> {
  const context = await browser.newContext()
  try {
    const page = await context.newPage()
    await signInAs(page, email)
    await use(page)
  } finally {
    await context.close()
  }
}
const newest = async (request: APIRequestContext, org: StudioOrg, project: Of) => (await filesOf(request, org, project)).version
const agentOf = async (request: APIRequestContext, org: StudioOrg, project: Of) => (await filesOf(request, org, project)).files.find(({ path }) => path === AGENT_FILE)!.content.replaceAll(/\s+/g, ' ')
const branches = async (request: APIRequestContext, org: StudioOrg, project: Of): Promise<StudioBranch[]> =>
  (await platformClient(request).call('studio.branches.list', { params: { orgId: org.id, projectId: project.id } })).branches
const make = (request: APIRequestContext, org: StudioOrg, project: Of, name: string) => platformClient(request).call('studio.branches.make', { params: { orgId: org.id, projectId: project.id }, body: { name } })
const save = (request: APIRequestContext, org: StudioOrg, project: Of, base: number, path: string, content: string) =>
  platformClient(request).call('studio.versions.save', { params: { orgId: org.id, projectId: project.id }, body: { base, files: [{ path, content }], deleted: [], message: 'From another window' } })
/** A project whose agent makes a mistake, with a change for it that helps. */
async function proposed(request: APIRequestContext, org: StudioOrg): Promise<{ project: Of; findingId: string }> {
  const project = await makeProject(request, org, 'Refund desk', refunds())
  const runtime = await connectFor(request, org)
  await look(request, org, project, runtime, [mistake(WHOLE_INVOICE, [6, 4, 5, 7, 9])])
  const { finding } = await findingOf(request, org, project)
  await platformClient(request).call('studio.improve.start', { params: { orgId: org.id, projectId: project.id }, body: { findingId: finding.id, version: 1, usd: '2.50', ways: 3 } })
  await runtime.tried((await runtime.take('improve')).id, repairs())
  return { project, findingId: finding.id }
}

test('the project is protected: an editor takes the change over into a new branch, and the finding is repaired when that one comes in', async ({ page, org, addMember, browser }) => {
  test.slow()
  await addMember(org, EDITOR, 'editor')
  const { project, findingId } = await proposed(page.request, org)
  const [main] = await branches(page.request, org, project)
  await platformClient(page.request).call('studio.branches.rules', { params: { orgId: org.id, projectId: project.id, branchId: main!.id }, body: { protected: true, mayRelease: true, was: { protected: false, mayRelease: true } } })
  // one that is there already, and has the first name that comes to mind
  await make(page.request, org, project, 'repair')

  await as(browser, EDITOR, async (theirs) => {
    await theirs.setViewportSize({ width: 1440, height: 1000 })
    await theirs.goto(findingPath(org, project, findingId))
    await isOpen(theirs)
    await expect(press(theirs, 'waits')).toHaveText('waits for a person')
    await expect(press(theirs, 'take'), 'this branch is not theirs to change').toHaveCount(0)
    await expect(press(theirs, 'say-no')).toBeVisible()
    await shot(theirs, 'protected')

    // with the keyboard alone
    await press(theirs, 'take-into').focus()
    await theirs.keyboard.press('Enter')
    await expect(dialog(theirs)).toContainText('“main” stays as it is until that branch is brought in')
    const name = press(theirs, 'into-name')
    await expect(name).toHaveValue('repair-2')
    await inBothThemes(theirs)
    await shot(theirs, 'dialog')
    for (const [wrong, why] of [['main', 'There is a branch “main” already.'], ['repair/letters', /“repair”/], ['whole invoice', /space/]] as const) {
      await name.fill(wrong)
      await name.press('Enter')
      await expect(dialog(theirs)).toContainText(why)
      await expect(name).toBeFocused()
    }
    await name.fill('whole-invoice')
    await name.press('Enter')
    await expect(dialog(theirs)).toHaveCount(0)
    await expect(press(theirs, 'finding-said')).toHaveText('Taken over into the branch “whole-invoice” as its version 2.')
    await expect(state(theirs)).toHaveText('Being worked on')
    await expect(theirs.locator('[data-decision="taken"]')).toContainText(/Eddie Editor took it over into the branch “whole-invoice” as its version 2 on .+\. This is repaired as soon as that branch is brought in\./)
    await expect(events(theirs).last()).toHaveText('Eddie Editor took the change over into the branch “whole-invoice” as its version 2')
    await expect(press(theirs, 'take-into')).toHaveCount(0)
    await expect(press(theirs, 'propose'), 'nothing is asked for while that branch waits').toHaveCount(0)
    await inBothThemes(theirs)
    await shot(theirs, 'in-the-branch')
    // the two versions of that branch
    await press(theirs, 'to-version').click()
    await expect(theirs.locator('[data-branch-switch="whole-invoice"]')).toBeVisible()
    await expect(theirs.locator('body')).toContainText('Never the total.')
  })

  const branch = (await branches(page.request, org, project)).find(({ name }) => name === 'whole-invoice')!
  expect([await newest(page.request, org, project), await newest(page.request, org, branch)]).toEqual([1, 2])
  expect([await agentOf(page.request, org, project), await agentOf(page.request, org, branch)].map((says) => says.includes(SAYS))).toEqual([false, true])

  // whoever may release the project brings that branch in
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(findingPath(org, project, findingId))
  await isOpen(page)
  await press(page, 'to-bring').click()
  await expect(page.locator(`[data-bring="${project.id}"][data-ready]`)).toBeVisible()
  await press(page, 'bring-it').click()
  await expect(page.locator('[data-one][data-ready]')).toBeVisible()
  expect(await agentOf(page.request, org, project)).toContain(SAYS)
  await page.goto(findingPath(org, project, findingId))
  await isOpen(page)
  await expect(state(page)).toHaveText('Repaired')
  await expect(page.locator('[data-decision="taken"]')).toContainText('That branch came in: version 2 has the change. It works as soon as a release of it is approved.')
  await expect(press(page, 'to-release')).toBeVisible()
  await expect(events(page).last()).toHaveText('the branch “whole-invoice” came in with the change: version 2 has it')
  await expectNoSidewaysScroll(page, 'a finding whose repair came in')
  await shot(page, 'came-in-390')
})

test('nothing is protected: into the project or into a branch that is there, while others work on it', async ({ page, org, consoleGuard }) => {
  test.slow()
  await page.setViewportSize({ width: 390, height: 844 })
  const { project, findingId } = await proposed(page.request, org)
  const [test1, other] = [await make(page.request, org, project, 'test'), await make(page.request, org, project, 'other')]
  const { files } = await filesOf(page.request, org, project)
  const agent = files.find(({ path }) => path === AGENT_FILE)!.content

  await page.goto(findingPath(org, project, findingId))
  await isOpen(page)
  await expect(press(page, 'take')).toHaveText('Take it over as version 2')
  await press(page, 'take-into').click()
  await expect(press(page, 'into-branch').locator('option')).toHaveText(['A new branch', 'other (version 1)', 'test (version 1)'])
  await press(page, 'into-branch').selectOption({ label: 'test (version 1)' })
  await expect(press(page, 'into-name')).toHaveCount(0)
  await expectNoSidewaysScroll(page, 'the dialog')
  await inBothThemes(page)
  await shot(page, 'dialog-390')

  await test.step('somebody else saves a version of that branch in the meantime: it is said, and the next press goes through', async () => {
    await save(page.request, org, test1, 1, 'agents/helper.yaml', agent.replace(/^id: .*$/m, 'id: helper').replace(/^title: .*$/m, 'title: Helper'))
    consoleGuard.allow(/status of 409/)
    await press(page, 'take-there').click()
    await expect(dialog(page)).toContainText('Somebody has saved another version in the meantime.')
    await expect(press(page, 'into-branch').locator('option:checked')).toHaveText('test (version 2)')
    await press(page, 'take-there').dblclick()
    await expect(dialog(page)).toHaveCount(0)
    await expect(page.locator('[data-decision="taken"]')).toContainText('into the branch “test” as its version 3')
    expect(await agentOf(page.request, org, test1)).toContain(SAYS)
    expect([await newest(page.request, org, project), await newest(page.request, org, other)]).toEqual([1, 1])
  })

  await test.step('that branch goes before it came in: it can be decided anew', async () => {
    await platformClient(page.request).call('studio.branches.delete', { params: { orgId: org.id, projectId: project.id, branchId: test1.id }, query: { version: 3 } })
    await page.goto(findingPath(org, project, findingId))
    await isOpen(page)
    await expect(page.locator('[data-decision="taken"]')).toContainText('That branch is gone, and nothing else has the change. You can decide anew.')
    await expect(press(page, 'to-version')).toHaveCount(0)
    await expect(press(page, 'waits')).toHaveText('waits for a person')
    await expectNoSidewaysScroll(page, 'a finding whose branch is gone')
    await shot(page, 'gone-390')
    await press(page, 'take').click()
    await expect(state(page)).toHaveText('Repaired')
    await expect(events(page).last()).toHaveText('Olivia Owner took the change over as version 2')
  })

  await test.step('with branches switched off there is one way only', async () => {
    await setGaps(page.request, org, 'lib', false)
    const next = mistake('Forgets the shipping', [3, 4])
    await look(page.request, org, project, await connectFor(page.request, org, 'Second machine'), [next])
    await page.reload()
    await isOpen(page)
    await expect(press(page, 'take-into')).toHaveCount(0)
    await setGaps(page.request, org, 'lib', true)
  })
})

test('from the page of what goes wrong: into a new branch, which goes again', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Answers from your help texts', answers())
  const runtime = await ImproveRuntime.connect(page.request, org)
  const groups = fourGroups()
  await triedChange(page.request, org, project, runtime, await lookedAt(page.request, org, project, runtime, groups), groups[0])
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(improvePath(org, project, { group: groups[0].id }))
  await isShown(page)
  await press(page, 'take-into').click()
  await expect(press(page, 'into-name')).toHaveValue('repair')
  await press(page, 'take-there').click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(said(page)).toHaveText('Taken over into the branch “repair” as its version 2.')
  await expect(page.locator('[data-decision="taken"]')).toContainText('This is repaired as soon as that branch is brought in.')
  await expect(press(page, 'take')).toHaveCount(0)
  await expectNoSidewaysScroll(page, 'the page of what goes wrong')
  await inBothThemes(page)
  const branch = (await branches(page.request, org, project)).find(({ name }) => name === 'repair')!
  await platformClient(page.request).call('studio.branches.delete', { params: { orgId: org.id, projectId: project.id, branchId: branch.id }, query: { version: 2 } })
  await page.reload()
  await isShown(page)
  await expect(page.locator('[data-decision="taken"]')).toContainText('That branch is gone, and nothing else has the change.')
  await press(page, 'take').click()
  await expect(said(page)).toHaveText('Taken over as version 2.')
})
