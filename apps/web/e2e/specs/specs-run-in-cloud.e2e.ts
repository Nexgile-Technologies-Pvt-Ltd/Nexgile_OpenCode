/**
 * HND-02's Run in cloud on the local stack in provider mode (`NEXGILE_DEV_RUNNERS=provider`; skipped otherwise): a
 * fresh organisation (`org`), a workspace on a copy of the fake GitHub's `hello-world` (`createReadyWorkspace`), and a
 * spec project with that repository connected and two work items made through `@nexgile/platform-client`.
 *
 * - The item page: **Run in cloud** opens the dialog (axe: no serious or critical issue; focus stays in it and goes
 *   back to the button when it closes), the workspace is chosen, the run starts and the run panel shows it (its status
 *   in a polite live region). The scripted thread commits, pushes and opens a pull request titled `RIC-1: …` whose body
 *   links the item: the item goes to In progress, then In review with the pull request listed, the panel shows the
 *   pull request and Finished (axe on the panel). A second run of the item answers 409 `run_active` and the button
 *   reads **View run**. **Open thread** opens the workspace page with the thread's card `RIC-1: <title>`. Merging the
 *   pull request through the fake GitHub moves the item to Done (SPC-12, `doneOnMerge` on), its history names the merge,
 *   and the run stays Finished; nothing before the merge set Done.
 * - The thread's first message has the brief inside `<work_item_brief>`, criteria 1 to 10 as its "Done when" lines and
 *   criteria 11 and 12 in the task; the run reaches Running within 60 seconds of Run in cloud.
 * - The second item, with the workspace stopped: `?runInCloud=1` on its page opens the dialog; the run wakes the
 *   workspace and starts (RUN-08), its thread works for minutes, and **Stop** ends the run Stopped within 10 seconds.
 * - `@nightly`: the same first half with a real model (`realModel`, DeepSeek by default; skipped without
 *   `NEXGILE_E2E_MODEL_API_KEY`): the model's own pull request takes the item to In review, and the merge to Done.
 *
 * Evidence: a screenshot of the run panel (`run-panel.png`) is attached to each test; run with `--trace on` for a
 * trace. The tests record a video (`test.use({ video: 'on' })`).
 */
import { randomBytes } from 'node:crypto'
import type { Page, TestInfo } from '@playwright/test'
import type { PlatformClient, WorkItemDetail } from '@nexgile/platform-client'
import { allMessagesText, autoModeVerdict, lastMessageRole, offeredToolName } from '../../../electron/e2e/support/fake-llm-server.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { FakeGithubHelpers, TestOrg } from '../support/fixtures.ts'
import { platformClient } from '../support/platform.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from '../support/runners.ts'
import { askedBy, startThreadsWithoutAsking, threadCard } from '../support/scripted.ts'
import { createReadyWorkspace, deleteWorkspaces, type ModelEndpoint } from '../support/workspace.ts'
import { expect, specsPaths, test } from './support/specs-fixtures.ts'

test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
test.use({ video: 'on' })

const KEY = 'RIC'
/** The item page follows the run through the project's events (and reads the item again every 10 s while a PR is open). */
const FOLLOW_MS = 60_000

const runButton = (page: Page) => page.locator('[data-run-in-cloud]')
const dialog = (page: Page) => page.locator('dialog[data-settings-dialog="run-in-cloud"]')
const panel = (page: Page) => page.locator('[data-cloud-run]')
const panelStatus = (page: Page) => panel(page).locator('[data-run-status-text]')
const itemStatus = (page: Page) => page.locator('[data-item-field="status"]')

/** How many tool results the thread got since its last user message (the scripted thread's step). */
function stepOf(body: unknown): number {
  const messages = (body as { messages?: Array<{ role?: string }> })?.messages ?? []
  let count = 0
  for (let i = messages.length - 1; i >= 0 && messages[i]?.role !== 'user'; i--) if (messages[i]?.role === 'tool') count++
  return count
}

/** The text of the request's first user message (a string, or the text parts of a list). */
function firstUserText(body: unknown): string {
  const first = (body as { messages?: Array<{ role: string; content: unknown }> }).messages?.find(m => m.role === 'user')
  if (typeof first?.content === 'string') return first.content
  if (Array.isArray(first?.content)) return (first.content as Array<{ text?: string }>).map(p => p.text ?? '').join('\n')
  return ''
}

/** A spec project `RIC` with the workspace's repository connected, and its items (Ready). */
async function projectWith(client: PlatformClient, org: TestOrg, repositoryId: string, items: Array<{ title: string; purpose: string; acceptance: string[] }>) {
  const project = await client.call('specs.projects.create', { params: { orgId: org.id }, body: { name: 'Run in cloud', key: KEY, visibility: 'private' } })
  await client.call('specs.repositories.connect', { params: { orgId: org.id, projectId: project.id }, body: { gitRepositoryId: repositoryId } })
  const made: Array<{ key: string; id: string }> = []
  for (const it of items) {
    const item = await client.call('specs.workItems.create', { params: { orgId: org.id, projectId: project.id }, body: { title: it.title, status: 'ready', description: { purpose: it.purpose, acceptance: it.acceptance } } })
    made.push({ key: item.key, id: item.id })
  }
  return { projectId: project.id, items: made }
}

const itemOf = (client: PlatformClient, org: TestOrg, key: string): Promise<WorkItemDetail> => client.call('specs.workItems.get', { params: { orgId: org.id, key }, query: {} })

async function shot(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  await panel(page).scrollIntoViewIfNeeded()
  await testInfo.attach(name, { body: await panel(page).screenshot(), contentType: 'image/png' })
}

/** Opens the dialog from the item page's button, checks it (axe, focus), and starts the run with the given budget. */
async function runFromDialog(page: Page, workspaceId: string, budget: string): Promise<void> {
  await expect(dialog(page)).toBeVisible()
  await expect(dialog(page).locator('[data-run-field="workspace"]')).toHaveValue(workspaceId, { timeout: 30_000 })
  await expectNoSeriousViolations(page)
  // the native modal keeps the focus inside it
  for (let i = 0; i < 12; i++) await page.keyboard.press('Tab')
  expect(await page.evaluate(() => !!document.activeElement?.closest('dialog[data-settings-dialog="run-in-cloud"]'))).toBe(true)
  await dialog(page).locator('[data-run-field="budget"]').fill(budget)
  await dialog(page).locator('[data-run-start]').click()
  await expect(dialog(page)).toBeHidden({ timeout: 30_000 })
}

/** The Run in cloud flow of `key` from the item page to In review (the thread opens the PR), then the merge to Done. */
async function runToDone(page: Page, testInfo: TestInfo, opts: { org: TestOrg; client: PlatformClient; fake: FakeGithubHelpers; workspaceId: string; repo: string; key: string; title: string; prTimeoutMs: number }): Promise<void> {
  const { org, client, fake, key } = opts
  await page.goto(specsPaths.item(org.slug, KEY, key))
  await expect(itemStatus(page)).toHaveValue('ready')

  // the dialog: Cancel gives the focus back to the button
  await runButton(page).click()
  await expect(dialog(page)).toBeVisible()
  await dialog(page).getByRole('button', { name: 'Cancel' }).click()
  await expect(dialog(page)).toBeHidden()
  await expect(runButton(page)).toBeFocused()

  await runButton(page).click()
  const asked = Date.now()
  await runFromDialog(page, opts.workspaceId, '2')
  await expect(panel(page)).toBeVisible({ timeout: 30_000 })
  await expect(panelStatus(page)).toHaveAttribute('aria-live', 'polite')
  // the runner is ready: running within 60 seconds of Run in cloud
  await expect(panel(page)).toHaveAttribute('data-run-status', /^(running|needs_you|finished)$/, { timeout: 60_000 })
  const startedIn = Date.now() - asked
  testInfo.annotations.push({ type: 'run started', description: `${Math.round(startedIn / 1000)} s after Run in cloud` })
  expect(startedIn).toBeLessThan(60_000)
  await expect(itemStatus(page)).not.toHaveValue('ready', { timeout: FOLLOW_MS })
  await expect(page.locator('[data-item-link="thread"]')).toBeVisible({ timeout: FOLLOW_MS })
  await expect(runButton(page)).toHaveAttribute('data-run-in-cloud', 'view')

  // a second run of the item while this one is active: 409 run_active
  const workspaceRepo = (await client.call('specs.cloudRuns.options', { params: { orgId: org.id, key } })).repositories[0]!.id
  await expect(client.call('specs.cloudRuns.create', { params: { orgId: org.id, key }, body: { workspaceId: opts.workspaceId, repositoryId: workspaceRepo } })).rejects.toMatchObject({ status: 409, code: 'run_active' })

  // the thread's pull request: In review, listed on the item and in the panel
  await expect.poll(async () => (await fake.pullRequests(opts.repo)).length, { timeout: opts.prTimeoutMs, intervals: [3000] }).toBeGreaterThan(0)
  const [pr] = await fake.pullRequests(opts.repo) as Array<{ number: number; title: string; body?: string; state: string }>
  expect(pr!.title.startsWith(`${key}: `)).toBe(true)
  expect(pr!.body ?? '').toContain(`Work item: [${key}](`)
  await expect(itemStatus(page)).toHaveValue('in_review', { timeout: FOLLOW_MS })
  await expect(panel(page)).toHaveAttribute('data-run-status', 'finished', { timeout: FOLLOW_MS })
  await expect(panel(page).locator('[data-run-pr]')).toHaveText(`#${pr!.number}`)
  await expect(page.locator(`[data-pr="${opts.repo}#${pr!.number}"]`)).toBeVisible({ timeout: FOLLOW_MS })
  await expectNoSeriousViolations(page)
  await shot(page, testInfo, 'run-panel.png')
  // no step before the merge set Done
  const before = await client.call('specs.workItems.events', { params: { orgId: org.id, key }, query: { limit: 100 } })
  expect(before.items.filter(e => e.field === 'status').map(e => e.new)).toEqual(expect.arrayContaining(['in_progress', 'in_review']))
  expect(before.items.filter(e => e.field === 'status' && e.new === 'done')).toEqual([])
  expect((await itemOf(client, org, key)).status).toBe('in_review')

  // a person merges it on GitHub: Done through SPC-12, the history names the merge, the run stays Finished
  await fake.mergePullRequest(opts.repo, pr!.number)
  await expect(itemStatus(page)).toHaveValue('done', { timeout: FOLLOW_MS })
  // the history names the merge: "GitHub · <repo>#<n>" (a long name is cut on screen and whole in its title). The open
  // page reads its history again on the project's events only, and the status above can come from its 10 s re-read
  // of the item instead, so the page is loaded again first
  await page.reload()
  await expect(itemStatus(page)).toHaveValue('done', { timeout: FOLLOW_MS })
  const merged = page.locator('[data-item-event="status"][data-item-event-source="github"]').first()
  await expect(merged).toBeVisible({ timeout: FOLLOW_MS })
  expect(await merged.evaluate(el => `${el.textContent ?? ''} ${el.querySelector('[title]')?.getAttribute('title') ?? ''}`)).toContain(`#${pr!.number}`)
  await expect(panel(page)).toHaveAttribute('data-run-status', 'finished')
  const runs = await client.call('specs.cloudRuns.list', { params: { orgId: org.id, key }, query: { limit: 20 } })
  expect(runs.runs.map(r => r.status)).toEqual(['finished'])
  const after = await client.call('specs.workItems.events', { params: { orgId: org.id, key }, query: { limit: 100 } })
  expect(after.items.find(e => e.field === 'status' && e.new === 'done')).toMatchObject({ source: 'github', sourceRef: `${opts.repo}#${pr!.number}` })
}

/** The workspace, the project and its items; `model` answers the threads. */
async function setUp(page: Page, org: TestOrg, fakeGithub: FakeGithubHelpers, model: ModelEndpoint, items: Array<{ title: string; purpose: string; acceptance: string[] }>) {
  const { workspace, installed, route } = await createReadyWorkspace(page, org, { fakeGithub, model })
  await startThreadsWithoutAsking(page, route)
  const repo = installed.repositories[0]!
  const client = platformClient(page.request)
  const { items: made } = await projectWith(client, org, repo.id, items)
  return { workspace, repo, client, items: made, route }
}

test('Run in cloud from the item page to In review, the merge to Done, and Stop on the second item (HND-02)', async ({ page, org, fakeGithub, scriptedModel }, testInfo) => {
  test.setTimeout(900_000)
  const hex = randomBytes(3).toString('hex')
  let firstAsk: unknown = null
  const model = await scriptedModel((body) => {
    if (askedBy(body) === 'reviewer') return { content: autoModeVerdict('allow') }
    if (askedBy(body) === 'coordinator') return { content: 'NO_REPLY' }
    if (askedBy(body) !== 'thread') return undefined
    const task = firstUserText(body)
    const bash = offeredToolName(body, /(^|_)bash$/)!
    const report = offeredToolName(body, /report_to_project$/)!
    const step = stepOf(body)
    const role = lastMessageRole(body)
    if (task.includes(`${KEY}-2`)) {
      if (role === 'user' && step === 0) return { toolCalls: [{ name: bash, arguments: { command: 'sleep 300' } }] }
      return { toolCalls: [{ name: report, arguments: { outcome: 'finished', summary: 'Waited.', did: 'Waited.' } }] }
    }
    if (!task.includes(`${KEY}-1`)) return { content: 'Not mine.' }
    const branch = /on the branch `([^`]+)`/.exec(task)?.[1]
    const url = new RegExp(`Work item: \\[${KEY}-1\\]\\(([^)\\s]+)\\)`).exec(task)?.[1] ?? 'missing'
    if (role === 'user' && step === 0) firstAsk ??= body
    if (role === 'user' && step === 0) return { toolCalls: [{ name: bash, arguments: { command: `sleep 5 && printf 'ok ${hex}\\n' > health.txt && git add health.txt && git commit -qm '${KEY}-1: add a health check'` } }] }
    if (role === 'tool' && step === 1) return { toolCalls: [{ name: bash, arguments: { command: `git push -u origin ${branch}` } }] }
    if (role === 'tool' && step === 2) {
      const prBody = `Adds health.txt.\\n\\nWork item: [${KEY}-1](${url})`
      return { toolCalls: [{ name: bash, arguments: { command: `printf '${prBody}\\n' | gh pr create --base main --head ${branch} --title '${KEY}-1: Add a health check' --body-file -` } }] }
    }
    if (role === 'tool' && step === 3) return { toolCalls: [{ name: report, arguments: { outcome: 'finished', summary: `Added health.txt and opened the pull request (${hex}).`, did: 'Committed, pushed, opened the PR.' } }] }
    return { content: 'Reported.' }
  }, { reply: 'OK.' })
  try {
    const { workspace, repo, client, route } = await setUp(page, org, fakeGithub, model, [
      { title: 'Add a health check', purpose: 'Add a health check file.', acceptance: Array.from({ length: 12 }, (_, i) => `Criterion ${i + 1} holds`) },
      { title: 'Wait a while', purpose: 'Wait.', acceptance: ['It waited'] },
    ])
    await runToDone(page, testInfo, { org, client, fake: fakeGithub, workspaceId: workspace.id, repo: repo.fullName, key: `${KEY}-1`, title: 'Add a health check', prTimeoutMs: 300_000 })

    // the thread's first message: the brief as data, criteria 1 to 10 as its "Done when" lines, 11 and 12 in the task
    expect(firstAsk).not.toBeNull()
    const task = firstUserText(firstAsk)
    expect(task).toContain(`${KEY}-1`)
    expect(task).toMatch(/<work_item_brief>[\s\S]*Add a health check file\.[\s\S]*<\/work_item_brief>/)
    const afterBrief = task.slice(task.indexOf('</work_item_brief>'))
    expect(afterBrief).toContain('11. Criterion 11 holds')
    expect(afterBrief).toContain('12. Criterion 12 holds')
    // the thread's instructions (the system or developer message) carry its "Done when" lines
    // (the bulleted lines right after the heading and its one intro line)
    const afterHeading = (allMessagesText(firstAsk).split('## Done when\n')[1] ?? '').split('\n').slice(1)
    const doneWhen = afterHeading.slice(0, Math.max(0, afterHeading.findIndex(l => !l.startsWith('- '))))
    expect(doneWhen).toEqual(Array.from({ length: 10 }, (_, i) => `- Criterion ${i + 1} holds`))

    // Open thread: the workspace page with the thread's card, titled with the key
    await page.locator('[data-run-open-thread]').click()
    await expect(page).toHaveURL(new RegExp(`/agents/w/${workspace.id}`))
    await page.goto(`/o/${org.slug}/agents/w/${workspace.id}?route=${encodeURIComponent(route)}`)
    await expect(threadCard(page, `${KEY}-1: Add a health check`)).toBeVisible({ timeout: 60_000 })

    // the workspace is stopped: the second item's run wakes it (RUN-08) and starts (away from the workspace's page,
    // which would start it again at once)
    await page.goto('about:blank')
    await client.call('workspaces.stop', { params: { orgId: org.id, workspaceId: workspace.id } })
    await expect.poll(async () => (await client.call('workspaces.get', { params: { orgId: org.id, workspaceId: workspace.id } })).workspace.state, { timeout: 120_000, intervals: [1_000] }).toBe('stopped')

    // ?runInCloud=1 opens the second item's page with the dialog; Stop ends its run within 10 seconds
    await page.goto(`${specsPaths.item(org.slug, KEY, `${KEY}-2`)}?runInCloud=1`)
    await runFromDialog(page, workspace.id, '1')
    await expect(panel(page)).toHaveAttribute('data-run-status', 'running', { timeout: 300_000 })
    expect((await client.call('workspaces.get', { params: { orgId: org.id, workspaceId: workspace.id } })).workspace.state).toBe('running')
    await expect(itemStatus(page)).toHaveValue('in_progress', { timeout: FOLLOW_MS })
    const stopAt = Date.now()
    await panel(page).locator('[data-run-stop]').click()
    await expect(panel(page)).toHaveAttribute('data-run-status', 'stopped', { timeout: 10_000 })
    expect(Date.now() - stopAt).toBeLessThan(10_000)
    await expect(panel(page).locator('[data-run-end="stopped_by_person"]')).toBeVisible()
    await shot(page, testInfo, 'run-panel-stopped.png')
    // the item keeps its status; the runner tells the thread to stop
    expect((await itemOf(client, org, `${KEY}-2`)).status).toBe('in_progress')
  } finally {
    await page.close()
    await deleteWorkspaces(org)
  }
})

test('Run in cloud with a real model: its pull request takes the item to In review, the merge to Done @nightly', async ({ page, org, fakeGithub, realModel }, testInfo) => {
  test.setTimeout(1_800_000)
  const hex = randomBytes(3).toString('hex')
  testInfo.annotations.push({ type: 'model', description: `${realModel.provider} ${realModel.upstreamModel}` })
  try {
    const { workspace, repo, client } = await setUp(page, org, fakeGithub, realModel, [
      { title: 'Add a health file', purpose: `Add a file named health.txt at the repository root whose only line is: ok ${hex}`, acceptance: [`health.txt exists at the repository root and its only line is "ok ${hex}"`] },
    ])
    await runToDone(page, testInfo, { org, client, fake: fakeGithub, workspaceId: workspace.id, repo: repo.fullName, key: `${KEY}-1`, title: 'Add a health file', prTimeoutMs: 1_200_000 })
  } finally {
    await page.close()
    await deleteWorkspaces(org)
  }
})
