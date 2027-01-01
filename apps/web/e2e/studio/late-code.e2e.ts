/**
 * The code of a window or of a part of a page comes when somebody opens it, and it can stay away: the network is gone for a moment, or a release took the
 * file away while the page stood open. Then only that part is missing, in its own place, what the person has written stays, and the part comes when
 * it is opened the next time.
 */
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { dialog, open } from './support/as-file.ts'
import { example, makeProject, projectPath } from './support/projects.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps } from './support/studio.ts'
import { approvers, cells, editor, ROWS, tablesPath } from './support/tables.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  await setGaps(page.request, org, 'flw', true)
})
test.afterEach(async ({ page, org }) => {
  await signInAs(page, org.owner.email, '/unsubscribe')
  await setGaps(page.request, org, 'flw', false)
  await leaveStudio(page, org)
})

const MISSING = en('crash.partNotLoadedTitle')
/** Takes the files of the page whose names match away, as a release does, until the function that it gives back is called. */
async function without(page: Page, files: RegExp): Promise<() => Promise<void>> {
  const gone = (url: URL) => files.test(url.pathname)
  await page.route(gone, (route) => route.fulfill({ status: 404, contentType: 'text/plain', body: 'Not found' }))
  return () => page.unroute(gone)
}

test('a window whose code does not come says so and closes, the page under it stays, and the next press opens it', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of 404/)
  const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
  await page.goto(projectPath(org, project))
  const back = await without(page, /SaveAsFileDialog/)
  await open(page, 'saveAsFile')
  const missing = page.getByRole('dialog', { name: MISSING })
  await expect(missing).toContainText(en('crash.partNotLoaded'))
  await expectNoSeriousViolations(page)
  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await expectNoSidewaysScroll(page, `a window that did not come, at ${width}`)
  }
  await page.setViewportSize({ width: 1280, height: 800 })
  await missing.getByRole('button', { name: en('common.close') }).click()
  await expect(missing).toHaveCount(0)
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Refund a customer')

  // still away: it is asked for again, and says the same
  await open(page, 'saveAsFile')
  await expect(missing).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(missing).toHaveCount(0)
  await back()
  await open(page, 'saveAsFile')
  await expect(dialog(page, 'studio-save-as-file')).toContainText(en('studio.asFile.save.about', { version: 1 }))
  await expect(missing).toHaveCount(0)
})

test('what somebody has written stays when a part beside it does not come, and the part comes by itself once the network is back', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of 404/)
  await page.goto(`/o/${org.slug}/studio`)
  await page.locator('[data-studio-new]').first().click()
  const made = dialog(page, 'studio-new-project')
  await made.locator('#studio-project-title').fill('Letters about a refund')
  const back = await without(page, /FileBeginning/)
  await made.locator('input[value="file"]').check()
  await expect(made.getByRole('alert')).toContainText(MISSING)
  await expect(made.locator('#studio-project-title')).toHaveValue('Letters about a refund')
  await back()
  await page.evaluate(() => { window.dispatchEvent(new Event('online')) })
  await expect(made.locator('input[type="file"]')).toBeAttached()
  await expect(made.getByText(MISSING)).toHaveCount(0)
  await expect(made.locator('#studio-project-title')).toHaveValue('Letters about a refund')
})

test('a table that cannot become a file says why, and the change in it stays', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of 404/)
  const project = await makeProject(page.request, org, 'Invoices', [approvers(ROWS)])
  await page.goto(tablesPath(org, project, { rule: 'who-approves' }))
  await page.locator('[data-table-row="middle"] [role="gridcell"]').nth(3).click()
  await page.keyboard.type('board')
  await page.keyboard.press('Enter')
  const written = await cells(page, 'middle')
  expect(written).toContain('board')
  const back = await without(page, /dmn/i)
  await page.locator('[data-table-tool="save-dmn"]').click()
  await expect(page.getByText(en('studio.tables.dmn.told.notSaved'))).toBeVisible()
  await expect(editor(page)).toHaveAttribute('data-table-editor', 'who-approves')
  expect(await cells(page, 'middle')).toEqual(written)
  await back()
  const [file] = await Promise.all([page.waitForEvent('download'), page.locator('[data-table-tool="save-dmn"]').click()])
  expect(file.suggestedFilename()).toBe('who-approves.dmn')
})
