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
 * - What is not counted (CIX-1): the image, the dependency folder and the project's own documents are named under the bar
 *   with their numbers, the route's; Show files, by keyboard, names them. A repository of 40 `.xyz` files says "0 files
 *   counted, 40 of unknown type", never a percentage; with a share, a note beside it; of more types than fit, the rest is
 *   one press away; a name in another script and one that looks like HTML show as text; the files of a row that are
 *   gone, and a read that fails, say so. A person outside the project gets neither the numbers nor the names.
 * - Submodules (RPO-11): the panel names each one that is not read and why; an Owner goes from **Connect** to the project's
 *   repositories and connects one, a Viewer reads who can. Then the link into it is found, its file counts in its own
 *   repository, and the submodule is no longer named as unread. A local path and another host in `.gitmodules` stay refused.
 */
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { setFlag } from '../support/admin.ts'
import { clientOf, createProject, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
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
async function areaDoc(page: Page, team: SpecsTeam, projectId: string, key: string, area: string, link = `#[[folder:src/${area}]]`): Promise<void> {
  const name = `area-${area}`
  const doc = await clientOf(team).call('specs.projectDocs.create', { params: { orgId: team.orgId, projectId }, body: { kind: 'system_design', name, title: `Area ${area}`, scope: 'module' } })
  await seedDocument(team, doc.id, `# Area ${area}\n\n## Code\n\nThe area's code: ${link}\n\nDone.\n`)
  await page.goto(`${designPage(team, key)}/${name}`)
  await expect(page.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
  await caretAtEndOf(page, 'Done.')
  await page.keyboard.type(' Checked.')
  await untilStored(team, doc.id, md => md.includes('Done. Checked.'), `area ${area}'s edit`)
}

test('CIX-2: an older .NET shop: its pages, settings and project files count, the designer file does not, and a link to a page covers it', async ({ page, browser, specsTeam, fakeGithub }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  const shop = (await fakeGithub.installApp(team.org, { repositories: ['dotnet-demo'] })).repositories[0]!
  const project = await createProject(team, { name: 'Shop', key: 'SHP', visibility: 'organisation' })
  const client = clientOf(team)
  await client.call('specs.repositories.connect', { params: { orgId: team.orgId, projectId: project.id }, body: { gitRepositoryId: shop.id } })
  const coverage = async () => (await client.call('specs.designDocs.coverage', { params: { orgId: team.orgId, projectId: project.id } })).repositories[0]!
  await areaDoc(page, team, project.id, 'SHP', 'orders', '#[[file:Shop.Web/Orders/Order.aspx]] and #[[file:Shop.Web/Orders/Order.aspx.designer.vb]]')
  await expect.poll(async () => (await coverage()).covered, { timeout: 30_000 }).toBe(1)
  expect(await coverage()).toMatchObject({ files: 23, covered: 1, leftOut: { files: 1, groups: [{ reason: 'generated', label: null, files: 1 }] }, error: null })
  await page.goto(`${designPage(team, 'SHP')}?view=text`)
  await expect(panel(page).locator('[data-left-out-row]')).toContainText('1 generated')
  await page.setViewportSize({ width: 320, height: 800 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
})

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

  await page.goto(`${designPage(team, 'CC')}?view=text`)
  const card = repoCard(page)
  await expect(card.locator('[data-coverage-summary]')).toHaveAttribute('data-coverage-summary', '2/9/1')
  await expect(card.locator('[data-coverage-summary]')).toHaveText('2 of 9 files covered (22%). Documents that cover them: 1.')
  // the same rows as the route
  const rows = await card.locator('[data-coverage-folder]').evaluateAll(els => els.map(e => `${e.getAttribute('data-coverage-folder')}=${e.getAttribute('data-coverage-counts')}`))
  expect(rows).toEqual(['=0/2', ...route.repositories[0]!.folders.map(f => `${f.path}=${f.covered}/${f.files}`)])
  expect(rows).toEqual(['=0/2', 'src=2/7', 'src/a=2/2', 'src/b=0/3', 'src/c=0/1'])
  await expect(card.locator('[data-coverage-uncovered]')).toHaveAttribute('data-coverage-uncovered', 'src/b src/c')

  // what is not counted, as the route says it; Show files, by keyboard, names the files of a row
  const leftOut = route.repositories[0]!.leftOut!
  expect(leftOut).toEqual({
    files: 5,
    groups: [
      { reason: 'project_document', label: null, files: 3 },
      { reason: 'binary', label: null, files: 1 },
      { reason: 'dependency', label: 'node_modules', files: 1 },
    ],
    asText: [],
    manyUnknown: false,
  })
  await expect(card.locator('[data-coverage-left-out]')).toHaveAttribute('data-coverage-left-out', '5')
  await expect(card.locator('[data-coverage-left-out]')).toContainText('5 files are not counted:')
  await expect(card.locator('[data-coverage-many-unknown]')).toHaveCount(0)
  expect(await card.locator('[data-left-out-row]').evaluateAll(els => els.map(e => e.getAttribute('data-left-out-files')))).toEqual(['3', '1', '1'])
  const libraries = card.locator('[data-left-out-row="dependency:=node_modules"]')
  await expect(libraries).toContainText('1 in node_modules (copied or downloaded libraries)')
  const show = libraries.getByRole('button', { name: 'Show files: 1 in node_modules (copied or downloaded libraries)' })
  await show.focus()
  await page.keyboard.press('Enter')
  await expect(libraries.locator('[data-left-out-names="open"] li')).toHaveText(['node_modules/left-pad/index.js'])
  await expect(libraries.getByRole('button')).toBeFocused()
  await expect(libraries.getByRole('button')).toHaveAttribute('aria-expanded', 'true')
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
  await viewer.goto(`${designPage(team, 'CC')}?view=text`)
  await expect(repoCard(viewer).locator('[data-coverage-summary]')).toHaveAttribute('data-coverage-summary', '5/9/2')

  // 320 px: nothing scrolls sideways
  await page.setViewportSize({ width: 320, height: 800 })
  await page.reload()
  await expect(card.locator('[data-coverage-summary]')).toHaveAttribute('data-coverage-summary', '5/9/2')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  await panel(page).screenshot({ path: test.info().outputPath('coverage-320.png') })
})

test('RPO-11: a submodule nobody connected is named with Connect, by role; connected, a link into it is found and counts in its own repository; hostile addresses are only named; 320 px', async ({ page, browser, specsTeam, fakeGithub }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
  const installed = await fakeGithub.installApp(team.org, { repositories: ['specs-demo', 'hello-world'] })
  const shop = installed.repositories.find(r => r.fullName.endsWith('/specs-demo'))!
  const hello = installed.repositories.find(r => r.fullName.endsWith('/hello-world'))!
  const pinned = await fakeGithub.pushCommit(hello.fullName, { 'src/greet.ts': "export const greet = () => 'hello'\n" }, 'Greet')
  await fakeGithub.pushCommit(
    shop.fullName,
    { '.gitmodules': '[submodule "hello"]\n\tpath = libs/hello\n\turl = ../hello-world.git\n[submodule "disk"]\n\tpath = libs/disk\n\turl = /srv/git/disk\n[submodule "far"]\n\tpath = libs/far\n\turl = https://git.example.test/acme/far.git\n' },
    'Submodules',
    { submodules: { 'libs/hello': pinned, 'libs/disk': 'a'.repeat(40), 'libs/far': 'b'.repeat(40) } },
  )
  const project = await createProject(team, { name: 'Shop', key: 'SUB', visibility: 'organisation' })
  const client = clientOf(team)
  const connect = (id: string) => client.call('specs.repositories.connect', { params: { orgId: team.orgId, projectId: project.id }, body: { gitRepositoryId: id } })
  await connect(shop.id)
  await areaDoc(page, team, project.id, 'SUB', 'hello', '[greet](../../libs/hello/src/greet.ts)')
  const read = async () => (await client.call('specs.designDocs.coverage', { params: { orgId: team.orgId, projectId: project.id } })).repositories

  await page.goto(`${designPage(team, 'SUB')}?view=text`)
  const list = repoCard(page).locator('[data-submodules]')
  await expect(list).toHaveAttribute('data-submodules', '3/3')
  await expect(list.locator('[data-submodule]')).toHaveText([
    /^libs\/disk: its address in \.gitmodules is not a repository that can be connected\.$/,
    /^libs\/far: git\.example\.test\/acme\/far is on another Git host\.$/,
    new RegExp(`^libs/hello: ${hello.fullName} is not connected\\. Connect$`),
  ])
  await expectNoSeriousViolations(page)
  await panel(page).screenshot({ path: test.info().outputPath('submodules-not-connected.png') })
  // a Viewer reads the same, with who can do it instead of the link
  const viewer = team.people[VIEWER]!.page
  await viewer.goto(`${designPage(team, 'SUB')}?view=text`)
  const theirs = repoCard(viewer).locator('[data-submodules]')
  await expect(theirs).toContainText(`${hello.fullName} is not connected.`)
  await expect(theirs).toContainText('A project admin can connect a repository.')
  await expect(theirs.getByRole('link')).toHaveCount(0)
  // 320 px: nothing scrolls sideways
  await page.setViewportSize({ width: 320, height: 800 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  await page.setViewportSize({ width: 1280, height: 800 })

  // by keyboard to the project's repositories, where it is connected
  const go = list.getByRole('link', { name: `Connect ${hello.fullName}` })
  await go.focus()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(new RegExp(`${specsPaths.project(team.orgSlug, 'SUB')}/settings/repositories$`))
  await expect(page.locator('[data-repositories-settings]')).toContainText(shop.fullName)
  await connect(hello.id)
  // the link into it is checked again without an edit, and its file counts in its own repository
  await expect.poll(async () => (await read()).map(r => [r.fullName, r.covered]), { timeout: 90_000, intervals: [2_000] }).toEqual([[shop.fullName, 0], [hello.fullName, 1]])
  await page.goto(`${designPage(team, 'SUB')}?view=text`)
  await expect(list).toHaveAttribute('data-submodules', '2/3')
  await expect(list).toContainText('1 submodule is read. Its files count in its own repository.')
  await expect(list.getByRole('link')).toHaveCount(0)
  await expect(panel(page).locator(`[data-coverage-repo="${hello.fullName}"] [data-coverage-summary]`)).toHaveAttribute('data-coverage-summary', /^1\/\d+\/1$/)
  await panel(page).screenshot({ path: test.info().outputPath('submodules-connected.png') })
})

test('a repository of files the search cannot read says so instead of a share; its files by name; types past the first six; a failed read; 320 px; nobody outside the project', async ({ page, browser, specsTeam, fakeGithub, consoleGuard }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
  const { project, repo } = await setUp(team, fakeGithub, 'CX')
  const forms = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`forms/screen-${String(i + 1).padStart(2, '0')}.xyz`, `SCREEN ${i + 1}\n`]))
  await fakeGithub.pushCommit(repo.fullName, forms, 'Only old forms', { replace: true })
  const client = clientOf(team)
  const coverage = async () => (await client.call('specs.designDocs.coverage', { params: { orgId: team.orgId, projectId: project.id } })).repositories[0]!
  await expect.poll(async () => (await coverage()).files, { timeout: 90_000, intervals: [2_000] }).toBe(0)

  await openShown(page, team, `${designPage(team, 'CX')}?view=text`, panel(page))
  const card = repoCard(page)
  await expect(card.locator('[data-coverage-summary]')).toHaveText('0 files counted, 40 of unknown type.')
  await expect(card).not.toContainText('%')
  await expect(card.locator('[data-coverage-many-unknown]')).toHaveCount(0)
  const xyz = card.locator('[data-left-out-row="unknown_type:=.xyz"]')
  await expect(xyz).toContainText('40 .xyz (unknown type)')
  await xyz.getByRole('button').click()
  await expect(xyz.locator('[data-left-out-names="open"] li')).toHaveText(Object.keys(forms))
  await expectNoSeriousViolations(page)
  await panel(page).screenshot({ path: test.info().outputPath('coverage-only-unknown.png') })

  // the same page on a phone's width, the list open
  await page.setViewportSize({ width: 320, height: 800 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  await panel(page).screenshot({ path: test.info().outputPath('coverage-only-unknown-320.png') })
  await page.setViewportSize({ width: 1280, height: 800 })

  // more types than the list shows at first, a name in another script and one that looks like HTML, a long name
  const long = `forms/${'very-long-folder-name-'.repeat(8)}/${'x'.repeat(120)}.qqa`
  const odd: Record<string, string> = { 'src/one.ts': 'export const one = 1\n', 'forms/フォーム 🚀.xyz': 'x', 'forms/<img src=x onerror=alert(1)>.xyz': 'x', [long]: 'x', LISEZMOI: 'x' }
  for (const type of ['qqb', 'qqc', 'qqd', 'qqe', 'qqf', 'qqg']) odd[`old/a.${type}`] = 'x'
  await fakeGithub.pushCommit(repo.fullName, odd, 'More old types', { replace: true })
  await expect.poll(async () => (await coverage()).files, { timeout: 90_000, intervals: [2_000] }).toBe(1)
  // the page still shows the commit before: the row's files are read at the newest one
  await xyz.getByRole('button').click()
  await expect(xyz.locator('[data-left-out-names]')).toHaveCount(0)
  await xyz.getByRole('button').click()
  await expect(xyz.locator('[data-left-out-names="open"] li')).toHaveText(['forms/<img src=x onerror=alert(1)>.xyz', 'forms/フォーム 🚀.xyz'])
  await panel(page).locator('[data-coverage-refresh]').click()
  await expect(card.locator('[data-coverage-summary]')).toHaveAttribute('data-coverage-summary', '0/1/0')
  await expect(card.locator('[data-coverage-many-unknown]')).toHaveText('Many files of this repository are of a type the search cannot read, so this share says less than it seems.')
  await expect(card.locator('[data-left-out-row]')).toHaveCount(6)
  const more = card.locator('[data-left-out-more]')
  await expect(more).toHaveText('Show 3 more reasons')
  await more.click()
  await expect(card.locator('[data-left-out-row]')).toHaveCount(9)
  await expect(more).toHaveText('Show fewer reasons')
  await expect(card.locator('[data-left-out-row="unknown_type:="]')).toContainText('1 without an extension (unknown type)')
  await card.locator('[data-left-out-row="unknown_type:=.qqa"]').getByRole('button').click()
  await expect(card.locator('[data-left-out-row="unknown_type:=.qqa"] li')).toHaveText([long])
  await page.setViewportSize({ width: 320, height: 800 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  await panel(page).screenshot({ path: test.info().outputPath('coverage-many-types-320.png') })
  await page.setViewportSize({ width: 1280, height: 800 })

  // a read that fails says so in the row; closed and opened again, it reads
  consoleGuard.allow(/code-coverage\/left-out/)
  await page.route('**/code-coverage/left-out?**', route => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'unavailable', message: 'Down for the test', requestId: 'req_e2e_503' } }) }))
  const none = card.locator('[data-left-out-row="unknown_type:="]')
  await none.getByRole('button').click()
  await expect(none.locator('[data-left-out-names="error"]')).toBeVisible()
  await page.unroute('**/code-coverage/left-out?**')
  await none.getByRole('button').click()
  await none.getByRole('button').click()
  await expect(none.locator('[data-left-out-names="open"] li')).toHaveText(['LISEZMOI'])

  // the page loaded again, and a Viewer: the same numbers and names; closed to a person outside a private project
  await reloadShown(page, team, card.locator('[data-coverage-summary]'))
  await expect(card.locator('[data-coverage-summary]')).toHaveAttribute('data-coverage-summary', '0/1/0')
  const viewer = team.people[VIEWER]!
  await openShown(viewer.page, team, `${designPage(team, 'CX')}?view=text`, repoCard(viewer.page).locator('[data-coverage-summary]'))
  await repoCard(viewer.page).locator('[data-left-out-row="unknown_type:=.xyz"]').getByRole('button').click()
  await expect(repoCard(viewer.page).locator('[data-left-out-row="unknown_type:=.xyz"] li')).toHaveCount(2)
  await client.call('specs.projects.update', { params: { orgId: team.orgId, projectId: project.id }, body: { visibility: 'private' } })
  const outside = await viewer.page.request.get(`/api/v1/orgs/${team.orgId}/spec-projects/${project.id}/code-coverage/left-out?repositoryId=${repo.id}&reason=unknown_type&label=.xyz`)
  expect(outside.status()).toBe(404)
  expect(await outside.text()).not.toContain('.xyz')
})

test('a failed read offers to try again; the kill switch off says coverage is paused; a project without a repository says how to connect one', async ({ page, browser, specsTeam, fakeGithub, consoleGuard }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [])
  const { project } = await setUp(team, fakeGithub, 'CP')
  const bare = await createProject(team, { name: 'No repository', key: 'CN', visibility: 'organisation' })
  await page.goto(`${designPage(team, 'CN')}?view=text`)
  await expect(panel(page).locator('[data-coverage-repos="0"]')).toContainText('No repository is connected to this project')
  await expect(panel(page).locator('[data-coverage-repos="0"] a')).toHaveAttribute('href', `${specsPaths.settings(team.orgSlug, 'CN', 'repositories')}`)
  expect(bare.id).toBeTruthy()

  // the read fails: the panel says so and Try again reads it again
  consoleGuard.allow(/code-coverage/)
  await page.route('**/code-coverage', route => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'unavailable', message: 'Down for the test', requestId: 'req_e2e_503' } }) }))
  await page.goto(`${designPage(team, 'CP')}?view=text`)
  const problem = panel(page).locator('[data-specs-problem]')
  await expect(problem).toBeVisible()
  await page.unroute('**/code-coverage')
  await problem.getByRole('button').click()
  await expect(repoCard(page).locator('[data-coverage-summary]')).toHaveAttribute('data-coverage-summary', '0/9/0')

  const client = clientOf(team)
  await setFlag('specs.repo_sync', '--deny-org', team.orgSlug)
  try {
    await expect.poll(async () => (await client.call('specs.designDocs.coverage', { params: { orgId: team.orgId, projectId: project.id } })).paused, { timeout: 30_000 }).toBe(true)
    await page.goto(`${designPage(team, 'CP')}?view=text`)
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
