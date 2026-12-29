/**
 * "Every sentence needs a source" in Studio (SAF-5, docs/agents/sources-of-answers.md), on the local stack: the switch at an agent and at a step that
 * starts one, how many sentences are enough and what happens with fewer, undo, the keyboard, a viewer, and the organisation without it. What a
 * Runtime does with it is tested in apps/agent-runtime/src/__tests__/answer-sources.integration.ts and apps/agent-console/e2e/sentences.e2e.ts.
 */
import type { Locator, Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { filesOf } from './support/code.ts'
import { example, makeProject, projectPath, type TextFile } from './support/projects.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps, type StudioOrg } from './support/studio.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  await setGaps(page.request, org, 'saf', true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await setGaps(page.request, org, 'saf', false)
  await leaveStudio(page, org)
})

const CLERK = 'agents/clerk.yaml'
const FLOW = 'workflows/complaint.yaml'
const complaints = example('complaints')
const withLine = (path: string, before: RegExp, line: string): TextFile[] => complaints.map((file) => (file.path === path ? { ...file, content: file.content.replace(before, (found) => `${line}\n${found}`) } : file))
const asking = (sources: string): TextFile[] => withLine(CLERK, /^budget: /m, `sources: ${sources}`)
const row = (at: Page | Locator) => at.locator('[data-sources]')
const onOff = (page: Page) => row(page).getByRole('switch', { name: 'Every sentence needs a source' })
const least = (page: Page) => row(page).locator('[data-field="least"]').getByRole('textbox')
const below = (page: Page) => row(page).locator('[data-field="below"]').getByRole('combobox')
const isSaved = (page: Page) => expect(page.locator('[data-save-state]')).toHaveAttribute('data-save-state', 'saved')

async function open(page: Page, org: StudioOrg, files: TextFile[], at: Record<string, string>) {
  const project = await makeProject(page.request, org, 'Complaints', files)
  await page.goto(projectPath(org, project, { workflow: 'complaint', ...at }))
  await expect(page.locator('thing' in at ? '[data-thing="agents/clerk"]' : '[data-step-form]')).toBeVisible()
  return project
}
async function looksRight(page: Page): Promise<void> {
  const size = page.viewportSize()!
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await row(page).scrollIntoViewIfNeeded()
    await expectNoSidewaysScroll(page, `at ${width} pixels`)
  }
  await page.setViewportSize(size)
}

test('at an agent: one press has every sentence held against its sources, then how many are enough and what happens with fewer', async ({ page, org }) => {
  const project = await open(page, org, complaints, { thing: 'agents/clerk' })
  await expect(onOff(page)).toHaveAttribute('aria-checked', 'false')
  await expect(row(page)).toContainText('Each one is held against what the agent has read')
  await onOff(page).focus()
  await page.keyboard.press('Space')
  await expect(onOff(page)).toHaveAttribute('aria-checked', 'true')
  await expect(onOff(page)).toBeFocused()
  await expect(row(page)).toContainText('Under 80% a person decides')
  await isSaved(page)
  await expect.poll(async () => (await filesOf(page, org, project)).files.get(CLERK)).toMatch(/^sources: \{ every_sentence: true \}$/m)

  await page.keyboard.press('Tab')
  const more = row(page).getByRole('button', { name: /how many sentences need a source, and what happens with fewer$/ })
  await expect(more).toBeFocused()
  await expect(more).toHaveText('80%')
  await page.keyboard.press('Enter')
  await expect(more).toHaveAttribute('aria-expanded', 'true')
  await looksRight(page)
  await least(page).fill('90')
  await page.keyboard.press('Tab')
  await expect(row(page)).toContainText('Write a share from 0.01 to 1 in quotes')
  await least(page).fill('0.9')
  await page.keyboard.press('Tab')
  await expect(more).toHaveText('90%')
  await expect(row(page)).not.toContainText('Write a share')
  await below(page).selectOption({ label: 'It goes on and says which sentences no source says' })
  await expect(row(page)).toContainText('Under 90% the answer says which ones have none')
  await below(page).selectOption({ label: 'The agent hears it and answers once more' })
  await expect(row(page)).toContainText('Under 90% the agent answers once more, then a person decides')
  await looksRight(page)
  await isSaved(page)
  await expect.poll(async () => (await filesOf(page, org, project)).files.get(CLERK)).toMatch(/^sources: \{ every_sentence: true, least: "0\.9", below: try_again \}$/m)

  // off takes all of it along, and one step back brings it again
  await onOff(page).dblclick()
  await expect(onOff(page)).toHaveAttribute('aria-checked', 'false')
  await isSaved(page)
  await expect.poll(async () => (await filesOf(page, org, project)).files.get(CLERK)).not.toContain('sources:')
  await page.locator('[data-undo]').click()
  await expect(row(page)).toContainText('Under 90% the agent answers once more')
})

test('at a step: it takes what its agent says until it says something itself, also that it needs none', async ({ page, org }) => {
  const project = await open(page, org, asking('{ every_sentence: true, below: say_so }'), { step: 'write' })
  const flow = async () => (await filesOf(page, org, project)).files.get(FLOW)
  await expect(onOff(page)).toHaveAttribute('aria-checked', 'true')
  await expect(row(page)).toContainText('Under 80% the answer says which ones have none, as the file of the agent says')
  await looksRight(page)
  await row(page).getByRole('button', { name: 'Change it here: how many sentences need a source in this step' }).click()
  await least(page).fill('1')
  await page.keyboard.press('Tab')
  await expect(row(page)).toContainText('Under 100% the answer says which ones have none')
  await expect(row(page)).not.toContainText('as the file of the agent says')
  await isSaved(page)
  await expect.poll(flow).toMatch(/sources: \{ every_sentence: true, least: "1", below: say_so \}/)
  await onOff(page).click()
  await expect(row(page)).toContainText('Not in this step, although the file of the agent asks for it')
  await isSaved(page)
  await expect.poll(flow).toMatch(/sources: \{ every_sentence: false \}/)
  await onOff(page).click()
  await expect(row(page)).toContainText('as the file of the agent says')
  await isSaved(page)
  await expect.poll(flow).not.toContain('sources:')
})

test('an agent whose answer has no text is told so, and the page works on', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Complaints', complaints)
  await page.goto(projectPath(org, project, { workflow: 'complaint', thing: 'agents/reader' }))
  await page.locator('[data-thing="agents/reader"] [data-field="output"]').scrollIntoViewIfNeeded()
  await onOff(page).click()
  await expect(row(page)).toContainText('needs a source')
})

test('a viewer reads it at the step, and without the switch of the organisation nobody is offered it, and what the package has stays', async ({ page, org, addMember, browser, signInAs }) => {
  const project = await open(page, org, asking('{ every_sentence: true, least: "0.95" }'), { thing: 'agents/clerk' })
  await addMember(org, 'viewer@acme.test', 'viewer')
  const context = await browser.newContext()
  try {
    const theirs = await context.newPage()
    await signInAs(theirs, 'viewer@acme.test', projectPath(org, project, { workflow: 'complaint', step: 'write' }))
    await expect(theirs.locator('[data-step-details="write"]')).toContainText('Sentences of its answer')
    await expect(theirs.locator('[data-step-details="write"]')).toContainText('at least 95% of them need a source. With fewer, a person decides before the answer goes on')
    await expect(row(theirs)).toHaveCount(0)
  } finally {
    await context.close()
  }
  await setGaps(page.request, org, 'saf', false)
  await open(page, org, complaints, { thing: 'agents/clerk' })
  await expect(page.locator('[data-field="tools"]')).toBeVisible()
  await expect(row(page)).toHaveCount(0)
  await expect(page.locator('[data-more-field="sources"]')).toHaveCount(0)
  await open(page, org, complaints, { step: 'write' })
  await expect(row(page)).toHaveCount(0)
  await open(page, org, asking('{ every_sentence: true }'), { thing: 'agents/clerk' })
  await expect(onOff(page)).toHaveAttribute('aria-checked', 'true')
})
