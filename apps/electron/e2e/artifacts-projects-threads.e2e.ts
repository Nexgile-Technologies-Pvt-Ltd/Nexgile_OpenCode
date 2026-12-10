/**
 * ART-25 (issue #258): artifacts in projects and threads.
 *
 * A worktree thread makes a doc artifact and reports it with `artifacts: [id]`:
 * - its report card in the project chat shows the artifact's card, and Open shows it in the
 *   project's side panel;
 * - the project's Artifacts panel lists it beside an artifact a chat of the project made, and the
 *   thread filter shows only the thread's;
 * - the coordinator's next turn names it with its id (its wake's `<project_artifacts>`, which its
 *   system prompt describes);
 * - the Library lists it as a link that opens the viewer, and the thread's pane lists it.
 * Asked for a shorter one, the thread updates it to v2 and reports again; rewinding the thread to
 * before that message keeps v2, and the first report's card still opens v1. Resolving the thread
 * removes its worktree and the artifact still opens.
 *
 * The fake model plays the coordinator (it starts one thread) and the thread (create_artifact or
 * update_artifact, then report_to_project naming the id). Fixtures as project-thread-library and
 * project-thread-rewind; artifact helpers from support/artifacts.ts (ART-11).
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { allMessagesText, lastMessageRole, lastUserText, offeredToolName, startFakeLlmServer, systemPromptText, type FakeLlmServer, type FakeTurn } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm } from './support/setup'
import { useInterFont } from './support/settings-dialog'
import { closeProjectPanel, openProjectPanel, startThreadsWithoutAsking } from './support/project-page'
import { currentWorkspace, expectLightAndDark, seedArtifact, versionsOnDisk } from './support/artifacts'
import { formatViolations, scanAccessibility } from './support/axe'

let llm: FakeLlmServer

const TABLE_V1 = '# Competitor table\n\n| Rival | Price |\n| --- | --- |\n| Acme | $10 |\n| Globex | $12 |\n\nAcme leads on price; Globex on support.\n'
const TABLE_V2 = '# Competitor table\n\n| Rival | Price |\n| --- | --- |\n| Acme | $10 |\n'

const git = (cwd: string, args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()

function coordinator(body: any, startThread: string): FakeTurn | undefined {
  if (lastMessageRole(body) !== 'user') return { content: 'NO_REPLY' }
  const text = lastUserText(body)
  const at = text.lastIndexOf('<event source="person"')
  const event = at < 0 ? '' : text.slice(at)
  if (event.includes('Compare our competitors')) {
    return { toolCalls: [{ name: startThread, arguments: { title: 'Competitor table', task: 'Make a competitor table as a doc artifact and report it.' } }] }
  }
  return { content: 'NO_REPLY' }
}

/** The id the latest create_artifact / update_artifact result named. */
function artifactIdIn(body: any): string | undefined {
  const tools = ((body.messages ?? []) as any[]).filter(m => m.role === 'tool')
  for (const message of tools.reverse()) {
    const text = typeof message.content === 'string' ? message.content : (message.content ?? []).map((p: any) => p?.text ?? '').join('')
    try {
      const json = JSON.parse(text)
      if (typeof json?.id === 'string') return json.id
    } catch { /* not a write result */ }
  }
  return undefined
}

function lastToolCalled(body: any): string | undefined {
  const calls = ((body.messages ?? []) as any[]).filter(m => m.role === 'assistant' && m.tool_calls?.length)
  return calls.at(-1)?.tool_calls.at(-1)?.function?.name
}

function thread(body: any, report: string): FakeTurn | undefined {
  if (!allMessagesText(body).includes('"Competitor table"')) return undefined
  const create = offeredToolName(body, /create_artifact$/)
  const update = offeredToolName(body, /update_artifact$/)
  if (!create || !update) return undefined
  const shorter = lastUserText(body).includes('Make it shorter')
  if (lastMessageRole(body) === 'user') {
    if (shorter) {
      const id = artifactIdIn(body)
      return { toolCalls: [{ name: update, arguments: { id, base: 1, content: TABLE_V2, changeNote: 'Shorter' } }] }
    }
    return { toolCalls: [{ name: create, arguments: { type: 'doc', name: 'Competitor table', description: 'Prices of our main rivals.', icon: 'table', content: TABLE_V1 } }] }
  }
  const last = lastToolCalled(body)
  if (lastMessageRole(body) === 'tool' && (last === create || last === update)) {
    return { toolCalls: [{ name: report, arguments: { outcome: 'finished', summary: shorter ? 'Made it shorter.' : 'Made the competitor table.', did: 'Wrote the artifact.', artifacts: [artifactIdIn(body)] } }] }
  }
  return { content: 'Reported.' }
}

test.beforeEach(async () => {
  llm = await startFakeLlmServer({
    reply: 'ok',
    respond: (body) => {
      const startThread = offeredToolName(body, /start_thread$/)
      if (startThread) return coordinator(body, startThread)
      const report = offeredToolName(body, /report_to_project$/)
      if (report) return thread(body, report)
      return undefined
    },
  })
})

test.afterEach(async () => {
  await llm.close()
})

const answerOpenDialog = (app: ElectronApplication, paths: string[]) =>
  app.evaluate(({ dialog }, filePaths) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths })) as typeof dialog.showOpenDialog
  }, paths)

async function screenshot(window: Page, name: string): Promise<void> {
  const dir = process.env.E2E_SCREENSHOT_DIR
  if (dir) await window.screenshot({ path: join(dir, `${name}.png`) })
}

const card = (window: Page, title: string) => window.locator('[data-chat-kind="thread-card"]').filter({ hasText: title })
const reports = (window: Page) => window.locator('[data-chat-kind="thread-report"]')

const threadOf = (window: Page, projectSlug: string) => window.evaluate(async (slug) => {
  const api = (window as unknown as { electronAPI: any }).electronAPI
  const [workspace] = await api.getWorkspaces()
  const state = await api.threads.getProject(workspace.id, slug)
  return state.threads[0] as { id: string; running?: unknown; worktree?: string; worktreeRemovedAt?: string; resolvedAt?: string }
}, projectSlug)

test('a thread\'s artifacts show on its report, in the project\'s Artifacts and Library, to the coordinator, and survive rewind and resolve (ART-25)', async ({ launch, profile }) => {
  test.setTimeout(300_000)
  const { app, window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  // Its baselines draw the app's text in Inter: pick the font the app ships, so the machine's system font does not count
  await useInterFont(window)
  await window.evaluate(async () => {
    const api = (window as unknown as { electronAPI: any }).electronAPI
    await api.threads.setSettings({ enabled: true, exploreOnFirstOpen: false, maxAtOnce: 3 })
    const [workspace] = await api.getWorkspaces()
    await api.updateWorkspaceSetting(workspace.id, 'permissionMode', 'allow-all')
  })

  // A git folder, so the thread works in a worktree of its own
  const folder = join(profile.home, 'code', 'market')
  mkdirSync(folder, { recursive: true })
  git(folder, ['init', '-q', '-b', 'main'])
  git(folder, ['config', 'user.email', 'dev@example.com'])
  git(folder, ['config', 'user.name', 'Dev'])
  writeFileSync(join(folder, 'README.md'), '# Market\n')
  git(folder, ['add', '.'])
  git(folder, ['commit', '-qm', 'init'])

  await window.getByRole('button', { name: 'Workstreams', exact: true }).first().click()
  await window.getByRole('button', { name: 'New workstream' }).first().click()
  const dialog = window.getByRole('dialog')
  await answerOpenDialog(app, [folder])
  await dialog.getByRole('button', { name: /^Use an existing folder/ }).click()
  await dialog.getByRole('button', { name: 'Choose folder…' }).click()
  await dialog.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(window.getByTestId('project-chat')).toBeVisible()
  await window.getByTestId('threads-untrusted-folder').getByRole('button', { name: 'Trust folder' }).click()
  await startThreadsWithoutAsking(window)
  const ws = await currentWorkspace(window)
  const project = await window.evaluate(async () => {
    const api = (window as unknown as { electronAPI: any }).electronAPI
    const [workspace] = await api.getWorkspaces()
    const projects = await api.getProjects(workspace.id)
    return { id: projects[0].config.id as string, slug: projects[0].config.slug as string }
  })

  // The status board (ART-47, its own test) is turned off, so the counts here are the thread's and the chat's
  await window.evaluate(async ({ ws, slug }) => {
    await (window as unknown as { electronAPI: any }).electronAPI.threads.updateProjectSettings(ws, slug, { statusBoard: false })
  }, { ws: ws.id, slug: project.slug })

  // An artifact a plain chat of the project made: the project's, under no thread
  const fromChat = await seedArtifact(window, ws, 'doc', { place: 'project', projectId: project.id, name: 'Pricing notes' })

  // ── A thread makes a doc and reports it ──
  const input = window.getByTestId('project-chat-input')
  await input.fill('Compare our competitors, please.')
  await input.press('Enter')
  const firstReport = reports(window).filter({ hasText: 'Made the competitor table.' })
  await expect(firstReport).toHaveAttribute('data-outcome', 'finished', { timeout: 90_000 })
  const record = await threadOf(window, project.slug)
  expect(record.worktree).toBeTruthy()
  const artifactCard = firstReport.getByTestId('thread-report-artifacts').getByTestId('artifact-card')
  await expect(artifactCard).toHaveCount(1)
  const id = (await artifactCard.getAttribute('data-artifact-id'))!
  await expect(artifactCard).toHaveAttribute('data-artifact-version', '1')
  await expect(artifactCard.getByTestId('artifact-card-name')).toHaveText('Competitor table')
  // The artifact lives in the workspace store, made by the thread
  const made = await window.evaluate(async ({ ws, id }) => (window as any).electronAPI.getArtifact(ws, id), { ws: ws.id, id })
  expect(made.provenance).toMatchObject({ place: 'thread', projectId: project.id, threadId: record.id })
  expect(made.provenance.threadId).toBe(record.id)

  // Open shows it in the project's side panel
  await artifactCard.getByRole('button', { name: 'Open Competitor table', exact: true }).click()
  const side = window.getByTestId('artifact-side-panel')
  await expect(side).toHaveAttribute('data-artifact-id', id)
  await expect(side.getByText('Acme leads on price; Globex on support.')).toBeVisible()
  await screenshot(window, 'art25-1-report-card-side-panel')
  await closeProjectPanel(window)
  await expectLightAndDark(app, window, artifactCard, 'art25-report-artifact-card')

  // ── The coordinator's next turn names it with its id: its wake's <project_artifacts>, which its
  //    prompt describes (the system prompt is pinned per session, so the list rides each wake) ──
  const woke = (r: { body: any }) => !!offeredToolName(r.body, /start_thread$/) && lastUserText(r.body).includes('kind="thread_report"')
  await expect.poll(() => llm.requests.some(woke), { timeout: 60_000 }).toBe(true)
  const woken = llm.requests.filter(woke).at(-1)!
  const wake = lastUserText(woken.body)
  expect(wake).toContain('<project_artifacts count="2">')
  expect(wake).toContain(`- "Competitor table" (doc, id ${id}, version 1, made by thread "Competitor table")`)
  expect(wake).toContain(`- "Pricing notes" (doc, id ${fromChat.config.id}, version 1)`)
  expect(systemPromptText(woken.body)).toContain("- <project_artifacts>: the project's artifacts")

  // ── The project's Artifacts panel lists both; the thread filter keeps only the thread's ──
  await openProjectPanel(window, 'artifacts')
  const panel = window.getByTestId('artifacts-panel')
  const cards = panel.getByTestId('artifact-gallery-card')
  await expect(cards).toHaveCount(2)
  await screenshot(window, 'art25-2-artifacts-panel')
  await panel.getByTestId('project-artifacts-filter').click()
  await window.getByRole('option', { name: 'Competitor table' }).click()
  await expect(cards).toHaveCount(1)
  await expect(cards.first()).toContainText('Competitor table')
  await panel.getByTestId('project-artifacts-filter').click()
  await window.getByRole('option', { name: 'Workstream chat and chats' }).click()
  await expect(cards).toHaveCount(1)
  await expect(cards.first()).toContainText('Pricing notes')
  await screenshot(window, 'art25-3-artifacts-filter-project')
  const violations = await scanAccessibility(window, '[data-testid="artifacts-panel"]')
  expect(violations, formatViolations(violations)).toEqual([])
  // A card opens the viewer in the side panel
  await cards.first().click()
  await expect(side).toHaveAttribute('data-artifact-id', fromChat.config.id)

  // ── The Library lists it as a link (not a copy); a row opens the viewer ──
  await openProjectPanel(window, 'library')
  const link = window.getByTestId('library-panel').locator(`[data-testid="library-artifact-link"][data-artifact-id="${id}"]`)
  await expect(link).toBeVisible()
  await expect(window.getByTestId('project-library').locator('[data-library-name="Competitor table"]')).toHaveCount(0)
  await screenshot(window, 'art25-4-library-links')
  await link.click()
  await expect(side).toHaveAttribute('data-artifact-id', id)

  // ── The thread's pane lists it; asked for a shorter one, the thread makes v2 and reports again ──
  await card(window, 'Competitor table').getByText('Competitor table', { exact: true }).first().click()
  const pane = window.getByTestId('thread-pane')
  await expect(pane).toBeVisible()
  await expect(pane.getByTestId('thread-artifacts').getByTestId('artifact-card')).toHaveAttribute('data-artifact-id', id)
  await screenshot(window, 'art25-5-thread-pane')
  await pane.locator('[contenteditable="true"]').first().click()
  await window.keyboard.type('Make it shorter, please.')
  await pane.getByRole('button', { name: 'Send message' }).click()
  await expect.poll(() => versionsOnDisk(ws, id), { timeout: 60_000 }).toEqual([1, 2])
  await expect.poll(async () => !!(await threadOf(window, project.slug)).running, { timeout: 60_000 }).toBe(false)
  await expect(pane.getByTestId('thread-artifacts').getByTestId('artifact-card')).toHaveAttribute('data-artifact-version', '2')

  // ── Rewind to before that message: v2 stays in the history, the first card still opens v1 ──
  await pane.getByTestId('thread-pane-more').click()
  await window.getByTestId('thread-pane-steps').click()
  const message = pane.locator('[data-step-kind]').filter({ hasText: 'Make it shorter, please.' })
  await expect(message.getByTestId('thread-step-rewind')).toBeVisible({ timeout: 30_000 })
  await message.getByTestId('thread-step-rewind').click()
  const rewind = window.getByTestId('thread-rewind-dialog')
  await rewind.getByTestId('thread-rewind-confirm').click()
  await expect(rewind).toHaveCount(0, { timeout: 30_000 })
  await expect(pane.locator('[data-thread-state]').first()).toHaveText('Rewound', { timeout: 30_000 })
  expect(versionsOnDisk(ws, id)).toEqual([1, 2])
  const after = await window.evaluate(async ({ ws, id }) => (window as any).electronAPI.getArtifact(ws, id), { ws: ws.id, id })
  expect(after.currentVersion).toBe(2)
  await closeProjectPanel(window)
  await expect(reports(window).filter({ hasText: 'Made it shorter.' })).toHaveCount(0)
  await expect(artifactCard).toHaveAttribute('data-artifact-version', '1')
  await expect(artifactCard.getByTestId('artifact-card-version')).toHaveText('v1 · newer v2 available')
  await artifactCard.getByRole('button', { name: 'Open Competitor table', exact: true }).click()
  await expect(side).toHaveAttribute('data-artifact-id', id)
  await expect(side.getByTestId('artifact-version-label')).toHaveText('v1 of 2')
  await expect(side.getByText('Acme leads on price; Globex on support.')).toBeVisible()
  await screenshot(window, 'art25-6-after-rewind-opens-v1')
  await closeProjectPanel(window)

  // ── Resolving the thread removes its worktree; the artifact still opens ──
  const worktree = record.worktree!
  await window.evaluate(async ({ slug, threadId }) => {
    const api = (window as unknown as { electronAPI: any }).electronAPI
    const [workspace] = await api.getWorkspaces()
    await api.threads.resolveThread(workspace.id, slug, threadId)
  }, { slug: project.slug, threadId: record.id })
  await expect.poll(async () => (await threadOf(window, project.slug)).worktreeRemovedAt, { timeout: 30_000 }).toBeTruthy()
  expect(existsSync(worktree)).toBe(false)
  await artifactCard.getByRole('button', { name: 'Open Competitor table', exact: true }).click()
  await expect(side).toHaveAttribute('data-artifact-id', id)
  await expect(side.getByTestId('artifact-version-label')).toHaveText('v1 of 2')
  await openProjectPanel(window, 'artifacts')
  await expect(panel.locator('[data-testid="artifact-gallery-card"]').filter({ hasText: 'Competitor table' })).toHaveCount(1)
  await screenshot(window, 'art25-7-after-resolve')
  expect(pageErrors).toEqual([])
})
