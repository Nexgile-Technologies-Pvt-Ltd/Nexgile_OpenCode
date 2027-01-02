/**
 * People and things whose names run from right to left (#2215): "<name>, 3 Jan 2027" stands on a page of Studio in this order, also when the name is in Arabic or Hebrew.
 * What Studio saves and what somebody copies is the name itself, without the signs that hold it in its place.
 */
import type { Page } from '@playwright/test'
import { answerInArabic, misplaced } from '@nexgile/ui/from-right-looks'
import { pasteElsewhere } from '../support/clipboard.ts'
import { expect, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { example, makeProject, projectPath } from './support/projects.ts'
import { publishedRelease } from './support/releases.ts'
import { leaveStudio, openStudio, othersAreDeleted } from './support/studio.ts'

const ARABIC = /[\u0590-\u08ff]/
const SIGNS = /[\u2068\u2069]/
/** Who is signed in, and what is turned on, stay as they are. */
const SELF = /\/api\/v1\/(?:me|flags|session)\b/

test.beforeEach(async ({ page, org, consoleGuard }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  othersAreDeleted(consoleGuard, org)
  await openStudio(page.request, org, { every: true })
})
test.afterEach(async ({ page, org }) => leaveStudio(page, org))

/** The page is there, has such names, and each line of it reads in the order in which it was written. */
async function inOrder(page: Page, path: string): Promise<void> {
  await page.goto(path)
  const main = page.locator('main').first()
  await expect(main, path).toContainText(ARABIC)
  await expect(page.locator('main [aria-busy="true"], main [class*="animate-pulse"], main [data-loading]'), path).toHaveCount(0)
  await expect.poll(() => misplaced(page), path).toEqual([])
}

test('the pages of a project, of its release and of the organisation with names in Arabic: every name and every number stands where the sentence has it', async ({ page, org, addMember }) => {
  test.slow()
  const { project, release } = await publishedRelease(page, org, addMember)
  await answerInArabic(page, { but: SELF })
  const studio = `/o/${org.slug}/studio`
  for (const path of ['', '/versions', '/releases', `/releases?release=${release.id}`, '/members', '/map', '/tests'].map((rest) => `${projectPath(org, project)}${rest}`)) await inOrder(page, path)
  for (const path of ['', '/agents', '/builders', '/access'].map((rest) => `${studio}${rest}`)) await inOrder(page, path)
})

test('what Studio saves and what somebody copies is the name alone', async ({ page, org }) => {
  const name = 'شركة النور'
  const project = await makeProject(page.request, org, name, example('refund'))
  await page.goto(projectPath(org, project))
  await page.getByRole('button', { name: en('studio.project.menu'), exact: true }).click()
  await page.getByRole('menuitem', { name: en('studio.project.copy.heading'), exact: true }).click()
  const dialog = page.getByRole('dialog', { name: en('studio.project.copy.heading') })
  const asked = page.waitForRequest((request) => request.method() === 'POST' && request.url().endsWith('/studio/projects'))
  await dialog.getByRole('button', { name: en('studio.projects.make') }).click()
  const body = (await asked).postData()!
  expect(body).toContain(name)
  expect(body).not.toMatch(SIGNS)
  await expect(page).not.toHaveURL(new RegExp(project.id))

  // the message of the version names the project, and the page of the versions says who made it
  const made = new URL(page.url()).pathname.split('/projects/')[1]!.split('/')[0]!
  const { versions } = await platformClient(page.request).call('studio.versions.list', { params: { orgId: org.id, projectId: made } })
  expect(versions[0]!.message).toBe(en('studio.project.copy.message').replace('{{version}}', '1').replace('{{name}}', name))

  await answerInArabic(page, { but: SELF })
  await inOrder(page, `${projectPath(org, { id: made })}/versions`)
  const line = page.locator('main').getByText(SIGNS).first()
  await line.selectText()
  await page.keyboard.press('ControlOrMeta+c')
  const text = await pasteElsewhere(page)
  expect(text).toMatch(ARABIC)
  expect(text).not.toMatch(SIGNS)
})
