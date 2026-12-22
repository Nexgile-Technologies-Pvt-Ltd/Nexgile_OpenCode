/**
 * SAG-07 on the local stack: the code index of a workspace's repository, on the Workspaces settings page's "Code index"
 * dialog. A new workspace on the fake App's `hello-world` indexes its default branch (Indexing…, then Ready with a file
 * count and the commit); a commit pushed to the default branch through the fake's Git smart HTTP and its signed `push`
 * webhook move the line to that commit within 60 seconds; a push while the workspace is stopped reads "Waiting for the
 * workspace to start (1 push since)", and starting it brings the index to that commit. The lines are in an
 * `aria-live="polite"` region and the dialog passes axe (WCAG 2.2 AA). Under the line, what the index did not take, by
 * reason, as the runner counted it (CIX-1). In a chat of the workspace, `#codebase greet`
 * adds the code of the session's working folder to the model request (the `chatContext` channels a cloud session
 * already has).
 *
 * Making a workspace needs runner containers (`NEXGILE_DEV_RUNNERS=provider`, docs/cloud/local-stack.md): the tests
 * skip without them.
 */
import type { Page, TestInfo } from '@playwright/test'
import type { Workspace } from '@nexgile/platform-client'
import { lastUserText } from '../../electron/e2e/support/fake-llm-server.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test, type InstalledApp, type TestOrg } from './support/fixtures.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { en } from './support/session-checks.ts'
import { asOwner, deleteWorkspaces, trustAndOpen } from './support/workspace.ts'

const settings = (org: TestOrg) => `/o/${org.slug}/settings/workspaces`
const row = (page: Page, id: string) => page.locator(`[data-settings-table="workspaces"] [data-row-key="${id}"]`)
const dialog = (page: Page) => page.locator('dialog[data-settings-dialog="code-index"]')
const line = (page: Page, repository: string) => dialog(page).locator(`[data-code-index-repository="${repository}"]`)

/** The index takes a few seconds on `hello-world`; the runner has to start first. */
const READY_TIMEOUT = 180_000
/** SAG-07's promise: a push to the default branch shows within 60 seconds. */
const PUSH_TIMEOUT = 60_000

async function createWorkspace(org: TestOrg, installed: InstalledApp, name = 'hello-world'): Promise<Workspace> {
  return asOwner(org, async client => (await client.call('workspaces.create', { params: { orgId: org.id }, body: { name, repositoryIds: [installed.repositories[0]!.id] } })).workspace)
}

async function waitForState(org: TestOrg, workspaceId: string, state: string): Promise<void> {
  await expect.poll(
    () => asOwner(org, async client => (await client.call('workspaces.get', { params: { orgId: org.id, workspaceId } })).workspace.state),
    { timeout: 120_000, intervals: [1_000] },
  ).toBe(state)
}

async function openCodeIndex(page: Page, org: TestOrg, ws: Pick<Workspace, 'id' | 'name'>): Promise<void> {
  await page.goto(settings(org))
  await row(page, ws.id).getByRole('button', { name: en('specs.codeIndex.controlOf', { name: ws.name }) }).click()
  await expect(dialog(page)).toBeVisible()
  await expect(dialog(page).getByRole('heading', { name: en('specs.codeIndex.title', { name: ws.name }) })).toBeVisible()
}

/** platform-api took the signed delivery (PLT-05 answers 2xx once it is stored). */
function expectDelivered(delivery: { status: number | null; error?: string | null }): void {
  expect({ status: delivery.status, error: delivery.error ?? null }).toEqual({ status: expect.any(Number), error: null })
  expect(delivery.status! >= 200 && delivery.status! < 300).toBe(true)
}

async function screenshot(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  await testInfo.attach(name, { body: await dialog(page).screenshot(), contentType: 'image/png' })
}

test.describe('the code index of a workspace', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  let installed: InstalledApp

  test.beforeEach(async ({ org, fakeGithub }) => {
    installed = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
  })

  test.afterEach(async ({ org }) => {
    await deleteWorkspaces(org)
  })

  test('Ready with a file count; a push moves it to the pushed commit within 60 s; a push while stopped waits for the start; axe', async ({ page, org, fakeGithub }, testInfo) => {
    test.setTimeout(600_000)
    const repository = installed.repositories[0]!.fullName
    // CIX-1: three files of a type the search cannot read, a picture, and a file an ignore file names
    await fakeGithub.pushCommit(repository, { 'forms/a.xyz': 'A\n', 'forms/b.xyz': 'B\n', 'forms/c.xyz': 'C\n', 'logo.png': 'not a picture', '.nexgileignore': 'big-list.txt\n', 'big-list.txt': 'x\n' }, 'Files the search does not read')
    const ws = await createWorkspace(org, installed)
    await openCodeIndex(page, org, ws)

    // The state text is in a polite live region, so a screen reader hears it change
    await expect(dialog(page).locator('[data-code-index-status]')).toHaveAttribute('aria-live', 'polite')
    await expect(dialog(page).locator('[data-code-index-status] [data-code-index-list]')).toBeVisible({ timeout: READY_TIMEOUT })
    await expect(line(page, repository)).toHaveAttribute('data-code-index-state', 'ready', { timeout: READY_TIMEOUT })
    await expect(line(page, repository).locator('[data-code-index-line]')).toHaveText(/^Ready, [\d,]+ files?, at [0-9a-f]{7}, updated /)
    await expect(dialog(page).getByRole('button', { name: en('specs.codeIndex.rebuildOf', { repository }) })).toBeVisible()
    // CIX-1: what the index did not take, by reason, from the runner
    const leftOut = line(page, repository).locator('[data-code-index-left-out]')
    await expect(leftOut.locator('[data-left-out-row="unknown_type:=.xyz"]')).toHaveText('3 .xyz (unknown type)')
    await expect(leftOut.locator('[data-left-out-row="binary:"]')).toHaveAttribute('data-left-out-files', '1')
    await expect(leftOut.locator('[data-left-out-row^="ignored:"]').first()).toBeVisible()
    await expectNoSeriousViolations(page)
    await screenshot(page, testInfo, 'code-index-ready.png')

    // A commit pushed to the default branch, then GitHub's push webhook: the line reaches that commit
    const pushed = await fakeGithub.pushCommit(repository, { 'src/nexgile-probe.ts': 'export function nexgileProbe(): string {\n  return "probe"\n}\n' }, 'Add nexgileProbe')
    expectDelivered(await fakeGithub.sendWebhook('push', undefined, { repo: repository }))
    await expect(line(page, repository).locator('[data-code-index-line]')).toContainText(`at ${pushed.slice(0, 7)}`, { timeout: PUSH_TIMEOUT })

    // Stopped: a push waits for the start, and the dialog says the status is the last one reported
    await dialog(page).getByRole('button', { name: en('web.settings.workspaces.done') }).click()
    await asOwner(org, client => client.call('workspaces.stop', { params: { orgId: org.id, workspaceId: ws.id } }))
    await waitForState(org, ws.id, 'stopped')
    const whileStopped = await fakeGithub.pushCommit(repository, { 'src/nexgile-probe.ts': 'export function nexgileProbe(): string {\n  return "probe 2"\n}\n' }, 'Change nexgileProbe')
    expectDelivered(await fakeGithub.sendWebhook('push', undefined, { repo: repository }))
    await openCodeIndex(page, org, ws)
    await expect(line(page, repository).locator('[data-code-index-line]')).toHaveText(en('specs.codeIndex.waiting_one', { count: 1 }), { timeout: PUSH_TIMEOUT })
    await expect(line(page, repository)).toHaveAttribute('data-code-index-state', 'waiting')
    await expect(dialog(page)).toContainText(en('specs.codeIndex.cachedStopped'))
    // Rebuild needs a running workspace: the dialog says so instead of offering it
    await expect(dialog(page).getByRole('button', { name: en('specs.codeIndex.rebuildOf', { repository }) })).toHaveCount(0)
    await expect(dialog(page)).toContainText(en('specs.codeIndex.startToRebuild'))
    await expectNoSeriousViolations(page)
    await screenshot(page, testInfo, 'code-index-waiting.png')

    // Started: the runner catches up by itself, and the line reaches the commit pushed while it was stopped
    await asOwner(org, client => client.call('workspaces.start', { params: { orgId: org.id, workspaceId: ws.id } }))
    await waitForState(org, ws.id, 'running')
    await expect(line(page, repository).locator('[data-code-index-line]')).toContainText(`at ${whileStopped.slice(0, 7)}`, { timeout: READY_TIMEOUT })
    await expect(line(page, repository)).toHaveAttribute('data-code-index-state', 'ready')

    // Rebuild index: a full refresh, back to Ready at the same commit
    await dialog(page).getByRole('button', { name: en('specs.codeIndex.rebuildOf', { repository }) }).click()
    await expect(dialog(page).getByRole('status').filter({ hasText: en('specs.codeIndex.rebuildQueued', { repository }) })).toBeVisible()
    await expect(line(page, repository).locator('[data-code-index-line]')).toContainText(`at ${whileStopped.slice(0, 7)}`, { timeout: READY_TIMEOUT })
    await expect(line(page, repository)).toHaveAttribute('data-code-index-state', 'ready', { timeout: READY_TIMEOUT })
  })

  test('an editor of the workspace reads the code index and is not offered Rebuild index', async ({ page, org, addMember, signInAs }) => {
    test.setTimeout(300_000)
    const repository = installed.repositories[0]!.fullName
    const ws = await createWorkspace(org, installed)
    const editorId = await addMember(org, 'editor@acme.test', 'editor')
    await asOwner(org, client => client.call('workspaces.access.set', { params: { orgId: org.id, workspaceId: ws.id, userId: editorId }, body: { role: 'editor' } }))
    await signInAs(page, 'editor@acme.test', settings(org))
    await openCodeIndex(page, org, ws)
    await expect(line(page, repository)).toHaveAttribute('data-code-index-state', /^(ready|indexing|idle|unknown)$/, { timeout: READY_TIMEOUT })
    await expect(dialog(page).getByRole('button', { name: en('specs.codeIndex.rebuildOf', { repository }) })).toHaveCount(0)
    await expectNoSeriousViolations(page)
  })

  test('#codebase in a chat of the workspace adds the code of the session working folder', async ({ page, org, fakeModel }) => {
    test.setTimeout(600_000)
    const ws = await createWorkspace(org, installed)
    await page.goto(`/o/${org.slug}/agents/w/${ws.id}`)
    await trustAndOpen(page, fakeModel)
    await page.getByTestId('project-threads-button').click()
    await page.getByTestId('threads-panel-new-chat').click()
    const composer = page.locator('[contenteditable="true"]').first()
    await expect(composer).toBeVisible({ timeout: 30_000 })
    const details = page.getByRole('button', { name: en('sessionDetails.close') })
    if (await details.isVisible()) await details.click()
    await composer.click()
    await page.keyboard.type('#codeb')
    await page.getByRole('option', { name: /^#\s*codebase\b/ }).click({ timeout: 60_000 })
    await expect(composer).toHaveText(/#codebase\s*$/)
    await page.keyboard.type('what does greet do with an empty name?')
    await page.getByRole('button', { name: en('shortcuts.sendMessage') }).click()
    // '' until the request arrives, so the poll waits instead of throwing on undefined
    const sent = async () => (await fakeModel.requests()).map(r => lastUserText(r.body)).find(text => text.includes('#codebase what does greet do')) ?? ''
    await expect.poll(sent, { timeout: 120_000, intervals: [1_000] }).toMatch(/<context provider="codebase" path="[^"]*" language="markdown">/)
    expect(await sent()).toContain('src/greet.ts')
  })
})
