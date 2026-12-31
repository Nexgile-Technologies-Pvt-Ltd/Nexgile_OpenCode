/**
 * "Open pull requests" in the page of an agent (TOL-5, docs/agents/repositories.md), on the local stack: the switch is one change with everything that
 * belongs to it, who says yes, undo, a colleague, the viewer, and the organisation without it. The step names the repositories. What an agent does in
 * them is tested in apps/agent-runtime/src/__tests__/repairs.integration.ts and apps/agent-console/e2e/repositories.e2e.ts.
 */
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { colleagueSaves, filesOf } from './support/code.ts'
import { example, makeProject, projectPath, type TextFile } from './support/projects.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps, type StudioOrg } from './support/studio.ts'

const GROUPS = ['cnx', 'sbx'] as const
const setBoth = async (page: Page, org: StudioOrg, isOn: boolean) => {
  for (const group of GROUPS) await setGaps(page.request, org, group, isOn)
}
test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  await setBoth(page, org, true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await setBoth(page, org, false)
  await leaveStudio(page, org)
})

const FLOW = 'workflows/repair-issue.yaml'
const REPAIRER = 'agents/repairer.yaml'
const OPEN = 'ontology/actions/open-pull-request.yaml'
const repair = example('small-repair')
/** The same project before its agent can send anything. */
const mender: TextFile[] = repair.flatMap((file) => {
  if (/^(ontology\/(actions|objects|reads\/(?!get-issue))|tests\/)/.test(file.path)) return []
  if (file.path.endsWith('.cedar')) return [{ ...file, content: 'permit (\n  principal == Workflow::"repair-issue",\n  action == Action::"get-issue",\n  resource\n);\n' }]
  return [file.path === REPAIRER ? { ...file, content: file.content.replace(/^mode: act\ntools: .*$/m, 'mode: read\ntools: []') } : file]
})
const row = (page: Page) => page.locator('[data-git]')
const onOff = (page: Page) => row(page).getByRole('switch')
const isSaved = (page: Page) => expect(page.locator('[data-save-state]')).toHaveAttribute('data-save-state', 'saved')
const textsOf = async (page: Page, org: StudioOrg, project: Parameters<typeof filesOf>[2]) => (await filesOf(page, org, project)).files
async function open(page: Page, org: StudioOrg, files: TextFile[] = mender) {
  const project = await makeProject(page.request, org, 'Repairs', files)
  await page.goto(projectPath(org, project, { workflow: 'repair-issue', thing: 'agents/repairer' }))
  await expect(page.locator('[data-thing="agents/repairer"]')).toBeVisible()
  return project
}
async function looksRight(page: Page, name: string): Promise<void> {
  const size = page.viewportSize()!
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
  await page.screenshot({ path: test.info().outputPath(`${name}.png`) })
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await expectNoSidewaysScroll(page, `at ${width} pixels`)
  }
  await page.setViewportSize(size)
}

test('one switch brings the actions with everything they need, asks who says yes, and one step back takes all of it away', async ({ page, org }) => {
  const project = await open(page, org)
  const before = [...(await textsOf(page, org, project)).keys()].sort()
  await expect(row(page)).toContainText('Pushes its work to a branch of its own and opens a pull request. It never merges')
  await onOff(page).focus()
  await page.keyboard.press('Space')
  await expect(onOff(page)).toHaveAttribute('aria-checked', 'true')
  await expect(onOff(page)).toBeFocused()
  await isSaved(page)
  const files = await textsOf(page, org, project)
  const actions = ['answer-review', 'open-pull-request', 'push-repair'].map((id) => `ontology/actions/${id}.yaml`)
  expect([...files.keys()].filter((path) => !before.includes(path)).sort()).toEqual([...actions, 'ontology/objects/pull-request.yaml', ...['get-branch', 'get-comments', 'open-pull-requests'].map((id) => `ontology/reads/${id}.yaml`)])
  expect(files.get(REPAIRER)).toContain('mode: act')
  expect(files.get(REPAIRER)).toContain('action:open-pull-request')
  // the project says who is responsible for it, and only the stand-in is left to say
  await expect(row(page)).toContainText('shop-team says yes before one is opened. It never merges')
  await row(page).locator('[data-field="stand_in"]').getByRole('textbox').fill('role:shop-head')
  await page.keyboard.press('Tab')
  await expect(row(page).getByRole('button', { name: 'Who says yes: Open pull requests' })).toBeVisible()
  await isSaved(page)
  expect((await textsOf(page, org, project)).get(OPEN)).toMatch(/stand_in: ["']?role:shop-head/)
  await row(page).scrollIntoViewIfNeeded()
  await looksRight(page, 'switched-on')

  for (let n = 0; n < 6 && (await onOff(page).getAttribute('aria-checked')) === 'true'; n++) await page.locator('[data-undo]').click()
  await expect(onOff(page)).toHaveAttribute('aria-checked', 'false')
  await isSaved(page)
  await expect.poll(async () => [...(await textsOf(page, org, project)).keys()].sort()).toEqual(before)
})

test('a package that has it shows it, leads to its actions, and two presses at once are one', async ({ page, org }) => {
  const project = await open(page, org, repair)
  await expect(row(page)).toContainText('shop-team says yes before one is opened')
  await expect(page.locator('[data-field^="tools."]')).toHaveCount(0)
  await onOff(page).dblclick()
  await expect(onOff(page)).toHaveAttribute('aria-checked', 'false')
  await isSaved(page)
  const files = await textsOf(page, org, project)
  expect(files.get(REPAIRER)).toContain('tools: []')
  expect(files.has(OPEN)).toBe(true)
  await page.locator('[data-undo]').click()
  await row(page).getByRole('button', { name: /^Who says yes/ }).click()
  await row(page).locator('[data-git-action="push-repair"]').click()
  await expect(page.locator('[data-thing="actions/push-repair"]')).toContainText('Push another repair')
})

test('the step names the repositories of a run, and how long it waits for their checks', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Repairs', repair)
  await page.goto(projectPath(org, project, { workflow: 'repair-issue', step: 'repair' }))
  const card = page.locator('[data-step="repair"]')
  await expect(card).toContainText('Sealed · Node · its repositories and packages only')
  const list = page.locator('[data-field$="repositories"]')
  await expect(list).toBeVisible()
  await list.getByRole('button', { name: /^Add/ }).click()
  const second = page.locator('[data-field$="repositories.1.repository"]')
  await second.getByRole('textbox').first().fill('acme/prices')
  await page.keyboard.press('Tab')
  await expect(list.getByRole('button', { name: 'acme/prices', exact: true })).toBeVisible()
  await isSaved(page)
  expect((await textsOf(page, org, project)).get(FLOW)).toMatch(/repository: ["']?acme\/prices/)
  await looksRight(page, 'step-with-two')
})

test('what a colleague changes is there after a reload, a viewer changes nothing, and the other organisation learns nothing', async ({ page, org, addMember, browser, signInAs }) => {
  const project = await open(page, org, repair)
  const action = repair.find(({ path }) => path === OPEN)!
  await colleagueSaves(page, org, project, 1, [{ ...action, content: action.content.replace('by: role:shop-team', 'by: role:release-team') }])
  await page.reload()
  await expect(row(page)).toContainText('release-team says yes before one is opened')
  await addMember(org, 'viewer@acme.test', 'viewer')
  const context = await browser.newContext()
  try {
    const theirs = await context.newPage()
    await signInAs(theirs, 'viewer@acme.test', projectPath(org, project, { workflow: 'repair-issue', step: 'repair' }))
    await expect(theirs.locator('main')).toContainText('action:open-pull-request')
    await expect(row(theirs)).toHaveCount(0)
    const stranger = await (await browser.newContext()).newPage()
    await signInAs(stranger, 'owner@globex.test', '/')
    expect((await stranger.request.get(`/api/v1/orgs/${org.id}/studio/projects/${project.id}`)).status()).toBe(404)
    await stranger.context().close()
  } finally {
    await context.close()
  }
})

test('without the switches of the organisation nobody is offered it, and what the package has stays', async ({ page, org }) => {
  await setBoth(page, org, false)
  await open(page, org)
  await expect(page.locator('[data-field="tools"]')).toBeVisible()
  await expect(row(page)).toHaveCount(0)
  await open(page, org, repair)
  await expect(onOff(page)).toHaveAttribute('aria-checked', 'true')
})

test('the ready project "Repair a small mistake" stands in the store with both switches; it is used, has nothing to repair, and its agent has the switch on', async ({ page, org }) => {
  const store = `/o/${org.slug}/studio/store`
  const card = page.locator('[data-store-card="repair-mistake"]')
  await page.goto(store)
  await expect(card).toContainText('Repair a small mistake')
  await page.goto(`${store}/ready/repair-mistake`)
  await expect(page.getByRole('heading', { level: 1, name: 'Repair a small mistake' })).toBeVisible()
  await expect(page.locator('[data-workflow-canvas]')).toBeVisible()
  await expect(page.locator('main')).toContainText('Your Git server')
  await looksRight(page, 'store-repair')
  await page.locator('[data-store-use]').click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.locator('[data-store-need="roles"]')).toContainText('dev-team')
  await dialog.getByLabel('Name', { exact: true }).or(dialog.getByRole('textbox')).first().fill('Our small mistakes')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { level: 1, name: 'Our small mistakes' })).toBeVisible()
  await expect(page.locator('[data-workflow-canvas]')).toBeVisible()
  await expect(page.locator('[data-package-findings]')).toHaveCount(0)
  await page.goto(`${new URL(page.url()).pathname}?workflow=repair-issue&thing=agents%2Frepairer`)
  await expect(onOff(page)).toHaveAttribute('aria-checked', 'true')
  await expect(row(page)).toContainText('dev-team')
  await looksRight(page, 'used-repair')
  await setGaps(page.request, org, 'sbx', false)
  await page.goto(store)
  await expect(page.locator('[data-store-card="it-tickets"]')).toBeVisible()
  await expect(card).toHaveCount(0)
})
