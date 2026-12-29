/**
 * SPC-12's pull requests on the local stack (a fresh organisation per test, SPC-16's `specsTeam`, WEB-11's
 * `fakeGithub.installApp` with copies of the fixture repositories, and step 9's helpers `specsPrs`):
 *
 * - AC1, AC8: a pull request whose title names `PRS-1` links it and moves it from Ready to In review on its page;
 *   failing then passing checks show Failing then Passing, an approving review Approved; the history names
 *   `GitHub · <repo>#<n>`.
 * - AC5: after the editor unlinks it, an edit of the pull request's description (the key still in it, plus `PRS-2`)
 *   links `PRS-2` and never `PRS-1` again.
 * - AC3 (settings): with **Done when merged** switched off on the Pull requests tab, merging `PRS-2`'s pull request
 *   leaves it In review; the comment switch has its privacy note; Re-scan starts once and waits 10 minutes.
 * - AC18: a pull request titled `<script>alert(1)</script> PRS-3` shows as text (no dialog); a Commenter has no Pull
 *   requests tab and gets 403 on the settings and re-scan routes. The item page and the settings tab have no serious or
 *   critical axe issue.
 * - A merged pull request that GitHub's Revert button takes back: while that one is open the Done item says that its change may
 *   be taken back, its merge brings the item to In progress, and whoever made the item finds it in the inbox (at 320 px too).
 */
import type { Page } from '@playwright/test'
import type { PlatformClient, WorkItemDetail } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { itemHistory } from './support/item-screen.ts'
import { addProjectMember, clientOf, createProject, expect, openInbox, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const COMMENTER = 'member@acme.test'
/** The item page reads the item again every 10 s while a pull request is open (checks and reviews make no activity). */
const FOLLOW_MS = 30_000

const prRow = (page: Page, name: string) => page.locator(`[data-pr="${name}"]`)
const statusOf = (page: Page) => page.locator('[data-item-field="status"]')

async function itemOf(client: PlatformClient, team: SpecsTeam, key: string): Promise<WorkItemDetail> {
  return await client.call('specs.workItems.get', { params: { orgId: team.orgId, key }, query: {} })
}

function failOnDialog(page: Page): string[] {
  const dialogs: string[] = []
  page.on('dialog', (dialog) => {
    dialogs.push(dialog.message())
    void dialog.dismiss()
  })
  return dialogs
}

test('pull requests link, move and show their items; unlink sticks; settings and re-scan (SPC-12)', async ({ page, browser, specsTeam, fakeGithub, specsPrs }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: COMMENTER, orgRole: 'editor' }])
  const app = await fakeGithub.installApp(team.org, { repositories: ['specs-demo'] })
  const repo = app.repositories.find(r => r.fullName.endsWith('/specs-demo'))
  expect(repo, 'the installation has a copy of specs-demo').toBeDefined()
  const project = await createProject(team, { name: 'Pull requests', key: 'PRS' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await addProjectMember(team, project.id, COMMENTER, 'commenter')
  const owner = clientOf(team)
  await owner.call('specs.repositories.connect', { params: { orgId: team.orgId, projectId: project.id }, body: { gitRepositoryId: repo!.id } })
  // SAG-06 adds its drift check to every pull request that names a work item, so the checks read Pending until it
  // ends (about a minute on a stack without runner containers, where it cannot run). This test is about SPC-12's own
  // checks state, so the project has drift checks off
  await owner.call('specs.drift.updateSettings', { params: { orgId: team.orgId, projectId: project.id }, body: { checks: 'off' } })
  const keys: string[] = []
  for (const title of ['Lock the account after 5 failed sign-ins', 'Show the lockout message', 'Unlock by email']) {
    keys.push((await owner.call('specs.workItems.create', { params: { orgId: team.orgId, projectId: project.id }, body: { title, status: 'ready' } })).key)
  }
  expect(keys).toEqual(['PRS-1', 'PRS-2', 'PRS-3'])

  // AC1: the link and In review, on the editor's open page (the project's event stream)
  const editor = team.people[EDITOR]!.page
  const dialogs = failOnDialog(editor)
  await editor.goto(specsPaths.item(team.orgSlug, 'PRS', 'PRS-1'))
  await expect(statusOf(editor)).toHaveValue('ready')
  const first = await specsPrs.openPullRequest(repo!.fullName, { title: 'PRS-1 Lock the account after 5 failed sign-ins', head: 'prs-1-lockout' })
  const firstName = `${repo!.fullName}#${first}`
  await expect(prRow(editor, firstName)).toBeVisible({ timeout: FOLLOW_MS })
  await expect(statusOf(editor)).toHaveValue('in_review', { timeout: FOLLOW_MS })
  // The branch has a line of its own
  await expect(editor.locator('[data-pr-field="branch"]')).toHaveText('prs-1-lockout')
  await expect((await itemHistory(editor)).locator('[data-item-event="status"][data-item-event-source="github"]')).toContainText(firstName, { timeout: FOLLOW_MS })

  // AC8: checks and review
  await specsPrs.setChecks(repo!.fullName, first, 'failure')
  await expect(prRow(editor, firstName).locator('[data-pr-checks="failing"]')).toBeVisible({ timeout: FOLLOW_MS })
  await specsPrs.setChecks(repo!.fullName, first, 'success')
  await expect(prRow(editor, firstName).locator('[data-pr-checks="passing"]')).toBeVisible({ timeout: FOLLOW_MS })
  await specsPrs.reviewPullRequest(repo!.fullName, first, 'APPROVED')
  await expect(prRow(editor, firstName).locator('[data-pr-review="approved"]')).toBeVisible({ timeout: FOLLOW_MS })
  await expectNoSeriousViolations(editor)

  // AC5: unlinked by a person, never linked again by its mentions
  await prRow(editor, firstName).locator('[data-item-rest-off]').click()
  await expect(prRow(editor, firstName)).toHaveCount(0)
  await specsPrs.editPullRequest(repo!.fullName, first, { body: 'Fixes PRS-1, and PRS-2 too.' })
  await expect.poll(async () => (await itemOf(owner, team, 'PRS-2')).links.filter(l => l.kind === 'pull_request').length, { timeout: FOLLOW_MS }).toBe(1)
  expect((await itemOf(owner, team, 'PRS-1')).links.filter(l => l.kind === 'pull_request')).toEqual([])

  // AC3 (settings): Done when merged off leaves the item In review
  await page.goto(specsPaths.settings(team.orgSlug, 'PRS', 'pull-requests'))
  const doneOnMerge = page.locator('[data-pr-setting="doneOnMerge"]')
  await expect(doneOnMerge).toHaveAttribute('aria-checked', 'true')
  await expect(page.locator('[data-pr-privacy-note]')).toHaveText(en('specs.prs.settings.commentPrivacy'))
  await expect(page.locator(`[data-pr-repository="${repo!.fullName}"]`)).toBeVisible()
  await expectNoSeriousViolations(page)
  await doneOnMerge.click()
  await expect(doneOnMerge).toHaveAttribute('aria-checked', 'false')
  // The switch shows the change at once and saves it after (PullRequestSettings.tsx): wait for the save, before the merge
  await expect.poll(async () => (await owner.call('specs.projects.settings', { params: { orgId: team.orgId, projectId: project.id } })).prSync.doneOnMerge).toBe(false)
  await specsPrs.mergePullRequest(repo!.fullName, first)
  await expect.poll(async () => (await itemOf(owner, team, 'PRS-2')).links.find(l => l.kind === 'pull_request')?.ref, { timeout: FOLLOW_MS }).toMatchObject({ state: 'merged' })
  expect((await itemOf(owner, team, 'PRS-2')).status).toBe('in_review')

  // Re-scan: once, then it waits 10 minutes
  await page.locator(`[data-pr-repository="${repo!.fullName}"] [data-pr-rescan]`).click()
  await expect(page.locator('[data-pr-rescan-queued]')).toBeVisible()
  await expect(page.locator(`[data-pr-repository="${repo!.fullName}"] [data-pr-rescan]`)).toBeDisabled()
  const connection = (await owner.call('specs.repositories.list', { params: { orgId: team.orgId, projectId: project.id }, query: { limit: 100 } })).items[0]!
  await expect(owner.call('specs.repositories.rescan', { params: { orgId: team.orgId, projectId: project.id, repositoryId: connection.id } })).rejects.toMatchObject({ code: 'rescan_too_soon', status: 429 })

  // AC18: a <script> title is text; a Commenter cannot open or change the settings
  const third = await specsPrs.openPullRequest(repo!.fullName, { title: '<script>alert(1)</script> PRS-3', head: 'prs-3-unlock', draft: true })
  await editor.goto(specsPaths.item(team.orgSlug, 'PRS', 'PRS-3'))
  await expect(prRow(editor, `${repo!.fullName}#${third}`).locator('[data-pr-title]')).toHaveText('<script>alert(1)</script> PRS-3', { timeout: FOLLOW_MS })
  await expect(statusOf(editor)).toHaveValue('in_progress', { timeout: FOLLOW_MS })
  expect(dialogs).toEqual([])

  const commenter = team.people[COMMENTER]!.page
  await commenter.goto(specsPaths.settings(team.orgSlug, 'PRS', 'pull-requests'))
  await expect(commenter.locator('[data-pr-settings]')).toHaveCount(0)
  await expect(commenter.locator('[data-settings-tab="pull-requests"]')).toHaveCount(0)
  const asCommenter = clientOf(team, team.people[COMMENTER])
  await expect(asCommenter.call('specs.projects.updateSettings', { params: { orgId: team.orgId, projectId: project.id }, body: { prSync: { commentOnPr: true } } })).rejects.toMatchObject({ status: 403 })
  await expect(asCommenter.call('specs.repositories.rescan', { params: { orgId: team.orgId, projectId: project.id, repositoryId: connection.id } })).rejects.toMatchObject({ status: 403 })
})

test("a pull request that takes another one back ends Done, and says so on the item's page and in the inbox", async ({ browser, specsTeam, fakeGithub, specsPrs }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const app = await fakeGithub.installApp(team.org, { repositories: ['specs-demo'] })
  const repo = app.repositories.find(r => r.fullName.endsWith('/specs-demo'))!.fullName
  const project = await createProject(team, { name: 'Taken back', key: 'BCK' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  const owner = clientOf(team)
  const params = { orgId: team.orgId, projectId: project.id }
  await owner.call('specs.repositories.connect', { params, body: { gitRepositoryId: app.repositories.find(r => r.fullName === repo)!.id } })
  await owner.call('specs.drift.updateSettings', { params, body: { checks: 'off' } })
  const title = 'Lock the account after 5 failed sign-ins'
  const { key } = await clientOf(team, team.people[EDITOR]).call('specs.workItems.create', { params, body: { title, status: 'ready' } })

  const editor = team.people[EDITOR]!.page
  await editor.goto(specsPaths.item(team.orgSlug, 'BCK', key))
  const first = await specsPrs.openPullRequest(repo, { title: `${key} ${title}`, head: 'bck-1-lockout' })
  await expect(prRow(editor, `${repo}#${first}`)).toBeVisible({ timeout: FOLLOW_MS })
  await specsPrs.mergePullRequest(repo, first)
  await expect(statusOf(editor)).toHaveValue('done', { timeout: FOLLOW_MS })
  const note = editor.locator('[data-pr-done-open]')
  await expect(note).toHaveCount(0)

  // GitHub's Revert button: nothing moves while its pull request is open, and the page says what it would do
  const back = await fakeGithub.revertPullRequest(repo, first)
  const backRow = prRow(editor, `${repo}#${back}`)
  await expect(backRow).toHaveAttribute('data-pr-takes-back', 'true', { timeout: FOLLOW_MS })
  await expect(backRow).toContainText(en('specs.prs.takesBack'))
  await expect(prRow(editor, `${repo}#${first}`)).not.toHaveAttribute('data-pr-takes-back')
  await expect(note).toHaveText(en('specs.prs.doneMayBeTakenBack', { pr: `${repo}#${back}` }))
  await expect(statusOf(editor)).toHaveValue('done')
  await expectNoSeriousViolations(editor)

  await specsPrs.mergePullRequest(repo, back)
  await expect(statusOf(editor)).toHaveValue('in_progress', { timeout: FOLLOW_MS })
  await expect(note).toHaveCount(0)
  await expect((await itemHistory(editor)).locator('[data-item-event="status"][data-item-event-source="github"]').filter({ hasText: `${repo}#${back}` })).toHaveCount(1, { timeout: FOLLOW_MS })

  await openInbox(editor, team)
  const line = editor.locator('[data-inbox-item]').filter({ hasText: en('web.notifications.types.specs.work_item.taken_back.title') })
  await expect(line).toHaveCount(1)
  await expect(line).toContainText(`${key} · ${title}`)
  await expect(line).toContainText(en('web.notifications.inbox.itemTakenBack', { pullRequest: `${repo}#${back}` }))
  await editor.setViewportSize({ width: 320, height: 700 })
  expect(await line.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)
  await expectNoSeriousViolations(editor)
  await line.locator('[data-inbox-link]').click()
  await expect(editor).toHaveURL(new RegExp(`${specsPaths.item(team.orgSlug, 'BCK', key)}`))
})
