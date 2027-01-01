/**
 * Two people change the same place of a project (STU-6), on the local stack: what goes together is put together, and for the rest the text
 * of the other person stands beside. Nothing is overwritten before the person has decided about each place.
 *
 * With the keyboard and a screen reader, after a reload in the middle of it, for whole files, with a third version meanwhile, at 320 px and
 * with axe in both themes.
 */
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { codePath, colleagueSaves, cursorBehind, filesOf, REFUND, saved, text } from './support/code.ts'
import { example, makeProject } from './support/projects.ts'
import { closeStudio, expectNoSidewaysScroll, openStudio } from './support/studio.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
})
test.afterEach(async ({ page, org }) => {
  await signInAs(page, org.owner.email, '/unsubscribe')
  await closeStudio(page.request, org)
})

const FLOW = example('refund').find(({ path }) => path === REFUND)!.content
const RULE = 'ontology/rules/refund-allowed.yaml'
/** The browser itself writes the refusal of the server into its console. */
const CONFLICT = /status of 409/
const place = (page: Page) => page.locator('[data-decide-places]')
const mine = (page: Page) => page.locator('.cm-undecided')
const said = (number: number, all: number, line: number) => en('studio.code.decide.place', { number, all, line })
/** Writes another title for a step in the editor. */
const retitle = async (page: Page, title: string, words: string) => {
  await cursorBehind(page, REFUND, `title: ${title}`)
  for (let letter = 0; letter < title.length; letter++) await page.keyboard.press('Backspace')
  await page.keyboard.type(words)
}

test('what goes together is put together, and each other place is decided before anything is saved', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(CONFLICT)
  const project = await makeProject(page.request, org, 'Refunds', example('refund'))
  await page.goto(codePath(org, project, REFUND, 25))
  await retitle(page, 'Read the letter', 'My letter')
  await retitle(page, 'Look at the invoice', 'My invoice')
  await retitle(page, 'Is the refund allowed?', 'My decision')
  // The other person: two of the same titles, one other place in the file, and another file
  const theirs = FLOW.replace('Read the letter', 'Their letter').replace('Look at the invoice', 'Their invoice').replace('keep: 30d', 'keep: 60d')
  await colleagueSaves(page, org, project, 1, [{ path: REFUND, content: theirs }, { path: 'models.yaml', content: `# theirs\n${example('refund').find(({ path }) => path === 'models.yaml')!.content}` }])
  await page.keyboard.press('Control+s')

  await expect(page.locator('[data-to-decide]')).toHaveAttribute('data-to-decide', '2')
  await expect(page.getByRole('alert')).toContainText(en('studio.code.decide.about_other', { count: 2 }))
  await expect(page.locator('[data-studio-code]')).toHaveAttribute('data-studio-code', '2')
  await expect(place(page)).toBeFocused()
  await expect(place(page)).toContainText(said(1, 2, 22))
  await expect(page.locator('[data-their-text]')).toHaveText('    title: Their letter')
  await expect(mine(page)).toHaveText(['    title: My letter', '    title: My invoice'])
  await expect(text(page, REFUND)).toContainText('title: My decision')
  await expect(page.locator(`[data-code-file="${REFUND}"]`)).toContainText(en('studio.code.decide.mark'))
  expect((await filesOf(page, org, project)).files.get(REFUND)).toBe(theirs)
  for (const isDark of [false, true]) {
    await page.evaluate((isDark) => document.documentElement.classList.toggle('dark', isDark), isDark)
    await expectNoSeriousViolations(page)
    await page.screenshot({ path: test.info().outputPath(`${isDark ? 'dark' : 'light'}.png`) })
  }

  // Saving again leads back to the place, and sends nothing
  let sent = 0
  page.on('request', (request) => { if (request.method() === 'POST' && request.url().endsWith('/versions')) sent++ })
  await page.locator('[data-save-code]').click()
  await expect(place(page)).toBeFocused()
  expect(sent).toBe(0)

  // With the keyboard: the next one, take theirs, keep mine
  await page.locator('[data-next-place]').focus()
  await page.keyboard.press('Enter')
  await expect(place(page)).toContainText(said(2, 2, 31))
  await page.locator('[data-take-theirs]').focus()
  await page.keyboard.press('Enter')
  await expect(place(page)).toHaveAttribute('data-decide-places', '1')
  await expect(text(page, REFUND)).toContainText('title: Their invoice')
  await expect(page.locator('[data-take-theirs]')).toBeFocused()
  await page.locator('[data-keep-mine]').focus()
  await page.keyboard.press('Enter')
  await expect(place(page)).toHaveCount(0)
  await expect(page.locator('[data-brought="2"]')).toBeFocused()

  // Undoing brings the last question back
  await cursorBehind(page, REFUND, 'id: refund')
  await page.keyboard.press('Control+z')
  await expect(place(page)).toHaveAttribute('data-decide-places', '1')
  await page.locator('[data-keep-mine]').click()
  await expect(place(page)).toHaveCount(0)

  await page.keyboard.press('Control+s')
  await saved(page, 3)
  const made = await filesOf(page, org, project)
  expect(made.files.get(REFUND)).toBe(theirs.replace('Their letter', 'My letter').replace('Is the refund allowed?', 'My decision'))
  expect(made.files.get('models.yaml')).toMatch(/^# theirs\n/)
})

test('a file that one deleted and the other changed, and a reload in the middle of it', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(CONFLICT)
  const skill = 'skills/refund-letters/SKILL.md'
  const project = await makeProject(page.request, org, 'Refunds', example('refund'))
  await page.goto(codePath(org, project, RULE))
  await cursorBehind(page, RULE, 'id: refund-allowed')
  await page.keyboard.type(' # mine')
  await page.locator(`[data-code-file="${REFUND}"]`).click()
  await retitle(page, 'Read the letter', 'My letter')
  await page.locator(`[data-code-file="${skill}"]`).click()
  await cursorBehind(page, skill, '# Letters about refunds')
  await page.keyboard.type(' of mine')
  await colleagueSaves(page, org, project, 1, [{ path: REFUND, content: FLOW.replace('Read the letter', 'Their letter') }], [RULE, skill])
  await page.locator('[data-save-code]').click()
  await expect(page.locator('[data-to-decide]')).toHaveAttribute('data-to-decide', '3')
  // The first file of the list is open
  await expect(page.locator('[data-decide-whole="they"]')).toBeFocused()
  await expect(page.locator('[data-decide-whole]')).toContainText(en('studio.code.decide.fileTheyDeleted'))

  // The tab goes away in the middle of it, and the question is still there afterwards
  page.once('dialog', (dialog) => void dialog.accept())
  await page.reload()
  await page.locator('[data-kept-draft]').getByRole('button', { name: en('studio.code.kept.goOn') }).click()
  await expect(page.locator('[data-to-decide]')).toHaveAttribute('data-to-decide', '3')
  await page.locator(`[data-decide-file="${RULE}"]`).click()
  await expect(text(page, RULE)).toContainText('# mine')
  await page.locator('[data-keep-mine]').click()
  await expect(page.locator('[data-decide-whole="they"]')).toBeFocused()
  await expect(text(page, skill)).toBeVisible()
  await page.locator('[data-take-theirs]').click()
  await expect(place(page)).toBeFocused()
  await expect(page.locator('[data-their-text]')).toHaveText('    title: Their letter')
  await page.locator('[data-take-theirs]').click()
  await expect(page.locator('[data-to-decide]')).toHaveCount(0)
  await page.keyboard.press('Control+s')
  await saved(page, 3)
  const { files } = await filesOf(page, org, project)
  expect([files.get(RULE)?.includes('# mine'), files.has(skill), files.get(REFUND)!.includes('Their letter')]).toEqual([true, false, true])
})

test('the page says that somebody saved, and puts both together when the person asks, at 320 px', async ({ page, org, browser, consoleGuard }) => {
  consoleGuard.allow(CONFLICT)
  const project = await makeProject(page.request, org, 'Refunds', example('refund'))
  await page.setViewportSize({ width: 320, height: 700 })
  await page.goto(codePath(org, project, REFUND, 25))
  await retitle(page, 'Read the letter', 'عنوان 标题 🙂')
  // A second window of the same person, with the real page
  const context = await browser.newContext({ storageState: await page.context().storageState() })
  const other = await context.newPage()
  await other.goto(codePath(org, project, REFUND, 25))
  await cursorBehind(other, REFUND, 'title: Read the letter')
  await other.keyboard.type(' twice')
  await other.keyboard.press('Control+s')
  await saved(other, 2)
  await context.close()

  await page.keyboard.press('Control+s')
  await expect(page.locator('[data-to-decide]')).toHaveAttribute('data-to-decide', '1')
  await expectNoSidewaysScroll(page, 'two texts at 320 px')
  await expectNoSeriousViolations(page)
  await expect(page.locator('[data-choose-file] option:checked')).toContainText(en('studio.code.decide.mark'))
  // A third version while the person decides, in another file
  await colleagueSaves(page, org, project, 2, [{ path: 'models.yaml', content: `# third\n${example('refund').find(({ path }) => path === 'models.yaml')!.content}` }])
  // Written anew at the place, and kept
  await cursorBehind(page, REFUND, 'title: عنوان')
  await page.keyboard.type(' twice')
  await page.locator('[data-keep-mine]').click()
  await page.locator('[data-save-code]').click()
  await saved(page, 4)
  const { files } = await filesOf(page, org, project)
  expect(files.get(REFUND)).toBe(FLOW.replace('Read the letter', 'عنوان 标题 🙂 twice'))
  expect(files.get('models.yaml')).toMatch(/^# third\n/)
})
