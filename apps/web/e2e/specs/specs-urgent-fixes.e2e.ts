/**
 * IMP-5, a fast path for an urgent fix, in the web app on the local stack (a fresh organisation per test, SPC-16's
 * `specsTeam`, and the fake GitHub).
 *
 * - An Editor records a fix from the Work items page in well under 30 seconds: a bug with the label, the spec owed by a
 *   working day, the pull request linked and followed until its merge. Without an AI connection the page says why there
 *   is no draft; the Editor writes the spec by hand, names a test case and marks it as done.
 * - A pull request with the project's label records itself on an open list, without a reload.
 * - The draft of the agent, as the page shows it (the API's answer with a report put in, checked by its schema: a real
 *   draft needs a runner and is tested in platform-api's `urgent-fixes.integration.ts`): an open suggestion keeps
 *   **Mark as done** shut and links to its feature.
 * - An Editor cannot move the date, an Admin can; a Viewer reads, exports the quarter and has no button; the settings
 *   (the label, the days, the limit that stops new ones); an urgent fix made of an existing work item; 320 px; axe.
 */
import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { UrgentFix } from '@nexgile/platform-client'
import { addWorkingDays } from '@nexgile/spec-model/urgent-fix'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { addProjectMember, clientOf, createProject, expect, HAS_NEW_SCREENS, openShown, specsPaths, test, userIdOf, type SpecsTeam } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const KEY = 'URG'
const FOLLOW_MS = 30_000

const fixesUrl = (team: SpecsTeam, rest = '') => `${specsPaths.project(team.orgSlug, KEY)}/urgent-fixes${rest}`
const openButton = (page: Page) => page.locator('[data-urgent-fix-open]')
/** What stands on the page of the work and of an item once it can record one: its button, or on the new screens the menu that has it. */
const opener = (page: Page) => (HAS_NEW_SCREENS ? page.locator('[data-page-bar-menu]') : openButton(page))
async function startRecording(page: Page): Promise<void> {
  if (HAS_NEW_SCREENS) await opener(page).click()
  await openButton(page).click()
}
const rows = (page: Page) => page.locator('[data-urgent-row]')
const thePage = (page: Page) => page.locator('[data-urgent-fix]')
const today = () => new Date().toISOString().slice(0, 10)

async function fits(page: Page): Promise<void> {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
}

test('IMP-5: recorded in seconds, merged, written by hand and done with a test case; by the label; the draft as it shows; axe', async ({ browser, specsTeam, fakeGithub, specsPrs }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const repo = (await fakeGithub.installApp(team.org, { repositories: ['specs-demo'] })).repositories[0]!
  const project = await createProject(team, { name: 'Shop', key: KEY })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  const owner = clientOf(team)
  const at = { orgId: team.orgId, projectId: project.id }
  await owner.call('specs.repositories.connect', { params: at, body: { gitRepositoryId: repo.id } })
  const testCase = await owner.call('specs.testCases.create', { params: at, body: { title: 'Pay 200 euros by card', steps: [{ action: 'Pay', expected: 'It goes through' }] } })
  const editor = team.people[EDITOR]!.page

  // from the first click to the recorded fix
  const number = await specsPrs.openPullRequest(repo.fullName, { title: 'Take cards over 100 euros', head: 'card-limit' })
  await openShown(editor, team, `${specsPaths.project(team.orgSlug, KEY)}/items`, opener(editor))
  const started = Date.now()
  await startRecording(editor)
  await expect(editor.locator('[data-urgent-text]')).toBeFocused()
  await editor.keyboard.type('Card payments over 100 euros failed')
  await editor.locator('[data-urgent-pr]').fill(`https://github.com/${repo.fullName}/pull/${number}`)
  await editor.keyboard.press('Enter')
  await expect(thePage(editor)).toBeVisible()
  const seconds = (Date.now() - started) / 1000
  console.log(`[imp-5] recorded ${seconds.toFixed(1)} s after the first click`)
  expect(seconds).toBeLessThan(30)

  const { settings } = await owner.call('specs.urgentFixes.list', { params: at, query: {} })
  const due = addWorkingDays(today(), settings.workingDays)
  await expect(editor.locator('[data-urgent-due]')).toHaveAttribute('data-urgent-due', due)
  const key = (await editor.locator('[data-urgent-item]').getAttribute('data-urgent-item'))!
  const bug = await owner.call('specs.workItems.get', { params: { orgId: team.orgId, key }, query: {} })
  expect({ type: bug.type, title: bug.title, priority: bug.priority, labels: bug.labels.map((l) => l.name), assigneeId: bug.assigneeId }).toEqual({ type: 'bug', title: 'Card payments over 100 euros failed', priority: 'urgent', labels: ['urgent'], assigneeId: userIdOf(team, EDITOR) })
  await expect(editor.locator('[data-urgent-pr-state="open"]')).toBeVisible({ timeout: FOLLOW_MS })
  await expect(editor.locator('[data-urgent-draft-part="not_merged"]')).toBeVisible()
  await expectNoSeriousViolations(editor)

  // merged: no AI connection here, so the page says so, and the spec is written by hand
  await specsPrs.mergePullRequest(repo.fullName, number)
  await expect(editor.locator('[data-urgent-pr-state="merged"]')).toBeVisible({ timeout: FOLLOW_MS })
  await expect(editor.locator('[data-urgent-draft-part="failed"]')).toBeVisible({ timeout: FOLLOW_MS })
  const done = editor.locator('[data-urgent-done]')
  await expect(done).toBeDisabled()
  await editor.locator('[data-urgent-test="case"]').check()
  await editor.locator('[data-urgent-case-search]').fill('200 euros')
  await editor.locator(`[data-urgent-case="${testCase.testCase.key}"]`).check()
  await expect(done).toBeDisabled()
  await editor.locator('[data-urgent-note]').fill('In the feature Checkout, by hand')
  await done.click()
  await expect(editor.locator('[data-urgent-closed="done"]')).toContainText(testCase.testCase.key)
  await expect(editor.locator('[data-urgent-said]')).toHaveText(en('specs.urgentFixes.said.done'))
  await expect(editor.locator('[data-urgent-finish]')).toHaveCount(0)

  // a pull request with the label records itself, on the open list
  await editor.locator('[data-urgent-back]').click()
  await expect(rows(editor)).toHaveCount(1)
  const labelled = await specsPrs.openPullRequest(repo.fullName, { title: 'Refunds <b>twice</b>', head: 'refunds', labels: ['urgent-fix'] })
  const row = rows(editor).filter({ hasText: `#${labelled}` })
  await expect(row).toContainText('Refunds <b>twice</b>', { timeout: FOLLOW_MS })
  await expect(editor.locator('[data-urgent-open]')).toHaveAttribute('data-urgent-open', '1')
  await expectNoSeriousViolations(editor)

  // the agent's draft with an open suggestion, as its page shows it
  await specsPrs.mergePullRequest(repo.fullName, labelled)
  let pending = 1
  await editor.route('**/api/v1/orgs/*/urgent-fixes/*', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    const response = await route.fetch()
    const fix = (await response.json()) as UrgentFix
    const feature = { documentId: crypto.randomUUID(), name: 'checkout', title: 'Checkout' }
    const answer = UrgentFix.parse({
      ...fix,
      draft: { state: 'ready', reason: null, at: new Date().toISOString(), pending, accepted: 1 - pending, rejected: 0 },
      report: {
        behaviour: ['A refund is made once.'],
        changes: [{ action: 'change', feature, section: 'requirements', ref: 'REQ-REF-001', before: 'The system shall refund within 14 days.', after: 'The system shall refund once, within 14 days.', why: 'The retry is gone from refund.ts.', suggested: true }],
        tests: ['src/refund.test.ts'],
      },
      allowed: ['edit', 'close'],
    })
    await route.fulfill({ response, json: answer })
  })
  await row.locator('[data-urgent-link]').click()
  await expect(editor.locator('[data-urgent-changes]')).toContainText('REQ-REF-001')
  await expect(editor.locator('[data-urgent-waits="suggestions"]')).toBeVisible()
  await expect(editor.locator('[data-urgent-feature="checkout"]')).toHaveAttribute('href', `${specsPaths.project(team.orgSlug, KEY)}/features/checkout`)
  await expect(done).toBeDisabled()
  await expectNoSeriousViolations(editor)
  await editor.setViewportSize({ width: 320, height: 720 })
  await fits(editor)
  pending = 0
  await editor.reload()
  await editor.locator('[data-urgent-test="file"]').check()
  await editor.locator('[data-urgent-test-path]').selectOption('src/refund.test.ts')
  await expect(done).toBeEnabled()
  await fits(editor)
})

test('IMP-5: a pull request that does not exist: the open page says so by itself, and its address can be corrected', async ({ browser, specsTeam, fakeGithub, specsPrs }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const repo = (await fakeGithub.installApp(team.org, { repositories: ['specs-demo'] })).repositories[0]!
  const project = await createProject(team, { name: 'Shop', key: KEY })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  const owner = clientOf(team)
  const at = { orgId: team.orgId, projectId: project.id }
  await owner.call('specs.repositories.connect', { params: at, body: { gitRepositoryId: repo.id } })
  const right = await specsPrs.openPullRequest(repo.fullName, { title: 'Take cards again', head: 'cards-again' })
  const fix = await owner.call('specs.urgentFixes.create', { params: at, body: { text: 'Cards failed', pullRequestUrl: `https://github.com/${repo.fullName}/pull/${right + 900}` } })

  const params = { orgId: team.orgId, fixId: fix.id }
  await owner.call('specs.urgentFixes.close', { params, body: { as: 'withdrawn', version: fix.version, note: 'Not now' } })

  // opened again, it is read again while the page is open
  const editor = team.people[EDITOR]!.page
  await editor.goto(`${specsPaths.project(team.orgSlug, KEY)}/urgent-fixes/${fix.id}`)
  await editor.locator('[data-urgent-reopen]').click()
  await expect(editor.locator('[data-urgent-said]')).toHaveText(en('specs.urgentFixes.said.reopened'))
  await expect(editor.locator('[data-urgent-draft-part="failed"]')).toContainText(en('specs.urgentFixes.reason.pullRequestGone'), { timeout: FOLLOW_MS })
  await editor.locator('[data-urgent-edit]').click()
  await editor.locator('[data-urgent-pr]').fill(`https://github.com/${repo.fullName}/pull/${right}`)
  await editor.locator('[data-urgent-save]').click()
  await expect(editor.locator('[data-urgent-pr-state="open"]')).toBeVisible({ timeout: FOLLOW_MS })
  await expect(editor.locator('[data-urgent-draft-part="not_merged"]')).toBeVisible()
})

test('IMP-5: who may do what, the date, the settings and their limit, a work item that is marked, the export; 320 px; axe', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const owner = team.owner.page
  const project = await createProject(team, { name: 'Shop', key: KEY })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  const client = clientOf(team)
  const at = { orgId: team.orgId, projectId: project.id }
  const editor = team.people[EDITOR]!.page
  const viewer = team.people[VIEWER]!.page

  // an existing work item is marked, not made a second time
  const item = await client.call('specs.workItems.create', { params: at, body: { title: 'The invoice shows no tax', type: 'bug' } })
  await openShown(editor, team, specsPaths.item(team.orgSlug, KEY, item.key), opener(editor))
  await startRecording(editor)
  await expect(editor.locator('[data-urgent-text]')).toHaveValue('The invoice shows no tax')
  await expectNoSeriousViolations(editor)
  await editor.locator('[data-urgent-record]').click()
  await expect(editor.locator(`[data-urgent-item="${item.key}"]`)).toBeVisible()
  expect((await client.call('specs.workItems.get', { params: { orgId: team.orgId, key: item.key }, query: {} })).labels.map((l) => l.name)).toEqual(['urgent'])
  const fixId = (await thePage(editor).getAttribute('data-urgent-fix'))!

  // the Editor changes the line, not the date
  await editor.locator('[data-urgent-edit]').click()
  await expect(editor.locator('[data-urgent-due-on]')).toBeDisabled()
  await editor.locator('[data-urgent-text]').fill('The invoice shows no tax for Austria')
  await editor.locator('[data-urgent-save]').click()
  await expect(editor.locator('h1')).toHaveText('The invoice shows no tax for Austria')

  // the Owner moves it, and the Editor's page follows
  const later = addWorkingDays(today(), 7)
  await openShown(owner, team, fixesUrl(team, `/${fixId}`), thePage(owner))
  await owner.locator('[data-urgent-edit]').click()
  await owner.locator('[data-urgent-due-on]').fill(later)
  await owner.locator('[data-urgent-save]').click()
  await expect(owner.locator(`[data-urgent-due="${later}"]`)).toBeVisible()
  await expect(editor.locator(`[data-urgent-due="${later}"]`)).toBeVisible({ timeout: FOLLOW_MS })

  // the settings: one open debt stops the next
  await openShown(owner, team, specsPaths.settings(team.orgSlug, KEY, 'urgent-fixes'), owner.locator('[data-urgent-settings="edit"]'))
  await owner.locator('[data-urgent-setting="label"]').fill('hotfix')
  await owner.locator('[data-urgent-setting="workingDays"]').fill('0')
  await expect(owner.locator('[data-urgent-settings-save]')).toBeDisabled()
  await owner.locator('[data-urgent-setting="workingDays"]').fill('5')
  await owner.locator('[data-urgent-setting="blocks"]').check()
  await owner.locator('[data-urgent-setting="blockAt"]').fill('1')
  await expectNoSeriousViolations(owner)
  await owner.locator('[data-urgent-settings-save]').click()
  await expect(owner.getByText(en('specs.urgentFixes.settings.saved'))).toBeVisible()
  expect((await client.call('specs.urgentFixes.list', { params: at, query: {} })).settings).toEqual({ label: 'hotfix', workingDays: 5, blockAt: 1 })
  await openShown(editor, team, fixesUrl(team), rows(editor).first())
  await expect(editor.locator('[data-urgent-blocked]').first()).toBeVisible()
  // the page of the urgent fixes has the button on both looks
  await openButton(editor).click()
  await editor.locator('[data-urgent-text]').fill('One more')
  await expect(editor.locator('[data-urgent-record]')).toBeDisabled()
  await editor.keyboard.press('Escape')

  // a Viewer reads everything and changes nothing
  await openShown(viewer, team, fixesUrl(team, '?show=open'), rows(viewer).first())
  await expect(openButton(viewer)).toHaveCount(0)
  await expect(viewer.locator('[data-urgent-filter]')).toHaveValue('open')
  await viewer.locator('[data-urgent-filter]').selectOption('done')
  await expect(viewer.locator('[data-urgent-empty="done"]')).toBeVisible()
  await expect(viewer).toHaveURL(/\?show=done$/)
  const [file] = await Promise.all([viewer.waitForEvent('download'), viewer.locator('[data-urgent-export-run]').click()])
  expect(file.suggestedFilename()).toMatch(/^URG-urgent-fixes-20\d\d-Q[1-4]\.csv$/)
  const csv = readFileSync(await file.path(), 'utf8')
  expect(csv.trim().split('\r\n')).toHaveLength(2)
  expect(csv).toContain('The invoice shows no tax for Austria')
  await viewer.locator('[data-urgent-filter]').selectOption('')
  await rows(viewer).first().locator('[data-urgent-link]').click()
  await expect(thePage(viewer)).toBeVisible()
  await expect(viewer.locator('[data-urgent-edit], [data-urgent-finish], [data-urgent-draft]')).toHaveCount(0)
  await openShown(viewer, team, specsPaths.settings(team.orgSlug, KEY, 'urgent-fixes'), viewer.locator('[data-urgent-settings="read"]'))
  await expect(viewer.locator('[data-urgent-settings-save]')).toHaveCount(0)

  // withdrawn with a reason, then opened again; the narrowest screen
  await editor.setViewportSize({ width: 320, height: 720 })
  await fits(editor)
  await rows(editor).first().locator('[data-urgent-link]').click()
  await editor.locator('[data-urgent-withdraw-open]').click()
  await expect(editor.locator('[data-urgent-withdraw]')).toBeDisabled()
  await editor.locator('[data-urgent-withdraw-note]').fill('It was planned')
  await editor.locator('[data-urgent-withdraw]').click()
  await expect(editor.locator('[data-urgent-closed="withdrawn"]')).toContainText('It was planned')
  await fits(editor)
  await editor.locator('[data-urgent-reopen]').click()
  await expect(editor.locator('[data-urgent-finish]')).toBeVisible()
  await expectNoSeriousViolations(editor)
})
