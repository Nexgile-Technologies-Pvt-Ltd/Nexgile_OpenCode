/**
 * Studio approvers on the local stack (docs/cloud/organisations-and-roles.md): an owner makes a viewer one, who then finds the
 * release that waits, reads the changes and approves it, and does nothing else that a viewer does not do. The owner signs it, and
 * takes the right back.
 */
import type { APIRequestContext, Browser, Locator, Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, signedInRequestContext, test, type TestOrg } from '../support/fixtures.ts'
import { chooseForMember } from '../support/member-row.ts'
import { STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { example, makeProject } from './support/projects.ts'
import { addReport, approveMap, filesOf, numbered, releasesPath } from './support/releases.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, studioPaths } from './support/studio.ts'

const EDITOR = 'editor@acme.test', LEAD = 'viewer@acme.test'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  await signInAs(page, org.owner.email, studioPaths.home(org.slug), { fresh: true })
})
test.afterEach(async ({ page, org }) => leaveStudio(page, org))

const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })
const state = (page: Page): Locator => page.locator('article[data-release]')
const row = (page: Page, userId: string) => page.locator(`[data-settings-table="members"] tr[data-row-key="${userId}"]`)
const dialog = (page: Page) => page.getByRole('dialog')
async function as<T>(email: string, use: (request: APIRequestContext) => Promise<T>): Promise<T> {
  const { request } = await signedInRequestContext(email)
  try {
    return await use(request)
  } finally {
    await request.dispose()
  }
}
async function pageOf(browser: Browser, email: string, path: string, use: (page: Page) => Promise<void>): Promise<void> {
  const context = await browser.newContext()
  try {
    const theirs = await context.newPage()
    await signInAs(theirs, email, path, { fresh: true })
    await use(theirs)
  } finally {
    await context.close()
  }
}

/** A version of the editor that waits for its approval. */
async function release(page: Page, org: TestOrg) {
  const project = await as(EDITOR, request => makeProject(request, org, 'Refund a customer', numbered(example('refund'), '1.0.0')))
  // The final entries need two people: the approver is the second one
  await as(LEAD, lead => approveMap(org, project, [page.request, lead]))
  await addReport(page.request, org, project)
  const asked = await as(EDITOR, async (request) => {
    const { version } = await filesOf(request, org, project)
    return platformClient(request).call('studio.releases.ask', { params: { orgId: org.id, projectId: project.id }, body: { version, words: 'Refunds up to 5,000.' } })
  })
  return { project, id: asked.id }
}

test('a head of finance who is a viewer approves a release, and signs, edits and manages nothing', async ({ page, org, addMember, browser }) => {
  test.slow()
  const lead = await addMember(org, LEAD, 'viewer')
  await addMember(org, EDITOR, 'editor')

  // Only the owner may approve here: the start page of Studio leads to the members
  await page.goto(studioPaths.home(org.slug))
  await page.getByRole('link', { name: en('studio.home.approval.let') }).click()
  const theirs = row(page, lead)
  await expect(theirs).toBeVisible()
  // An owner approves by the role, so nothing is offered there
  await expect(row(page, org.owner.userId).locator('[data-member-rights], [data-member-has]')).toHaveCount(0)
  await expectNoSeriousViolations(page)
  await shot(page, 'members')
  await chooseForMember(theirs, 'rights', theirs.locator('[data-member-rights]'))
  await expect(dialog(page)).toContainText('Their role stays Viewer.')
  await dialog(page).getByRole('checkbox', { name: en('web.settings.members.rights.studio.title') }).check()
  await expectNoSeriousViolations(page)
  await shot(page, 'members-question')
  await dialog(page).getByRole('button', { name: en('common.save'), exact: true }).click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(theirs.locator('[data-member-has="studioApprover"]')).toContainText(en('web.settings.members.rights.studio.is'))
  await expect(page.getByText('The extra rights of Victor Viewer are saved.')).toBeVisible()
  await expect(theirs.locator('[data-member-role]')).toHaveAttribute('data-member-role', 'viewer')
  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await expectNoSidewaysScroll(page, `the members at ${width} px`)
    await expectNoSeriousViolations(page)
    await shot(page, `members-approver-${width}`)
  }
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto(studioPaths.home(org.slug))
  await expect(page.locator('[data-studio-rights]')).toBeVisible()
  await expect(page.locator('[data-studio-approval]')).toHaveCount(0)

  const { project, id } = await release(page, org)
  await pageOf(browser, LEAD, `/o/${org.slug}`, async (hers) => {
    // It waits on her Home, which leads to the release itself
    await hers.locator('[data-home-wait]').filter({ hasText: 'Refund a customer' }).locator('[data-home-act]').click()
    await expect(state(hers)).toHaveAttribute('data-state', 'asked')
    await expectNoSeriousViolations(hers)
    await shot(hers, 'approver-reads')
    await hers.locator('[data-release-words="review"]').fill('The limits are the ones of our policy.')
    await hers.locator('[data-approve]').click()
    await expect(state(hers)).toHaveAttribute('data-state', 'approved')
    // An Owner or Admin signs
    await expect(hers.locator('[data-sign-release]')).toHaveCount(0)
    await expect(hers.getByText(en('studio.releases.sign.notForRole'))).toBeVisible()
    await shot(hers, 'approver-approved')
    // Nothing else of a viewer changed: no new project, no page of an administrator
    await hers.goto(studioPaths.home(org.slug))
    await expect(hers.locator('[data-studio-right="studio.release.approve"]')).toHaveAttribute('data-has', 'true')
    await expect(hers.locator('[data-studio-right="studio.package.edit"]')).toHaveAttribute('data-has', 'false')
    await expect(hers.locator('[data-studio-new]')).toHaveCount(0)
    // The list of members names her to everybody, without the button for administrators
    await hers.goto(`/o/${org.slug}/settings/members`)
    await expect(row(hers, lead).locator('[data-member-has="studioApprover"]')).toBeVisible()
    await expect(hers.locator('[data-member-rights]')).toHaveCount(0)
  })

  await page.goto(releasesPath(org, project, { release: id }))
  await expect(page.locator('[data-release-step="reviewed"]')).toContainText('Victor Viewer')
  await expect(page.locator('[data-release-step="reviewed"]')).toContainText('The limits are the ones of our policy.')

  // Taken back: what she approved stays approved, and the next one is not hers
  await page.goto(`/o/${org.slug}/settings/members`)
  await chooseForMember(theirs, 'rights', theirs.locator('[data-member-rights]'))
  await dialog(page).getByRole('checkbox', { name: en('web.settings.members.rights.studio.title') }).uncheck()
  await expect(dialog(page)).toContainText(en('web.settings.members.rights.studio.ends'))
  await dialog(page).getByRole('button', { name: en('common.save'), exact: true }).click()
  await expect(theirs.locator('[data-member-has]')).toHaveCount(0)
  await pageOf(browser, LEAD, studioPaths.home(org.slug), async (hers) => {
    await expect(hers.locator('[data-studio-right="studio.release.approve"]')).toHaveAttribute('data-has', 'false')
  })
  await page.goto(releasesPath(org, project, { release: id }))
  await expect(state(page)).toHaveAttribute('data-state', 'approved')
})
