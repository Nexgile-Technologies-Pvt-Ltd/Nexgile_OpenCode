/**
 * RPO-4 (#973) on the local stack and its made-up Bitbucket Cloud and Data Center server (`infra/dev/fake-bitbucket.ts`): a
 * project whose only repository is on Bitbucket.
 *
 * - The path search finds a file; the picked link is found on its branch and one to a file that is not there is not; the Links
 *   tab and the code coverage name the repository and never another host. A commit that moves the file: Check again finds it
 *   gone and the new path is suggested.
 * - A spec is exported: one pull request with one commit, a second export updates it; after its merge the spec is in sync, and a
 *   tick on `main` is imported.
 * - A token that may only read: the export says which scope is missing, and goes on once a new token has it.
 * - With the webhook: a pull request that names a work item gets the build status of its drift check, the Drift checks tab names it as
 *   Bitbucket does, and the merge of an urgent fix is known at once. The automations' form says what a push needs.
 * - The switch `cloud.bitbucket` off: coverage, path search and export say so; on again, all is as before. A Viewer reads the
 *   same and has no Export.
 * - The same on a Data Center server, in one go: a link to code, the coverage, an export that a token may not make and one
 *   that it may, its merge and an import, and a drift check whose build is cancelled because it compared nothing.
 * axe on each page, and 320 px.
 *
 * Each run makes its own workspace, or project of the server, and tokens on the shared fake.
 */
import { randomUUID } from 'node:crypto'
import type { Locator, Page } from '@playwright/test'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { inDocumentMenu, isInDocumentMenu } from './support/document-actions.ts'
import { caretAtEndOf, editorContent, seedDocument, storedMarkdown, untilStored } from './support/spec-editor.ts'
import { clientOf, createProject, createSpec, expect, HAS_NEW_SCREENS, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { openPanel, showTab } from './support/side-panel.ts'

const FLAG = 'cloud.bitbucket'
const VIEWER = 'viewer@bitbucket-code.test'
const REPOSITORY = 'web.shop'
const OTHER_HOSTS = /GitHub|GitLab|Azure/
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
  state: string
  source: string
  description: string
  statuses: Array<{ name: string; state: string; description: string; url: string }>
}

type Command = 'token' | 'repository' | 'commit' | 'pull_request' | 'webhook'
async function order<T = Record<string, unknown>>(command: Command | `server_${Command}`, body: Record<string, unknown>): Promise<T> {
  const answer = await fetch(`${stack.fakeBitbucket}/_dev/${command}`, { method: 'POST', body: JSON.stringify(body) })
  if (!answer.ok) throw new Error(`the fake refused ${command}: ${answer.status} ${await answer.text()}`)
  return (await answer.json()) as T
}

/** A workspace with a repository, connected to the team's organisation and in a new project; `scopes`: of its first token. */
async function connected(team: SpecsTeam, key: string, files: Record<string, string>, scopes?: string[]) {
  const workspace = `code-${randomUUID().slice(0, 8)}`
  const at = { workspace, name: REPOSITORY }
  await order('repository', at)
  await order('commit', { ...at, files })
  const newToken = async (having?: string[]) => {
    const token = `made-up-${randomUUID()}`
    await order('token', { token, target: workspace, ...(having ? { scopes: having } : {}) })
    return token
  }
  const client = clientOf(team)
  const made = await client.call('git.connections.create', { params: { orgId: team.orgId }, body: { provider: 'bitbucket', baseUrl: `https://bitbucket.org/${workspace}`, label: workspace, token: await newToken(scopes) } }, { idempotencyKey: randomUUID() })
  const repository = made.repositories[0]!
  expect(repository.fullName).toBe(`${workspace}/${REPOSITORY}`)
  const project = await createProject(team, { name: 'Bitbucket code', key, visibility: 'organisation' })
  const params = { orgId: team.orgId, projectId: project.id }
  await client.call('specs.repositories.connect', { params, body: { gitRepositoryId: repository.id } })
  return {
    params,
    fullName: repository.fullName,
    commit: (text: Record<string, string | null>, branch?: string) => order<{ commit: string }>('commit', { ...at, files: text, branch }),
    newToken: async () => void (await client.call('git.connections.rotate', { params: { orgId: team.orgId, installationId: made.installation.id }, body: { token: await newToken() } })),
    /** Adds the connection's webhook to the workspace, as its administrator does. */
    addWebhook: async () => {
      const { url, secretToken } = await client.call('git.connections.webhook', { params: { orgId: team.orgId, installationId: made.installation.id }, body: {} })
      await order('webhook', { workspace, url: `${stack.api}${new URL(url).pathname}`, secret: secretToken })
    },
    pullRequests: async (body: Record<string, unknown> = {}) => (await order<{ pullRequests: PullRequest[] }>('pull_request', { ...at, ...body })).pullRequests,
  }
}

test.beforeAll(({ browserName }) => {
  test.skip(browserName !== 'chromium', 'the same pages run in every browser in the GitHub and GitLab tests')
})

test('a Bitbucket repository in Specs: the path search, link checks, coverage, a moved file, the switch; 320 px, axe', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
  const client = clientOf(team)
  const repo = await connected(team, 'BBC', {
    'src/orders.ts': 'export const orders = 1\n'.repeat(30),
    'src/pay ment/Größe.ts': 'export const pay = 1\n',
  })
  const design = `${specsPaths.project(team.orgSlug, 'BBC')}/design`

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
  await untilStored(team, doc.id, (md) => md.includes('(../../src/orders.ts)'), 'the relative link into the Bitbucket repository')
  await openPanel(page, 'design-docs.links')
  const links = linksPanel(page)
  await expect(links.locator('[data-link-row="ok"]')).toHaveCount(2, { timeout: 120_000 })
  await expect(links.locator('[data-link-row="missing"]')).toHaveCount(1)
  await expect(links.locator('[data-link-check="checked"]')).toBeVisible()
  await expect(links).not.toContainText(OTHER_HOSTS)
  await expect(editorContent(page).locator('[data-link-badge="ok"]')).toHaveCount(2)
  await expectNoSeriousViolations(page)
  await page.screenshot({ path: test.info().outputPath('bitbucket-links.png') })

  // the coverage; a Viewer reads the same
  const own = card(page, repo.fullName)
  await openShown(page, team, `${design}?view=text`, own.locator('[data-coverage-summary]'))
  const summary = await own.locator('[data-coverage-summary]').getAttribute('data-coverage-summary')
  expect(summary).toMatch(/^2\/\d+\/1$/)
  await expect(own).not.toContainText(OTHER_HOSTS)
  await expectNoSeriousViolations(page)
  await page.setViewportSize({ width: 320, height: 800 })
  expect(await sideways(page)).toBeLessThanOrEqual(0)
  await page.locator('[data-code-coverage]').screenshot({ path: test.info().outputPath('bitbucket-coverage-320.png') })
  await page.setViewportSize({ width: 1280, height: 800 })
  const viewer = team.people[VIEWER]!.page
  await openShown(viewer, team, `${design}?view=text`, card(viewer, repo.fullName).locator('[data-coverage-summary]'))
  await expect(card(viewer, repo.fullName).locator('[data-coverage-summary]')).toHaveAttribute('data-coverage-summary', summary!)

  // a commit moves the file and changes a line of it: the next check finds it gone, and the new path is suggested
  await openShown(page, team, `${design}/orders`, ready(page))
  await openPanel(page, 'design-docs.links')
  await expect(links.locator('[data-link-row="missing"]')).toHaveCount(1)
  await repo.commit({ 'src/orders.ts': null, 'shop/orders.ts': `${'export const orders = 1\n'.repeat(29)}export const more = 2\n` })
  await links.locator('[data-link-check-again]').click()
  await expect(links.locator('[data-link-row="missing"]')).toHaveCount(2, { timeout: 60_000 })
  await openPanel(page, 'suggestions')
  const pending = page.locator('[data-suggestions-pending] > li')
  await expect(pending).toHaveCount(1, { timeout: 60_000 })
  await pending.first().locator('[data-suggestion-accept]').click()
  await untilStored(team, doc.id, (md) => md.includes('(../../shop/orders.ts)'), 'the moved file')

  // the switch; the card says its numbers or why there are none once the coverage is counted
  const counted = own.locator('[data-coverage-summary], [data-coverage-error]')
  const untilCard = (what: string) =>
    expect
      .poll(async () => {
        await openShown(page, team, `${design}?view=text`, counted)
        return await own.locator(what).count()
      }, { timeout: 60_000, intervals: [2_000] })
      .toBe(1)
  await setFlag(FLAG, '--deny-org', team.orgSlug)
  try {
    await untilCard('[data-coverage-error]')
    await expect(own.locator('[data-coverage-error]')).toHaveText(en('specs.designDocs.coverage.error.paused'))
    await openShown(page, team, `${design}/orders`, ready(page))
    await caretAtEndOf(page, 'The payments are in')
    await page.keyboard.press('Control+Alt+k')
    // with the switch off the path search answers 409, which the browser logs
    consoleGuard.allow(/\/paths\?q=/)
    await query(page).fill('pay')
    await expect(picker(page)).toContainText(en('specs.designDocs.picker.notSupported'))
    await page.keyboard.press('Escape')
  } finally {
    await setFlag(FLAG, '--remove-deny-org', team.orgSlug)
  }
  await untilCard('[data-coverage-summary]')
})

test('a spec goes to Bitbucket and back: one pull request, a second export updates it, its merge, a tick that is imported; a missing scope; the switch', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(300_000)
  // the exports that are refused on purpose
  consoleGuard.allow(/\/spec-projects\/[^/]+\/exports$/)
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
  const repo = await connected(team, 'BBE', { 'README.md': '# Shop\n' }, ['repository', 'pullrequest'])
  const spec = await createSpec(team, repo.params.projectId, { name: 'Demo', type: 'feature' })
  const requirements = spec.documents.find((d) => d.kind === 'requirements')!.id
  const tasks = spec.documents.find((d) => d.kind === 'tasks')!.id
  await seedDocument(team, requirements, REQUIREMENTS)
  await seedDocument(team, tasks, TASKS)

  const path = specsPaths.spec(team.orgSlug, 'BBE', 'demo')
  const row = page.locator(`[data-repo-row="${repo.fullName}"]`)
  const exporting = dialog(page, 'spec-export')
  const done = exporting.locator('[data-export-done]')
  await openShown(page, team, `${path}/requirements`, ready(page))
  await showTab(page, 'history')
  await expect(row).toBeVisible()
  await expect(row.locator('[data-repo-status="neverSynced"]')).toHaveText(en('specs.repo.status.neverSynced'))

  // a token that only reads: no commit, no pull request, and which scope is missing
  await (await inDocumentMenu(page, `[data-repo-export="${repo.fullName}"]`)).click()
  await exporting.locator('[data-export-start]').click()
  const problem = exporting.locator('[data-repo-problem="export"]')
  await expect(problem).toBeVisible({ timeout: 60_000 })
  await expect(problem).toHaveAttribute('data-problem-key', 'specs.repo.errors.bitbucketScopeMissing')
  await expect(problem).toContainText('repository:write')
  await expectNoSeriousViolations(page)
  await page.screenshot({ path: test.info().outputPath('bitbucket-export-refused.png') })
  expect(await repo.pullRequests()).toEqual([])

  // a new token has it, and the same dialog goes on: one pull request
  await repo.newToken()
  await exporting.locator('[data-export-start]').click()
  await expect(done).toBeVisible({ timeout: 60_000 })
  const number = Number(await done.getAttribute('data-export-done'))
  await expect(done.locator('[data-export-pr-link]')).toHaveAttribute('href', `https://bitbucket.org/${repo.fullName}/pull-requests/${number}`)
  await expect(done).not.toContainText(OTHER_HOSTS)
  await expectNoSeriousViolations(page)
  await page.setViewportSize({ width: 320, height: 800 })
  expect(await sideways(page)).toBeLessThanOrEqual(0)
  expect(await fieldsFit(exporting)).toBe(true)
  await page.screenshot({ path: test.info().outputPath('bitbucket-export-320.png') })
  await page.setViewportSize({ width: 1280, height: 800 })
  await exporting.locator('[data-export-close]').click()
  await expect(row.locator(`[data-pull-request="${number}"]`)).toHaveText(en('specs.repo.status.pullRequest', { number }))
  expect((await repo.pullRequests()).map((pr) => [pr.id, pr.state])).toEqual([[number, 'OPEN']])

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
  expect((await repo.pullRequests()).map((pr) => [pr.id, pr.state])).toEqual([[number, 'OPEN']])

  // a Viewer has no Export
  const viewer = team.people[VIEWER]!.page
  await openShown(viewer, team, `${path}/requirements`, ready(viewer))
  await showTab(viewer, 'history')
  await expect(viewer.locator(`[data-repo-row="${repo.fullName}"]`)).toBeVisible()
  expect(await isInDocumentMenu(viewer, '[data-repo-export], [data-repo-import]')).toBe(false)

  // the merge, and a tick on main that comes back
  await repo.pullRequests({ merge: number })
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
    await setFlag(FLAG, '--remove-deny-org', team.orgSlug)
  }
})

test('the webhook: a pull request that names a work item gets its drift check as a build status; the merge of an urgent fix is known at once; the automations say what a push needs', async ({ page, browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  const repo = await connected(team, 'BBE', { 'README.md': '# Shop\n', 'src/limit.ts': 'export const LIMIT = 100\n' })
  await repo.addWebhook()
  const client = clientOf(team)
  const item = await client.call('specs.workItems.create', { params: repo.params, body: { title: 'Payments up to 500 euros', status: 'ready', description: { purpose: 'A customer can pay 500 euros by card.' } } })
  await repo.commit({ 'src/limit.ts': 'export const LIMIT = 500\n' }, 'limit')
  const [opened] = await repo.pullRequests({ source: 'limit', title: `${item.key}: payments up to 500 euros` })

  // no AI connection here: the check compares nothing and says so, at Bitbucket and in the tab
  const status = async () => (await repo.pullRequests())[0]!.statuses.find(s => s.name === 'Nexgile drift check')
  await expect.poll(async () => (await status())?.state, { timeout: 60_000 }).toBe('STOPPED')
  const details = new URL((await status())!.url)
  const row = page.locator('[data-drift-check]')
  await openShown(page, team, `${details.pathname}${details.search}`, row)
  await expect(row).toHaveCount(1)
  await expect(row).toContainText(`${repo.fullName}#${opened!.id}`)
  await expect(row.locator('[data-drift-reason]')).toBeVisible()
  await expect(row).not.toContainText(/GitHub|GitLab|Azure/)
  await expect(page.locator('[data-drift-bitbucket]')).toBeVisible()
  await expectNoSeriousViolations(page)
  await page.screenshot({ path: test.info().outputPath('bitbucket-drift-check.png') })
  await page.setViewportSize({ width: 320, height: 800 })
  expect(await sideways(page)).toBeLessThanOrEqual(0)
  await page.setViewportSize({ width: 1280, height: 800 })

  // the same pull request as an urgent fix, by its address
  // on the new screens it stands behind the three dots of the page's bar
  const record = page.locator('[data-urgent-fix-open]')
  const dots = page.locator('[data-page-bar-menu]')
  await openShown(page, team, `${specsPaths.project(team.orgSlug, 'BBE')}/items`, HAS_NEW_SCREENS ? dots : record)
  if (HAS_NEW_SCREENS) await dots.click()
  await record.click()
  await page.locator('[data-urgent-text]').fill('Card payments over 100 euros failed')
  await page.locator('[data-urgent-pr]').fill(`https://bitbucket.org/${repo.fullName}/pull-requests/${opened!.id}/diff`)
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-urgent-pr-state="open"]')).toBeVisible({ timeout: 30_000 })
  await repo.pullRequests({ merge: opened!.id })
  await expect(page.locator('[data-urgent-pr-state="merged"]')).toBeVisible({ timeout: 30_000 })
  await expectNoSeriousViolations(page)

  await openShown(page, team, `${specsPaths.project(team.orgSlug, 'BBE')}/automations`, page.locator('[data-automation-new]'))
  await page.locator('[data-automation-new]').click()
  await page.locator('[data-automation-field="triggerType"]').selectOption('code_push')
  await page.locator('[data-automation-field="repositoryId"]').selectOption({ label: repo.fullName })
  await expect(page.getByText(en('specs.automations.editor.branchesHintBitbucket'))).toBeVisible()
})

test('a repository of a Bitbucket Data Center server: a link to code, the coverage, an export as the token\'s person, its merge, an import, and a drift check', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(240_000)
  // the export that is refused on purpose
  consoleGuard.allow(/\/spec-projects\/[^/]+\/exports$/)
  const team = await specsTeam(browser, [])
  const client = clientOf(team)
  const server = 'https://bitbucket.contoso.test/git'
  const key = `C${randomUUID().slice(0, 8).toUpperCase()}`
  const at = { project: key, name: 'web.shop' }
  await order('server_repository', at)
  await order('server_commit', { ...at, files: { 'src/limit.ts': 'export const LIMIT = 100\n', 'src/orders.ts': 'export const orders = 1\n' } })
  const newToken = async (permission: 'read' | 'write') => {
    const token = `made-up-${randomUUID()}`
    await order('server_token', { token, kind: 'person', target: key, person: 'jose.müller', permission })
    return token
  }
  const made = await client.call('git.connections.create', { params: { orgId: team.orgId }, body: { provider: 'bitbucket', baseUrl: `${server}/projects/${key}`, label: key, token: await newToken('read') } }, { idempotencyKey: randomUUID() })
  const repository = made.repositories[0]!
  expect(repository.fullName).toBe(`${key}/web.shop`)
  const project = await createProject(team, { name: 'Bitbucket server', key: 'BBS', visibility: 'organisation' })
  const params = { orgId: team.orgId, projectId: project.id }
  await client.call('specs.repositories.connect', { params, body: { gitRepositoryId: repository.id } })
  const installationId = made.installation.id
  const pullRequests = async (body: Record<string, unknown> = {}) => (await order<{ pullRequests: Array<{ id: number; state: string; source: string; builds: Array<{ name: string; state: string; url: string }> }> }>('server_pull_request', { ...at, ...body })).pullRequests

  // a link to code is found on the default branch, and its address is the server's
  const doc = await client.call('specs.projectDocs.create', { params, body: { kind: 'system_design', name: 'limits', title: 'Limits', scope: 'service' } })
  await seedDocument(team, doc.id, '# Limits\n\nThe limit is in #[[file:src/limit.ts]], the fees in #[[file:src/fees.ts]].\n')
  await openShown(page, team, `${specsPaths.project(team.orgSlug, 'BBS')}/design/limits`, ready(page))
  await caretAtEndOf(page, 'The limit is in')
  await page.keyboard.type(' Both are in euros.')
  await untilStored(team, doc.id, (md) => md.includes('Both are in euros.'), 'the edited text')
  await openPanel(page, 'design-docs.links')
  const links = linksPanel(page)
  await expect(links.locator('[data-link-row="ok"]')).toHaveCount(1, { timeout: 120_000 })
  await expect(links.locator('[data-link-row="missing"]')).toHaveCount(1)
  await expect(links).not.toContainText(OTHER_HOSTS)
  const own = card(page, repository.fullName)
  await openShown(page, team, `${specsPaths.project(team.orgSlug, 'BBS')}/design?view=text`, own.locator('[data-coverage-summary]'))
  await expect(own.locator('[data-coverage-summary]')).toHaveAttribute('data-coverage-summary', '1/3/1') // README.md, src/limit.ts and src/orders.ts
  await expect(own).not.toContainText(OTHER_HOSTS)

  // a token that only reads: which permission is missing, by the server's name for it; with a new token the export goes on
  const spec = await createSpec(team, project.id, { name: 'Demo', type: 'feature' })
  const tasks = spec.documents.find((d) => d.kind === 'tasks')!.id
  await seedDocument(team, tasks, TASKS)
  const row = page.locator(`[data-repo-row="${repository.fullName}"]`)
  const exporting = dialog(page, 'spec-export')
  const problem = exporting.locator('[data-repo-problem="export"]')
  const done = exporting.locator('[data-export-done]')
  await openShown(page, team, `${specsPaths.spec(team.orgSlug, 'BBS', 'demo')}/tasks`, ready(page))
  await showTab(page, 'history')
  await expect(row).toBeVisible()
  await (await inDocumentMenu(page, `[data-repo-export="${repository.fullName}"]`)).click()
  await exporting.locator('[data-export-start]').click()
  await expect(problem).toHaveAttribute('data-problem-key', 'specs.repo.errors.bitbucketScopeMissing', { timeout: 60_000 })
  await expect(problem).toContainText('Repository write')
  await page.screenshot({ path: test.info().outputPath('bitbucket-server-export-refused.png') })
  expect(await pullRequests()).toEqual([])
  await client.call('git.connections.rotate', { params: { orgId: team.orgId, installationId }, body: { token: await newToken('write') } })
  await exporting.locator('[data-export-start]').click()
  await expect(done).toBeVisible({ timeout: 60_000 })
  const number = Number(await done.getAttribute('data-export-done'))
  await expect(done.locator('[data-export-pr-link]')).toHaveAttribute('href', `${server}/projects/${key}/repos/web.shop/pull-requests/${number}`)
  await expectNoSeriousViolations(page)
  await exporting.locator('[data-export-close]').click()
  expect((await pullRequests()).map((pr) => [pr.id, pr.state])).toEqual([[number, 'OPEN']])

  // its merge, and a tick on main that comes back
  await pullRequests({ merge: number })
  await order('server_commit', { ...at, files: { '.nexgile/specs/demo/tasks.md': (await storedMarkdown(team, tasks)).replace('- [ ] 1. Build', '- [x] 1. Build') } })
  await reloadShown(page, team, row)
  await (await inDocumentMenu(page, `[data-repo-import="${repository.fullName}"]`)).click()
  const importing = dialog(page, 'spec-import')
  await importing.locator('[data-import-preview]').click()
  await expect(importing.locator('[data-import-file=".nexgile/specs/demo/tasks.md"]')).toHaveAttribute('data-import-status', 'tasks_status_only')
  await importing.locator('[data-import-apply]').click()
  await expect(importing.locator('[data-import-applied]')).toBeVisible()
  expect(await storedMarkdown(team, tasks)).toContain('- [x] 1. Build the sign-in link')

  // the webhook of the project: a pull request that names a work item is checked. There is no AI connection here
  const { url, secretToken } = await client.call('git.connections.webhook', { params: { orgId: team.orgId, installationId }, body: {} })
  await order('server_webhook', { project: key, url: `${stack.api}${new URL(url).pathname}`, secret: secretToken })
  const item = await client.call('specs.workItems.create', { params, body: { title: 'Payments up to 500 euros', status: 'ready', description: { purpose: 'A customer can pay 500 euros by card.' } } })
  await order('server_commit', { ...at, branch: 'limit', files: { 'src/limit.ts': 'export const LIMIT = 500\n' } })
  await pullRequests({ source: 'limit', title: `${item.key}: payments up to 500 euros` })
  const build = async () => (await pullRequests()).find((pr) => pr.source === 'limit')!.builds.find((b) => b.name === 'Nexgile drift check')
  await expect.poll(async () => (await build())?.state, { timeout: 60_000 }).toBe('CANCELLED')
  const details = new URL((await build())!.url)
  const check = page.locator('[data-drift-check]')
  await openShown(page, team, `${details.pathname}${details.search}`, check)
  await expect(check).toContainText(`${repository.fullName}#${number + 1}`)
  await expectNoSeriousViolations(page)
})
