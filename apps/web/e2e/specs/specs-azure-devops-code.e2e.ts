/**
 * RPO-3.2 (#971) on the local stack and its made-up Azure DevOps (`infra/dev/fake-azure-devops.ts`): a project whose only
 * repository is on Azure DevOps, in a project and with a name that hold spaces, an ampersand and an umlaut.
 *
 * - The path search finds a file; the picked link is found on its branch and one to a file that is not there is not; the Links
 *   tab, the code coverage and the project's settings name the repository and never say GitHub or GitLab.
 * - A push that moves the file (RPO-3.3: the service hook tells of it): the open page finds it gone without a reload or Check
 *   again, and the spec agent suggests the new path. An automation on pushes says what it hears without service hooks.
 * - A spec is exported: one pull request with one commit, a second export updates it; after its merge the spec is in sync, and a
 *   tick on `main` is imported.
 * - A repository that the connection may only read: the export says which permission is missing.
 * - The switch `cloud.azure_devops` off: coverage, path search and export say so; on again, all is as before. A Viewer reads the
 *   same and has no Export.
 * - An organisation with 1,201 repositories: the last one is found on the Git page and for a project (#1143).
 * axe on each page, and 320 px. What starts a drift check is the host's event: `apps/platform-api/src/drift/__tests__/drift-azure.integration.ts`.
 *
 * Each run makes its own Azure DevOps organisation and application on the shared fake.
 */
import { randomUUID } from 'node:crypto'
import type { Locator, Page } from '@playwright/test'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { inDocumentMenu, isInDocumentMenu } from './support/document-actions.ts'
import { caretAtEndOf, editorContent, seedDocument, storedMarkdown, untilStored } from './support/spec-editor.ts'
import { clientOf, createProject, createSpec, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { openPanel, showTab } from './support/side-panel.ts'

const FLAG = 'cloud.azure_devops'
const VIEWER = 'viewer@azure-code.test'
const PROJECT = 'Rückgaben & Zahlung'
const REPOSITORY = 'Web & Shop Österreich'
const REQUIREMENTS = ['# Requirements Document', '', '## Requirements', '', '### Requirement 1', '', '**User Story:** As a member, I want a sign-in link, so that I can sign in without a password.', '', '#### Acceptance Criteria', '', '1. WHEN the link is older than 15 minutes THEN the system SHALL refuse it', ''].join('\n')
const TASKS = ['# Implementation Plan', '', '- [ ] 1. Build the sign-in link', '  - _Requirements: 1.1_', '- [ ] 2. Refuse old links', '  - _Requirements: 1.1_', ''].join('\n')

const ready = (page: Page) => page.locator('[data-editor-ready="true"]')
const linksPanel = (page: Page) => page.locator('[data-links-panel]')
const query = (page: Page) => page.locator('[data-link-picker-query]')
const picker = (page: Page) => page.locator('[data-link-picker]')
const card = (page: Page, repo: string) => page.locator(`[data-coverage-repo="${repo}"]`)
const dialog = (page: Page, name: string) => page.locator(`[data-settings-dialog="${name}"]`)
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
/** Whether every field of a dialog ends inside it. */
const fieldsFit = (box: Locator) => box.evaluate((el) => [...el.querySelectorAll('select, input')].every((f) => f.getBoundingClientRect().right <= el.getBoundingClientRect().right - 8))

interface PullRequest {
  id: number
  status: string
  source: string
  title: string
  iterations: Array<{ head: string }>
}

async function order<T = Record<string, unknown>>(command: 'app' | 'user' | 'repository' | 'commit' | 'pull_request', body: Record<string, unknown>): Promise<T> {
  const answer = await fetch(`${stack.fakeAzureDevOps}/_dev/${command}`, { method: 'POST', body: JSON.stringify(body) })
  if (!answer.ok) throw new Error(`the fake refused ${command}: ${answer.status} ${await answer.text()}`)
  return (await answer.json()) as T
}

/** An organisation with a repository, connected to the team's Nexgile organisation and in a new project. */
async function connected(team: SpecsTeam, key: string, files: Record<string, string>) {
  const organisation = `code-${randomUUID().slice(0, 8)}`
  const at = { organisation, project: PROJECT, name: REPOSITORY }
  const app = { clientId: randomUUID(), secret: `made-up-${randomUUID()}` }
  await order('app', app)
  const { id: hostId } = await order<{ id: string }>('repository', at)
  let head = (await order<{ commit: string }>('commit', { ...at, files })).commit
  const role = (name: 'reader' | 'contributor') => order('user', { organisation, identity: app.clientId, level: 'express', projects: { [PROJECT]: name } })
  await role('contributor')
  const client = clientOf(team)
  const made = await client.call('git.connections.create', { params: { orgId: team.orgId }, body: { provider: 'azure_devops', baseUrl: organisation, label: organisation, signIn: { method: 'client_secret', tenant: 'fabrikam.onmicrosoft.com', ...app } } }, { idempotencyKey: randomUUID() })
  const repository = made.repositories[0]!
  expect(repository.fullName).toBe(`${organisation}/${PROJECT}/${REPOSITORY}`)
  const project = await createProject(team, { name: 'Azure code', key, visibility: 'organisation' })
  const params = { orgId: team.orgId, projectId: project.id }
  await client.call('specs.repositories.connect', { params, body: { gitRepositoryId: repository.id } })
  const hook = await client.call('git.connections.webhook', { params: { orgId: team.orgId, installationId: made.installation.id }, body: {} })
  return {
    params,
    role,
    fullName: repository.fullName,
    commit: (text: Record<string, string | null>) => order<{ commit: string }>('commit', { ...at, files: text }),
    /** A commit on the default branch, and what the service hook "Code pushed" sends for it. */
    push: async (text: Record<string, string | null>) => {
      const before = head
      head = (await order<{ commit: string }>('commit', { ...at, files: text })).commit
      const answer = await fetch(`${stack.api}${new URL(hook.url).pathname}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Basic ${Buffer.from(`${hook.username}:${hook.secretToken}`).toString('base64')}` },
        body: JSON.stringify({ id: randomUUID(), eventType: 'git.push', publisherId: 'tfs', resource: { commits: [], refUpdates: [{ name: 'refs/heads/main', oldObjectId: before, newObjectId: head }], repository: { id: hostId, name: REPOSITORY, defaultBranch: 'refs/heads/main', project: { name: PROJECT } } } }),
      })
      expect(answer.status).toBe(202)
    },
    pullRequests: async (body: Record<string, unknown> = {}) => (await order<{ pullRequests: PullRequest[] }>('pull_request', { ...at, ...body })).pullRequests,
  }
}

test.beforeAll(({ browserName }) => {
  test.skip(browserName !== 'chromium', 'the same pages run in every browser in the GitHub and GitLab tests')
})

test('one of 1,201 repositories: found by its name on the Git page and for a project; the card has a new right to push after a refresh; 320 px, axe', async ({ page, browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [])
  const client = clientOf(team)
  const organisation = `many-${randomUUID().slice(0, 8)}`
  const app = { clientId: randomUUID(), secret: `made-up-${randomUUID()}` }
  await order('app', app)
  await order('repository', { organisation, project: 'Archive', repositories: 1200 })
  await order('repository', { organisation, project: PROJECT, name: REPOSITORY })
  const role = (name: 'reader' | 'contributor') => order('user', { organisation, identity: app.clientId, level: 'express', projects: { Archive: name, [PROJECT]: name } })
  await role('reader')
  await client.call('git.connections.create', { params: { orgId: team.orgId }, body: { provider: 'azure_devops', baseUrl: organisation, label: organisation, signIn: { method: 'client_secret', tenant: 'fabrikam.onmicrosoft.com', ...app } } }, { idempotencyKey: randomUUID() })
  // by project and name, it is the last of all
  const wanted = `${organisation}/${PROJECT}/${REPOSITORY}`

  const card = page.locator(`[data-installation="${organisation}"]`)
  await openShown(page, team, `/o/${team.orgSlug}/settings/git`, card)
  await expect(card.locator('[data-repository]')).toHaveCount(50)
  await card.getByRole('searchbox').fill(`${PROJECT}/${REPOSITORY}`)
  await expect(card.locator('[data-repository]')).toHaveCount(1)
  await expect(card.locator('[data-repository]')).toHaveAttribute('data-repository', wanted)
  await expect(card.getByRole('searchbox')).toBeFocused()
  await card.getByRole('searchbox').fill('no such repository')
  await expect(card.getByText(en('web.settings.table.noMatch'))).toBeVisible()
  await card.getByRole('searchbox').fill('')
  await expect(card.locator('[data-repository]')).toHaveCount(50)

  const needsPush = card.getByText(en('web.settings.git.azure.functions.needsPush'), { exact: true })
  await expect(needsPush).toHaveCount(2)
  await role('contributor')
  await card.getByRole('button', { name: en('web.settings.git.syncOf', { account: organisation }) }).click()
  await expect(needsPush).toHaveCount(0, { timeout: 30_000 })

  await createProject(team, { name: 'Many repositories', key: 'MNY', visibility: 'organisation' })
  const form = page.locator('[data-connect-repository]')
  await openShown(page, team, `${specsPaths.project(team.orgSlug, 'MNY')}/settings/repositories`, form)
  const choice = form.locator('[data-repository-select]')
  await expect(choice.locator('option')).toHaveCount(1001)
  await expect(choice.locator('option', { hasText: wanted })).toHaveCount(0)
  await form.getByRole('searchbox').fill(REPOSITORY)
  await expect(choice.locator('option', { hasText: wanted })).toHaveCount(1)
  await choice.selectOption({ label: wanted })
  // the choice stays when the next search does not find it
  await form.getByRole('searchbox').fill('r-0001')
  await expect(form.getByRole('status')).toHaveText(en('specs.project.repositories.searchFound_one', { count: 1 }))
  await expect(choice.locator('option:checked')).toHaveText(wanted)
  await expectNoSeriousViolations(page)
  await page.setViewportSize({ width: 320, height: 720 })
  expect(await sideways(page)).toBeLessThanOrEqual(0)
  await form.locator('[data-connect-button]').click()
  await expect(page.locator('[data-repository-name]')).toHaveText(wanted)
})

test('an Azure DevOps repository in Specs: the path search, link checks, coverage, code folders, a moved file, the switch; 320 px, axe', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
  const client = clientOf(team)
  const repo = await connected(team, 'AZC', {
    'src/orders.ts': 'export const orders = 1\n'.repeat(30),
    'src/pay ment/Größe.ts': 'export const pay = 1\n',
    'apps/vendor/package.json': '{"name":"copied"}\n',
    'apps/vendor/modules.txt': '# github.com/copied/lib v1.0.0\n',
    'apps/vendor/lib/a.go': 'package lib\n',
  })
  const design = `${specsPaths.project(team.orgSlug, 'AZC')}/design`

  const doc = await client.call('specs.projectDocs.create', { params: repo.params, body: { kind: 'system_design', name: 'orders', title: 'Orders', scope: 'service' } })
  await seedDocument(team, doc.id, '# Orders\n\n## Code\n\nThe orders:\n\nThe payments are in #[[file:src/pay ment/Größe.ts]], refunds in #[[file:src/refunds.ts]].\n')
  await openShown(page, team, `${design}/orders`, ready(page))
  await caretAtEndOf(page, 'The orders:')
  await page.keyboard.type(' ')
  await page.keyboard.press('Control+Alt+k')
  await query(page).fill('orders')
  await expect(page.locator('[data-link-picker-choice]').first()).toHaveAttribute('data-link-picker-choice', 'src/orders.ts')
  await query(page).press('Enter')
  await expect(picker(page)).toHaveCount(0)
  await untilStored(team, doc.id, (md) => md.includes('(../../src/orders.ts)'), 'the relative link into the Azure DevOps repository')
  await openPanel(page, 'design-docs.links')
  const links = linksPanel(page)
  await expect(links.locator('[data-link-row="ok"]')).toHaveCount(2, { timeout: 120_000 })
  await expect(links.locator('[data-link-row="missing"]')).toHaveCount(1)
  await expect(links.locator('[data-link-check="checked"]')).toBeVisible()
  await expect(links).not.toContainText(/GitHub|GitLab/)
  await expect(editorContent(page).locator('[data-link-badge="ok"]')).toHaveCount(2)
  await expectNoSeriousViolations(page)
  await page.screenshot({ path: test.info().outputPath('azure-links.png') })

  // the coverage; a Viewer reads the same
  const own = card(page, repo.fullName)
  await openShown(page, team, `${design}?view=text`, own.locator('[data-coverage-summary]'))
  const summary = await own.locator('[data-coverage-summary]').getAttribute('data-coverage-summary')
  expect(summary).toMatch(/^2\/\d+\/1$/)
  await expect(own).not.toContainText(/GitHub|GitLab/)
  await expectNoSeriousViolations(page)
  await page.locator('[data-code-coverage]').screenshot({ path: test.info().outputPath('azure-coverage.png') })
  await page.setViewportSize({ width: 320, height: 800 })
  expect(await sideways(page)).toBeLessThanOrEqual(0)
  await page.locator('[data-code-coverage]').screenshot({ path: test.info().outputPath('azure-coverage-320.png') })
  await page.setViewportSize({ width: 1280, height: 800 })
  const viewer = team.people[VIEWER]!.page
  await openShown(viewer, team, `${design}?view=text`, card(viewer, repo.fullName).locator('[data-coverage-summary]'))
  await expect(card(viewer, repo.fullName).locator('[data-coverage-summary]')).toHaveAttribute('data-coverage-summary', summary!)

  // the folders of the repository with their reasons, and a choice
  const folders = page.locator(`[data-code-folders-of="${repo.fullName}"]`)
  const folder = folders.locator('[data-code-folder="apps/vendor"]')
  await openShown(page, team, `${specsPaths.project(team.orgSlug, 'AZC')}/settings/repositories#code-folders`, folders)
  await expect(folder).toContainText('Copied libraries')
  await page.getByRole('button', { name: 'Count this folder: apps/vendor' }).click()
  await expect(folder).toContainText('Counted: this project chose so.')
  await page.setViewportSize({ width: 320, height: 800 })
  await reloadShown(page, team, folders)
  await expect(folder).toContainText('Counted: this project chose so.')
  expect(await sideways(page)).toBeLessThanOrEqual(0)
  await expectNoSeriousViolations(page)
  await page.setViewportSize({ width: 1280, height: 800 })

  // an automation on its pushes: what it hears without the service hooks
  await openShown(page, team, `${specsPaths.project(team.orgSlug, 'AZC')}/automations`, page.locator('[data-automation-new]'))
  await page.locator('[data-automation-new]').click()
  await page.locator('[data-automation-field="triggerType"]').selectOption('code_push')
  await page.locator('[data-automation-field="repositoryId"]').selectOption({ label: repo.fullName })
  await expect(page.getByText(en('specs.automations.editor.branchesHintAzureDevOps'))).toBeVisible()

  // a push moves the file and changes a line of it: the page that is open shows it, and the new path is suggested
  await openShown(page, team, `${design}/orders`, ready(page))
  await openPanel(page, 'design-docs.links')
  await expect(links.locator('[data-link-row="missing"]')).toHaveCount(1)
  await repo.push({ 'src/orders.ts': null, 'shop/orders.ts': `${'export const orders = 1\n'.repeat(29)}export const more = 2\n` })
  await expect(links.locator('[data-link-row="missing"]')).toHaveCount(2, { timeout: 60_000 })
  await openPanel(page, 'suggestions')
  const pending = page.locator('[data-suggestions-pending] > li')
  await expect(pending).toHaveCount(1, { timeout: 60_000 })
  await pending.first().locator('[data-suggestion-accept]').click()
  await untilStored(team, doc.id, (md) => md.includes('(../../shop/orders.ts)'), 'the moved file')

  // the switch; the card says its numbers or why there are none once the coverage is counted
  const counted = own.locator('[data-coverage-summary], [data-coverage-error]')
  await setFlag(FLAG, '--deny-org', team.orgSlug)
  try {
    const state = own.locator('[data-coverage-error]')
    await expect
      .poll(async () => {
        await openShown(page, team, `${design}?view=text`, counted)
        return await state.count()
      }, { timeout: 60_000, intervals: [2_000] })
      .toBe(1)
    await expect(state).toHaveText(en('specs.designDocs.coverage.error.paused'))
    await openShown(page, team, `${design}/orders`, ready(page))
    await caretAtEndOf(page, 'The payments are in')
    await page.keyboard.press('Control+Alt+k')
    // with the switch off the path search answers 409, which the browser logs
    consoleGuard.allow(/\/paths\?q=/)
    await query(page).fill('pay')
    await expect(picker(page)).toContainText(en('specs.designDocs.picker.notSupported'))
    await page.keyboard.press('Escape')
  } finally {
    await setFlag(FLAG, '--allow-org', team.orgSlug)
  }
  await expect
    .poll(async () => {
      await openShown(page, team, `${design}?view=text`, counted)
      return await own.locator('[data-coverage-summary]').count()
    }, { timeout: 60_000, intervals: [2_000] })
    .toBe(1)
})

test('a spec goes to Azure DevOps and back: one pull request, a second export updates it, its merge, a tick that is imported; a missing permission; the switch', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(300_000)
  // the exports that are refused on purpose
  consoleGuard.allow(/\/spec-projects\/[^/]+\/exports$/)
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
  const repo = await connected(team, 'AZE', { 'README.md': '# Shop\n' })
  const spec = await createSpec(team, repo.params.projectId, { name: 'Demo', type: 'feature' })
  const requirements = spec.documents.find((d) => d.kind === 'requirements')!.id
  const tasks = spec.documents.find((d) => d.kind === 'tasks')!.id
  await seedDocument(team, requirements, REQUIREMENTS)
  await seedDocument(team, tasks, TASKS)

  const path = specsPaths.spec(team.orgSlug, 'AZE', 'demo')
  const row = page.locator(`[data-repo-row="${repo.fullName}"]`)
  const exporting = dialog(page, 'spec-export')
  const done = exporting.locator('[data-export-done]')
  await openShown(page, team, `${path}/requirements`, ready(page))
  await showTab(page, 'history')
  await expect(row).toBeVisible()
  await expect(row.locator('[data-repo-status="neverSynced"]')).toHaveText(en('specs.repo.status.neverSynced'))

  // a connection that only reads: no commit, no pull request, and which permission is missing
  await repo.role('reader')
  await (await inDocumentMenu(page, `[data-repo-export="${repo.fullName}"]`)).click()
  await exporting.locator('[data-export-start]').click()
  const problem = exporting.locator('[data-repo-problem="export"]')
  await expect(problem).toBeVisible({ timeout: 60_000 })
  await expect(problem).toHaveAttribute('data-problem-key', 'specs.repo.errors.azureDevOpsPermissionMissing')
  await expect(problem).toContainText('Contribute')
  await expectNoSeriousViolations(page)
  await page.screenshot({ path: test.info().outputPath('azure-export-refused.png') })
  expect(await repo.pullRequests()).toEqual([])

  // the permission is given, and the same dialog goes on: one pull request
  await repo.role('contributor')
  await exporting.locator('[data-export-start]').click()
  await expect(done).toBeVisible({ timeout: 60_000 })
  const number = Number(await done.getAttribute('data-export-done'))
  await expect(done.locator('[data-export-pr-link]')).toHaveAttribute('href', new RegExp(`^https://dev\\.azure\\.com/.*/pullrequest/${number}$`))
  await expect(done).not.toContainText(/GitHub|GitLab/)
  await expectNoSeriousViolations(page)
  await page.setViewportSize({ width: 320, height: 800 })
  expect(await sideways(page)).toBeLessThanOrEqual(0)
  expect(await fieldsFit(exporting)).toBe(true)
  await page.screenshot({ path: test.info().outputPath('azure-export-320.png') })
  await page.setViewportSize({ width: 1280, height: 800 })
  await exporting.locator('[data-export-close]').click()
  await expect(row.locator(`[data-pull-request="${number}"]`)).toHaveText(en('specs.repo.status.pullRequestAzureDevOps', { number }))
  expect((await repo.pullRequests()).map((pr) => [pr.id, pr.status, pr.iterations.length])).toEqual([[number, 'active', 1]])

  // a second one updates it
  await expect(ready(page)).toBeVisible()
  await caretAtEndOf(page, 'without a password.')
  await page.keyboard.type(' It works once.')
  await untilStored(team, requirements, (md) => md.includes('without a password. It works once.'), 'the changed requirement')
  await (await inDocumentMenu(page, `[data-repo-export="${repo.fullName}"]`)).click()
  await expect(exporting.locator('[data-export-base]')).toHaveValue('main')
  await exporting.locator('[data-export-start]').click()
  await expect(done).toBeVisible({ timeout: 60_000 })
  await expect(done).toHaveAttribute('data-export-done', String(number))
  await exporting.locator('[data-export-close]').click()
  expect((await repo.pullRequests()).map((pr) => [pr.id, pr.status, pr.iterations.length])).toEqual([[number, 'active', 2]])

  // a Viewer has no Export
  const viewer = team.people[VIEWER]!.page
  await openShown(viewer, team, `${path}/requirements`, ready(viewer))
  await showTab(viewer, 'history')
  await expect(viewer.locator(`[data-repo-row="${repo.fullName}"]`)).toBeVisible()
  expect(await isInDocumentMenu(viewer, '[data-repo-export], [data-repo-import]')).toBe(false)

  // the merge, and a tick on main that comes back
  await repo.pullRequests({ complete: number })
  const stored = await storedMarkdown(team, tasks)
  await repo.commit({ '.nexgile/specs/demo/tasks.md': stored.replace('- [ ] 1. Build', '- [x] 1. Build') })
  await reloadShown(page, team, row)
  await (await inDocumentMenu(page, `[data-repo-import="${repo.fullName}"]`)).click()
  const importing = dialog(page, 'spec-import')
  await expect(importing.locator('[data-import-ref]')).toHaveValue('main')
  await page.setViewportSize({ width: 320, height: 800 })
  expect(await fieldsFit(importing)).toBe(true)
  await page.setViewportSize({ width: 1280, height: 800 })
  await importing.locator('[data-import-preview]').click()
  await expect(importing.locator('[data-import-file=".nexgile/specs/demo/tasks.md"]')).toHaveAttribute('data-import-status', 'tasks_status_only')
  await importing.locator('[data-import-apply]').click()
  await expect(importing.locator('[data-import-applied]')).toBeVisible()
  await importing.locator('[data-import-close]').click()
  expect(await storedMarkdown(team, tasks)).toContain('- [x] 1. Build the sign-in link')

  // the switch
  await setFlag(FLAG, '--deny-org', team.orgSlug)
  try {
    await expect(async () => {
      await reloadShown(page, team, row)
      await (await inDocumentMenu(page, `[data-repo-export="${repo.fullName}"]`)).click()
      await exporting.locator('[data-export-start]').click()
      await expect(problem).toHaveAttribute('data-problem-key', 'specs.repo.errors.disabled', { timeout: 5_000 })
    }).toPass({ timeout: 60_000 })
  } finally {
    await setFlag(FLAG, '--allow-org', team.orgSlug)
  }
})
