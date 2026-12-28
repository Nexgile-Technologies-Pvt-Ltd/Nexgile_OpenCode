/**
 * RPO-6 on the local stack: a repository with more files than its workspace has room to index, in the project's settings
 * ("Folders to index first"), on the Design page and in the workspaces' Code index dialog (a fresh organisation, a copy of
 * `specs-demo` to which the test pushes 21,002 small files, most of them nine folders deep).
 *
 * What the runner indexed is written into the platform's row, as a runner on a small workspace says it: a real one needs
 * 50,000 files of real size to be full (docs/cloud/code-index.md, "Memory and time", has it measured), and the index
 * itself is tested with 90,000 files beside its code.
 *
 * - Before a workspace indexed it the setting says so, a small repository says that all files have room. Then the numbers
 *   and the proposal; **Add all**, order by keyboard with the focus going along, a folder by its path, what is refused
 *   and why, **Save folders** once for a double click, the page loaded again; axe and 320 px.
 * - Two tabs: the later save overwrites nothing until the person saves again.
 * - The Design page and the dialog say how much is indexed, chosen by area; an Editor sees no link to the setting.
 * - An Editor and a Viewer read the list by the route and get 403 for a change; the kill switch keeps the list.
 */
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { platformScript, setFlag } from '../support/admin.ts'
import { runnerContainers } from '../support/runners.ts'
import { en } from '../support/session-checks.ts'
import { createSettledWorkspace, deleteWorkspaces } from '../support/workspace.ts'
import { clientOf, createProject, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const EDITOR = 'areas-editor@areas.test'
const VIEWER = 'areas-viewer@areas.test'
const KEY = 'CA'

const PARTS = ['billing', 'claims', 'orders'] as const
const IN_EACH = 7_000
const folderOf = (part: string) => `systems/${part}/server/src/main/java/com/example/${part}`
const FILES: Record<string, string> = {
  'README.md': '# A large system\n',
  'docs/überblick/索引.md': '# Overview\n',
  ...Object.fromEntries(PARTS.flatMap(part => Array.from({ length: IN_EACH }, (_, i) => [`${folderOf(part)}/${part}${i}.java`, `class ${part}${i} {}\n`]))),
}
const TOTAL = 21_002

const card = (page: Page) => page.locator('[data-code-areas]')
const row = (page: Page, folder: string) => card(page).locator(`[data-code-area="${folder}"]`)
const list = (page: Page) => card(page).locator('[data-code-area]').evaluateAll(rows => rows.map(r => (r as HTMLElement).dataset.codeArea))
const settings = (team: SpecsTeam) => specsPaths.settings(team.orgSlug, KEY, 'repositories')
const design = (team: SpecsTeam) => `${specsPaths.project(team.orgSlug, KEY)}/design`

/** What the workspace's runner said of its index last. */
const reported = (workspaceId: string, status: Record<string, unknown>, changes: Array<{ folder: string; changes: number }>) => {
  const kept = { state: 'ready', chunkCount: 27_000, symbolCount: 9_000, truncated: true, fileTotal: TOTAL, lastError: null, leftOut: null, commit: 'a'.repeat(40), updatedAt: Date.now(), ...status }
  return platformScript(['-e', `const sql = new Bun.SQL(process.env.DATABASE_URL, { max: 1 }); await sql\`update workspace_repositories set index_status = \${JSON.stringify(${JSON.stringify(kept)})}::text::jsonb, index_changes = \${JSON.stringify(${JSON.stringify(changes)})}::text::jsonb, index_commit = \${'a'.repeat(40)}, index_updated_at = now() where workspace_id = \${${JSON.stringify(workspaceId)}}\`; await sql.end()`])
}

test.afterEach(async ({ org }) => {
  await deleteWorkspaces(org)
})

test('a repository with more files than there is room for: the numbers, the proposal, the order, refusals, two tabs, the Design page, the dialog, roles and the switch', async ({ page, browser, specsTeam, fakeGithub, consoleGuard }) => {
  test.setTimeout(420_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const installed = await fakeGithub.installApp(team.org, { repositories: ['specs-demo', 'hello-world'] })
  const [repo, small] = [installed.repositories.find(r => r.fullName.endsWith('/specs-demo'))!, installed.repositories.find(r => r.fullName.endsWith('/hello-world'))!]
  await fakeGithub.pushCommit(repo.fullName, FILES, 'A large system', { replace: true })
  const project = await createProject(team, { name: 'Areas', key: KEY, visibility: 'organisation' })
  const client = clientOf(team)
  const params = { orgId: team.orgId, projectId: project.id }
  const connected = await client.call('specs.repositories.connect', { params, body: { gitRepositoryId: repo.id } })
  await expect.poll(async () => (await client.call('specs.designDocs.coverage', { params })).repositories[0]!.files, { timeout: 90_000, intervals: [2_000] }).toBe(TOTAL)

  // no workspace has read it
  await openShown(page, team, settings(team), card(page).locator('[data-code-areas-index]'))
  await expect(card(page).locator('[data-code-areas-index]')).toHaveText('This repository has 21,002 files of code. No workspace has indexed it yet.')
  await expect(card(page).locator('[data-code-areas-empty]')).toHaveText('No folder comes first: the files nearest the root are indexed first.')

  const workspace = await createSettledWorkspace(team.org, { name: 'large', repositoryIds: [repo.id] })
  if (runnerContainers()) {
    // its runner has room for all of these small files: stopped, it says nothing more
    await client.call('workspaces.stop', { params: { orgId: team.orgId, workspaceId: workspace.id } })
    await expect.poll(async () => (await client.call('workspaces.get', { params: { orgId: team.orgId, workspaceId: workspace.id } })).workspace.state, { timeout: 120_000, intervals: [1_000] }).toBe('stopped')
  }
  const changes = [{ folder: folderOf('claims'), changes: 900 }, { folder: folderOf('orders'), changes: 40 }]
  await reported(workspace.id, { fileCount: 9_000, areas: [] }, changes)

  // the numbers and the proposal: what changed most first
  await reloadShown(page, team, card(page).locator('[data-code-areas-proposed]'))
  await expect(card(page).locator('[data-code-areas-index]')).toHaveText('9,000 of 21,002 files are indexed: those nearest the root of the repository.')
  await expect(card(page).locator('[data-code-area-proposed]')).toHaveText([/^systems\/claims\/.*7,000 files\. Changes in the last year: 900\./, /^systems\/orders\/.*7,000 files\. Changes in the last year: 40\./])
  await expectNoSeriousViolations(page)
  await card(page).screenshot({ path: test.info().outputPath('code-areas-proposed.png') })

  // Add all, then the order by keyboard: the pressed button goes along with its folder
  const writes: string[] = []
  page.on('request', request => {
    if (request.method() === 'PUT' && request.url().endsWith('/code-areas')) writes.push(request.postData() ?? '')
  })
  await card(page).getByRole('button', { name: 'Add all' }).click()
  const [claims, orders, billing] = [folderOf('claims'), folderOf('orders'), folderOf('billing')]
  expect(await list(page)).toEqual([claims, orders])
  await expect(card(page).locator('[data-code-area-proposed]')).toHaveCount(0)
  await expect(card(page).locator('[data-code-areas-over]')).toHaveText('These folders have 14,000 files, and there is room for about 9,000. The last ones are indexed only in part, or not at all.')
  await page.getByRole('button', { name: `Move ${orders} up` }).focus()
  await page.keyboard.press('Enter')
  expect(await list(page)).toEqual([orders, claims])
  await expect(page.getByRole('button', { name: `Move ${orders} down` })).toBeFocused()
  await page.keyboard.press('Space')
  expect(await list(page)).toEqual([claims, orders])
  await expect(page.getByRole('button', { name: `Move ${orders} up` })).toBeFocused()
  await page.getByRole('button', { name: `Take ${orders} off the list` }).click()
  await expect(card(page).getByLabel('Add another folder')).toBeFocused()

  // by its path: nothing, one that is on the list, then one that is not there
  const path = card(page).getByLabel('Add another folder')
  await path.press('Enter')
  await expect(card(page)).toContainText('Enter a folder of the repository, such as src/billing.')
  await path.fill(` ./${claims}/ `)
  await path.press('Enter')
  await expect(card(page)).toContainText('This folder is on the list already.')
  // no folder of any repository: refused where it is typed
  await path.fill('../etc')
  await path.press('Enter')
  await expect(card(page)).toContainText('Enter a folder of the repository, such as src/billing.')
  await expect(row(page, '../etc')).toHaveCount(0)
  consoleGuard.allow(/code-areas/)
  const save = card(page).locator('[data-code-areas-save]')
  const problem = card(page).locator('[data-specs-problem]')
  for (const [typed, said] of [
    ['systems/Claims', 'Nothing was saved: the default branch has no folder systems/Claims. Names are case-sensitive.'],
    ['node_modules/left-pad', 'Nothing was saved: files in node_modules/left-pad are never read, so it cannot come first.'],
  ] as const) {
    await path.fill(typed)
    await path.press('Enter')
    await expect(row(page, typed)).toContainText('Not saved yet')
    await save.click()
    await expect(problem).toContainText(said)
    await page.getByRole('button', { name: `Take ${typed} off the list` }).click()
    await expect(problem).toHaveCount(0)
  }
  // a folder in another script, and a double click saves once
  await path.fill('docs/überblick')
  await path.press('Enter')
  writes.length = 0
  await save.dblclick()
  const notice = card(page).locator('[data-code-areas-notice]')
  await expect(notice).toHaveText('Saved. Each workspace indexes these folders first at its next refresh, which takes some minutes.')
  await expect(notice).toBeFocused()
  expect(writes).toEqual([JSON.stringify({ folders: [claims, 'docs/überblick'], previous: [] })])
  await expect(card(page).locator('[data-code-areas-unsaved]')).toHaveCount(0)
  await reloadShown(page, team, row(page, claims))
  expect(await list(page)).toEqual([claims, 'docs/überblick'])
  await expect(card(page).locator('[data-code-areas-index]')).toHaveText('9,000 of 21,002 files are indexed. The workspace follows this list at its next refresh.')

  // the workspace followed; the list on a phone's width
  await reported(workspace.id, { fileCount: 9_000, areas: [{ folder: claims, open: false, files: 7_000, indexed: 7_000 }, { folder: 'docs/überblick', open: false, files: 1, indexed: 1 }, { folder: orders, open: true, files: 7_000, indexed: 1_990 }] }, changes)
  await page.setViewportSize({ width: 320, height: 800 })
  await reloadShown(page, team, row(page, claims))
  await expect(card(page).locator('[data-code-areas-index]')).toHaveText('9,000 of 21,002 files are indexed, chosen by area.')
  await expect(row(page, claims)).toContainText('7,000 files, all indexed')
  await expect(row(page, 'docs/überblick')).toContainText('1 file, indexed')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  await card(page).screenshot({ path: test.info().outputPath('code-areas-320.png') })
  await page.setViewportSize({ width: 1280, height: 800 })

  // two tabs: the later one overwrites nothing until its person says so
  const second = await page.context().newPage()
  await openShown(second, team, settings(team), row(second, claims))
  await page.getByRole('button', { name: 'Take docs/überblick off the list' }).click()
  await save.click()
  await expect(notice).toHaveText(/^Saved\./)
  await second.getByLabel('Add another folder').fill(billing)
  await second.getByLabel('Add another folder').press('Enter')
  await second.locator('[data-code-areas-save]').click()
  const theirs = second.locator('[data-code-areas-notice]')
  await expect(theirs).toHaveText(`Somebody saved another list meanwhile: ${claims}. Yours is still here. Save it to replace theirs, or discard your changes to keep theirs.`)
  await expect(theirs).toBeFocused()
  expect(await list(second)).toEqual([claims, 'docs/überblick', billing])
  await second.locator('[data-code-areas-save]').click()
  await expect(theirs).toHaveText(/^Saved\./)
  await second.close()
  await reloadShown(page, team, row(page, billing))
  expect(await list(page)).toEqual([claims, 'docs/überblick', billing])

  // the Design page: how much the code search has, with the link for who may change it
  const part = (p: Page) => p.locator('[data-coverage-partly-indexed]')
  await openShown(page, team, `${design(team)}?view=text`, part(page))
  await expect(page.locator('[data-coverage-summary]')).toHaveAttribute('data-coverage-summary', `0/${TOTAL}/0`)
  await expect(part(page)).toContainText('The code search has 9,000 of 21,002 files, chosen by area:')
  await expect(part(page).locator('[data-indexed-area]')).toHaveText([`${claims}: 7,000 files, all indexed`, 'docs/überblick: 1 file, indexed', `${orders}: 1,990 of 7,000 files indexed (added while a run works on it)`])
  await expect(part(page)).toContainText('The agent reads the other files by their path.')
  await expectNoSeriousViolations(page)
  await part(page).screenshot({ path: test.info().outputPath('code-areas-design.png') })
  await part(page).getByRole('link', { name: 'Choose the folders to index first' }).click()
  await expect(page).toHaveURL(/\/settings\/repositories#code-areas$/)
  await expect(page.getByRole('heading', { name: 'Folders to index first' })).toBeFocused()
  const editor = team.people[EDITOR]!
  await openShown(editor.page, team, `${design(team)}?view=text`, part(editor.page))
  await expect(part(editor.page)).toContainText('chosen by area')
  await expect(part(editor.page).locator('a')).toHaveCount(0)

  // the Code index dialog of the workspaces
  await page.goto(`/o/${team.orgSlug}/settings/workspaces`)
  await page.locator(`[data-settings-table="workspaces"] [data-row-key="${workspace.id}"]`).getByRole('button', { name: en('specs.codeIndex.controlOf', { name: workspace.name }) }).click()
  const line = page.locator(`dialog[data-settings-dialog="code-index"] [data-code-index-repository="${repo.fullName}"]`)
  await expect(line.locator('[data-code-index-line]')).toHaveText(/^Ready, 9,000 of 21,002 files, chosen by area, at aaaaaaa, updated /)
  await expect(line.locator('[data-indexed-area]')).toHaveCount(3)
  await expectNoSeriousViolations(page)
  await line.screenshot({ path: test.info().outputPath('code-areas-dialog.png') })

  // an Editor and a Viewer read the list by the route and cannot change it
  const url = `/api/v1/orgs/${team.orgId}/spec-projects/${project.id}/repositories/${connected.id}/code-areas`
  for (const person of [editor, team.people[VIEWER]!]) {
    expect((await person.page.request.get(url)).status()).toBe(200)
    const refused = await clientOf(team, person).call('specs.codeAreas.set', { params: { ...params, repositoryId: connected.id }, body: { folders: [], previous: [claims, 'docs/überblick', billing] } }).then(() => null, (e: { status: number }) => e.status)
    expect(refused).toBe(403)
  }

  // a second, small repository: each one opens by itself, and nothing has to come first in it
  await client.call('specs.repositories.connect', { params, body: { gitRepositoryId: small.id } })
  const cardOf = (fullName: string) => card(page).locator(`[data-code-areas-of="${fullName}"]`)
  await openShown(page, team, settings(team), cardOf(small.fullName))
  await expect(card(page).locator('[data-code-area]')).toHaveCount(0)
  await cardOf(small.fullName).getByRole('button', { name: `Show folders of ${small.fullName} to index first` }).click()
  await expect(cardOf(small.fullName).locator('[data-code-areas-index]')).toHaveText(/^This repository has \d+ files? of code\. There is room for (all of them|it), so no folder has to come first\.$/)
  await expect(cardOf(small.fullName).locator('[data-code-areas-form]')).toHaveCount(0)

  // the switch off: the list stays and nothing can be changed
  await setFlag('specs.code_areas', '--deny-org', team.orgSlug)
  try {
    await expect.poll(async () => (await client.call('specs.codeAreas.get', { params: { ...params, repositoryId: connected.id } })).enabled, { timeout: 30_000 }).toBe(false)
    await reloadShown(page, team, cardOf(repo.fullName))
    await cardOf(repo.fullName).getByRole('button', { name: `Show folders of ${repo.fullName} to index first` }).click()
    await expect(row(page, billing)).toBeVisible()
    await expect(card(page)).toContainText('Choosing the folders to index first is turned off for now. The list is kept.')
    await expect(card(page).locator('[data-code-areas-form], [data-code-area-remove], [data-code-areas-proposed]')).toHaveCount(0)
  } finally {
    await setFlag('specs.code_areas', '--remove-deny-org', team.orgSlug)
  }
})
