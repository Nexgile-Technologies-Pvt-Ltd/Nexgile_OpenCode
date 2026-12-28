/**
 * A project and its folder in the customer's own repository (STU-11), on the local stack with the made-up GitHub:
 *
 * - Ten versions become ten commits with the same bytes; a push becomes a version in less than a minute, with the findings of the check.
 * - The same place changed on both sides: each file is decided on the page. A deleted folder is put back.
 * - A commit for a file that somebody has locked (ORG-4) waits, the page says so, and it is a version as soon as the lock ends.
 * - Pull requests: one that is merged, and one that is closed. A protected branch.
 * - What the form refuses, another folder, disconnecting. Who may do what. A phone (320 px), the keyboard, axe in both themes.
 */
import type { APIRequestContext, Locator, Page } from '@playwright/test'
import type { StudioGitConnect, StudioSaved } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, test, type FakeGithubHelpers } from '../support/fixtures.ts'
import { closeMessages } from '../support/notices.ts'
import { signedInRequestContext, STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { example, makeProject, projectPath, type TextFile } from './support/projects.ts'
import { leaveStudio, expectNoSidewaysScroll, openStudio, setGaps, type StudioOrg } from './support/studio.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
})
test.afterEach(async ({ page, org }) => leaveStudio(page, org))

const FOLDER = 'agents/refund-a-customer'
const FLOW = 'workflows/refund.yaml'
const AGENT = 'agents/letter-reader.yaml'
/** A push has a minute; two on a machine with other tests beside it. */
const A_WHILE = { timeout: 60_000 }

const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })
const gitPath = (org: StudioOrg, project: { id: string }) => `${projectPath(org, project)}/git`
const state = (page: Page): Locator => page.locator('[data-git-state]')
const inStep = async (page: Page, version: number): Promise<void> => {
  await expect(state(page)).toHaveAttribute('data-git-version', String(version), A_WHILE)
  await expect(state(page)).toHaveAttribute('data-git-state', 'in_step', A_WHILE)
}
const problem = (page: Page, code: string): Locator => page.locator(`[data-git-problem="${code}"]`)

async function expectAccessible(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}

const contentOf = (files: readonly TextFile[], path: string): string => files.find(file => file.path === path)!.content
/** `files` with one text of one of them changed. */
function change(files: readonly TextFile[], path: string, from: string, to: string): TextFile {
  const content = contentOf(files, path)
  expect(content, `${path} has "${from}"`).toContain(from)
  return { path, content: content.replace(from, to) }
}
const save = (request: APIRequestContext, org: StudioOrg, project: { id: string }, base: number, files: TextFile[], message = ''): Promise<StudioSaved> =>
  platformClient(request).call('studio.versions.save', { params: { orgId: org.id, projectId: project.id }, body: { base, message, files, deleted: [] } })
const connect = (page: Page, org: StudioOrg, project: { id: string }, body: StudioGitConnect) =>
  platformClient(page.request).call('studio.git.connect', { params: { orgId: org.id, projectId: project.id }, body })

/** Somebody pushes to the folder, and GitHub tells of it. */
async function push(fakeGithub: FakeGithubHelpers, repository: string, files: Record<string, string | null>, message: string): Promise<string> {
  const commit = await fakeGithub.pushCommit(repository, Object.fromEntries(Object.entries(files).map(([path, text]) => [`${FOLDER}/${path}`, text])), message)
  const { status } = await fakeGithub.sendWebhook('push', undefined, { repo: repository })
  expect(status).toBeGreaterThanOrEqual(200)
  expect(status).toBeLessThan(300)
  return commit
}
const inFolder = async (fakeGithub: FakeGithubHelpers, repository: string): Promise<Record<string, string>> =>
  Object.fromEntries(Object.entries(await fakeGithub.readFiles(repository, 'main')).filter(([path]) => path.startsWith(`${FOLDER}/`)).map(([path, text]) => [path.slice(FOLDER.length + 1), text]))

test('ten versions are ten commits, and a push is a version with the findings of the check', async ({ page, org, fakeGithub }) => {
  test.slow()
  const files = example('refund')
  const { repositories: [repository] } = await fakeGithub.installApp(org)
  const project = await makeProject(page.request, org, 'Refund a customer', files)
  const original = contentOf(files, AGENT)
  for (let version = 1; version < 10; version += 1) await save(page.request, org, project, version, [{ path: AGENT, content: `${original}# Edition ${version + 1}\n` }], `Edition ${version + 1}`)
  const before = await fakeGithub.readFiles(repository!.fullName, 'main')

  // From the project to its place in Git, and the form
  await page.goto(projectPath(org, project))
  await page.getByRole('link', { name: en('studio.project.views.git'), exact: true }).click()
  await expect(page).toHaveURL(`${stack.web}${gitPath(org, project)}`)
  const form = page.locator('[data-connect-git]')
  await expect(form.locator('[data-git-folder]')).toHaveValue(FOLDER)
  await expectAccessible(page)
  await shot(page, 'form')
  await form.getByRole('button', { name: en('studio.git.form.connect') }).click()
  await expect(form).toContainText(en('studio.git.form.repositoryMissing'))
  await form.getByLabel(en('studio.git.form.repository')).selectOption({ label: repository!.fullName })
  await expect(form).toContainText(en('studio.git.form.branchHint', { branch: 'main' }))
  await form.getByLabel(en('studio.git.form.history_other', { count: 10 })).check()
  await form.getByRole('button', { name: en('studio.git.form.connect') }).click()

  await inStep(page, 10)
  await expect(page.locator('[data-commit-of]')).toHaveCount(10)
  await expect(page.locator('[data-commit-of] [data-written] [data-commit]')).toHaveCount(10)
  const commits = await page.locator('[data-commit]').evaluateAll(links => links.map(link => link.getAttribute('data-commit')))
  expect(new Set(commits).size).toBe(10)
  // the same bytes, and nothing else in the repository moved
  const after = await fakeGithub.readFiles(repository!.fullName, 'main')
  const { '.gitattributes': attributes, ...inGit } = await inFolder(fakeGithub, repository!.fullName)
  expect(attributes).toContain('eol=lf')
  expect(inGit).toEqual({ ...Object.fromEntries(files.map(({ path, content }) => [path, content])), [AGENT]: `${original}# Edition 10\n` })
  expect(Object.fromEntries(Object.entries(after).filter(([path]) => !path.startsWith(`${FOLDER}/`)))).toEqual(before)
  await expectAccessible(page)
  await shot(page, 'connected')

  // Somebody pushes a change with a mistake in it: the open page has the version by itself
  const flow = change(files, FLOW, 'steps.read-letter.', 'steps.read-letters.')
  const commit = await push(fakeGithub, repository!.fullName, { [FLOW]: flow.content }, 'Read all letters')
  await expect(page.locator('[data-project-version]')).toHaveAttribute('data-project-version', '11', A_WHILE)
  await inStep(page, 11)
  await expect(page.locator(`[data-commit-of="11"] [data-read] [data-commit="${commit}"]`)).toBeVisible()
  await expect(page.locator('[data-commit-of="11"] [data-read]')).toContainText('E2E')
  await expect(page.locator('[data-git-findings] [data-package-findings]')).toBeVisible()
  await page.locator('[data-git-findings] summary').click()
  await expect(page.locator('[data-git-findings]')).toContainText(FLOW)
  await expectAccessible(page)
  await shot(page, 'pushed')
  await page.getByRole('link', { name: en('studio.project.views.versions') }).click()
  await expect(page.locator('[data-version="11"]')).toContainText('Read all letters')
  await expect(page.locator('[data-version="11"]')).toContainText(en('studio.changes.maker.git'))
})

test('the same place changed on both sides is decided for each file, and a deleted folder is put back', async ({ page, org, fakeGithub, addMember, signInAs }) => {
  test.slow()
  const files = example('refund')
  const { repositories: [repository] } = await fakeGithub.installApp(org)
  const project = await makeProject(page.request, org, 'Refund a customer', files)
  await connect(page, org, project, { repositoryId: repository!.id, folder: FOLDER })
  await page.goto(gitPath(org, project))
  await inStep(page, 1)

  const titled = (path: string, title: string) => contentOf(files, path).replace(/^title: .*$/m, `title: ${title}`)
  // The push first, without a word to Studio: the save of Studio finds it
  await fakeGithub.pushCommit(repository!.fullName, { [`${FOLDER}/${FLOW}`]: titled(FLOW, 'Refund, says Git'), [`${FOLDER}/${AGENT}`]: titled(AGENT, 'Reader, says Git') }, 'Other titles')
  await save(page.request, org, project, 1, [{ path: FLOW, content: titled(FLOW, 'Refund, says Studio') }, { path: AGENT, content: titled(AGENT, 'Reader, says Studio') }])
  const card = problem(page, 'both_changed')
  await expect(card).toBeVisible(A_WHILE)
  await expect(page.locator('[data-project-version]')).toHaveAttribute('data-project-version', '2')
  await expect(card.locator('[data-conflict-file]')).toHaveCount(2)
  await expect(card.locator(`[data-conflict-file="${FLOW}"] [data-side="theirs"]`)).toContainText('Refund, says Studio')
  await expect(card.locator(`[data-conflict-file="${FLOW}"] [data-side="mine"]`)).toContainText('Refund, says Git')
  await expect(card.locator('[data-changed-there]')).toHaveAttribute('href', /\/commit\/[0-9a-f]{40}$/)
  await expectAccessible(page)
  await shot(page, 'both-changed')

  // An open form is not disturbed by the looks that the page takes meanwhile
  await card.getByRole('button', { name: en('studio.git.decide.go') }).click()
  await expect(card).toContainText(en('studio.git.decide.missing'))
  await card.locator('[data-take="git"]').check()
  await card.locator(`[data-conflict-file="${AGENT}"] [data-file-take="studio"]`).check()
  await page.waitForResponse(response => response.url().endsWith('/git') && response.request().method() === 'GET', { timeout: 30_000 })
  await expect(card.locator('[data-take="git"]')).toBeChecked()
  await expect(card.locator(`[data-conflict-file="${AGENT}"] [data-file-take="studio"]`)).toBeChecked()
  await card.getByRole('button', { name: en('studio.git.decide.go') }).click()
  await inStep(page, 3)
  await expect(card).toHaveCount(0)
  const joined = await inFolder(fakeGithub, repository!.fullName)
  expect([joined[FLOW], joined[AGENT]]).toEqual([titled(FLOW, 'Refund, says Git'), titled(AGENT, 'Reader, says Studio')])
  await expect(page.locator('[data-project-version]')).toHaveAttribute('data-project-version', '3')

  // Somebody deletes the folder. An editor may put it back, a viewer reads who may
  await push(fakeGithub, repository!.fullName, Object.fromEntries(Object.keys(joined).map(path => [path, null])), 'Not needed')
  const gone = problem(page, 'folder_gone')
  await expect(gone).toBeVisible(A_WHILE)
  await addMember(org, 'viewer@acme.test', 'viewer')
  await signInAs(page, 'viewer@acme.test', gitPath(org, project))
  await expect(gone).toContainText(en('studio.git.decide.others'))
  await expect(page.locator('[data-git-decide], [data-git-look], [data-git-change], [data-git-disconnect]')).toHaveCount(0)
  await addMember(org, 'editor@acme.test', 'editor')
  await signInAs(page, 'editor@acme.test', gitPath(org, project))
  await shot(page, 'folder-gone')
  await expect(page.locator('[data-git-change], [data-git-disconnect]')).toHaveCount(0)
  await expect(page.locator('[data-git-look]')).toBeVisible()
  await gone.getByRole('button', { name: en('studio.git.decide.putBack', { version: 3 }) }).press('Enter')
  await inStep(page, 3)
  expect((await inFolder(fakeGithub, repository!.fullName))[FLOW]).toBe(titled(FLOW, 'Refund, says Git'))
})

test('a commit for a file that is locked waits and is shown, and nobody has to push it again', async ({ page, org, fakeGithub }) => {
  test.slow()
  await setGaps(page.request, org, 'org', true)
  try {
    const files = example('refund')
    const { repositories: [repository] } = await fakeGithub.installApp(org)
    const project = await makeProject(page.request, org, 'Refund a customer', files)
    const [client, params] = [platformClient(page.request), { orgId: org.id, projectId: project.id }]
    await connect(page, org, project, { repositoryId: repository!.id, folder: FOLDER })
    await page.goto(gitPath(org, project))
    await inStep(page, 1)
    const { open } = await client.call('studio.locks.lock', { params, body: { path: FLOW, reason: 'Finance checks the steps', until: null } })

    const flow = change(files, FLOW, 'title: Refund a customer', 'title: Refund, says Git')
    await push(fakeGithub, repository!.fullName, { [FLOW]: flow.content }, 'Another title')
    const card = problem(page, 'locked')
    await expect(card).toBeVisible(A_WHILE)
    await expect(card).toContainText(FLOW)
    await expect(page.locator('[data-project-version]')).toHaveAttribute('data-project-version', '1')
    await expectAccessible(page)
    await shot(page, 'locked')
    await card.locator('[data-to-locks]').click()
    await expect(page.locator(`[data-lock="${FLOW}"]`)).toContainText('Finance checks the steps')
    await page.goBack()
    await client.call('studio.locks.unlock', { params: { ...params, lockId: open[0]!.id } })
    await inStep(page, 2)
    await expect(card).toHaveCount(0)
    const { files: now } = await client.call('studio.versions.package', { params: { ...params, version: 2 } })
    expect(now.find(({ path }) => path === FLOW)!.content).toBe(flow.content)
  } finally {
    await page.goto('about:blank')
    await setGaps(page.request, org, 'org', false)
  }
})

test('pull requests: a protected branch, one that is merged, and one that is closed', async ({ page, org, fakeGithub }) => {
  test.slow()
  const files = example('refund')
  const { repositories: [repository] } = await fakeGithub.installApp(org)
  const repo = repository!.fullName
  const project = await makeProject(page.request, org, 'Refund a customer', files)
  const protect = (branches: string[]) => fetch(`${stack.fakeGithub}/_dev/repos/${repo}/protected-branches`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ branches }) })
  expect((await protect(['main'])).status).toBe(200)

  // The form proposes a pull request, and says so to who wants commits
  await page.goto(gitPath(org, project))
  const form = page.locator('[data-connect-git]')
  await form.getByLabel(en('studio.git.form.repository')).selectOption({ label: repo })
  await expect(form.locator('[data-git-mode="pull_request"]')).toBeChecked()
  await form.locator('[data-git-mode="branch"]').check()
  await expect(form.locator('[data-protected-branch]')).toBeVisible()
  await form.getByRole('button', { name: en('studio.git.form.connect') }).click()
  await expect(problem(page, 'branch_protected')).toBeVisible(A_WHILE)
  await shot(page, 'protected')

  await page.locator('[data-git-change]').click()
  await expect(form.locator('[data-git-folder]')).toHaveValue(FOLDER)
  await form.locator('[data-git-mode="pull_request"]').check()
  await form.getByRole('button', { name: en('studio.git.form.save') }).click()
  await expect(state(page)).toHaveAttribute('data-git-state', 'waiting', A_WHILE)
  const request = page.locator('[data-git-request]')
  await expect(request).toHaveAttribute('href', new RegExp(`/${repo}/pull/\\d+$`))
  await expectAccessible(page)
  await shot(page, 'waiting')
  await fakeGithub.mergePullRequest(repo, Number(await request.getAttribute('data-git-request')))
  await inStep(page, 1)
  await expect(request).toHaveCount(0)
  expect((await inFolder(fakeGithub, repo))[FLOW]).toBe(contentOf(files, FLOW))

  await save(page.request, org, project, 1, [change(files, AGENT, contentOf(files, AGENT).split('\n').find(line => line.startsWith('title:'))!, 'title: Reads mail')])
  await expect(state(page)).toHaveAttribute('data-git-state', 'waiting', A_WHILE)
  await fakeGithub.changePullRequest(repo, Number(await request.getAttribute('data-git-request')), 'close')
  const closed = problem(page, 'request_closed')
  await expect(closed).toBeVisible(A_WHILE)
  await expectAccessible(page)
  await shot(page, 'closed')
  await closed.getByLabel(en('studio.git.decide.backToBranch')).check()
  await closed.getByRole('button', { name: en('studio.git.decide.go') }).click()
  await inStep(page, 3)
  await expect(page.locator('[data-project-version]')).toHaveAttribute('data-project-version', '3')
})

test('what the form refuses, another folder, disconnecting; who may not connect; a phone', async ({ page, org, fakeGithub, addMember, signInAs, consoleGuard }) => {
  // the browser logs the refusal of a folder that another project has
  consoleGuard.allow(/status of 409/)
  const files = example('refund')
  const project = await makeProject(page.request, org, 'Refund a customer', files)
  const other = await makeProject(page.request, org, 'Complaints', files)
  // Nothing to choose from yet
  await page.goto(gitPath(org, project))
  await expect(page.locator('[data-git-settings]')).toHaveAttribute('href', `/o/${org.slug}/settings/git`)
  const { repositories: [repository] } = await fakeGithub.installApp(org)
  await connect(page, org, other, { repositoryId: repository!.id, folder: 'agents' })

  await closeMessages(page)
  await page.setViewportSize({ width: 320, height: 640 })
  await page.reload()
  const form = page.locator('[data-connect-git]')
  const folder = form.locator('[data-git-folder]')
  await form.getByLabel(en('studio.git.form.repository')).selectOption({ label: repository!.fullName })
  await folder.fill('agents/../secrets')
  await form.locator('[data-git-branch]').fill('not a branch')
  await folder.press('Enter')
  await expect(form).toContainText(en('studio.git.form.folderProblem'))
  await expect(form).toContainText(en('studio.git.form.branchProblem'))
  await folder.fill(FOLDER)
  await form.locator('[data-git-branch]').fill('')
  await folder.press('Enter')
  await expect(form.locator('[data-git-refused]')).toContainText('Complaints')
  await expectNoSidewaysScroll(page, 'the form')
  await expectNoSeriousViolations(page)
  await shot(page, 'phone-form')
  await folder.fill(' /studio/refund/ ')
  await folder.press('Enter')
  await inStep(page, 1)
  await expect(page.locator('[data-git-fact="folder"]')).toContainText('studio/refund')
  await expectNoSidewaysScroll(page, 'the connection')
  await expectNoSeriousViolations(page)
  await shot(page, 'phone-connected')

  // Another folder: the files at the old one stay
  await page.locator('[data-git-change]').click()
  await expect(form.locator('[data-other-place]')).toHaveCount(0)
  await folder.fill('studio/refund-2')
  await expect(form.locator('[data-other-place]')).toBeVisible()
  await folder.press('Enter')
  await expect(page.locator('[data-git-fact="folder"]')).toContainText('studio/refund-2')
  await inStep(page, 1)
  const now = Object.keys(await fakeGithub.readFiles(repository!.fullName, 'main'))
  expect([now.includes(`studio/refund/${FLOW}`), now.includes(`studio/refund-2/${FLOW}`)]).toEqual([true, true])

  await page.locator('[data-git-disconnect]').click()
  const dialog = page.locator('[data-settings-dialog="disconnect-git"]')
  await expect(dialog).toContainText(repository!.fullName)
  await dialog.getByRole('button', { name: en('studio.git.where.disconnect') }).click()
  await expect(form).toBeVisible()
  await expect(state(page)).toHaveCount(0)

  // An editor reads who may connect, and is refused by the service too
  await addMember(org, 'editor@acme.test', 'editor')
  await signInAs(page, 'editor@acme.test', gitPath(org, project))
  await expect(page.locator('[data-git-not-connected]')).toHaveText(en('studio.git.notConnected'))
  await expect(form).toHaveCount(0)
  const { request: editor } = await signedInRequestContext('editor@acme.test')
  await expect(platformClient(editor).call('studio.git.connect', { params: { orgId: org.id, projectId: project.id }, body: { repositoryId: repository!.id, folder: FOLDER } })).rejects.toMatchObject({ status: 403 })
})
