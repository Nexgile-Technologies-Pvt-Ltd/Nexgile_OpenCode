/**
 * The branches of a project and those of its repository (BLD-8, docs/agents/branches.md), on the local stack with the made-up GitHub:
 *
 * - A repository is made on the page: the right that it needs stands there before, and a branch that is made here is there too.
 * - What somebody makes over there comes in by itself, or stands in a list with the reason. What somebody deletes there stays here until a person
 *   decides.
 * - A branch that goes here and there, one that is not written into Git, and pull requests for one branch alone.
 * - What is missing or refused, slow answers, a lost line. Who may do what. A phone, the keyboard, axe in both themes, 1,000 branches in Git.
 */
import type { Locator, Page } from '@playwright/test'
import { StudioBranches, type StudioGitConnect, type StudioGitMake, type StudioGitOwners } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, test, type FakeGithubHelpers, type TestOrg } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { budgetCounts } from '../support/perf.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { example, makeProject, projectPath } from './support/projects.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps, type StudioOrg } from './support/studio.ts'

const [EDITOR, VIEWER] = ['editor@acme.test', 'viewer@acme.test']
const FOLDER = 'agents/refund-a-customer'
const AGENT = 'agents/letter-reader.yaml'
/** A push has a minute; two on a machine with other tests beside it. */
const A_WHILE = { timeout: 60_000 }

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  await setGaps(page.request, org, 'lib', true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await setGaps(page.request, org, 'lib', false)
  await leaveStudio(page, org)
})

type Of = { id: string }
const say = (key: Parameters<typeof en>[0], values: Record<string, string> = {}) => Object.entries(values).reduce((words, [name, value]) => words.replaceAll(`{{${name}}}`, value), en(key))
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })
async function expectAccessible(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}
const files = example('refund')
const contentOf = (path: string): string => files.find((file) => file.path === path)!.content
const agentWith = (title: string): string => contentOf(AGENT).replace('title: Reads the letter of the customer', `title: ${title}`)

const openGit = async (page: Page, org: StudioOrg, project: Of) => {
  await page.goto(`${projectPath(org, project)}/git`)
  await expect(page.locator('[data-branches-part][data-ready]')).toBeVisible()
  await expect(page.locator('[data-git-view][data-ready]')).toBeVisible()
}
const row = (page: Page, name: string): Locator => page.locator(`tr[data-branch="${name}"]`)
const inStep = (page: Page) => expect(page.locator('[data-git-state]')).toHaveAttribute('data-git-state', 'in_step', A_WHILE)
const form = (page: Page): Locator => page.locator('[data-make-repository]')
const makeIt = (page: Page): Locator => form(page).locator('[data-make-it]')
const dialog = (page: Page, name: string): Locator => page.locator(`[data-settings-dialog="studio-${name}"]`)
const send = (of: Locator): Locator => of.locator('button[type="submit"]')
const here = (page: Page): Of => ({ id: /\/projects\/([^/?#]+)/.exec(page.url())![1]! })
const doWith = async (page: Page, name: string, action: 'rename' | 'rules' | 'delete') => {
  await row(page, name).getByRole('button', { name: say('studio.branches.more', { name }) }).click()
  await page.locator(`[data-branch-action="${action}"]`).click()
}
const makeBranch = async (page: Page, name: string) => {
  await page.locator('[data-new-branch]').click()
  await dialog(page, 'make-branch').locator('[data-branch-name]').fill(name)
  await send(dialog(page, 'make-branch')).click()
  await expect(row(page, name)).toHaveAttribute('data-here', 'true')
}
const connect = (page: Page, org: StudioOrg, project: Of, body: StudioGitConnect) =>
  platformClient(page.request).call('studio.git.connect', { params: { orgId: org.id, projectId: project.id }, body })
const listOf = (page: Page, org: StudioOrg, project: Of): Promise<StudioBranches> =>
  platformClient(page.request).call('studio.branches.list', { params: { orgId: org.id, projectId: project.id } })
/** GitHub tells of a push to a branch, or that it is gone (`before`: where it stood). */
const told = async (fakeGithub: FakeGithubHelpers, repo: string, branch: string, before?: string) => {
  const { status } = await fakeGithub.sendWebhook('push', undefined, { repo, branch, ...(before && { before }) })
  expect(status).toBeLessThan(300)
}

/** A project that is in step with a folder of a repository, on its page about Git. */
async function connected(page: Page, org: TestOrg, fakeGithub: FakeGithubHelpers) {
  const { repositories: [repository] } = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
  const project = await makeProject(page.request, org, 'Refund a customer', files)
  await connect(page, org, project, { repositoryId: repository!.id, folder: FOLDER })
  await openGit(page, org, project)
  await inStep(page)
  return { project, repo: repository!.fullName }
}
/** Somebody makes a branch over there, from the main one, with one change of the agent. */
async function branchThere(fakeGithub: FakeGithubHelpers, repo: string, name: string, title: string | null): Promise<string> {
  const start = await fakeGithub.pushCommit(repo, { [`notes/${name.replaceAll('/', '-')}.md`]: 'A note beside the project.\n' }, `Before ${name}`)
  await fakeGithub.pointRef(repo, `refs/heads/${name}`, start)
  return title === null ? start : fakeGithub.pushCommit(repo, { [`${FOLDER}/${AGENT}`]: agentWith(title) }, `Change ${name}`, { branch: name })
}

test('a repository is made on the page, with the project and a README in it, and a branch that is made here is there too', async ({ page, org, fakeGithub, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/status of 409/)
  const { repositories: [repository] } = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
  const owner = repository!.fullName.split('/')[0]!
  const project = await makeProject(page.request, org, 'Refund a customer', files)
  await openGit(page, org, project)
  await expect(form(page)).toHaveCount(0)
  await page.locator('[data-open-make-repository]').click()
  // whoever hears the page is taken to the form, which names the right before anybody presses
  await expect(form(page).getByRole('heading', { name: en('studio.repository.title') })).toBeFocused()
  await expect(form(page).locator('[data-repository-owner]')).toHaveText(owner)
  await expect(form(page).locator('[data-repository-right]')).toContainText('Repository creation')
  await expect(form(page).locator('[data-repository-name]')).toHaveValue('refund-a-customer')
  await expect(form(page).locator('[data-repository-folder]')).toHaveValue(FOLDER)
  await expect(form(page).getByRole('switch', { name: en('studio.repository.private') })).toHaveAttribute('aria-checked', 'true')
  await expectAccessible(page)
  await shot(page, 'make-a-repository')

  // names that a host does not take, and one that is there
  await form(page).locator('[data-repository-name]').fill('')
  await makeIt(page).click()
  await expect(form(page).locator('[data-repository-name]')).toBeFocused()
  await expect(form(page)).toContainText(en('studio.repository.name.empty'))
  await form(page).locator('[data-repository-name]').fill('Größe & Co')
  await expect(form(page)).toContainText(en('studio.repository.name.form'))
  await form(page).locator('[data-repository-name]').fill('hello-world')
  await makeIt(page).click()
  await expect(form(page).locator('[data-repository-refused="name_taken"]')).toContainText(say('studio.repository.not.name', { name: 'hello-world' }))
  await expectAccessible(page)
  await form(page).locator('[data-repository-name]').fill('refund')
  await expect(form(page).locator('[data-repository-refused]')).toHaveCount(0)

  // pressed twice: one repository
  const asked: string[] = []
  page.on('request', (request) => { if (request.method() === 'POST' && request.url().endsWith('/git/repository')) asked.push(request.url()) })
  await makeIt(page).dblclick()
  await expect(page.locator('[data-branches-said]')).toHaveText(say('studio.repository.done', { repository: `${owner}/refund` }))
  expect(asked).toHaveLength(1)
  await expect(form(page)).toHaveCount(0)
  await expect(page.locator('[data-open-make-repository]')).toHaveCount(0)
  await expect(page.locator('[data-branches-repository]')).toHaveText(`${owner}/refund`)
  await inStep(page)
  const there = await fakeGithub.readFiles(`${owner}/refund`, 'main')
  expect(there['README.md']).toContain('Refund a customer')
  expect(there[`${FOLDER}/${AGENT}`]).toBe(contentOf(AGENT))
  await expectAccessible(page)

  // a branch: it is made there from the same commit, and follows
  await makeBranch(page, 'fix/limits')
  await inStep(page)
  expect(await fakeGithub.branches(`${owner}/refund`)).toEqual(expect.arrayContaining(['main', 'fix/limits']))
  await platformClient(page.request).call('studio.versions.save', { params: { orgId: org.id, projectId: here(page).id }, body: { base: 1, message: 'Another title', files: [{ path: AGENT, content: agentWith('Reads every letter') }], deleted: [] } })
  await expect(page.locator('[data-git-state]')).toHaveAttribute('data-git-version', '2', A_WHILE)
  expect(await fakeGithub.readFile(`${owner}/refund`, `${FOLDER}/${AGENT}`, 'fix/limits')).toContain('Reads every letter')
  expect(await fakeGithub.readFile(`${owner}/refund`, `${FOLDER}/${AGENT}`, 'main')).toBe(contentOf(AGENT))
  await shot(page, 'made')
})

test('what somebody makes over there comes in, or says why not; what somebody deletes there waits for a person', async ({ page, org, fakeGithub }) => {
  test.slow()
  const { project, repo } = await connected(page, org, fakeGithub)
  // one with a change comes in by itself, under the name that it has there
  const letters = await branchThere(fakeGithub, repo, 'old-letters', 'Reads old letters')
  await told(fakeGithub, repo, 'old-letters')
  await expect(row(page, 'old-letters')).toBeVisible(A_WHILE)
  await expect(row(page, 'old-letters').locator('[data-ahead]')).toHaveAttribute('data-ahead', '1')
  // one without a change is in the list of those that are only there
  await branchThere(fakeGithub, repo, 'gifts', null)
  await branchThere(fakeGithub, repo, 'OLD-letters', null)
  await page.locator('[data-git-look]').click()
  const only = page.locator('[data-only-in-git]')
  await expect(only).toHaveAttribute('data-only-in-git', '2', A_WHILE)
  await expect(only.locator('[data-in-git="gifts"]')).toBeHidden()
  await only.locator('summary').click()
  await expect(only.locator('[data-in-git="gifts"]')).toContainText(en('studio.branches.outside.same'))
  await expectAccessible(page)
  await shot(page, 'only-in-git')

  // taken in: with a name of its own where another one has it
  await only.locator('[data-in-git="OLD-letters"] [data-take-in]').click()
  const taking = dialog(page, 'take-in-branch')
  await send(taking).click()
  await expect(taking).toContainText(say('studio.branches.name.taken', { name: 'old-letters' }))
  await expectAccessible(page)
  await taking.locator('[data-branch-name]').fill('letters/capitals')
  await send(taking).click()
  await expect(row(page, 'letters/capitals')).toHaveAttribute('data-here', 'true')
  await expect(page.locator('[data-branches-said]')).toHaveText(say('studio.branches.done.takenIn', { name: 'letters/capitals' }))
  await expect(row(page, 'letters/capitals').locator('[data-called-in-git]')).toHaveText(say('studio.branches.git.called', { name: 'OLD-letters' }))
  await inStep(page)
  await expect(page.locator('[data-only-in-git="1"]')).toBeVisible(A_WHILE)

  // gone over there: it stays here, and a person decides
  await fakeGithub.pointRef(repo, 'refs/heads/old-letters', null)
  await told(fakeGithub, repo, 'old-letters', letters)
  await expect(row(page, 'old-letters').locator('[data-in-git-state="gone"]')).toHaveText(en('studio.branches.git.gone'), A_WHILE)
  await expect(page.locator('[data-branches-about]')).toContainText('“old-letters” is gone over there.')
  await shot(page, 'gone-over-there')
  await row(page, 'old-letters').locator('[data-go-there]').click()
  const gone = page.locator('[data-git-problem="branch_gone"]')
  await expect(gone).toContainText(en('studio.git.problem.branchGoneText'))
  await expectAccessible(page)
  await gone.locator('[data-take="studio"]').check()
  await gone.locator('[data-git-decide]').click()
  await inStep(page)
  expect(await fakeGithub.readFile(repo, `${FOLDER}/${AGENT}`, 'old-letters')).toContain('Reads old letters')
  // the list says it with the card, and not when it asks again by itself
  await expect(row(page, 'old-letters').locator('[data-in-git-state]')).toHaveCount(0, { timeout: 4_000 })

  // once more, and this time it goes here too
  await fakeGithub.pointRef(repo, 'refs/heads/old-letters', null)
  await told(fakeGithub, repo, 'old-letters', letters)
  await expect(gone).toBeVisible(A_WHILE)
  await gone.locator('[data-take="git"]').check()
  await gone.locator('[data-git-decide]').click()
  await expect(page).toHaveURL(new RegExp(`${project.id}/git$`))
  await expect(page.locator('[data-branches-said]')).toHaveText(say('studio.branches.done.deleted', { name: 'old-letters' }))
  await expect(row(page, 'old-letters')).toHaveCount(0)
  await expect(page.locator('[data-deleted-branch="old-letters"]')).toHaveCount(1)
})

test('a branch goes here and there, is not written there any more, comes back, and has pull requests of its own', async ({ page, org, fakeGithub, consoleGuard }) => {
  // the page asks every few seconds for the branch where the person is, also in the moment in which it is deleted
  consoleGuard.allow(/status of 404/)
  test.slow()
  const { repo } = await connected(page, org, fakeGithub)
  await makeBranch(page, 'next')
  await inStep(page)
  // not written there any more: the page says so, and the way back needs no repository to choose
  await page.locator('[data-git-disconnect]').click()
  await expect(page.locator('[data-settings-dialog="disconnect-git"]')).toContainText(en('studio.git.disconnect.textBranch'))
  await page.locator('[data-settings-dialog="disconnect-git"] button[type="submit"]').click()
  const back = page.locator('[data-connect-branch]')
  await expect(page.locator('[data-git-not-connected]')).toHaveText(say('studio.git.branch.notThere', { name: 'next', repository: repo }))
  await expect(page.locator('[data-connect-git]')).toHaveCount(0)
  await expect(page.locator('[data-open-make-repository]')).toHaveCount(0)
  await expectAccessible(page)
  expect(await fakeGithub.branches(repo)).toContain('next')
  await back.locator('[data-git-mode="pull_request"]').check()
  await back.locator('[data-git-connect]').click()
  await inStep(page)
  await expect(page.locator('[data-git-fact="mode"]')).toContainText(en('studio.git.form.modeRequest'))
  // changed: only how it gets there
  await page.locator('[data-git-change]').click()
  await expect(back.locator('[data-git-mode="pull_request"]')).toBeChecked()
  await back.locator('[data-git-mode="branch"]').check()
  await back.locator('[data-git-connect]').click()
  await expect(page.locator('[data-git-fact="mode"]')).toContainText(en('studio.git.form.modeBranch'), A_WHILE)
  await inStep(page)

  // deleted here alone, and brought back
  await doWith(page, 'next', 'delete')
  const deleting = dialog(page, 'delete-branch')
  await expect(deleting.locator('[data-delete-in-git]')).not.toBeChecked()
  await expect(deleting).toContainText(en('studio.branches.delete.gitTooHint'))
  await expectAccessible(page)
  await send(deleting).click()
  await expect(page.locator('[data-deleted-branch="next"]')).toHaveCount(1)
  expect(await fakeGithub.branches(repo)).toContain('next')
  await page.locator('[data-deleted-branches] summary').click()
  await page.locator('[data-deleted-branch="next"] [data-bring-back]').click()
  await expect(row(page, 'next')).toBeVisible()
  await row(page, 'next').locator('[data-go-there]').click()
  await inStep(page)
  // deleted here and there
  await doWith(page, 'next', 'delete')
  await deleting.locator('[data-delete-in-git]').check()
  await send(deleting).click()
  await expect(page.locator('[data-deleted-branch="next"]')).toHaveCount(1)
  await expect.poll(async () => await fakeGithub.branches(repo), A_WHILE).not.toContain('next')
})

test('what is missing is said before, what the host refuses after; slow answers, a lost line, a phone, and who may not', async ({ page, org, fakeGithub, addMember, signInAs, consoleGuard }) => {
  test.slow()
  const project = await makeProject(page.request, org, 'Refund a customer', files)
  // no connection to a host: the way to the settings
  await openGit(page, org, project)
  await page.locator('[data-open-make-repository]').click()
  await expect(form(page).locator('[data-git-settings]')).toBeVisible()
  await expectAccessible(page)
  await form(page).getByRole('button', { name: en('common.cancel') }).click()
  await expect(form(page)).toHaveCount(0)
  await expect(page.locator('[data-open-make-repository]')).toBeFocused()

  // places of every kind, as the server names them (studio-git-make.integration.ts has them with the made-up hosts)
  const id = '01a2273d-97a2-7000-9e62-000000000009'
  const owners: StudioGitOwners = {
    owners: [
      { connectionId: id, provider: 'github', host: 'github.com', owner: 'acme', right: 'github_repository_creation', sees: null, problem: 'no_right' },
      { connectionId: id, provider: 'azure_devops', host: 'dev.azure.com', owner: 'contoso/Payments', right: 'azure_create_repository', sees: 'private', problem: null },
      { connectionId: id, provider: 'gitlab', host: 'gitlab.acme.test', owner: `group/${'größer-'.repeat(20)}<b>x</b>`, right: 'gitlab_api', sees: null, problem: null },
      { connectionId: id, provider: 'bitbucket', host: 'bitbucket.org', owner: 'team', right: 'bitbucket_repository_admin', sees: null, problem: 'credential_invalid' },
    ],
    more: false,
  }
  let slow = 0
  await page.route('**/git/owners', async (route) => {
    await new Promise((done) => setTimeout(done, slow))
    await route.fulfill({ json: owners })
  })
  slow = 1_500
  await page.locator('[data-open-make-repository]').click()
  await expect(form(page)).toContainText(en('studio.repository.reading'))
  const owner = form(page).locator('[data-repository-owner]')
  // the first one where it works is chosen, and there the project says who sees it
  await expect(owner.locator('option:checked')).toHaveText('contoso/Payments (dev.azure.com)')
  await expect(form(page).getByRole('switch')).toBeDisabled()
  await expect(form(page)).toContainText(say('studio.repository.placeSays', { owner: 'contoso/Payments' }))
  await owner.selectOption({ index: 0 })
  await expect(form(page).locator('[data-repository-cannot="no_right"]')).toContainText('Repository creation')
  await expect(makeIt(page)).toBeDisabled()
  await expectAccessible(page)
  await shot(page, 'a-right-is-missing')
  await owner.selectOption({ index: 3 })
  await expect(form(page).locator('[data-repository-cannot="credential_invalid"] [data-git-settings]')).toBeVisible()
  await owner.selectOption({ index: 2 })
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await expectNoSidewaysScroll(page, `the form at ${width} px`)
    await shot(page, `make-${width}`)
  }
  await expectAccessible(page)
  await page.setViewportSize({ width: 1280, height: 900 })

  // what the host says, a server that is away, a lost line: one sentence, and what was typed is still there
  const sent: StudioGitMake[] = []
  let answer: 'refused' | 'away' | 'lost' = 'refused'
  await page.route('**/git/repository', async (route) => {
    sent.push(route.request().postDataJSON() as StudioGitMake)
    if (answer === 'lost') return route.abort()
    const error = (code: string, details: object) => ({ error: { code, message: 'no', requestId: 'req_test', details } })
    await route.fulfill(answer === 'refused' ? { status: 409, json: error('conflict', { reason: 'refused', right: 'gitlab_api', said: 'Der Name ist gesperrt <b>!</b>' }) } : { status: 503, json: error('unavailable', { reason: 'git_host_unavailable', retryAfterSeconds: 30 }) })
  })
  consoleGuard.allow(/409|503|Failed to load resource|net::ERR_FAILED/)
  await form(page).locator('[data-repository-name]').fill('refund-2')
  await form(page).locator('[data-repository-folder]').fill('')
  await form(page).getByRole('switch').click()
  await expect(form(page)).toContainText(en('studio.repository.public.hint'))
  await makeIt(page).click()
  await expect(form(page).locator('[data-said]')).toContainText('Der Name ist gesperrt <b>!</b>')
  answer = 'away'
  await makeIt(page).click()
  await expect(form(page).locator('[data-repository-refused]')).toContainText(en('studio.repository.not.away'))
  answer = 'lost'
  await makeIt(page).click()
  await expect(page.getByText(en('cloud.common.offline')).first()).toBeVisible()
  // where the service is away or nobody answers, the page asks twice more by itself, and for the same
  expect(sent).toHaveLength(1 + 3 + 3)
  for (const body of sent) expect(body).toMatchObject({ connectionId: id, owner: owners.owners[2]!.owner, name: 'refund-2', private: false, folder: '' })
  await page.reload()
  await page.locator('[data-open-make-repository]').click()
  await expect(form(page).locator('[data-repository-name]')).toHaveValue('refund-2')
  await expect(owner.locator('option:checked')).toContainText('gitlab.acme.test')
  await page.unroute('**/git/repository')
  await page.unroute('**/git/owners')

  // an editor may make branches but no repository, and a viewer neither
  await fakeGithub.installApp(org, { repositories: ['hello-world'] })
  await addMember(org, EDITOR, 'editor')
  await addMember(org, VIEWER, 'viewer')
  for (const [email, branches] of [[EDITOR, 1], [VIEWER, 0]] as const) {
    await signInAs(page, email)
    await openGit(page, org, project)
    await expect(page.locator('[data-open-make-repository]')).toHaveCount(0)
    await expect(page.locator('[data-new-branch]')).toHaveCount(branches)
    const refused = await platformClient(page.request).call('studio.git.owners', { params: { orgId: org.id, projectId: project.id } }).then(() => 200, (error: { status: number }) => error.status)
    expect([email, refused]).toEqual([email, 403])
  }
})

test('@speed 1,000 branches in Git alone: the page is there in a second, a field finds each, and the keyboard is enough', async ({ page, org, fakeGithub }) => {
  test.slow()
  const { project } = await connected(page, org, fakeGithub)
  const real = await listOf(page, org, project)
  const commit = 'abcdef0123456789abcdef0123456789abcdef01'
  const many = StudioBranches.parse({ ...real, outside: { ...real.outside!, more: true, branches: Array.from({ length: 1_000 }, (_, n) => ({ name: n === 700 ? 'größer/שלום-😀' : `topic/${n}`, commit, url: null, why: n % 5 === 0 ? 'left' : 'same' })) } })
  await page.route(`**/projects/${project.id}/branches`, (route) => (route.request().method() === 'GET' ? route.fulfill({ json: many }) : route.fallback()))
  const times: number[] = []
  for (let turn = 0; turn < 5; turn += 1) {
    await page.goto(projectPath(org, project))
    const link = page.getByRole('link', { name: en('studio.project.views.git'), exact: true })
    await expect(link).toBeVisible()
    const start = Date.now()
    await link.click()
    // looked at with every frame: `expect` waits up to half a second between two looks, and that is no time of the page
    await page.waitForFunction(() => document.querySelector('[data-only-in-git="1000"]') !== null)
    times.push(Date.now() - start)
  }
  test.info().annotations.push({ type: 'page with 1,000 branches in Git, ms', description: times.join(', ') })
  if (await budgetCounts(page)) expect(times.toSorted((a, b) => a - b)[2]!).toBeLessThan(1_000)

  const only = page.locator('[data-only-in-git]')
  await only.locator('summary').focus()
  await page.keyboard.press('Enter')
  await expect(only.locator('[data-in-git]')).toHaveCount(50)
  await only.locator('[data-more-in-git]').focus()
  await page.keyboard.press('Enter')
  await expect(only.locator('[data-in-git]')).toHaveCount(100)
  await expect(only.locator('[data-in-git="topic/50"]')).toBeFocused()
  await page.locator('[data-find-branch]').fill('größer')
  await expect(only.locator('[data-in-git]')).toHaveCount(1)
  await expectAccessible(page)
  await only.locator('[data-take-in]').focus()
  await page.keyboard.press('Enter')
  const taking = dialog(page, 'take-in-branch')
  await expect(taking.locator('[data-branch-name]')).toBeFocused()
  await expect(taking.locator('[data-branch-name]')).toHaveValue('größer/שלום-😀')
  await page.keyboard.press('Escape')
  await expect(taking).toHaveCount(0)
  await page.setViewportSize({ width: 320, height: 800 })
  await expectNoSidewaysScroll(page, 'the branches in Git at 320 px')
  await shot(page, 'only-in-git-320')
})
