/**
 * RPO-2.2 on the local stack with its fake GitLab (`bun run cloud:dev --gitlab=fake`): a project whose only repository is
 * on GitLab (`acme/platform/api`), in an organisation without the GitHub App.
 *
 * - Settings, Git says that a push is noticed within 15 minutes without the webhook, and at once with it; 320 px, axe.
 * - An automation "Code is pushed" says the same under its branches for a GitLab repository, and is saved by a person.
 * - A push that GitLab's webhook tells of (signed as GitLab signs it) and that takes a linked file away: the open page shows
 *   the link as missing without a reload, the automation has one run, and the same delivery again starts nothing more. A tag
 *   starts nothing.
 * - Specs in the repository are imported from the status line, at 320 px too; an Editor is offered no import.
 * - No page of the project says "GitHub".
 *
 * The 15-minute look itself is `apps/platform-api/test/gitlab-pushes.integration.ts` (its clock is the test's). The fake
 * sends no webhooks and keeps its repository between starts, so every run works in folders of its own.
 */
import { randomBytes } from 'node:crypto'
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { FAKE_GITLAB_PROJECT, fakeGitlabAnswers, fakeGitlabRequest, fakeGitlabToken, NEEDS_FAKE_GITLAB, newGitlabSigningToken, signedGitlabDelivery } from '../support/gitlab.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { inDocumentMenu, isInDocumentMenu } from './support/document-actions.ts'
import { seedDocument, storedMarkdown } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createProject, createSpec, expect, openShown, openSpec, reloadShown, specsPaths, test, userIdOf } from './support/specs-fixtures.ts'
import { openPanel, showTab } from './support/side-panel.ts'

const EDITOR = 'editor@gitlab-pushes.test'
const KEY = 'GLP'

const ready = (page: Page) => page.locator('[data-editor-ready="true"]')
const field = (page: Page, name: string) => page.locator(`[data-automation-field="${name}"]`)
const dialog = (page: Page, name: string) => page.locator(`[data-settings-dialog="${name}"]`)
const card = (page: Page) => page.locator(`[data-coverage-repo="${FAKE_GITLAB_PROJECT}"]`)
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)

interface Commit {
  id: string
  parent_ids: string[]
}

type CommitAction = { action: 'create' | 'update' | 'delete'; file_path: string; content?: string }

/** A commit on the fake's `main`, as a person makes one in GitLab. */
async function commit(token: string, message: string, actions: CommitAction[]): Promise<Commit> {
  const res = await fakeGitlabRequest('POST', `/api/v4/projects/${encodeURIComponent(FAKE_GITLAB_PROJECT)}/repository/commits`, { token, body: { branch: 'main', commit_message: message, actions } })
  expect(res.status, 'the fake GitLab takes the commit').toBe(201)
  return res.body as Commit
}

test('pushes to a GitLab repository: what the page says without and with the webhook, a missing link without a reload, an automation, an import; never "GitHub"', async ({ page, browser, specsTeam }) => {
  test.skip(!(await fakeGitlabAnswers()), NEEDS_FAKE_GITLAB)
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const client = clientOf(team)
  const token = fakeGitlabToken()
  const run = `run-${randomBytes(4).toString('hex')}`
  const slug = `pay-${run}`
  const requirements = `# Requirements Document\n\n## Introduction\n\nPeople pay by card (${run}).\n`
  await commit(token, 'The orders', [
    { action: 'create', file_path: `${run}/src/orders.ts`, content: 'export const orders = 1\n' },
    { action: 'create', file_path: `${run}/src/pay.ts`, content: 'export const pay = 1\n' },
    { action: 'create', file_path: `.nexgile/specs/${slug}/requirements.md`, content: requirements },
  ])
  const connected = await client.call('git.connections.create', { params: { orgId: team.orgId }, body: { provider: 'gitlab', baseUrl: stack.fakeGitlab, token, label: 'Fake GitLab' } })
  const api = connected.repositories.find((r) => r.fullName === FAKE_GITLAB_PROJECT)!
  const project = await createProject(team, { name: 'GitLab pushes', key: KEY, visibility: 'organisation' })
  const params = { orgId: team.orgId, projectId: project.id }
  await client.call('specs.repositories.connect', { params, body: { gitRepositoryId: api.id } })

  // Settings, Git: a push is noticed within 15 minutes
  const functions = page.locator('[data-connection-functions]')
  const pushes = functions.locator('[data-connection-function="pushes"]')
  await openShown(page, team, `/o/${team.orgSlug}/settings/git`, functions)
  await expect(pushes).toHaveAttribute('data-state', 'later')
  await expect(pushes).toContainText(en('web.settings.git.functions.pushes'))
  await expect(pushes).toContainText(en('web.settings.git.functions.worksLater'))
  await expectNoSeriousViolations(page)
  await functions.scrollIntoViewIfNeeded()
  await page.screenshot({ path: test.info().outputPath('gitlab-pushes-later.png') })
  await page.setViewportSize({ width: 320, height: 800 })
  expect(await sideways(page)).toBeLessThanOrEqual(0)
  await pushes.scrollIntoViewIfNeeded()
  await page.screenshot({ path: test.info().outputPath('gitlab-pushes-later-320.png') })
  await page.setViewportSize({ width: 1280, height: 800 })

  // an automation on its pushes
  await openShown(page, team, `${specsPaths.project(team.orgSlug, KEY)}/automations`, page.locator('[data-automation-new]'))
  await page.locator('[data-automation-new]').click()
  await field(page, 'name').fill('Refine after a push')
  await field(page, 'triggerType').selectOption('code_push')
  await field(page, 'repositoryId').selectOption(api.id)
  const branches = field(page, 'branches')
  const hint = page.locator(`[id="${await branches.getAttribute('aria-describedby')}"]`)
  await expect(hint).toHaveText(en('specs.automations.editor.branchesHintGitLab'))
  await expectNoSeriousViolations(page)
  await page.setViewportSize({ width: 320, height: 800 })
  await branches.scrollIntoViewIfNeeded()
  expect(await sideways(page)).toBeLessThanOrEqual(0)
  await page.setViewportSize({ width: 1280, height: 800 })
  const spec = await createSpec(team, project.id, { name: `Pay ${run}`, type: 'feature' })
  expect(spec.slug, 'the spec has the name of its folder in the repository').toBe(slug)
  await reloadShown(page, team, page.locator('[data-automation-save]'))
  await field(page, 'name').fill('Refine after a push')
  await field(page, 'triggerType').selectOption('code_push')
  await field(page, 'repositoryId').selectOption(api.id)
  await field(page, 'jobKind').selectOption('refine')
  await field(page, 'jobSpecId').selectOption(spec.id)
  await field(page, 'target').selectOption('design')
  await page.locator('[data-automation-save]').click()
  await expect(page).toHaveURL(/\/automations\/[0-9a-f-]{36}$/)
  const automationId = page.url().split('/').at(-1)!
  const runs = async () => (await client.call('specs.automations.runs', { params: { orgId: team.orgId, automationId }, query: { limit: 25 } })).items

  // the webhook is set up: at once
  const signing = newGitlabSigningToken()
  await client.call('git.connections.webhook', { params: { orgId: team.orgId, installationId: connected.installation.id }, body: { signingToken: signing.text } })
  await openShown(page, team, `/o/${team.orgSlug}/settings/git`, functions)
  await expect(pushes).toHaveAttribute('data-state', 'works')

  // a document with two links, both found
  const doc = await client.call('specs.projectDocs.create', { params, body: { kind: 'system_design', name: 'orders', title: 'Orders', scope: 'service' } })
  await seedDocument(team, doc.id, `# Orders\n\n## Code\n\nThe orders are in #[[file:${run}/src/orders.ts]] and the payments in #[[file:${run}/src/pay.ts]].\n`)
  // a seeded text has no links stored until its file moves (the same folder, so nothing else changes)
  await client.call('specs.projectDocs.update', { params: { orgId: team.orgId, documentId: doc.id }, body: { exportPath: '.nexgile/steering/design-orders-service.md' } })
  await openShown(page, team, `${specsPaths.project(team.orgSlug, KEY)}/design/orders`, ready(page))
  await openPanel(page, 'design-docs.links')
  const links = page.locator('[data-links-panel]')
  await links.locator('[data-link-check-again]').click()
  await expect(links.locator('[data-link-row="ok"]')).toHaveCount(2, { timeout: 120_000 })

  // a push takes one file away: the page that is open shows it
  const projectId = ((await fakeGitlabRequest('GET', `/api/v4/projects/${encodeURIComponent(FAKE_GITLAB_PROJECT)}`, { token })).body as { id: number }).id
  const pushed = async (event: string, ref: string, c: Commit, files: { added?: string[]; removed?: string[] }) =>
    signedGitlabDelivery(event, {
      object_kind: event === 'Push Hook' ? 'push' : 'tag_push',
      before: event === 'Push Hook' ? c.parent_ids[0] : '0'.repeat(40),
      after: c.id,
      ref,
      checkout_sha: c.id,
      project_id: projectId,
      project: { id: projectId, path_with_namespace: FAKE_GITLAB_PROJECT, default_branch: 'main', visibility_level: 0 },
      commits: [{ id: c.id, message: 'x', added: files.added ?? [], modified: [], removed: files.removed ?? [] }],
      total_commits_count: 1,
    }, signing.key)
  const deliver = async (d: { headers: Record<string, string>; body: string }) => (await fetch(`${stack.api}/api/v1/webhooks/gitlab/${connected.installation.id}`, { method: 'POST', headers: d.headers, body: d.body })).status
  const gone = await commit(token, 'Payments move out', [{ action: 'delete', file_path: `${run}/src/pay.ts` }])
  const delivery = await pushed('Push Hook', 'refs/heads/main', gone, { removed: [`${run}/src/pay.ts`] })
  expect(await deliver(delivery)).toBe(202)
  await expect(links.locator('[data-link-row="missing"]')).toHaveCount(1, { timeout: 90_000 })
  await expect(links.locator('[data-link-row="ok"]')).toHaveCount(1)
  await expect(links).not.toContainText('GitHub')
  await expect.poll(async () => (await runs()).length, { timeout: 60_000, intervals: [1_000] }).toBe(1)

  // the same delivery again, and a tag on the commit, start nothing more
  expect(await deliver(delivery)).toBe(200)
  expect(await deliver(await pushed('Tag Push Hook', `refs/tags/v-${run}`, gone, {}))).toBe(202)
  const other = await commit(token, 'The orders grow', [{ action: 'update', file_path: `${run}/src/orders.ts`, content: 'export const orders = 2\n' }])
  expect(await deliver(await pushed('Push Hook', 'refs/heads/main', other, {}))).toBe(202)
  await expect.poll(async () => (await runs()).length, { timeout: 60_000, intervals: [1_000] }).toBe(2)
  const started = await runs()
  expect(started.map((r) => r.triggerSummary.commit).sort()).toEqual([gone.id, other.id].sort())

  // the specs in the repository are imported
  await openSpec(page, team, KEY, slug, 'requirements')
  const row = page.locator(`[data-repo-row="${FAKE_GITLAB_PROJECT}"]`)
  await (await inDocumentMenu(page, `[data-repo-import="${FAKE_GITLAB_PROJECT}"]`)).click()
  const importing = dialog(page, 'spec-import')
  await importing.locator('[data-import-preview]').click()
  const file = importing.locator(`[data-import-file=".nexgile/specs/${slug}/requirements.md"]`)
  await expect(file).toBeVisible({ timeout: 60_000 })
  await expect(importing).not.toContainText('GitHub')
  await expectNoSeriousViolations(page)
  await page.setViewportSize({ width: 320, height: 800 })
  expect(await sideways(page)).toBeLessThanOrEqual(0)
  await page.screenshot({ path: test.info().outputPath('gitlab-import-320.png') })
  await page.setViewportSize({ width: 1280, height: 800 })
  if ((await file.getAttribute('data-import-status')) === 'conflict') await importing.locator(`[data-conflict-file=".nexgile/specs/${slug}/requirements.md"] [data-conflict-take="theirs"]`).click()
  await importing.locator('[data-import-apply]').click()
  await expect(importing.locator('[data-import-applied]')).toBeVisible({ timeout: 60_000 })
  await importing.locator('[data-import-close]').click()
  expect(await storedMarkdown(team, spec.documents.find((d) => d.kind === 'requirements')!.id)).toBe(requirements)

  // an Editor of the project is offered the export, not the import
  await addProjectMember(team, project.id, EDITOR, 'editor')
  expect(userIdOf(team, EDITOR)).toBeTruthy()
  const editor = team.people[EDITOR]!.page
  await openSpec(editor, team, KEY, slug, 'requirements')
  await expect.poll(() => isInDocumentMenu(editor, `[data-repo-export="${FAKE_GITLAB_PROJECT}"]`)).toBe(true)
  expect(await isInDocumentMenu(editor, `[data-repo-import="${FAKE_GITLAB_PROJECT}"]`)).toBe(false)

  // no page of the project says GitHub ("GitHub or GitLab" is said where a new repository can be made on either)
  const home = specsPaths.project(team.orgSlug, KEY)
  const main = page.locator('main')
  const named = main.getByText(FAKE_GITLAB_PROJECT).first()
  // the line of a repository stands under History on the new screens
  await openSpec(page, team, KEY, slug, 'requirements')
  await showTab(page, 'history')
  const pages = [
    [home, main.getByText(`Pay ${run}`).first()],
    [`${home}/design?view=text`, card(page).locator('[data-coverage-summary]')],
    [`${home}/design/orders`, ready(page)],
    [specsPaths.settings(team.orgSlug, KEY, 'repositories'), named],
    [specsPaths.settings(team.orgSlug, KEY, 'pull-requests'), main.getByRole('heading').first()],
    [specsPaths.settings(team.orgSlug, KEY, 'drift-checks'), main.getByRole('heading').first()],
    [`${home}/automations`, named],
    [`${home}/automations/${automationId}`, page.locator('[data-automation-run]').first()],
    [specsPaths.spec(team.orgSlug, KEY, slug, 'requirements'), page.locator(`[data-repo-row="${FAKE_GITLAB_PROJECT}"] [data-repo-status]`).first()],
  ] as const
  for (const [path, shown] of pages) {
    await openShown(page, team, path, shown)
    expect.soft((await main.innerText()).match(/.{0,60}GitHub(?! or GitLab).{0,60}/g) ?? [], path).toEqual([])
  }
})
