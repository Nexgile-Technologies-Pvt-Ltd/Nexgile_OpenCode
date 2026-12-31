/**
 * RPO-8's **New code** on the Design page, on the local stack (a fresh organisation per test, SPC-16's `specsTeam`), with
 * pushes of the fake GitHub and the fake GitLab (skipped without `cloud:dev --gitlab=fake`).
 *
 * - A project whose documents link no code gets the hint to start, also after a push of new files. Once a document links
 *   `src/todo.ts` and the folder `src/billing`, a push that adds `src/refunds` with 8 files and one file to `src/billing`
 *   puts `src/refunds` alone on the list within a minute, with its commit; **Show files** names them.
 * - **Write its document** opens the agent drawer with the Reverse engineering skill and the request for that folder;
 *   nothing is sent. **Leave out** asks for a reason: the folder goes, does not come back with another push, stands under
 *   the folders left out with who left it out and why, and comes back with **Put back**. **Link to a document** writes the
 *   link at the end of the design document, and the folder is gone, also after a reload. All by keyboard, at 320 px too,
 *   and axe finds no serious issue.
 * - A Commenter may only link, which waits as a suggestion; a Viewer reads the list.
 * - A refused request says why and a second try works; two tabs: a folder that is gone meanwhile says so.
 * - The notices on the Drift checks tab: an Admin changes them, an Editor reads them. With `specs.new_code` off for the
 *   organisation neither the list nor the notices show.
 */
import { randomBytes } from 'node:crypto'
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { setFlag } from '../support/admin.ts'
import type { FakeGithubHelpers } from '../support/fixtures.ts'
import { fakeGitlabAnswers, fakeGitlabRequest, fakeGitlabToken, NEEDS_FAKE_GITLAB, newGitlabSigningToken, ownGitlabProject, signedGitlabDelivery } from '../support/gitlab.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { holds } from '../support/waits.ts'
import { literal, shareConnection, systemSql } from './support/chat-turns.ts'
import { closeAgent } from './support/side-panel.ts'
import { seedDocument, storedMarkdown } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const COMMENTER = 'member@acme.test'
const VIEWER = 'viewer@acme.test'

/** A look runs within a minute of the push (the issue's first criterion). */
const WITHIN_A_MINUTE = { timeout: 60_000, intervals: [1_000] }

interface Repository {
  id: string
  fullName: string
  /** Paths of the test start here. */
  root: string
  push(files: Record<string, string>, message: string): Promise<string>
}

async function onGitHub(team: SpecsTeam, fakeGithub: FakeGithubHelpers): Promise<Repository> {
  const installed = await fakeGithub.installApp(team.org, { repositories: ['specs-demo'] })
  const repo = installed.repositories.find((r) => r.fullName.endsWith('/specs-demo'))!
  return {
    ...repo,
    root: '',
    async push(files, message) {
      const commit = await fakeGithub.pushCommit(repo.fullName, files, message)
      expect((await fakeGithub.sendWebhook('push', undefined, { repo: repo.fullName })).status).toBeLessThan(300)
      return commit
    },
  }
}

/** The fake GitLab sends no webhooks: they are signed here. */
async function onGitLab(team: SpecsTeam): Promise<Repository> {
  const token = fakeGitlabToken()
  const own = await ownGitlabProject('new-code')
  const project = `/api/v4/projects/${own.id}`
  const client = clientOf(team)
  const connected = await client.call('git.connections.create', { params: { orgId: team.orgId }, body: { provider: 'gitlab', baseUrl: stack.fakeGitlab, token, label: 'Fake GitLab' } })
  const signing = newGitlabSigningToken()
  await client.call('git.connections.webhook', { params: { orgId: team.orgId, installationId: connected.installation.id }, body: { signingToken: signing.text } })
  const there = new Set<string>()
  return {
    ...connected.repositories.find((r) => r.fullName === own.path)!,
    root: `new-code-${randomBytes(4).toString('hex')}/`,
    async push(files, message) {
      const res = await fakeGitlabRequest('POST', `${project}/repository/commits`, { token, body: { branch: 'main', commit_message: message, actions: Object.entries(files).map(([file_path, content]) => ({ action: there.has(file_path) ? 'update' : 'create', file_path, content })) } })
      expect(res.status, `the commit "${message}"`).toBe(201)
      const added = Object.keys(files).filter((path) => !there.has(path))
      for (const path of added) there.add(path)
      const made = res.body as { id: string; parent_ids: string[] }
      const d = signedGitlabDelivery('Push Hook', { object_kind: 'push', before: made.parent_ids[0], after: made.id, ref: 'refs/heads/main', checkout_sha: made.id, project_id: own.id, project: { id: own.id, path_with_namespace: own.path, default_branch: 'main', visibility_level: 0 }, commits: [{ id: made.id, message, added, modified: [], removed: [] }], total_commits_count: 1 }, signing.key)
      expect((await fetch(`${stack.api}/api/v1/webhooks/gitlab/${connected.installation.id}`, { method: 'POST', headers: d.headers, body: d.body })).status).toBe(202)
      return made.id
    },
  }
}

const files = (folder: string, count: number, from = 1) => Object.fromEntries(Array.from({ length: count }, (_, i) => [`${folder}/part${from + i}.ts`, `export const part${from + i} = ${from + i}\n`]))

async function projectOf(team: SpecsTeam, repo: Repository, key: string, members: Record<string, 'editor' | 'commenter' | 'viewer'> = {}) {
  const project = await createProject(team, { name: 'New code', key, visibility: 'organisation' })
  for (const [email, role] of Object.entries(members)) await addProjectMember(team, project.id, email, role)
  await clientOf(team).call('specs.repositories.connect', { params: { orgId: team.orgId, projectId: project.id }, body: { gitRepositoryId: repo.id } })
  return project
}

/** A system design document that links `links`, stored with them (a seeded text has none until its document moves). */
async function designOf(team: SpecsTeam, projectId: string, name: string, title: string, links: string[]): Promise<string> {
  const client = clientOf(team)
  const doc = await client.call('specs.projectDocs.create', { params: { orgId: team.orgId, projectId }, body: { kind: 'system_design', name, title, scope: 'service' } })
  await seedDocument(team, doc.id, `# ${title}\n\n## Code\n\nIts code: ${links.join(', ')}.\n`)
  await client.call('specs.projectDocs.update', { params: { orgId: team.orgId, documentId: doc.id }, body: { exportPath: `.nexgile/steering/design-${name}-code.md` } })
  await expect.poll(async () => (await client.call('specs.designDocs.links', { params: { orgId: team.orgId, documentId: doc.id } })).items.length, { message: `the links of ${title}`, timeout: 30_000, intervals: [500] }).toBe(links.length)
  return doc.id
}

const listOf = (team: SpecsTeam, projectId: string) => clientOf(team).call('specs.newCode.list', { params: { orgId: team.orgId, projectId } })
const folders = async (team: SpecsTeam, projectId: string) => (await listOf(team, projectId)).folders.map((f) => `${f.folder}:${f.files}`)

const designPage = (team: SpecsTeam, key: string) => `${specsPaths.project(team.orgSlug, key)}/design`
const section = (page: Page) => page.locator('[data-new-code]')
const row = (page: Page, folder: string) => section(page).locator(`[data-new-code-folder="${folder}"]`)
const leftOut = (page: Page, folder: string) => section(page).locator(`[data-new-code-left-out="${folder}"]`)
const dialog = (page: Page, name: 'link' | 'leave-out') => page.locator(`[data-settings-dialog="new-code-${name}"]`)
const drawer = (page: Page) => page.locator('[data-agent-drawer]')
const openDesign = (page: Page, team: SpecsTeam, key: string) => openShown(page, team, `${designPage(team, key)}?view=text`, section(page))

async function press(page: Page, button: ReturnType<Page['locator']>) {
  await button.focus()
  await page.keyboard.press('Enter')
}

async function fitsAt320(page: Page) {
  const size = page.viewportSize()
  await page.setViewportSize({ width: 320, height: 800 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  if (size) await page.setViewportSize(size)
}

test('RPO-8: a push of new files is on the list within a minute, with its commit; write, leave out, put back and link, by keyboard; no list without a code link', async ({ browser, specsTeam, scriptedModel, fakeGithub }) => {
  test.setTimeout(420_000)
  const team = await specsTeam(browser, [
    { email: EDITOR, orgRole: 'editor' },
    { email: COMMENTER, orgRole: 'editor' },
    { email: VIEWER, orgRole: 'viewer' },
  ])
  await shareConnection(team, await scriptedModel(() => ({ content: 'ok' }), { reply: 'ok' }))
  const repo = await onGitHub(team, fakeGithub)
  const project = await projectOf(team, repo, 'NC', { [EDITOR]: 'editor', [COMMENTER]: 'commenter', [VIEWER]: 'viewer' })
  const editor = team.people[EDITOR]!.page

  // no document links code: the hint to start, and nothing else, also after a push
  await openDesign(editor, team, 'NC')
  await expect(section(editor)).toHaveAttribute('data-new-code', 'no_links')
  await expect(section(editor)).toContainText('No document of this project links code yet')
  await repo.push(files('src/early', 3), 'Early code')
  await holds(async () => (await listOf(team, project.id)).state, 'no_links', 5_000, 'no list without a code link')
  await expectNoSeriousViolations(editor)
  await section(editor).locator('[data-new-code-start]').click()
  await expect(drawer(editor).locator('[data-chat-question]')).toHaveValue(en('specs.newCode.startRequest'))
  await expect(drawer(editor).locator('[data-chat-skill="reverse-engineering"]')).toBeVisible()
  await closeAgent(editor)

  const billing = await designOf(team, project.id, 'billing', 'Billing service', ['#[[file:src/todo.ts]]', '#[[folder:src/billing]]'])
  await designOf(team, project.id, 'orders', 'Order service', ['#[[file:package.json]]'])

  // 8 files in a new folder, one in a folder that a document links, and what needs no document
  const commit = await repo.push({ ...files('src/refunds', 8), 'src/billing/invoice.ts': 'export const invoice = 1\n', 'src/refunds/refunds.test.ts': 'export {}\n', 'docs/logo.png': 'not a picture' }, 'Refunds')
  await expect.poll(() => folders(team, project.id), { message: 'the folder within a minute', ...WITHIN_A_MINUTE }).toEqual(['src/refunds:8'])
  await reloadShown(editor, team, row(editor, 'src/refunds'))
  await expect(section(editor)).toHaveAttribute('data-new-code', '1')
  const refunds = row(editor, 'src/refunds')
  await expect(refunds.locator('[data-new-code-files]')).toHaveText('8 new files')
  await expect(refunds.locator('[data-new-code-commit]')).toHaveAttribute('data-new-code-commit', commit)
  await expect(refunds.locator('[data-new-code-commit]')).toHaveAttribute('href', new RegExp(`/${repo.fullName}/commit/${commit}$`))
  await press(editor, refunds.getByRole('button', { name: 'Show files: src/refunds' }))
  await expect(refunds.locator('[data-new-code-file-list] li')).toHaveText(Array.from({ length: 8 }, (_, i) => `part${i + 1}.ts`))
  await expectNoSeriousViolations(editor)
  await fitsAt320(editor)
  await section(editor).screenshot({ path: test.info().outputPath('new-code.png') })

  // Write its document: the request and the skill, nothing sent
  await press(editor, refunds.locator('[data-new-code-write]'))
  await expect(drawer(editor).locator('[data-chat-question]')).toHaveValue(en('specs.newCode.write.request', { folder: 'src/refunds', repository: repo.fullName }))
  await expect(drawer(editor).locator('[data-chat-skill="reverse-engineering"]')).toBeVisible()
  await expect(drawer(editor).locator('[data-chat-message]')).toHaveCount(0)
  await editor.keyboard.press('Escape')

  // Leave out: a reason is needed; Escape changes nothing
  await press(editor, refunds.locator('[data-new-code-leave-out]'))
  await expect(dialog(editor, 'leave-out')).toBeVisible()
  await editor.keyboard.press('Escape')
  await expect(dialog(editor, 'leave-out')).toHaveCount(0)
  await expect(refunds.locator('[data-new-code-leave-out]')).toBeFocused()
  await editor.keyboard.press('Enter')
  await dialog(editor, 'leave-out').locator('[data-new-code-submit]').click()
  const reason = dialog(editor, 'leave-out').locator('[data-new-code-reason-field]')
  await expect(reason).toBeFocused()
  await expect(dialog(editor, 'leave-out').getByRole('alert')).toHaveText(en('specs.newCode.leaveOut.reasonRequired'))
  await expectNoSeriousViolations(editor)
  await editor.keyboard.type('A spike 🧪 <b>that goes</b>')
  await dialog(editor, 'leave-out').locator('[data-new-code-submit]').click()
  await expect(refunds).toHaveCount(0)
  await expect(section(editor).locator('[data-new-code-done]')).toContainText('src/refunds is left out.')
  await expect(section(editor).locator('[data-new-code-done]')).toBeFocused()
  await expect(section(editor).locator('[data-new-code-none]')).toBeVisible()

  // more files in it do not bring it back; the list of what is left out says who and why
  await repo.push({ ...files('src/refunds', 2, 9), ...files('src/reports', 1) }, 'More refunds, and reports')
  await expect.poll(() => folders(team, project.id), { message: 'only the other folder', ...WITHIN_A_MINUTE }).toEqual(['src/reports:1'])
  const viewer = team.people[VIEWER]!.page
  await openShown(viewer, team, `${designPage(team, 'NC')}?view=text`, row(viewer, 'src/reports'))
  await expect(section(viewer).locator('[data-new-code-write], [data-new-code-link], [data-new-code-leave-out]')).toHaveCount(0)
  await press(viewer, section(viewer).locator('[data-new-code-show-left-out]'))
  await expect(leftOut(viewer, 'src/refunds').locator('[data-new-code-reason]')).toHaveText('A spike 🧪 <b>that goes</b>')
  await expect(leftOut(viewer, 'src/refunds')).toContainText('10 new files')
  await expect(leftOut(viewer, 'src/refunds')).toContainText('Left out by Eddie Editor')
  await expect(viewer.locator('[data-new-code-put-back]')).toHaveCount(0)
  await expectNoSeriousViolations(viewer)
  await fitsAt320(viewer)

  await reloadShown(editor, team, row(editor, 'src/reports'))
  await press(editor, section(editor).locator('[data-new-code-show-left-out]'))
  await press(editor, leftOut(editor, 'src/refunds').locator('[data-new-code-put-back]'))
  await expect(refunds.locator('[data-new-code-files]')).toHaveText('10 new files')
  await expect(section(editor).locator('[data-new-code-done]')).toContainText('src/refunds is no longer left out.')

  // Link to a document: written at its end, and the folder is gone, also after a reload
  await press(editor, refunds.locator('[data-new-code-link]'))
  await dialog(editor, 'link').locator('[data-new-code-document]').selectOption(billing)
  await expectNoSeriousViolations(editor)
  await dialog(editor, 'link').locator('[data-new-code-submit]').click()
  await expect(refunds).toHaveCount(0)
  const done = section(editor).locator('[data-new-code-done]')
  await expect(done).toContainText('“Billing service” links src/refunds now.')
  await expect(done.getByRole('link')).toHaveAttribute('href', `${designPage(team, 'NC')}/billing`)
  await expect.poll(() => storedMarkdown(team, billing), { timeout: 30_000 }).toContain('#[[folder:src/refunds]]')
  await expect.poll(() => folders(team, project.id), { message: 'the stored links cover the folder', timeout: 60_000 }).toEqual(['src/reports:1'])
  await reloadShown(editor, team, row(editor, 'src/reports'))
  await expect(refunds).toHaveCount(0)

  // a Commenter may only suggest the link: the folder waits until somebody accepts it
  const commenter = team.people[COMMENTER]!.page
  await openShown(commenter, team, `${designPage(team, 'NC')}?view=text`, row(commenter, 'src/reports'))
  await expect(row(commenter, 'src/reports').locator('[data-new-code-write], [data-new-code-leave-out]')).toHaveCount(0)
  await row(commenter, 'src/reports').locator('[data-new-code-link]').click()
  await dialog(commenter, 'link').locator('[data-new-code-document]').selectOption(billing)
  await dialog(commenter, 'link').locator('[data-new-code-submit]').click()
  await expect(section(commenter).locator('[data-new-code-done]')).toContainText('“Billing service” has a suggestion that links src/reports.')
  await expect(row(commenter, 'src/reports')).toBeVisible()
  const [suggestion] = (await clientOf(team).call('specs.suggestions.list', { params: { orgId: team.orgId, documentId: billing }, query: { status: 'pending' } })).items
  await clientOf(team).call('specs.suggestions.accept', { params: { orgId: team.orgId, suggestionId: suggestion!.id } })
  // accepted: it leaves the open page by itself, without a reload
  await expect(row(commenter, 'src/reports')).toHaveCount(0, { timeout: 60_000 })
})

test('RPO-8: a request that fails says so and a second try works; a folder gone meanwhile says so; the switch off; the notices', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const repo = await onGitHub(team, fakeGithub)
  const project = await projectOf(team, repo, 'NN', { [EDITOR]: 'editor' })
  const design = await designOf(team, project.id, 'todo', 'Todo service', ['#[[file:src/todo.ts]]'])
  await repo.push({ ...files('src/refunds', 2), ...files('src/reports', 1), 'main.ts': 'export {}\n' }, 'New code')
  await expect.poll(async () => (await folders(team, project.id)).sort(), WITHIN_A_MINUTE).toEqual([':1', 'src/refunds:2', 'src/reports:1'])
  const page = team.owner.page
  await openShown(page, team, `${designPage(team, 'NN')}?view=text`, row(page, 'src/refunds'))
  await expect(row(page, '')).toContainText('Files at the root')

  // a lost answer: the dialog says it, and the same press again leaves the folder out once
  team.owner.consoleGuard.allow(/leave-out|status of 503/)
  await page.route('**/leave-out', (route) => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'unavailable', message: 'Try again', requestId: 'r' } }) }))
  await row(page, 'src/reports').locator('[data-new-code-leave-out]').click()
  await dialog(page, 'leave-out').locator('[data-new-code-reason-field]').fill('Generated by hand')
  await dialog(page, 'leave-out').locator('[data-new-code-submit]').click()
  await expect(dialog(page, 'leave-out').locator('[data-specs-problem]')).toBeVisible()
  await page.unroute('**/leave-out')
  await dialog(page, 'leave-out').locator('[data-new-code-submit]').dblclick()
  await expect(row(page, 'src/reports')).toHaveCount(0)

  // too long a reason stays in the dialog
  await row(page, 'src/refunds').locator('[data-new-code-leave-out]').click()
  await dialog(page, 'leave-out').locator('[data-new-code-reason-field]').fill('x'.repeat(501))
  await expect(dialog(page, 'leave-out').getByRole('alert')).toHaveText('Use at most 500 characters.')
  await page.keyboard.press('Escape')

  // the files at the root are linked one by one; a folder that another tab linked meanwhile says so and goes
  await row(page, 'src/refunds').locator('[data-new-code-link]').click()
  const refunds = (await listOf(team, project.id)).folders.find((f) => f.folder === 'src/refunds')!
  team.owner.consoleGuard.allow(/status of (409|404)|new-code\/.*\/link/)
  await clientOf(team).call('specs.newCode.link', { params: { orgId: team.orgId, projectId: project.id, folderId: refunds.id }, body: { documentId: design } })
  await expect.poll(() => folders(team, project.id), { timeout: 60_000 }).toEqual([':1'])
  await dialog(page, 'link').locator('[data-new-code-submit]').click()
  await expect(dialog(page, 'link').locator('[data-specs-problem]')).toHaveText(/The documents link all of this folder by now\.|This is no longer there/)
  await expect(dialog(page, 'link').locator('[data-new-code-submit]')).toBeDisabled()
  await dialog(page, 'link').getByRole('button', { name: en('specs.project.cancel') }).click()
  await expect(row(page, 'src/refunds')).toHaveCount(0)
  await row(page, '').locator('[data-new-code-link]').click()
  await dialog(page, 'link').locator('[data-new-code-submit]').click()
  await expect(row(page, '')).toHaveCount(0)
  await expect.poll(() => storedMarkdown(team, design), { timeout: 30_000 }).toContain('#[[file:main.ts]]')

  // the notices: from the list to their form; an Editor reads them
  await section(page).getByRole('link', { name: en('specs.newCode.noticesLink') }).click()
  const form = page.locator('[data-new-code-notices="edit"]')
  await expect(page.locator('#new-code-notices')).toBeFocused()
  const save = form.locator('[data-new-code-notices-save]')
  await expect(save).toBeDisabled()
  await form.locator('[data-new-code-notice="weekly"]').uncheck()
  await form.locator('[data-new-code-notice="alert"]').check()
  await expect(form.locator('[data-new-code-notice="files"]')).toHaveValue('10')
  await expect(form.locator('[data-new-code-notice="days"]')).toHaveValue('14')
  await form.locator('[data-new-code-notice="days"]').fill('0')
  await expect(form).toContainText('Enter a whole number from 1 to 365.')
  await expect(save).toBeDisabled()
  await form.locator('[data-new-code-notice="days"]').fill('21')
  await expectNoSeriousViolations(page)
  await fitsAt320(page)
  await save.click()
  await expect(form).toContainText(en('specs.newCode.notices.saved'))
  expect((await listOf(team, project.id)).settings).toEqual({ weekly: false, alert: { files: 10, days: 21 } })
  const editor = team.people[EDITOR]!.page
  await openShown(editor, team, specsPaths.settings(team.orgSlug, 'NN', 'drift-checks'), editor.locator('[data-new-code-notices="read"]'))
  await expect(editor.locator('[data-new-code-notice="days"]')).toHaveValue('21')
  await expect(editor.locator('[data-new-code-notice="days"]')).toBeDisabled()
  await expect(editor.locator('[data-new-code-notices-save]')).toHaveCount(0)

  // the switch off: neither the list nor the notices
  await setFlag('specs.new_code', '--deny-org', team.orgSlug)
  try {
    await expect.poll(async () => (await listOf(team, project.id)).state, { timeout: 60_000 }).toBe('off')
    await openShown(editor, team, `${designPage(team, 'NN')}?view=text`, editor.locator('[data-code-coverage]'))
    await expect(section(editor)).toHaveCount(0)
    await openShown(page, team, specsPaths.settings(team.orgSlug, 'NN', 'drift-checks'), page.locator('[data-drift-settings]'))
    await expect(page.locator('[data-drift-list], [data-drift-empty]')).toBeVisible()
    await expect(page.locator('[data-new-code-notices]')).toHaveCount(0)
  } finally {
    await setFlag('specs.new_code', '--remove-deny-org', team.orgSlug)
  }
})

test('RPO-8, on GitLab: a push of new files is on the list with its commit on GitLab; Leave out, Put back and Link to a document', async ({ browser, specsTeam }) => {
  test.skip(!(await fakeGitlabAnswers()), NEEDS_FAKE_GITLAB)
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [])
  const repo = await onGitLab(team)
  const project = await projectOf(team, repo, 'NG')
  const todo = await repo.push({ [`${repo.root}src/todo.ts`]: 'export const items = []\n' }, 'The todo code')
  // it is looked at after its webhook was answered. A look that comes only after the link below would take this push and the next one for one
  const looks = `select status from jobs where kind = 'specs.new_code.look' and payload->>'commit' = ${literal(todo)}`
  await expect.poll(async () => (JSON.parse(await systemSql([looks])) as Array<Array<{ status: string }>>)[0]!.map((job) => job.status), WITHIN_A_MINUTE).toEqual(['done'])
  const design = await designOf(team, project.id, 'todo', 'Todo service', [`#[[folder:${repo.root}src]]`])
  // a first push after the link: only what comes from now on is new
  const folder = `${repo.root}refunds`
  const commit = await repo.push({ ...files(folder, 8), [`${repo.root}src/more.ts`]: 'export {}\n' }, 'Refunds')
  await expect.poll(() => folders(team, project.id), { message: 'the folder within a minute', ...WITHIN_A_MINUTE }).toEqual([`${folder}:8`])

  const page = team.owner.page
  await openShown(page, team, `${designPage(team, 'NG')}?view=text`, row(page, folder))
  await expect(row(page, folder).locator('[data-new-code-commit]')).toHaveAttribute('href', new RegExp(`/${repo.fullName}/-/commit/${commit}$`))
  await row(page, folder).locator('[data-new-code-leave-out]').click()
  await dialog(page, 'leave-out').locator('[data-new-code-reason-field]').fill('A spike')
  await dialog(page, 'leave-out').locator('[data-new-code-submit]').click()
  await expect(row(page, folder)).toHaveCount(0)
  await repo.push(files(folder, 1, 9), 'One more')
  await holds(() => folders(team, project.id), [], 5_000, 'left out, it does not come back')
  await section(page).locator('[data-new-code-show-left-out]').click()
  await leftOut(page, folder).locator('[data-new-code-put-back]').click()
  await expect(row(page, folder)).toBeVisible()
  await row(page, folder).locator('[data-new-code-link]').click()
  await dialog(page, 'link').locator('[data-new-code-submit]').click()
  await expect(row(page, folder)).toHaveCount(0)
  await expect.poll(() => storedMarkdown(team, design), { timeout: 30_000 }).toContain(`#[[folder:${folder}]]`)
})
