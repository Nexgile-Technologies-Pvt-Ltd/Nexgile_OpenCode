/**
 * The same files signed once more (CNX-2, docs/agents/studio-releases.md#sign-the-same-files-again) on the local stack, with the switch `studio.gaps.cnx`:
 *
 * - The tests of a release run again with another model. Its page says so, an editor asks with the keyboard, a second person approves, an Owner signs, and
 *   the file has the same number, the same files and the new report. The earlier signature leads to it.
 * - The project went on, and the number of its next release stays. The release is taken back while somebody asks. A connection that is lost.
 * - Tests that did not pass, a viewer, and the switch off.
 * - axe in both themes, 320 px.
 */
import { buffer } from 'node:stream/consumers'
import type { Browser, Page } from '@playwright/test'
import { verifyRelease } from '@nexgile/agent-spec/release'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { loseAnswers } from './support/lost-answers.ts'
import { addReport, ADMIN, as, EDITOR, numbered, publishedRelease, releasesPath, save } from './support/releases.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps, studioPaths } from './support/studio.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  await setGaps(page.request, org, 'cnx', true)
  await signInAs(page, org.owner.email, studioPaths.home(org.slug), { fresh: true })
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await setGaps(page.request, org, 'cnx', false)
  await leaveStudio(page, org)
})

const VIEWER = 'viewer@acme.test'
const card = (page: Page) => page.locator('[data-release-part="again"]')
const state = (page: Page) => page.locator('article[data-release]')
const done = (page: Page) => page.locator('[data-release-done]')
const dialog = (page: Page) => page.locator('[data-settings-dialog="sign-again"]')
const press = (page: Page) => page.locator('[data-sign-again]')
const comeBack = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event('focus')))
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })
async function expectAccessible(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}
async function pageOf(browser: Browser, email: string, path: string, use: (page: Page) => Promise<void>, viewport?: { width: number; height: number }): Promise<void> {
  const context = await browser.newContext(viewport ? { viewport } : {})
  try {
    const theirs = await context.newPage()
    await signInAs(theirs, email, path, { fresh: true })
    await use(theirs)
  } finally {
    await context.close()
  }
}

test('another model plays a role: the tests ran again, and the same files get a new signature with the new report', async ({ page, org, addMember, browser, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/net::ERR_FAILED/)
  const { project, release } = await publishedRelease(page, org, addMember)
  const path = releasesPath(org, project, { release: release.id })
  await pageOf(browser, EDITOR, path, async (theirs) => {
    await expect(state(theirs)).toHaveAttribute('data-state', 'published')
    await expect(card(theirs)).toHaveCount(0)
    await as(EDITOR, (request) => addReport(request, org, project, { at: new Date(), model: 'made-up-2' }))
    await comeBack(theirs)
    await theirs.reload()
    await expect(card(theirs)).toContainText('with made-up-2, and they passed.')
    await expectAccessible(theirs)
    await shot(theirs, 'its-tests-ran-again')

    // The page of the next release leads here too: the number is taken by these files
    await theirs.locator('[data-releases-back]').click()
    const number = theirs.locator('[data-release-part="next"] [data-need="number"]')
    await expect(number).toContainText('Release 1.0.0 has these files already, and its tests ran again since then.')
    await number.getByRole('link', { name: 'Open the release and sign it again' }).click()
    await expect(state(theirs)).toHaveAttribute('data-release', release.id)

    // With the keyboard alone: nothing written, then a sentence. The answer gets lost, also the two times the page tries by itself. One more press, and it is asked once
    await press(theirs).focus()
    await theirs.keyboard.press('Enter')
    await expect(dialog(theirs)).toContainText('Sign refund 1.0.0 again?')
    await expect(dialog(theirs)).toContainText('Somebody who didn’t change this version approves it')
    await dialog(theirs).getByRole('button', { name: 'Ask for the signature' }).click()
    await expect(dialog(theirs).locator('[data-words-missing]')).toBeVisible()
    await expect(dialog(theirs).locator('textarea')).toBeFocused()
    await theirs.keyboard.type('Another model plays "main" now. 🧾')
    await expectAccessible(theirs)
    const answers = await loseAnswers(theirs, /\/again$/, 3)
    await theirs.keyboard.press('Tab')
    await theirs.keyboard.press('Tab')
    await theirs.keyboard.press('Enter')
    await expect.poll(answers.lost).toBe(3)
    await expect(dialog(theirs).locator('textarea')).toHaveValue('Another model plays "main" now. 🧾')
    await dialog(theirs).getByRole('button', { name: 'Ask for the signature' }).click()
    await expect(state(theirs)).toHaveAttribute('data-state', 'asked')
    await expect(state(theirs)).not.toHaveAttribute('data-release', release.id)
    await expect(theirs.getByRole('heading', { name: 'refund 1.0.0' })).toBeFocused()
    await expect(done(theirs)).toContainText('waiting for a second person')
    await expect(state(theirs)).toContainText('The number and the files are the same, and the test report is new.')
    await expect(theirs.locator('[data-same-files]')).toBeVisible()
    await expect(theirs.locator('[data-may-not-review="role"]')).toBeVisible()
    await expect(theirs.locator('[data-release-part="report"]')).toContainText('made-up-2')
    await expectAccessible(theirs)

    // The release itself says that somebody asked, and nobody can ask twice
    await theirs.locator('[data-other-signature="earlier"]').click()
    await expect(state(theirs)).toHaveAttribute('data-state', 'published')
    await expect(theirs.locator('[data-open-again]')).toBeVisible()
    await expect(press(theirs)).toHaveCount(0)
  })
  const { releases } = await platformClient(page.request).call('studio.releases.list', { params: { orgId: org.id, projectId: project.id }, query: {} })
  expect(releases.map(({ state: of, version, againOf }) => [of, version, againOf ?? null])).toEqual([['asked', '1.0.0', release.id], ['published', '1.0.0', null]])

  // The second person on a phone
  await pageOf(browser, ADMIN, releasesPath(org, project), async (theirs) => {
    await expect(theirs.locator('[data-open-request]')).toContainText('Same files, newer tests')
    await expectNoSidewaysScroll(theirs, 'the page of the releases')
    await theirs.locator('[data-open-request] [data-open-release]').click()
    await theirs.locator('[data-release-words="review"]').fill('The report is right.')
    await expectNoSidewaysScroll(theirs, 'the request')
    await shot(theirs, 'the-request-on-a-phone')
    await theirs.locator('[data-approve]').click()
    await expect(state(theirs)).toHaveAttribute('data-state', 'approved')
  }, { width: 320, height: 720 })

  // The release goes on until the signature is there
  await page.goto(path)
  await expect(state(page)).toHaveAttribute('data-state', 'published')
  await page.locator('[data-open-again]').click()
  await page.locator('[data-sign-release]').click()
  await expect(state(page)).toHaveAttribute('data-state', 'published')
  await expect(state(page)).toContainText('Where the release is installed, install it once more: nothing else changes there.')
  await expect(card(page)).toHaveCount(0)
  await expectAccessible(page)
  await shot(page, 'signed-again')
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('[data-release-file]').click()])
  const { key } = await platformClient(page.request).call('studio.signing.get', { params: { orgId: org.id } })
  const verified = await verifyRelease(new Uint8Array(await buffer(await download.createReadStream())), { keys: [{ name: 'Acme', public_key: key!.publicKey, state: 'active' }], test_report: 'required' })
  if (!verified.ok) throw new Error(verified.message)
  expect(verified.statement).toMatchObject({ version: '1.0.0', digest: release.digest, released_by: `person:${ADMIN}` })
  expect(new TextDecoder().decode(verified.report)).toContain('made-up-2')

  // The one before says that it was replaced, and leads to the one that counts
  await page.goto(path)
  await expect(state(page)).toHaveAttribute('data-state', 'replaced')
  await expect(state(page)).toContainText('That signature counts now.')
  await expect(page.locator('[data-take-back]')).toHaveCount(0)
  await expectAccessible(page)
  await shot(page, 'replaced')
  await page.locator('[data-other-signature="later"]').click()
  await expect(state(page)).toHaveAttribute('data-state', 'published')
  await page.locator('[data-releases-back]').click()
  await expect(page.locator('[data-release-row] [data-release-state]')).toHaveText(['Published', 'Replaced by a newer signature'])
})

test('the project went on, and the release is taken back while somebody asks', async ({ page, org, addMember }) => {
  test.slow()
  const { project, release } = await publishedRelease(page, org, addMember)
  await as(EDITOR, async (request) => {
    await addReport(request, org, project, { at: new Date(), model: 'made-up-2' })
    await save(request, org, project, (now) => numbered(now, '1.1.0'))
    await addReport(request, org, project)
  })
  await page.goto(releasesPath(org, project, { release: release.id }))
  await press(page).click()
  await dialog(page).locator('textarea').fill('Another model.')
  await dialog(page).getByRole('button', { name: 'Ask for the signature' }).click()
  await expect(state(page)).toHaveAttribute('data-state', 'asked')
  await expect(state(page)).not.toHaveAttribute('data-outdated')
  const again = await state(page).getAttribute('data-release')

  // The next release keeps its form, and its request stands beside this one
  await page.locator('[data-releases-back]').click()
  await expect(page.locator('[data-ask-form="real"]')).toBeVisible()
  await page.locator('[data-ask-form="real"] textarea').fill('The next one.')
  await page.locator('[data-ask-form="real"] button[type="submit"]').click()
  await expect(state(page)).toContainText('refund 1.1.0')
  await page.locator('[data-releases-back]').click()
  await expect(page.locator('[data-open-request]')).toHaveCount(2)

  await page.goto(releasesPath(org, project, { release: release.id }))
  await page.locator('[data-take-back]').click()
  await page.locator('[data-settings-dialog="take-back-release"] textarea').fill('It pays twice.')
  await page.locator('[data-settings-dialog="take-back-release"]').getByRole('button', { name: 'Take back' }).click()
  await expect(state(page)).toHaveAttribute('data-state', 'taken_back')
  await expect(card(page)).toHaveCount(0)
  await page.goto(releasesPath(org, project, { release: again! }))
  await expect(state(page)).toHaveAttribute('data-state', 'withdrawn')
  await page.locator('[data-releases-back]').click()
  await expect(page.locator('[data-open-request]')).toHaveCount(1)
})

test('tests that did not pass, a viewer, somebody who was faster, and the switch off', async ({ page, org, addMember, browser, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/status of 409/)
  const { project, release } = await publishedRelease(page, org, addMember)
  await addMember(org, VIEWER, 'viewer')
  const path = releasesPath(org, project, { release: release.id })
  await as(EDITOR, (request) => addReport(request, org, project, { at: new Date(), model: 'made-up-2', failed: ['small-refund'] }))
  await page.goto(path)
  await expect(card(page).locator('[data-again="failed"]')).toContainText('and they didn’t pass.')
  await expect(press(page)).toHaveCount(0)

  await as(EDITOR, (request) => addReport(request, org, project, { at: new Date(), model: 'made-up-2' }))
  await pageOf(browser, VIEWER, path, async (theirs) => {
    await expect(theirs.locator('[data-may-not-sign-again]')).toContainText('You can read everything here.')
    await expect(press(theirs)).toHaveCount(0)
  })

  // Somebody asks while the dialog is open here
  await page.reload()
  await press(page).click()
  await dialog(page).locator('textarea').fill('Another model.')
  await as(EDITOR, async (request) => {
    const client = platformClient(request)
    const at = { params: { orgId: org.id, projectId: project.id, releaseId: release.id } }
    const { again } = await client.call('studio.releases.get', at)
    await client.call('studio.releases.signAgain', { ...at, body: { words: 'Faster.', report: again!.report.id } })
  })
  await dialog(page).getByRole('button', { name: 'Ask for the signature' }).click()
  await expect(dialog(page)).toContainText('A release of these files is already waiting.')
  await dialog(page).getByRole('button', { name: 'Cancel' }).click()
  await expect(page.locator('[data-open-again]')).toBeVisible()

  await setGaps(page.request, org, 'cnx', false)
  await page.goto(path)
  await expect(state(page)).toHaveAttribute('data-state', 'published')
  await expect(card(page)).toHaveCount(0)
  await page.locator('[data-releases-back]').click()
  await expect(page.locator('[data-release-part="next"] [data-need="number"]')).toContainText('Release 1.0.0 has exactly these files already.')
  await expect(page.locator('[data-need-link="again"]')).toHaveCount(0)
})
