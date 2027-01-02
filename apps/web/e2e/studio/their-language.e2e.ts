/**
 * "Writes only in the languages of your company" in Studio (END-5, docs/agents/their-language.md), on the local stack: the switch at an agent, the languages
 * by their names, the one for everybody else, undo, the keyboard, and a viewer. What a Runtime does with it is tested in
 * apps/agent-runtime/src/__tests__/their-language.integration.ts.
 */
import type { Page } from '@playwright/test'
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
const complaints = example('complaints')
const writing = (line: string): TextFile[] => complaints.map((file) => (file.path === CLERK ? { ...file, content: file.content.replace(/^budget: /m, (found) => `${line}\n${found}`) } : file))
const row = (page: Page) => page.locator('[data-languages]')
const onOff = (page: Page) => row(page).getByRole('switch', { name: 'Writes only in the languages of your company' })
const more = (page: Page) => row(page).getByRole('button', { name: 'Choose the languages in which the agent writes' })
const add = (page: Page) => row(page).getByRole('combobox', { name: 'Add a language' })
const others = (page: Page) => row(page).getByRole('combobox', { name: 'Whoever writes in another language gets' })
const isWritten = (page: Page, org: StudioOrg, project: { id: string }, line: RegExp) => expect.poll(async () => (await filesOf(page, org, project)).files.get(CLERK)).toMatch(line)

async function open(page: Page, org: StudioOrg, files: TextFile[]) {
  const project = await makeProject(page.request, org, 'Complaints', files)
  await page.goto(projectPath(org, project, { workflow: 'complaint', thing: 'agents/clerk' }))
  await expect(page.locator('[data-thing="agents/clerk"]')).toBeVisible()
  return project
}

test('one press takes the language of the person, and then the others are chosen by their names', async ({ page, org }) => {
  const project = await open(page, org, complaints)
  await expect(onOff(page)).toHaveAttribute('aria-checked', 'false')
  await expect(row(page)).toContainText('Off: everybody is answered in the language in which they write')
  await onOff(page).focus()
  await page.keyboard.press('Space')
  await expect(onOff(page)).toHaveAttribute('aria-checked', 'true')
  await expect(row(page)).toContainText('It writes in English, whatever the person writes in')
  // it is open already, since one language is seldom all of them
  await expect(more(page)).toHaveAttribute('aria-expanded', 'true')
  await isWritten(page, org, project, /^languages:\n {2}only: \[en\]$/m)
  await expect(others(page)).toHaveCount(0)

  await add(page).selectOption({ label: 'German' })
  await add(page).selectOption({ label: 'Ukrainian' })
  await expect(row(page)).toContainText('It writes in English, German, and Ukrainian. Whoever writes in another language gets English')
  await expect(add(page).getByRole('option', { name: 'German' })).toHaveCount(0)
  await others(page).selectOption({ label: 'German' })
  await expect(row(page)).toContainText('Whoever writes in another language gets German')
  await isWritten(page, org, project, /^languages:\n {2}only: \[en, de, uk\]\n {2}others: de$/m)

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

  // the one for everybody else goes with its language, and the last one stays
  await row(page).getByRole('button', { name: 'Take “German” out' }).click()
  await expect(add(page)).toBeFocused()
  await isWritten(page, org, project, /^languages:\n {2}only: \[en, uk\]\n(?! {2}others)/m)
  await row(page).getByRole('button', { name: 'Take “English” out' }).click()
  await expect(row(page)).toContainText('It writes in Ukrainian, whatever the person writes in')
  await expect(row(page).getByRole('button', { name: /^Take / })).toHaveCount(0)

  await onOff(page).click()
  await expect(onOff(page)).toHaveAttribute('aria-checked', 'false')
  await expect.poll(async () => (await filesOf(page, org, project)).files.get(CLERK)).not.toContain('languages:')
  await page.locator('[data-undo]').click()
  await expect(row(page)).toContainText('It writes in Ukrainian')
})

test('what stands in the file is read, a mistake in it stands beside the switch, and a fixed language in the instructions is told', async ({ page, org }) => {
  await open(page, org, writing('languages: { only: [de, en], others: pl }'))
  await expect(row(page)).toContainText('"pl" does not stand in "only"')
  await expect(row(page)).toContainText('It writes in German and English. Whoever writes in another language gets German')
  await more(page).click()
  await others(page).selectOption({ label: 'English' })
  await expect(row(page)).not.toContainText('does not stand in "only"')
})

test('the instructions say "always answer in German": the check tells what to write in its place', async ({ page, org }) => {
  await open(page, org, complaints.map((file) => (file.path === CLERK ? { ...file, content: file.content.replace(/^(instructions: .*)$/m, '$1\n  Always answer in German.') } : file)))
  await page.getByText('1 thing to look at in this package').click()
  await expect(page.getByText('and no program looks whether it does.')).toBeVisible()
  await onOff(page).click()
  await add(page).selectOption({ label: 'German' })
  await row(page).getByRole('button', { name: 'Take “English” out' }).click()
  await expect(row(page)).toContainText('It writes in German, whatever the person writes in')
  await expect(page.getByText('and no program looks whether it does.')).toHaveCount(0)
})
