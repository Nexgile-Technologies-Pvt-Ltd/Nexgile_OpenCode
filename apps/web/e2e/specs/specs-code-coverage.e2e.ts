/**
 * BRN-2.1's Code coverage panel on the local stack (a fresh organisation per test, SPC-16's `specsTeam`, and WEB-04's
 * `fakeGithub.installApp` with a copy of `specs-demo`, to which the test pushes three areas `src/a`, `src/b`, `src/c`,
 * an image and a dependency folder).
 *
 * - A design document links `src/a` (the first run on area A): the panel shows 2 of 9 files covered by 1 document, the
 *   folders with their counts, and `src/b` and `src/c` by name; the image and `node_modules` are not counted; the
 *   numbers are the route's (the agent's `get_code_coverage` answers the same: coverage.integration.ts). A second
 *   document links `src/b` (a run on area B): Refresh, by keyboard, shows 5 of 9 by 2 documents and only `src/c`.
 *   A Viewer sees the same panel. axe finds no serious issue; at 320 px nothing scrolls sideways.
 * - A read that fails shows the problem and Try again; the kill switch `specs.repo_sync` off for the organisation: the
 *   panel says coverage is paused; on again, it counts.
 * - A project without a repository says how to connect one.
 */
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { setFlag } from '../support/admin.ts'
import { clientOf, createProject, expect, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { caretAtEndOf, seedDocument, untilStored } from './support/spec-editor.ts'

const VIEWER = 'coverage-viewer@coverage.test'

const AREAS: Record<string, string> = {
  'src/a/one.ts': 'export const one = 1\n',
  'src/a/two.ts': 'export const two = 2\n',
  'src/b/one.ts': 'export const one = 1\n',
  'src/b/two.ts': 'export const two = 2\n',
  'src/b/three.ts': 'export const three = 3\n',
  'src/c/one.ts': 'export const one = 1\n',
  'assets/logo.png': 'not a picture',
  'node_modules/left-pad/index.js': 'module.exports = 1\n',
}

const designPage = (team: SpecsTeam, key: string) => `${specsPaths.project(team.orgSlug, key)}/design`
const panel = (page: Page) => page.locator('[data-code-coverage]')
const repoCard = (page: Page) => panel(page).locator('[data-coverage-repo$="/specs-demo"]')

/** A project with the account's copy of specs-demo connected, and the three areas pushed to it. */
async function setUp(team: SpecsTeam, fake: { installApp(org: SpecsTeam['org'], o: { repositories: string[] }): Promise<{ repositories: Array<{ id: string; fullName: string }> }>; pushCommit(repo: string, files: Record<string, string>, message: string): Promise<string> }, key: string) {
  const installed = await fake.installApp(team.org, { repositories: ['specs-demo'] })
  const repo = installed.repositories.find(r => r.fullName.endsWith('/specs-demo'))!
  await fake.pushCommit(repo.fullName, AREAS, 'Three areas')
  const project = await createProject(team, { name: `Coverage ${key}`, key, visibility: 'organisation' })
  await clientOf(team).call('specs.repositories.connect', { params: { orgId: team.orgId, projectId: project.id }, body: { gitRepositoryId: repo.id } })
  return { project, repo }
}

/**
 * A system design document whose text links `area`, saved through the editor so its links are stored (a seeded text is
 * stored without them until someone edits it): the area's run writing its document.
 */
async function areaDoc(page: Page, team: SpecsTeam, projectId: string, key: string, area: string): Promise<void> {
  const name = `area-${area}`
  const doc = await clientOf(team).call('specs.projectDocs.create', { params: { orgId: team.orgId, projectId }, body: { kind: 'system_design', name, title: `Area ${area}`, scope: 'module' } })
  await seedDocument(team, doc.id, `# Area ${area}\n\n## Code\n\nThe area's code: #[[folder:src/${area}]]\n\nDone.\n`)
  await page.goto(`${designPage(team, key)}/${name}`)
  await expect(page.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
  await caretAtEndOf(page, 'Done.')
  await page.keyboard.type(' Checked.')
  await untilStored(team, doc.id, md => md.includes('Done. Checked.'), `area ${area}'s edit`)
}

test('the panel counts what the documents link: area A leaves B and C uncovered by name, area B leaves C; Refresh by keyboard; a Viewer; 320 px', async ({ page, browser, specsTeam, fakeGithub }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
  const { project } = await setUp(team, fakeGithub, 'CC')
  await areaDoc(page, team, project.id, 'CC', 'a')

  // the route's numbers once the links are stored (README.md, package.json, src/todo.ts and the six area files)
  const client = clientOf(team)
  await expect
    .poll(async () => (await client.call('specs.designDocs.coverage', { params: { orgId: team.orgId, projectId: project.id } })).repositories[0]?.covered, { timeout: 30_000 })
    .toBe(2)
  const route = await client.call('specs.designDocs.coverage', { params: { orgId: team.orgId, projectId: project.id } })
  expect(route.repositories[0]).toMatchObject({ files: 9, covered: 2, documents: 1, uncovered: ['src/b', 'src/c'], error: null })

  await page.goto(designPage(team, 'CC'))
  const card = repoCard(page)
  await expect(card.locator('[data-coverage-summary]')).toHaveAttribute('data-coverage-summary', '2/9/1')
  await expect(card.locator('[data-coverage-summary]')).toHaveText('2 of 9 files covered (22%). Documents that cover them: 1.')
  // the same rows as the route
  const rows = await card.locator('[data-coverage-folder]').evaluateAll(els => els.map(e => `${e.getAttribute('data-coverage-folder')}=${e.getAttribute('data-coverage-counts')}`))
  expect(rows).toEqual(['=0/2', ...route.repositories[0]!.folders.map(f => `${f.path}=${f.covered}/${f.files}`)])
  expect(rows).toEqual(['=0/2', 'src=2/7', 'src/a=2/2', 'src/b=0/3', 'src/c=0/1'])
  await expect(card.locator('[data-coverage-uncovered]')).toHaveAttribute('data-coverage-uncovered', 'src/b src/c')
  await expectNoSeriousViolations(page)
  await panel(page).screenshot({ path: test.info().outputPath('coverage-area-a.png') })

  // a run on area B adds its document; Refresh, by keyboard
  const other = await browser.newPage()
  try {
    await other.context().addCookies(await page.context().cookies())
    await areaDoc(other, team, project.id, 'CC', 'b')
  } finally {
    await other.close()
  }
  await expect
    .poll(async () => (await client.call('specs.designDocs.coverage', { params: { orgId: team.orgId, projectId: project.id } })).repositories[0]?.covered, { timeout: 30_000 })
    .toBe(5)
  const refresh = panel(page).locator('[data-coverage-refresh]')
  await refresh.focus()
  await page.keyboard.press('Enter')
  await expect(card.locator('[data-coverage-summary]')).toHaveAttribute('data-coverage-summary', '5/9/2')
  await expect(card.locator('[data-coverage-uncovered]')).toHaveAttribute('data-coverage-uncovered', 'src/c')
  await expect(refresh).toBeEnabled()

  // a Viewer sees the same panel
  const viewer = team.people[VIEWER]!.page
  await viewer.goto(designPage(team, 'CC'))
  await expect(repoCard(viewer).locator('[data-coverage-summary]')).toHaveAttribute('data-coverage-summary', '5/9/2')

  // 320 px: nothing scrolls sideways
  await page.setViewportSize({ width: 320, height: 800 })
  await page.reload()
  await expect(card.locator('[data-coverage-summary]')).toHaveAttribute('data-coverage-summary', '5/9/2')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  await panel(page).screenshot({ path: test.info().outputPath('coverage-320.png') })
})

test('a failed read offers to try again; the kill switch off says coverage is paused; a project without a repository says how to connect one', async ({ page, browser, specsTeam, fakeGithub, consoleGuard }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [])
  const { project } = await setUp(team, fakeGithub, 'CP')
  const bare = await createProject(team, { name: 'No repository', key: 'CN', visibility: 'organisation' })
  await page.goto(designPage(team, 'CN'))
  await expect(panel(page).locator('[data-coverage-repos="0"]')).toContainText('No repository is connected to this project')
  await expect(panel(page).locator('[data-coverage-repos="0"] a')).toHaveAttribute('href', `${specsPaths.settings(team.orgSlug, 'CN', 'repositories')}`)
  expect(bare.id).toBeTruthy()

  // the read fails: the panel says so and Try again reads it again
  consoleGuard.allow(/code-coverage/)
  await page.route('**/code-coverage', route => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'unavailable', message: 'Down for the test', requestId: 'req_e2e_503' } }) }))
  await page.goto(designPage(team, 'CP'))
  const problem = panel(page).locator('[data-specs-problem]')
  await expect(problem).toBeVisible()
  await page.unroute('**/code-coverage')
  await problem.getByRole('button').click()
  await expect(repoCard(page).locator('[data-coverage-summary]')).toHaveAttribute('data-coverage-summary', '0/9/0')

  const client = clientOf(team)
  await setFlag('specs.repo_sync', '--deny-org', team.orgSlug)
  try {
    await expect.poll(async () => (await client.call('specs.designDocs.coverage', { params: { orgId: team.orgId, projectId: project.id } })).paused, { timeout: 30_000 }).toBe(true)
    await page.goto(designPage(team, 'CP'))
    await expect(panel(page).locator('[data-coverage-paused]')).toHaveText('Code coverage is paused while repository sync is switched off for this organisation.')
    await expectNoSeriousViolations(page)
  } finally {
    await setFlag('specs.repo_sync', '--remove-deny-org', team.orgSlug)
  }
  await expect.poll(async () => (await client.call('specs.designDocs.coverage', { params: { orgId: team.orgId, projectId: project.id } })).paused, { timeout: 30_000 }).toBe(false)
  await page.reload()
  await expect(repoCard(page).locator('[data-coverage-summary]')).toHaveAttribute('data-coverage-summary', '0/9/0')
  await expect(repoCard(page).locator('[data-coverage-uncovered]')).toHaveAttribute('data-coverage-uncovered', 'src')
})
