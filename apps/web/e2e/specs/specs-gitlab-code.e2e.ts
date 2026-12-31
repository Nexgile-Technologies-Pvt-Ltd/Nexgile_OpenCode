/**
 * RPO-2.1 on the local stack with its fake GitLab (`bun run cloud:dev --gitlab=fake`): a project whose own repository is
 * on GitLab (`acme/platform/api`, a name of three parts) and a second one on GitHub (a copy of `billing-demo`).
 *
 * - Settings, Git lists what works with the connection's token, in words, at 320 px too; axe finds nothing serious.
 * - The path search finds a file of the GitLab repository; the picked link is found on its branch and one to a file that is
 *   not there is not; the Links tab names the commit and never says GitHub.
 * - The code coverage counts both repositories, the project's settings list the GitLab one's folders with their reasons, and
 *   a choice holds.
 * - A commit that moves the file: Check again finds it gone and the spec agent suggests the new path.
 * - The switch `specs.gitlab_code` off: the coverage of the GitLab repository is paused and its path search says so, the
 *   GitHub one goes on; on again, all is as before. A Viewer reads the same.
 *
 * The fake keeps its repository between starts, so every run works in a folder of its own.
 */
import { randomBytes } from 'node:crypto'
import type { Page } from '@playwright/test'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { FAKE_GITLAB_PROJECT, fakeGitlabAnswers, fakeGitlabRequest, fakeGitlabToken, NEEDS_FAKE_GITLAB } from '../support/gitlab.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { caretAtEndOf, editorContent, seedDocument, untilStored } from './support/spec-editor.ts'
import { clientOf, createProject, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { openPanel } from './support/side-panel.ts'

const VIEWER = 'viewer@gitlab-code.test'

const ready = (page: Page) => page.locator('[data-editor-ready="true"]')
const picker = (page: Page) => page.locator('[data-link-picker]')
const query = (page: Page) => page.locator('[data-link-picker-query]')
const linksPanel = (page: Page) => page.locator('[data-links-panel]')
const card = (page: Page, repo: string) => page.locator(`[data-coverage-repo="${repo}"]`)
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
const designPage = (team: SpecsTeam) => `${specsPaths.project(team.orgSlug, 'GLC')}/design`

/** A commit on the fake's `main`, as a person makes one in GitLab. */
async function commit(token: string, message: string, actions: Array<{ action: 'create' | 'update' | 'delete'; file_path: string; content?: string }>): Promise<string> {
  const res = await fakeGitlabRequest('POST', `/api/v4/projects/${encodeURIComponent(FAKE_GITLAB_PROJECT)}/repository/commits`, { token, body: { branch: 'main', commit_message: message, actions } })
  expect(res.status, 'the fake GitLab takes the commit').toBe(201)
  return (res.body as { id: string }).id
}

test('a GitLab repository in Specs: what its token can do, the path search, link checks, coverage beside GitHub, code folders, a moved file, the switch; 320 px, axe', async ({ page, browser, specsTeam, fakeGithub, consoleGuard }) => {
  test.skip(!(await fakeGitlabAnswers()), NEEDS_FAKE_GITLAB)
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
  const client = clientOf(team)
  const token = fakeGitlabToken()
  const run = `run-${randomBytes(4).toString('hex')}`
  await commit(token, 'The orders', [
    { action: 'create', file_path: `${run}/src/orders-${run}.ts`, content: 'export const orders = 1\n'.repeat(30) },
    { action: 'create', file_path: `${run}/src/pay.ts`, content: 'export const pay = 1\n' },
    { action: 'create', file_path: `${run}/vendor/package.json`, content: '{"name":"copied"}\n' },
    { action: 'create', file_path: `${run}/vendor/modules.txt`, content: '# github.com/copied/lib v1.0.0\n' },
    { action: 'create', file_path: `${run}/vendor/lib/a.go`, content: 'package lib\n' },
  ])
  const connected = await client.call('git.connections.create', { params: { orgId: team.orgId }, body: { provider: 'gitlab', baseUrl: stack.fakeGitlab, token, label: 'Fake GitLab' } })
  const api = connected.repositories.find((r) => r.fullName === FAKE_GITLAB_PROJECT)!
  const installed = await fakeGithub.installApp(team.org, { repositories: ['billing-demo'] })
  const billing = installed.repositories.find((r) => r.fullName.endsWith('/billing-demo'))!
  const project = await createProject(team, { name: 'GitLab code', key: 'GLC', visibility: 'organisation' })
  const params = { orgId: team.orgId, projectId: project.id }
  await client.call('specs.repositories.connect', { params, body: { gitRepositoryId: api.id } })
  await client.call('specs.repositories.connect', { params, body: { gitRepositoryId: billing.id } })

  // what works with the token
  const functions = page.locator('[data-connection-functions]')
  await openShown(page, team, `/o/${team.orgSlug}/settings/git`, functions)
  await expect(functions.getByRole('heading', { name: en('web.settings.git.functions.title') })).toBeVisible()
  const names = await functions.locator('[data-connection-function]').evaluateAll((all) => all.map((one) => one.getAttribute('data-connection-function')))
  // the automatic review has a line of its own where it is switched on (PRQ-3)
  expect(names.filter((name) => name !== 'functionMergeRequests')).toEqual(['clone', 'push', 'code', 'pushes', 'follow', 'checks', 'export', 'drift'])
  for (const id of ['clone', 'push', 'code', 'export']) await expect(functions.locator(`[data-connection-function="${id}"]`)).toHaveAttribute('data-state', 'works')
  await expect(functions.locator('[data-connection-function="follow"]')).toContainText(en('web.settings.git.functions.worksHourly'))
  await expect(functions.locator('[data-connection-function="drift"]')).toContainText(en('web.settings.git.functions.needsWebhook'))
  await expectNoSeriousViolations(page)
  await functions.scrollIntoViewIfNeeded()
  await page.screenshot({ path: test.info().outputPath('gitlab-functions.png') })
  await page.setViewportSize({ width: 320, height: 800 })
  expect(await sideways(page)).toBeLessThanOrEqual(0)
  await functions.scrollIntoViewIfNeeded()
  await page.screenshot({ path: test.info().outputPath('gitlab-functions-320.png') })
  await page.setViewportSize({ width: 1280, height: 800 })

  // the path search, by keyboard, and a link to a file that is not there
  const doc = await client.call('specs.projectDocs.create', { params, body: { kind: 'system_design', name: 'orders', title: 'Orders', scope: 'service' } })
  await seedDocument(team, doc.id, `# Orders\n\n## Code\n\nThe orders:\n\nThe payments are in #[[file:${run}/src/pay.ts]], refunds in #[[file:${run}/src/refunds.ts]].\n`)
  await openShown(page, team, `${designPage(team)}/orders`, ready(page))
  await caretAtEndOf(page, 'The orders:')
  await page.keyboard.type(' ')
  await page.keyboard.press('Control+Alt+k')
  await query(page).fill(`orders-${run}`)
  const found = page.locator('[data-link-picker-choice]').first()
  await expect(found).toHaveAttribute('data-link-picker-choice', `${run}/src/orders-${run}.ts`)
  await query(page).press('Enter')
  await expect(picker(page)).toHaveCount(0)
  await untilStored(team, doc.id, (md) => md.includes(`(../../${run}/src/orders-${run}.ts)`), 'the relative link into the GitLab repository')
  await openPanel(page, 'design-docs.links')
  const links = linksPanel(page)
  await expect(links.locator('[data-link-row="ok"]')).toHaveCount(2, { timeout: 120_000 })
  await expect(links.locator('[data-link-row="missing"]')).toHaveCount(1)
  await expect(links.locator('[data-link-check="checked"]')).toBeVisible()
  await expect(links).not.toContainText('GitHub')
  await expect(editorContent(page).locator('[data-link-badge="ok"]')).toHaveCount(2)
  await expectNoSeriousViolations(page)
  await page.screenshot({ path: test.info().outputPath('gitlab-links.png') })

  // coverage counts both; the Viewer reads the same
  const own = card(page, FAKE_GITLAB_PROJECT)
  await openShown(page, team, `${designPage(team)}?view=text`, own.locator('[data-coverage-summary]'))
  await expect(own.locator('[data-coverage-summary]')).toHaveAttribute('data-coverage-summary', /^2\/\d+\/1$/)
  await expect(card(page, billing.fullName).locator('[data-coverage-summary]')).toHaveAttribute('data-coverage-summary', /^0\/\d+\/0$/)
  await expect(own).not.toContainText('GitHub')
  await expectNoSeriousViolations(page)
  await page.locator('[data-code-coverage]').screenshot({ path: test.info().outputPath('gitlab-coverage.png') })
  const viewer = team.people[VIEWER]!.page
  await openShown(viewer, team, `${designPage(team)}?view=text`, card(viewer, FAKE_GITLAB_PROJECT).locator('[data-coverage-summary]'))
  await expect(card(viewer, FAKE_GITLAB_PROJECT).locator('[data-coverage-summary]')).toHaveAttribute('data-coverage-summary', /^2\/\d+\/1$/)

  // the project's settings: the folders of the GitLab repository with their reasons, and a choice
  const folders = page.locator(`[data-code-folders-of="${FAKE_GITLAB_PROJECT}"]`)
  const folder = folders.locator(`[data-code-folder="${run}/vendor"]`)
  await openShown(page, team, `${specsPaths.project(team.orgSlug, 'GLC')}/settings/repositories#code-folders`, folders)
  await folders.locator('[data-code-folders-toggle]').click()
  await expect(folder).toContainText('Copied libraries')
  await page.getByRole('button', { name: `Count this folder: ${run}/vendor` }).click()
  await expect(folder).toContainText('Counted: this project chose so.')
  await page.setViewportSize({ width: 320, height: 800 })
  await reloadShown(page, team, folders)
  await folders.locator('[data-code-folders-toggle]').click()
  await expect(folder).toContainText('Counted: this project chose so.')
  expect(await sideways(page)).toBeLessThanOrEqual(0)
  await page.setViewportSize({ width: 1280, height: 800 })

  // a commit moves the file: found again by GitLab's comparison, and the new path is suggested
  await commit(token, 'Move the orders', [
    { action: 'delete', file_path: `${run}/src/orders-${run}.ts` },
    { action: 'create', file_path: `${run}/shop/orders-${run}.ts`, content: 'export const orders = 1\n'.repeat(30) },
  ])
  await openShown(page, team, `${designPage(team)}/orders`, ready(page))
  await openPanel(page, 'design-docs.links')
  await links.locator('[data-link-check-again]').click()
  await expect(links.locator('[data-link-row="missing"]')).toHaveCount(2, { timeout: 120_000 })
  await openPanel(page, 'suggestions')
  const pending = page.locator('[data-suggestions-pending] > li')
  await expect(pending).toHaveCount(1, { timeout: 60_000 })
  await expect(pending.first()).toContainText(`${run}/shop/orders-${run}.ts`)
  await pending.first().locator('[data-suggestion-accept]').click()
  await untilStored(team, doc.id, (md) => md.includes(`(../../${run}/shop/orders-${run}.ts)`), 'the moved file')

  // the switch for GitLab repositories
  await setFlag('specs.gitlab_code', '--deny-org', team.orgSlug)
  try {
    const state = own.locator('[data-coverage-error]')
    await expect
      .poll(async () => {
        await openShown(page, team, `${designPage(team)}?view=text`, card(page, billing.fullName).locator('[data-coverage-summary]'))
        return await state.count()
      }, { timeout: 60_000, intervals: [2_000] })
      .toBe(1)
    await expect(state).toHaveText(en('specs.designDocs.coverage.error.paused'))
    await openShown(page, team, `${designPage(team)}/orders`, ready(page))
    await caretAtEndOf(page, 'The payments are in')
    await page.keyboard.press('Control+Alt+k')
    // with the switch off the path search answers 409, which the browser logs
    consoleGuard.allow(/\/paths\?q=/)
    await query(page).fill('pay')
    await expect(picker(page)).toContainText(en('specs.designDocs.picker.notSupported'))
    await page.keyboard.press('Escape')
  } finally {
    await setFlag('specs.gitlab_code', '--remove-deny-org', team.orgSlug)
  }
  await expect
    .poll(async () => {
      await openShown(page, team, `${designPage(team)}?view=text`, own.locator('[data-coverage-summary], [data-coverage-error]'))
      return await own.locator('[data-coverage-summary]').count()
    }, { timeout: 60_000, intervals: [2_000] })
    .toBe(1)
})
