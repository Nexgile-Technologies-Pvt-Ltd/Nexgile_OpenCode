/**
 * SPC-13's export and import on the local stack, against OPS-01's fake GitHub (a fresh organisation per test, SPC-16's
 * `specsTeam`, and WEB-04's `fakeGithub.installApp`, which installs the fake App on a new account with a copy of
 * `specs-demo`: its `.nexgile/specs/demo/` differs from the spec made here, as in the manual check).
 *
 * - The owner presses Export on the spec page: never synced, so the export names the three changed files and offers
 *   Import first. The import preview lists them as conflicts; "Take theirs" for requirements.md gives exactly the
 *   repository's text, "Keep ours" keeps the others. Export again opens pull request #n, shown with its link and then
 *   on the status line. Merging it through the fake's `_dev` route puts the spec in sync with main at the merge.
 *   Download spec saves `demo.zip`.
 * - A person ticks task 1 on main (pushed through the fake's Git): the import preview says "Task states only" for
 *   tasks.md, and Apply writes the tick.
 * - An import with folders named finds a design document outside the steering folder, says why the file of a deleted document
 *   stays out, and calls the new ones by their heading.
 * - Roles: an Editor sees Export but not Import; a Viewer sees neither, and still Download spec.
 * - Accessibility: the dialogs have no serious or critical axe issue.
 *
 * The tasks.md editor is not opened (the spec page opens on requirements.md).
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { inDocumentMenu, isInDocumentMenu } from './support/document-actions.ts'
import { showTab } from './support/side-panel.ts'
import { addProjectMember, clientOf, createProject, createSpec, expect, HAS_NEW_SCREENS, openSpec, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { ARCHIVE_WORDS, specDownload } from './support/spec-download.ts'
import { seedDocument, storedMarkdown } from './support/spec-editor.ts'
import { pressTool } from './support/own-bar.ts'

const FIXTURE = join(import.meta.dirname, '..', '..', '..', '..', 'infra', 'dev', 'fixtures', 'specs-demo', '.nexgile', 'specs', 'demo')

const REQUIREMENTS = [
  '# Requirements Document',
  '',
  '## Introduction',
  '',
  'Members sign in with a link sent by email.',
  '',
  '## Requirements',
  '',
  '### Requirement 1',
  '',
  '**User Story:** As a member, I want a sign-in link, so that I can sign in without a password.',
  '',
  '#### Acceptance Criteria',
  '',
  '1. WHEN the link is older than 15 minutes THEN the system SHALL refuse it',
  '',
].join('\n')

const TASKS = ['# Implementation Plan', '', '- [ ] 1. Build the sign-in link', '  - _Requirements: 1.1_', '- [ ] 2. Refuse old links', '  - _Requirements: 1.1_', ''].join('\n')

const dialog = (page: Page, name: string) => page.locator(`[data-settings-dialog="${name}"]`)

/** A project with the account's copy of specs-demo connected and the feature spec `demo`. */
async function setUp(team: SpecsTeam, installed: { repositories: Array<{ id: string; fullName: string }> }, key: string) {
  const repo = installed.repositories.find((r) => r.fullName.endsWith('/specs-demo'))!
  const project = await createProject(team, { name: `Repository sync ${key}`, key, visibility: 'organisation' })
  await clientOf(team).call('specs.repositories.connect', { params: { orgId: team.orgId, projectId: project.id }, body: { gitRepositoryId: repo.id } })
  const spec = await createSpec(team, project.id, { name: 'Demo', type: 'feature' })
  await seedDocument(team, spec.documents.find((d) => d.kind === 'requirements')!.id, REQUIREMENTS)
  await seedDocument(team, spec.documents.find((d) => d.kind === 'tasks')!.id, TASKS)
  return { project, spec, repo }
}

test('export names the changed files, import first resolves them, the pull request opens and its merge syncs the spec; a tick on main imports as task states', async ({ page, browser, specsTeam, fakeGithub, consoleGuard }) => {
  test.setTimeout(180_000)
  // the first export's 409 repository_changed is the answer the dialog shows
  consoleGuard.allow(/\/spec-projects\/[^/]+\/exports$/)
  const team = await specsTeam(browser, [])
  const installed = await fakeGithub.installApp(team.org, { repositories: ['specs-demo'] })
  const { spec, repo } = await setUp(team, installed, 'RS')
  const requirementsId = spec.documents.find((d) => d.kind === 'requirements')!.id
  const tasksId = spec.documents.find((d) => d.kind === 'tasks')!.id
  await openSpec(page, team, 'RS', 'demo', 'requirements')
  await showTab(page, 'history')

  const row = page.locator(`[data-repo-row="${repo.fullName}"]`)
  await expect(row.locator('[data-repo-status="neverSynced"]')).toHaveText(en('specs.repo.status.neverSynced'))

  // Export: never synced, so the repository's three files count as changed there
  await (await inDocumentMenu(page, `[data-repo-export="${repo.fullName}"]`)).click()
  const exporting = dialog(page, 'spec-export')
  await expect(exporting).toBeVisible()
  await expect(exporting.locator('[data-export-base]')).toHaveValue('main')
  await expectNoSeriousViolations(page)
  await exporting.locator('[data-export-start]').click()
  const problem = exporting.locator('[data-repo-problem="export"]')
  await expect(problem).toHaveAttribute('data-problem-key', 'specs.repo.errors.repositoryChanged')
  await expect(problem.locator('[data-problem-paths] li')).toHaveText(['.nexgile/specs/demo/design.md', '.nexgile/specs/demo/requirements.md', '.nexgile/specs/demo/tasks.md'])
  await expect(exporting.locator('[data-export-overwrite]')).toBeVisible()
  await exporting.locator('[data-export-import-first]').click()

  // Import first: this spec's folder, three conflicts
  const importing = dialog(page, 'spec-import')
  await expect(importing).toBeVisible()
  await expect(importing.locator('[data-import-scope="spec"]')).toBeChecked()
  await importing.locator('[data-import-preview]').click()
  await expect(importing.locator('[data-import-file]')).toHaveCount(3)
  await expect(importing.locator('[data-import-status="conflict"]')).toHaveCount(3)
  await expectNoSeriousViolations(page)
  // Apply without a resolution names what is left
  await importing.locator('[data-import-apply]').click()
  await expect(importing.locator('[data-repo-problem="unresolved"] [data-problem-paths] li')).toHaveCount(3)
  const conflictOf = (file: string) => importing.locator(`[data-conflict-file=".nexgile/specs/demo/${file}"]`)
  await conflictOf('requirements.md').locator('[data-conflict-take="theirs"]').click()
  await conflictOf('design.md').locator('[data-conflict-take="mine"]').click()
  await conflictOf('tasks.md').locator('[data-conflict-take="mine"]').click()
  await expect(conflictOf('requirements.md').locator('[data-conflict-take="theirs"]')).toHaveAttribute('aria-pressed', 'true')
  await importing.locator('[data-import-apply]').click()
  await expect(importing.locator('[data-import-applied]')).toHaveText(en('specs.repo.import.applied_other', { count: 3 }))
  await importing.locator('[data-import-close]').click()
  // "Take theirs": exactly the repository's text
  expect(await storedMarkdown(team, requirementsId)).toBe(readFileSync(join(FIXTURE, 'requirements.md'), 'utf8'))

  // Export again: a pull request
  await (await inDocumentMenu(page, `[data-repo-export="${repo.fullName}"]`)).click()
  await exporting.locator('[data-export-start]').click()
  const done = exporting.locator('[data-export-done]')
  await expect(done).toBeVisible({ timeout: 60_000 })
  const number = Number(await done.getAttribute('data-export-done'))
  await expect(done.locator('[data-export-pr-link]')).toHaveAttribute('href', new RegExp(`/${repo.fullName}/pull/${number}$`))
  const pulls = await fakeGithub.pullRequests(repo.fullName)
  expect(pulls.filter((p) => p.state === 'open').map((p) => p.number)).toEqual([number])
  expect(pulls[0]!.head.ref).toMatch(/^nexgile\/specs\/rs-\d{8}-\d{4}$/)
  await exporting.locator('[data-export-close]').click()
  await expect(row.locator(`[data-pull-request="${number}"]`)).toHaveText(en('specs.repo.status.pullRequest', { number }))

  // The merge: main holds the files, and the spec is in sync with main. The page reads the status when it loads, so
  // each load first shows the row, then the status has 2 s: in CI's WebKit a reload took 4 to 5 s to show the row, so
  // with 2 s for both the page said "In sync" each time just after the check had given up (trace of 20 Dec)
  await fakeGithub.mergePullRequest(repo.fullName, number)
  await expect(async () => {
    await page.reload()
    await expect(row).toBeVisible({ timeout: 15_000 })
    await expect(row.locator('[data-repo-status="inSync"]')).toContainText('In sync with main at', { timeout: 2_000 })
  }).toPass({ timeout: 60_000 })

  // Download spec
  const download = page.waitForEvent('download')
  await (await specDownload(page)).click()
  expect((await download).suggestedFilename()).toBe('demo.zip')

  // A tick on main imports as task states only
  const tasks = await storedMarkdown(team, tasksId)
  expect(tasks).toBe(TASKS)
  await fakeGithub.pushCommit(repo.fullName, { '.nexgile/specs/demo/tasks.md': tasks.replace('- [ ] 1. Build', '- [x] 1. Build') }, 'Conductor: task 1 done')
  await (await inDocumentMenu(page, `[data-repo-import="${repo.fullName}"]`)).click()
  await importing.locator('[data-import-preview]').click()
  await expect(importing.locator('[data-import-file=".nexgile/specs/demo/tasks.md"]')).toHaveAttribute('data-import-status', 'tasks_status_only')
  await importing.locator('[data-import-apply]').click()
  await expect(importing.locator('[data-import-applied]')).toBeVisible()
  await importing.locator('[data-import-close]').click()
  expect(await storedMarkdown(team, tasksId)).toContain('- [x] 1. Build the sign-in link')
})

test('the export forgets the refusal of one repository, and its offer to overwrite, once another repository, branch or set of documents is asked for', async ({ page, browser, specsTeam, fakeGithub, consoleGuard }) => {
  test.setTimeout(120_000)
  consoleGuard.allow(/\/spec-projects\/[^/]+\/exports$/)
  const team = await specsTeam(browser, [])
  const installed = await fakeGithub.installApp(team.org, { repositories: ['specs-demo', 'hello-world'] })
  const { project, repo } = await setUp(team, installed, 'RF')
  const other = installed.repositories.find((r) => r.fullName.endsWith('/hello-world'))!
  await clientOf(team).call('specs.repositories.connect', { params: { orgId: team.orgId, projectId: project.id }, body: { gitRepositoryId: other.id } })
  // the page of the requirements: the first page of a project of before, a place of its own on the new screens
  await page.goto(`${specsPaths.project(team.orgSlug, 'RF')}${HAS_NEW_SCREENS ? '/requirements' : ''}`)
  await pressTool(page, '[data-project-export]')
  const exporting = dialog(page, 'spec-export')
  const problem = exporting.locator('[data-repo-problem="export"]')
  const overwrite = exporting.locator('[data-export-overwrite]')
  const refused = async () => {
    await exporting.locator('[data-export-repository]').selectOption({ label: repo.fullName })
    await exporting.locator('[data-export-base]').fill('main')
    await exporting.locator('[data-export-start]').click()
    await expect(problem).toHaveAttribute('data-problem-key', 'specs.repo.errors.repositoryChanged')
    await expect(overwrite).toBeVisible()
  }
  for (const change of [
    () => exporting.locator('[data-export-repository]').selectOption({ label: other.fullName }),
    () => exporting.locator('[data-export-base]').fill('release'),
    () => exporting.locator('[data-export-project-docs]').click(),
  ]) {
    await refused()
    await change()
    await expect(problem).toHaveCount(0)
    await expect(overwrite).toHaveCount(0)
    await expect(exporting.locator('[data-export-start]')).toHaveText(en('specs.repo.export.start'))
  }
})

test('an import finds a design document in the folder that is named, says why the file of a deleted document stays out, and takes the rest', async ({ page, browser, specsTeam, fakeGithub }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [])
  const installed = await fakeGithub.installApp(team.org, { repositories: ['specs-demo'] })
  const { project, repo } = await setUp(team, installed, 'RD')
  const client = clientOf(team)
  const tech = await client.call('specs.projectDocs.create', { params: { orgId: team.orgId, projectId: project.id }, body: { kind: 'steering', name: 'tech', title: 'Tech' } })
  await client.call('specs.projectDocs.delete', { params: { orgId: team.orgId, documentId: tech.id } })
  await fakeGithub.pushCommit(
    repo.fullName,
    {
      'docs/architecture/ledger.md': '---\nkind: system-design\nscope: service\n---\n\n# How money moves\n\nTwice a day.\n',
      'docs/architecture/readme.md': '# Read me\n',
      '.nexgile/steering/tech.md': '# Tech\n',
      '.nexgile/steering/zeta.md': '# The last words\n',
    },
    'Documents',
  )
  await page.goto(`${specsPaths.project(team.orgSlug, 'RD')}${HAS_NEW_SCREENS ? '/requirements' : ''}`)
  await pressTool(page, '[data-project-import]')
  const importing = dialog(page, 'spec-import')
  await expect(importing.getByText(en('specs.repo.import.foldersHint'))).toBeVisible()
  await importing.locator('[data-import-folders]').fill('/docs/architecture/\n.nexgile/steering')
  await importing.locator('[data-import-preview]').click()
  const status = (path: string) => importing.locator(`[data-import-file="${path}"]`)
  await expect(status('docs/architecture/ledger.md')).toHaveAttribute('data-import-status', 'new')
  await expect(status('.nexgile/steering/zeta.md')).toHaveAttribute('data-import-status', 'new')
  await expect(status('.nexgile/steering/tech.md')).toHaveAttribute('data-import-status', 'refused')
  await expect(status('.nexgile/steering/tech.md')).toContainText(en('specs.repo.import.refusal.nameReservedDocument'))
  // a file that is no document of ours is no news
  await expect(status('docs/architecture/readme.md')).toHaveCount(0)
  await expectNoSeriousViolations(page)
  await importing.locator('[data-import-apply]').click()
  await expect(importing.locator('[data-import-applied]')).toBeVisible()
  await importing.locator('[data-import-close]').click()

  // each is called by its heading, and the design knows its file
  await page.goto(`${specsPaths.project(team.orgSlug, 'RD')}/design/ledger`)
  await expect(page.getByRole('heading', { level: 1, name: 'How money moves' }).first()).toBeVisible()
  const named = async (kind: 'system_design' | 'steering') => (await client.call('specs.projectDocs.list', { params: { orgId: team.orgId, projectId: project.id }, query: { kind } })).items.map((d) => [d.name, d.title, d.design?.exportPath ?? null])
  expect(await named('system_design')).toEqual([['ledger', 'How money moves', 'docs/architecture/ledger.md']])
  expect(await named('steering')).toContainEqual(['zeta', 'The last words', null])
})

test('an Editor may export but not import; a Viewer may only download', async ({ browser, specsTeam, fakeGithub }) => {
  const team = await specsTeam(browser, [
    { email: 'editor@acme.test', orgRole: 'editor' },
    { email: 'viewer@acme.test', orgRole: 'viewer' },
  ])
  const installed = await fakeGithub.installApp(team.org, { repositories: ['specs-demo'] })
  const { project, repo } = await setUp(team, installed, 'RR')
  await addProjectMember(team, project.id, 'editor@acme.test', 'editor')
  await addProjectMember(team, project.id, 'viewer@acme.test', 'viewer')

  const editor = team.people['editor@acme.test']!.page
  await openSpec(editor, team, 'RR', 'demo', 'requirements')
  const editorRow = editor.locator(`[data-repo-row="${repo.fullName}"]`)
  await expect.poll(() => isInDocumentMenu(editor, `[data-repo-export="${repo.fullName}"]`)).toBe(true)
  expect(await isInDocumentMenu(editor, `[data-repo-import="${repo.fullName}"]`)).toBe(false)

  const viewer = team.people['viewer@acme.test']!.page
  await openSpec(viewer, team, 'RR', 'demo', 'requirements')
  await showTab(viewer, 'history')
  await expect(viewer.locator(`[data-repo-row="${repo.fullName}"]`)).toBeVisible()
  expect(await isInDocumentMenu(viewer, '[data-repo-export], [data-repo-import]')).toBe(false)
  expect(ARCHIVE_WORDS).toContain(await (await specDownload(viewer)).innerText())
})
