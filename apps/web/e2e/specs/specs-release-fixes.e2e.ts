/**
 * RPO-14's **Fixes on release branches** on the Releases page, on the local stack (a fresh organisation per test, SPC-16's
 * `specsTeam`), with pushes of the fake GitHub and the fake GitLab (skipped without `cloud:dev --gitlab=fake`).
 *
 * - A release names `release/5`: the page says that no automation checks it, and the owner turns on **Also check release
 *   branches** in the form of an automation that runs when code is pushed, by keyboard, with the release's branch named under it.
 * - A fix pushed to `release/5` is on the list within a minute, once, with its file and what `main` has instead; the
 *   automation ran for that push and names the branch. A push to another branch starts nothing.
 * - **Make a work item** makes one item, also when it is pressed twice, with what was found in it. The same fix picked onto
 *   `main` with another commit closes the entry by itself on the open page.
 * - **Not needed** asks for a reason; the closed fixes say who and why, and **Open again** puts it back. A Commenter and a
 *   Viewer read the list. The release branch deleted: the fix stays and says so.
 * - A refused request says why and a second try works; two tabs: the first reason stays. With
 *   `specs.release_fixes` off for the organisation neither the list nor the box in the form shows.
 * - axe (WCAG 2.2 AA) on each state; nothing scrolls sideways at 320 px.
 */
import { randomBytes } from 'node:crypto'
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { setFlag } from '../support/admin.ts'
import type { FakeGithubHelpers } from '../support/fixtures.ts'
import { FAKE_GITLAB_PROJECT, fakeGitlabAnswers, fakeGitlabRequest, fakeGitlabToken, NEEDS_FAKE_GITLAB, newGitlabSigningToken, signedGitlabDelivery } from '../support/gitlab.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { holds } from '../support/waits.ts'
import { literal, systemSql } from './support/chat-turns.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const COMMENTER = 'member@acme.test'
const VIEWER = 'viewer@acme.test'

/** A look runs within a minute of the push (the issue's first criterion: within minutes). */
const WITHIN_A_MINUTE = { timeout: 60_000, intervals: [1_000] }

interface Repository {
  id: string
  fullName: string
  /** Paths of the test start here: the fake GitLab keeps one repository between runs. */
  root: string
  main: string
  /** Makes a branch at a commit, or deletes it (null, with the commit it was at), and tells platform-api. */
  branch(name: string, commit: string | null, was?: string): Promise<void>
  push(branch: string, files: Record<string, string>, message: string): Promise<string>
}

const ZERO = '0'.repeat(40)

async function onGitHub(team: SpecsTeam, fakeGithub: FakeGithubHelpers): Promise<Repository> {
  const installed = await fakeGithub.installApp(team.org, { repositories: ['specs-demo'] })
  const repo = installed.repositories.find((r) => r.fullName.endsWith('/specs-demo'))!
  const tell = async (branch: string, before?: string) => {
    expect((await fakeGithub.sendWebhook('push', undefined, { repo: repo.fullName, branch, ...(before ? { before } : {}) })).status).toBeLessThan(300)
  }
  return {
    ...repo,
    root: '',
    main: 'main',
    async branch(name, commit, was) {
      await fakeGithub.pointRef(repo.fullName, `refs/heads/${name}`, commit)
      await tell(name, commit === null ? was : ZERO)
    },
    async push(branch, files, message) {
      const commit = await fakeGithub.pushCommit(repo.fullName, files, message, { branch })
      await tell(branch)
      return commit
    },
  }
}

/** The fake GitLab sends no webhooks: they are signed here. */
async function onGitLab(team: SpecsTeam): Promise<Repository> {
  const token = fakeGitlabToken()
  const project = `/api/v4/projects/${encodeURIComponent(FAKE_GITLAB_PROJECT)}`
  const client = clientOf(team)
  const connected = await client.call('git.connections.create', { params: { orgId: team.orgId }, body: { provider: 'gitlab', baseUrl: stack.fakeGitlab, token, label: 'Fake GitLab' } })
  const signing = newGitlabSigningToken()
  await client.call('git.connections.webhook', { params: { orgId: team.orgId, installationId: connected.installation.id }, body: { signingToken: signing.text } })
  const projectId = ((await fakeGitlabRequest('GET', project, { token })).body as { id: number }).id
  const there = new Map<string, Set<string>>([['main', new Set()]])
  const tell = async (branch: string, before: string, after: string, commits: Array<{ id: string; message: string; added: string[]; modified: string[] }>) => {
    const d = signedGitlabDelivery(
      'Push Hook',
      { object_kind: 'push', before, after, ref: `refs/heads/${branch}`, checkout_sha: after === ZERO ? null : after, project_id: projectId, project: { id: projectId, path_with_namespace: FAKE_GITLAB_PROJECT, default_branch: 'main' }, commits: commits.map((c) => ({ ...c, removed: [] })), total_commits_count: commits.length },
      signing.key,
    )
    expect((await fetch(`${stack.api}/api/v1/webhooks/gitlab/${connected.installation.id}`, { method: 'POST', headers: d.headers, body: d.body })).status).toBe(202)
  }
  return {
    ...connected.repositories.find((r) => r.fullName === FAKE_GITLAB_PROJECT)!,
    root: `release-fixes-${randomBytes(4).toString('hex')}/`,
    main: 'main',
    async branch(name, commit, was) {
      const res = commit === null ? await fakeGitlabRequest('DELETE', `${project}/repository/branches/${encodeURIComponent(name)}`, { token }) : await fakeGitlabRequest('POST', `${project}/repository/branches?branch=${encodeURIComponent(name)}&ref=${commit}`, { token })
      expect(res.status, `the branch ${name}`).toBeLessThan(300)
      if (commit !== null) there.set(name, new Set(there.get('main')))
      await tell(name, commit === null ? was! : ZERO, commit ?? ZERO, [])
    },
    async push(branch, files, message) {
      const has = there.get(branch)!
      const res = await fakeGitlabRequest('POST', `${project}/repository/commits`, { token, body: { branch, commit_message: message, actions: Object.entries(files).map(([file_path, content]) => ({ action: has.has(file_path) ? 'update' : 'create', file_path, content })) } })
      expect(res.status, `the commit "${message}"`).toBe(201)
      const made = res.body as { id: string; parent_ids: string[] }
      const added = Object.keys(files).filter((path) => !has.has(path))
      const modified = Object.keys(files).filter((path) => has.has(path))
      for (const path of added) has.add(path)
      await tell(branch, made.parent_ids[0]!, made.id, [{ id: made.id, message, added, modified }])
      return made.id
    },
  }
}

const LOGIN = (limit: string) => `/** How often a password may be wrong. */\nexport const TRIES = ${limit}\n\nexport function locked(tries: number): boolean {\n  return tries >= TRIES\n}\n`
const SESSION = (hours: string) => `/** Signed in for this long. */\nexport const HOURS = ${hours}\n`

async function projectOf(team: SpecsTeam, repo: Repository, key: string, members: Record<string, 'editor' | 'commenter' | 'viewer'> = {}) {
  const client = clientOf(team)
  const project = await createProject(team, { name: 'Release fixes', key, visibility: 'organisation' })
  for (const [email, role] of Object.entries(members)) await addProjectMember(team, project.id, email, role)
  const connected = await client.call('specs.repositories.connect', { params: { orgId: team.orgId, projectId: project.id }, body: { gitRepositoryId: repo.id } })
  return { ...project, connectionId: connected.id }
}

const releaseOf = (team: SpecsTeam, project: { id: string; connectionId: string }, name: string, branch: string) =>
  clientOf(team).call('specs.releases.create', { params: { orgId: team.orgId, projectId: project.id }, body: { name, kind: 'release', repositories: [{ repositoryId: project.connectionId, refType: 'branch', ref: branch }] } })

/** An automation that checks release branches, turned on. Its runs wait: this stack may have no runner. */
const watching = async (team: SpecsTeam, projectId: string, repo: Repository) => {
  const client = clientOf(team)
  const { automation } = await client.call('specs.automations.create', {
    params: { orgId: team.orgId, projectId },
    body: {
      name: 'Check pushed code',
      trigger: { type: 'code_push', repositoryId: repo.id, branches: [], releaseBranches: { ofReleases: true, patterns: [] } },
      action: { type: 'agent_prompt', instructions: 'Compare the push with the documents.', tools: {}, skill: null },
      runAsUserId: team.owner.userId,
      restrictions: {},
    },
  })
  await client.call('specs.automations.enable', { params: { orgId: team.orgId, automationId: automation.id } })
  return automation.id
}

const listOf = (team: SpecsTeam, projectId: string) => clientOf(team).call('specs.releaseFixes.list', { params: { orgId: team.orgId, projectId } })
const openFixes = async (team: SpecsTeam, projectId: string) => (await listOf(team, projectId)).open.map((f) => `${f.commit.slice(0, 7)} ${f.branch} ${f.answer}`)
const short = (commit: string) => commit.slice(0, 7)

const releasesPage = (team: SpecsTeam, key: string) => `${specsPaths.project(team.orgSlug, key)}/releases`
const section = (page: Page) => page.locator('[data-release-fixes]')
const row = (page: Page, commit: string) => section(page).locator('[data-release-fix]').filter({ has: page.locator(`[data-release-fix-commit="${commit}"]`) })
const closedRow = (page: Page, commit: string) => section(page).locator('[data-release-fix-closed]').filter({ has: page.locator(`[data-release-fix-commit="${commit}"]`) })
const done = (page: Page) => section(page).locator('[data-release-fix-done]')
const dialog = (page: Page) => page.locator('[data-settings-dialog="release-fix-close"]')
const field = (page: Page, name: string) => page.locator(`[data-automation-field="${name}"]`)

async function press(page: Page, button: ReturnType<Page['locator']>, key = 'Enter') {
  await button.focus()
  await page.keyboard.press(key)
}

async function fitsAt320(page: Page) {
  const size = page.viewportSize()
  await page.setViewportSize({ width: 320, height: 800 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  if (size) await page.setViewportSize(size)
}

test.use({ actionTimeout: 30_000 })

test('a new release says that the repository has no branch, tag or commit of the name before it is frozen', async ({ page, browser, specsTeam, fakeGithub }) => {
  const team = await specsTeam(browser, [])
  const repo = await onGitHub(team, fakeGithub)
  await projectOf(team, repo, 'REL')
  await openShown(page, team, releasesPage(team, 'REL'), page.locator('[data-release-new]'))
  await page.locator('[data-release-new]').click()
  const [name, missing] = [page.locator('[data-release-ref]'), page.locator('[data-release-branch-missing]')]
  await page.locator('[data-release-repository]').getByRole('checkbox').check()
  await name.fill('release/no-such-branch')
  await expect(missing).toHaveText(en('specs.releases.form.branchMissing'))
  await expectNoSeriousViolations(page)
  await name.fill(repo.main)
  await expect(missing).toBeHidden()
  await page.locator('[data-release-ref-type]').selectOption('tag')
  await name.fill('v1.0')
  await expect(missing).toHaveCount(0)
  const code = page.locator('[data-release-code-missing]')
  await expect(code).toHaveText(en('specs.releases.form.tagMissing'))
  await page.locator('[data-release-ref-type]').selectOption('commit')
  await name.fill('deadbeefdeadbeef')
  await expect(code).toHaveText(en('specs.releases.form.commitMissing'))
  await name.fill((await repo.push(repo.main, { 'src/a.ts': 'export {}\n' }, 'A commit')).slice(0, 12))
  await expect(code).toBeHidden()
})

test('RPO-14: a fix on a release branch is listed once until main has it; the box in the automation form; a work item; not needed and open again; the branch deleted', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(420_000)
  const team = await specsTeam(browser, [
    { email: EDITOR, orgRole: 'editor' },
    { email: COMMENTER, orgRole: 'editor' },
    { email: VIEWER, orgRole: 'viewer' },
  ])
  const client = clientOf(team)
  const repo = await onGitHub(team, fakeGithub)
  const project = await projectOf(team, repo, 'RF', { [EDITOR]: 'editor', [COMMENTER]: 'commenter', [VIEWER]: 'viewer' })
  const base = await repo.push('main', { 'src/login.ts': LOGIN('10'), 'src/session.ts': SESSION('24') }, 'Login and session')
  await repo.branch('release/5', base)
  await repo.branch('feature/x', base)

  // without a release that names a branch there is nothing to say; with one, that nothing checks it, and where to change that
  const owner = team.owner.page
  await openShown(owner, team, releasesPage(team, 'RF'), owner.locator('[data-release-new]'))
  await expect(section(owner)).toHaveCount(0)
  await releaseOf(team, project, 'Version 5', 'release/5')
  await reloadShown(owner, team, section(owner))
  await expect(section(owner).locator('[data-release-fixes-not-watched]')).toContainText('No automation checks release/5')
  await expectNoSeriousViolations(owner)
  await section(owner).getByRole('link', { name: en('specs.releaseFixes.openAutomations') }).click()

  // the box, by keyboard: the release's branch is named under it; neither the releases nor a pattern is refused
  await owner.locator('[data-automation-new]').click()
  await field(owner, 'name').fill('Check pushed code')
  await field(owner, 'triggerType').selectOption('code_push')
  await field(owner, 'repositoryId').selectOption(repo.id)
  const box = field(owner, 'releaseBranches')
  await expect(box).not.toBeChecked()
  await expect(field(owner, 'releasePatterns')).toHaveCount(0)
  await press(owner, box, 'Space')
  await expect(owner.locator('[data-automation-release-branch="release/5"]')).toContainText('Version 5')
  await expect(field(owner, 'ofReleases')).toBeChecked()
  await expectNoSeriousViolations(owner)
  await fitsAt320(owner)
  await field(owner, 'actionType').selectOption('agent_prompt')
  await field(owner, 'agentInstructions').fill('Compare the push with the documents that link what changed.')
  await press(owner, field(owner, 'ofReleases'), 'Space')
  await owner.locator('[data-automation-save]').click()
  await expect(field(owner, 'releasePatterns')).toHaveAttribute('aria-invalid', 'true')
  await press(owner, field(owner, 'ofReleases'), 'Space')
  await owner.locator('[data-automation-save]').click()
  await expect(owner).toHaveURL(/\/automations\/[0-9a-f-]{36}$/)
  const automationId = owner.url().split('/').at(-1)!
  await expect(owner.locator('[data-automation-summary]')).toHaveText(`A push to the default branch of ${repo.fullName}, and the same on release branches: those the project's releases name`)
  const { automation } = await client.call('specs.automations.get', { params: { orgId: team.orgId, automationId } })
  expect(automation.trigger).toMatchObject({ type: 'code_push', branches: [], releaseBranches: { ofReleases: true, patterns: [] } })
  if (!automation.enabled) await client.call('specs.automations.enable', { params: { orgId: team.orgId, automationId } })
  const editor = team.people[EDITOR]!.page
  await openShown(editor, team, releasesPage(team, 'RF'), section(editor))
  await expect(section(editor).locator('[data-release-fixes-none]')).toBeVisible()
  await expect(section(editor).locator('[data-release-fixes-not-watched]')).toHaveCount(0)

  // a fix on the release branch: on the open page within a minute; one on a branch that is no release's starts nothing
  await repo.push('feature/x', { 'src/login.ts': LOGIN('3') }, 'Try something')
  const fixed = await repo.push('release/5', { 'src/login.ts': LOGIN('5') }, 'Lock after five tries')
  await expect.poll(() => openFixes(team, project.id), { message: 'the fix within a minute', ...WITHIN_A_MINUTE }).toEqual([`${short(fixed)} release/5 missing`])
  const fix = row(editor, fixed)
  await expect(fix, 'the open page shows it by itself').toBeVisible({ timeout: 30_000 })
  await expect(fix.locator('[data-release-fix-answer]')).toHaveText('Not on main')
  await expect(fix.locator('[data-release-fix-releases]')).toHaveText('Releases: Version 5')
  await expect(fix.locator('[data-release-fix-commit] a, a[data-release-fix-commit]').first()).toHaveAttribute('href', new RegExp(`/${repo.fullName}/commit/${fixed}$`))
  await press(editor, fix.getByRole('button', { name: `Show files: commit ${short(fixed)}` }))
  await expect(fix.locator('[data-release-fix-file]')).toHaveText(/^src\/login\.ts.*line 2: not on main$/)
  await expectNoSeriousViolations(editor)
  await fitsAt320(editor)
  await section(editor).screenshot({ path: test.info().outputPath('release-fixes.png') })
  const runs = async () => (await client.call('specs.automations.runs', { params: { orgId: team.orgId, automationId }, query: { limit: 25 } })).items.map((r) => [r.triggerSummary.branch ?? null, r.triggerSummary.commit])
  await expect.poll(runs, { timeout: 60_000 }).toEqual([['release/5', fixed]])

  // the notice's address leads to the heading
  await editor.goto(`${releasesPage(team, 'RF')}#release-fixes`)
  await expect(section(editor).locator('#release-fixes')).toBeFocused()

  // one work item, also when it is pressed twice; it holds what was found
  await fix.locator('[data-release-fix-make-item]').dblclick()
  await expect(done(editor)).toContainText(`A work item was made for the fix of commit ${short(fixed)}.`)
  await expect(fix.locator('[data-release-fix-make-item]')).toHaveCount(0)
  const items = (await client.call('specs.workItems.list', { params: { orgId: team.orgId, projectId: project.id }, query: { limit: 25 } })).items
  expect(items.map((i) => i.title)).toEqual([`Bring fix ${short(fixed)} from release/5 to main`])
  await fix.locator('[data-release-fix-item] a').click()
  await expect(editor).toHaveURL(new RegExp(`/items/${items[0]!.key}$`))
  await expect(editor.getByText(`Commit ${short(fixed)} of`)).toBeVisible()
  await expect(editor.getByText('src/login.ts, line 2')).toBeVisible()

  // a second push to the release branch does not list the first fix again
  await openShown(editor, team, releasesPage(team, 'RF'), fix)
  const second = await repo.push('release/5', { 'src/session.ts': SESSION('8') }, 'Shorter sessions')
  await expect.poll(async () => (await openFixes(team, project.id)).sort(), WITHIN_A_MINUTE).toEqual([`${short(fixed)} release/5 missing`, `${short(second)} release/5 missing`].sort())

  // the same change on main, with another commit and more around it: the entry closes by itself on the open page
  const picked = await repo.push('main', { 'src/login.ts': `// Moved a line down since.\n${LOGIN('5')}` }, 'Lock after five tries, on main')
  expect(picked).not.toBe(fixed)
  await expect(fix).toHaveCount(0, { timeout: 60_000 })
  await expect(row(editor, second)).toBeVisible()
  await press(editor, section(editor).locator('[data-release-fixes-show-closed]'))
  await expect(closedRow(editor, fixed).locator('[data-release-fix-outcome="on_main"]')).toContainText(`On main since a push`)
  await expect(closedRow(editor, fixed)).toContainText(`Commit ${short(picked)}`)
  await expect(closedRow(editor, fixed).locator('[data-release-fix-item]')).toContainText(items[0]!.key)

  // not needed: Escape changes nothing, a reason is needed, and it is text
  const other = row(editor, second)
  await press(editor, other.locator('[data-release-fix-close]'))
  await expect(dialog(editor)).toBeVisible()
  await editor.keyboard.press('Escape')
  await expect(dialog(editor)).toHaveCount(0)
  await expect(other.locator('[data-release-fix-close]')).toBeFocused()
  await editor.keyboard.press('Enter')
  await dialog(editor).locator('[data-release-fix-close-submit]').click()
  await expect(dialog(editor).getByRole('alert')).toHaveText(en('specs.releaseFixes.close.reasonRequired'))
  await expect(dialog(editor).getByRole('textbox')).toBeFocused()
  await expectNoSeriousViolations(editor)
  await fitsAt320(editor)
  await editor.keyboard.type('Sessions are kept elsewhere 🧪 <b>since then</b>')
  await dialog(editor).locator('[data-release-fix-close-submit]').click()
  await expect(other).toHaveCount(0)
  await expect(done(editor)).toContainText(`The fix of commit ${short(second)} left the list.`)
  await expect(done(editor)).toBeFocused()

  // who may only read sees both, without an action
  for (const email of [COMMENTER, VIEWER]) {
    const reader = team.people[email]!.page
    await openShown(reader, team, releasesPage(team, 'RF'), section(reader))
    await press(reader, section(reader).locator('[data-release-fixes-show-closed]'))
    await expect(closedRow(reader, second).locator('[data-release-fix-reason]')).toHaveText('Sessions are kept elsewhere 🧪 <b>since then</b>')
    await expect(closedRow(reader, second)).toContainText(/Eddie Editor said .* that main does not need it\./)
    await expect(section(reader).locator('[data-release-fix-make-item], [data-release-fix-close], [data-release-fix-open]')).toHaveCount(0)
    await expectNoSeriousViolations(reader)
  }

  // opened again; then the release branch is deleted: the fix stays and says so, and no run starts
  await press(editor, closedRow(editor, second).locator('[data-release-fix-open]'))
  await expect(row(editor, second)).toBeVisible()
  await expect(done(editor)).toContainText('is on the list again.')
  const before = (await runs()).length
  await repo.branch('release/5', null, second)
  await expect.poll(async () => (await listOf(team, project.id)).open[0]?.branchGone, WITHIN_A_MINUTE).toBe(true)
  await reloadShown(editor, team, row(editor, second))
  await expect(row(editor, second).locator('[data-release-fix-gone]')).toBeVisible()
  await holds(async () => (await runs()).length, before, 5_000, 'no run for a deleted branch')
})

test('RPO-14: a request that fails says so and a second try works; a fix closed in another tab meanwhile; the kill switch', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [])
  const client = clientOf(team)
  const repo = await onGitHub(team, fakeGithub)
  const project = await projectOf(team, repo, 'RG')
  const base = await repo.push('main', { 'src/login.ts': LOGIN('10'), 'src/session.ts': SESSION('24') }, 'Login and session')
  await repo.branch('release/5', base)
  await releaseOf(team, project, 'Version 5', 'release/5')
  await watching(team, project.id, repo)
  const one = await repo.push('release/5', { 'src/login.ts': LOGIN('5') }, 'Lock after five tries')
  const two = await repo.push('release/5', { 'src/session.ts': SESSION('8') }, 'Shorter sessions')
  await expect.poll(async () => (await openFixes(team, project.id)).length, WITHIN_A_MINUTE).toBe(2)
  const page = team.owner.page
  await openShown(page, team, releasesPage(team, 'RG'), row(page, one))

  // a lost answer: the page says it, and the same press again makes one item
  team.owner.consoleGuard.allow(/release-fixes|status of (503|409|404)/)
  const lost = { status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'unavailable', message: 'Try again', requestId: 'r' } }) }
  await page.route('**/release-fixes/*/work-item', (route) => route.fulfill(lost))
  await row(page, one).locator('[data-release-fix-make-item]').click()
  await expect(page.locator('.web-request-error')).toContainText(en('specs.project.errors.unavailable'))
  await expectNoSeriousViolations(page)
  await page.unroute('**/release-fixes/*/work-item')
  await row(page, one).locator('[data-release-fix-make-item]').click()
  await expect(row(page, one).locator('[data-release-fix-item]')).toBeVisible()
  await expect(page.locator('.web-request-error')).toHaveCount(0)

  // too long a reason stays in the dialog; of a fix that another tab closed meanwhile the first reason stays
  await row(page, two).locator('[data-release-fix-close]').click()
  await dialog(page).getByRole('textbox').fill('x'.repeat(501))
  await expect(dialog(page).getByRole('alert')).toHaveText('Use at most 500 characters.')
  await dialog(page).getByRole('textbox').fill('Not there any more')
  const fixTwo = (await listOf(team, project.id)).open.find((f) => f.commit === two)!
  await client.call('specs.releaseFixes.close', { params: { orgId: team.orgId, projectId: project.id, fixId: fixTwo.id }, body: { reason: 'From another tab' } })
  await expect(row(page, two), 'gone behind the open dialog').toHaveCount(0, { timeout: 30_000 })
  await dialog(page).locator('[data-release-fix-close-submit]').click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(done(page)).toContainText(`The fix of commit ${short(two)} left the list.`)
  expect((await listOf(team, project.id)).closed.map((f) => f.closed?.reason)).toEqual(['From another tab'])

  // the switch off: neither the list nor the box, and a push is not looked at
  await setFlag('specs.release_fixes', '--deny-org', team.orgSlug)
  try {
    await expect.poll(async () => (await listOf(team, project.id)).state, { timeout: 60_000 }).toBe('off')
    await reloadShown(page, team, page.locator('[data-release-row]').first())
    await expect(section(page)).toHaveCount(0)
    await page.goto(`${specsPaths.project(team.orgSlug, 'RG')}/automations`)
    await page.locator('[data-automation-new]').click()
    await field(page, 'triggerType').selectOption('code_push')
    await expect(field(page, 'linkedFilesOnly')).toBeVisible()
    await expect(field(page, 'releaseBranches')).toHaveCount(0)
    const pushed = await repo.push('release/5', { 'src/more.ts': 'export const more = 1\n' }, 'While it is off')
    // the push is worked on after its webhook was answered: the switch stays off until then
    const waiting = `select count(*)::int as n from webhook_deliveries where event = 'push' and payload->>'after' = ${literal(pushed)} and status in ('queued', 'running')`
    await expect.poll(async () => (JSON.parse(await systemSql([waiting])) as Array<Array<{ n: number }>>)[0]![0]!.n, { timeout: 60_000 }).toBe(0)
  } finally {
    await setFlag('specs.release_fixes', '--remove-deny-org', team.orgSlug)
  }
  await expect.poll(async () => (await listOf(team, project.id)).state, { timeout: 60_000 }).toBe('ready')
  await holds(() => openFixes(team, project.id), [`${short(one)} release/5 missing`], 5_000, 'what was pushed while it was off is not looked at')
})

test('RPO-14, on GitLab: a fix on a release branch is listed with its commit on GitLab, and goes when main has the same change', async ({ browser, specsTeam }) => {
  test.skip(!(await fakeGitlabAnswers()), NEEDS_FAKE_GITLAB)
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [])
  const repo = await onGitLab(team)
  const project = await projectOf(team, repo, 'RL')
  const release = `release/${repo.root.slice(0, -1)}`
  const login = `${repo.root}src/login.ts`
  const base = await repo.push('main', { [login]: LOGIN('10') }, 'Login')
  await releaseOf(team, project, 'Version 5', release)
  await watching(team, project.id, repo)
  await repo.branch(release, base)
  try {
    const fixed = await repo.push(release, { [login]: LOGIN('5') }, 'Lock after five tries')
    await expect.poll(() => openFixes(team, project.id), { message: 'the fix within a minute', ...WITHIN_A_MINUTE }).toEqual([`${short(fixed)} ${release} missing`])
    const page = team.owner.page
    await openShown(page, team, releasesPage(team, 'RL'), row(page, fixed))
    await expect(row(page, fixed).locator('a').first()).toHaveAttribute('href', new RegExp(`/${FAKE_GITLAB_PROJECT}/-/commit/${fixed}$`))
    await repo.push('main', { [login]: LOGIN('5') }, 'Lock after five tries, on main')
    await expect(row(page, fixed)).toHaveCount(0, { timeout: 60_000 })
    await section(page).locator('[data-release-fixes-show-closed]').click()
    await expect(closedRow(page, fixed).locator('[data-release-fix-outcome="on_main"]')).toBeVisible()
  } finally {
    await repo.branch(release, null, base)
  }
})
