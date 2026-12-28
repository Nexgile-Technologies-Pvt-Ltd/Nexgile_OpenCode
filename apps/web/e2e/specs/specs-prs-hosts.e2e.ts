/**
 * SPC-12 on another host than GitHub, on the local stack with its fake GitLab (`bun run cloud:dev --gitlab=fake`): a project
 * whose only repository is on GitLab, in an organisation without the GitHub App. GitLab's webhook tells of what happens.
 *
 * - Settings, Git says that work items follow the merge requests: within an hour without the webhook, at once with it.
 * - A merge request whose title names `MRS-1` links it, with GitLab's way of writing its number, and moves it to In review
 *   on the open page; its pipeline and its approval show; a draft puts `MRS-2` in progress; the merge makes `MRS-1` Done.
 *   The history says that GitLab did it, and with which merge request.
 * - A merge request is linked by its address, and the comment on it lists the item.
 * - The Pull requests tab of the project's settings shows the repository with its Re-scan and says how often GitLab is asked.
 * - No page of it says "GitHub", except where an address on any host may be entered; 320 px and axe.
 *
 * The same journeys on Azure DevOps and both Bitbuckets, without a browser: `pr-sync-hosts.integration.ts` of platform-api.
 */
import { randomBytes } from 'node:crypto'
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { fakeGitlabAnswers, fakeGitlabRequest, NEEDS_FAKE_GITLAB, newGitlabSigningToken } from '../support/gitlab.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { itemBox, itemHistory } from './support/item-screen.ts'
import { clientOf, createProject, expect, openShown, specsPaths, test } from './support/specs-fixtures.ts'

const KEY = 'MRS'
/** The webhook's job, its 5-second window, the read, and the page that reads the item again every 10 s. */
const FOLLOW_MS = 45_000

const row = (page: Page, name: string) => page.locator(`[data-pr="${name}"]`)
const statusOf = (page: Page) => page.locator('[data-item-field="status"]')
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)

/** One command of the fake GitLab (`infra/dev/fake-gitlab/commands.ts`). */
async function order<T>(command: string, body: Record<string, unknown>): Promise<T> {
  const res = await fakeGitlabRequest('POST', `/_dev/${command}`, { body })
  expect(res.status, `the fake GitLab takes the command ${command}`).toBe(200)
  return res.body as T
}

interface Notes {
  body: string
}

test('merge requests on GitLab move their work items, with GitLab\'s names, its pipeline and its approvals', async ({ page, browser, specsTeam }) => {
  test.skip(!(await fakeGitlabAnswers()), NEEDS_FAKE_GITLAB)
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [])
  const client = clientOf(team)
  const run = randomBytes(4).toString('hex')
  const repository = `acme/platform/shop-${run}`
  const token = `glpat-${randomBytes(16).toString('hex')}`
  const { id: gitlabId } = await order<{ id: number }>('project', { project: repository })
  await order('token', { token, project: repository })
  for (const branch of ['lockout', 'message', 'by-hand']) await order('commit', { project: repository, branch, from: 'main', files: { [`src/${branch}.ts`]: 'export {}\n' } })

  const connected = await client.call('git.connections.create', { params: { orgId: team.orgId }, body: { provider: 'gitlab', baseUrl: stack.fakeGitlab, token, label: 'Our GitLab' } })
  const project = await createProject(team, { name: 'Merge requests', key: KEY, visibility: 'organisation' })
  const params = { orgId: team.orgId, projectId: project.id }
  await client.call('specs.repositories.connect', { params, body: { gitRepositoryId: connected.repositories[0]!.id } })
  // the drift check would add a status of its own to every merge request
  await client.call('specs.drift.updateSettings', { params, body: { checks: 'off' } })
  for (const title of ['Lock the account after 5 failed sign-ins', 'Show the lockout message', 'Unlock by email']) await client.call('specs.workItems.create', { params, body: { title, status: 'ready' } })
  await client.call('specs.projects.updateSettings', { params, body: { prSync: { commentOnPr: true } } })

  // Settings, Git: within an hour, and with the webhook at once
  const follow = page.locator('[data-connection-function="follow"]')
  await openShown(page, team, `/o/${team.orgSlug}/settings/git`, follow)
  await expect(follow).toHaveAttribute('data-state', 'later')
  await expect(follow).toContainText(en('web.settings.git.functions.worksHourly'))
  const signing = newGitlabSigningToken()
  const hook = await client.call('git.connections.webhook', { params: { orgId: team.orgId, installationId: connected.installation.id }, body: { signingToken: signing.text } })
  await order('webhook', { of: repository, url: hook.url, signingToken: signing.text })
  await openShown(page, team, `/o/${team.orgSlug}/settings/git`, follow)
  await expect(follow).toHaveAttribute('data-state', 'works')

  // opened with a key in its title: the open page shows it, In review
  await openShown(page, team, specsPaths.item(team.orgSlug, KEY, `${KEY}-1`), statusOf(page))
  await expect(statusOf(page)).toHaveValue('ready')
  await order('merge_request', { project: repository, source: 'lockout', title: `${KEY}-1 Lock the account after 5 failed sign-ins`, author: 'mia' })
  const first = `${repository}!1`
  await expect(row(page, first)).toBeVisible({ timeout: FOLLOW_MS })
  await expect(statusOf(page)).toHaveValue('in_review', { timeout: FOLLOW_MS })
  await expect(row(page, first).getByRole('link', { name: first })).toHaveAttribute('href', `${stack.fakeGitlab}/${repository}/-/merge_requests/1`)
  // on the new screens the branch is a line of its own below it
  await expect(page.locator('[data-pr-field="branch"]')).toHaveText('lockout')
  await expect((await itemHistory(page)).locator('[data-item-event="status"][data-item-event-source="gitlab"]')).toContainText(`GitLab · ${first}`, { timeout: FOLLOW_MS })

  // its pipeline, which GitLab's webhook tells nobody of, and its approval
  await order('pipeline', { project: repository, iid: 1, status: 'failed' })
  await order('merge_request', { project: repository, iid: 1, description: 'After five tries, for 15 minutes.' })
  await expect(row(page, first).locator('[data-pr-checks="failing"]')).toBeVisible({ timeout: FOLLOW_MS })
  await order('pipeline', { project: repository, iid: 1, status: 'success' })
  await order('approval', { project: repository, iid: 1, by: 'paul' })
  await order('merge_request', { project: repository, iid: 1, description: 'After five tries, for 20 minutes.' })
  await expect(row(page, first).locator('[data-pr-checks="passing"]')).toBeVisible({ timeout: FOLLOW_MS })
  await expect(row(page, first).locator('[data-pr-review="approved"]')).toBeVisible({ timeout: FOLLOW_MS })
  await expectNoSeriousViolations(page)
  await row(page, first).scrollIntoViewIfNeeded()
  await page.screenshot({ path: test.info().outputPath('merge-request.png') })
  await page.setViewportSize({ width: 320, height: 800 })
  expect(await sideways(page)).toBeLessThanOrEqual(0)
  await row(page, first).scrollIntoViewIfNeeded()
  await page.screenshot({ path: test.info().outputPath('merge-request-320.png') })
  await page.setViewportSize({ width: 1280, height: 800 })

  // merged: Done
  const merged = await fakeGitlabRequest('PUT', `/api/v4/projects/${gitlabId}/merge_requests/1/merge`, { token, body: {} })
  expect(merged.status).toBe(200)
  await expect(row(page, first)).toHaveAttribute('data-pr-state', 'merged', { timeout: FOLLOW_MS })
  await expect(statusOf(page)).toHaveValue('done', { timeout: FOLLOW_MS })

  // a draft: In progress
  await order('merge_request', { project: repository, source: 'message', title: `${KEY}-2 Show the lockout message`, draft: true })
  await openShown(page, team, specsPaths.item(team.orgSlug, KEY, `${KEY}-2`), statusOf(page))
  await expect(statusOf(page)).toHaveValue('in_progress', { timeout: FOLLOW_MS })
  await expect(row(page, `${repository}!2`)).toHaveAttribute('data-pr-state', 'draft')

  // linked by its address, and the comment there names the item
  await order('merge_request', { project: repository, source: 'by-hand', title: 'Unlock by email' })
  await openShown(page, team, specsPaths.item(team.orgSlug, KEY, `${KEY}-3`), statusOf(page))
  const address = await itemBox(page, 'pullRequest', '[data-item-pr-url]')
  await address.fill(`${stack.fakeGitlab}/${repository}/-/merge_requests/3/diffs`)
  await address.press('Enter')
  const third = row(page, `${repository}!3`)
  await expect(third).toContainText('Unlock by email', { timeout: FOLLOW_MS })
  await expect(third).toContainText(en('specs.prs.origin.manual'))
  await expect(statusOf(page)).toHaveValue('in_review', { timeout: FOLLOW_MS })
  await expect.poll(async () => ((await fakeGitlabRequest('GET', `/api/v4/projects/${gitlabId}/merge_requests/3/notes`, { token })).body as Notes[]).map(n => n.body).join('\n'), { timeout: FOLLOW_MS }).toMatch(new RegExp(`\\[${KEY}-3\\]\\(.*\\) Unlock by email`))

  // the project's settings
  const settings = page.locator('[data-pr-settings]')
  await openShown(page, team, specsPaths.settings(team.orgSlug, KEY, 'pull-requests'), settings)
  const there = settings.locator(`[data-pr-repository="${repository}"]`)
  await expect(there.locator('[data-pr-repository-no-comment]')).toHaveCount(0)
  await expect(settings.locator('[data-pr-asked]')).toHaveText(en('specs.prs.settings.asked'))
  await expect(settings).not.toContainText('GitHub')
  await there.locator('[data-pr-rescan]').click()
  await expect(there.locator('[data-pr-rescan-queued]')).toBeVisible()
  await expectNoSeriousViolations(page)
  await page.screenshot({ path: test.info().outputPath('pull-request-settings.png') })
  await page.setViewportSize({ width: 320, height: 800 })
  expect(await sideways(page)).toBeLessThanOrEqual(0)
})
