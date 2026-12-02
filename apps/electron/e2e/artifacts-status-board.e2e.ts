/**
 * ART-47 (#280): the coordinator's status board, built on the project-threads fixtures (a scripted
 * coordinator and threads on the Pi backend).
 *
 * - Off unless the person turns it on: a workstream whose threads run gets no board, no Creation
 *   card in the coordinator's chat and no board line in the coordinator's wake.
 * - Turned on, the first thread to start makes "Workstream status": an html page owned by the
 *   coordinator, declaring `db`, pinned first on the project's Artifacts tab.
 * - Rows follow their threads: a finished thread reads Finished, one that asked the person a
 *   question reads Needs you with the question, a working one Working. The coordinator writes a
 *   reported thread's summary with write_rows, and the row shows it at once.
 * - A thread stopped before it reports reads Stopped without the coordinator writing anything.
 * - A thread gone from the project loses its row.
 * - The page passes the render check in light and dark.
 * - Turned off in Project settings: updates stop and the project no longer lists it.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import type { AppProfile, LaunchOptions, RunningApp } from './support/app'
import { lastMessageRole, lastUserText, allMessagesText, offeredToolName, startFakeLlmServer, type FakeLlmServer, type FakeTurn } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm } from './support/setup'
import { currentWorkspace } from './support/artifacts'
import { openProjectPanel, openProjectSettings, closeProjectSettings, startThreadsWithoutAsking } from './support/project-page'
import { renderArtifactPage } from './support/artifact-render'

let llm: FakeLlmServer | null = null
const git = (cwd: string, args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
const shotDir = process.env.E2E_SCREENSHOT_DIR

const QUESTION = 'Which database should the migration target, Postgres or SQLite?'
const never = new Promise<never>(() => {})

/** Each thread's script, by a word of its task. */
function threadTurn(body: any, report: string): FakeTurn | undefined {
  const text = allMessagesText(body)
  if (lastMessageRole(body) !== 'user') return { content: 'Reported.' }
  if (text.includes('AUDIT_TASK')) {
    return { toolCalls: [{ name: report, arguments: { outcome: 'finished', summary: 'Two packages are out of date.', did: 'Read package.json.' } }] }
  }
  if (text.includes('MIGRATION_TASK')) {
    return { toolCalls: [{ name: report, arguments: { outcome: 'blocked', summary: 'The migration needs a target database.', did: 'Read the schema.', waits_on: 'The person to pick a database.', question: { text: QUESTION, suggestions: ['Postgres', 'SQLite'] } } }] }
  }
  // The docs thread works until it is stopped
  if (text.includes('DOCS_TASK')) return { content: 'Writing the docs…', holdUntil: never }
  return undefined
}

/** The coordinator: starts three threads, then writes each finished or blocked report's summary on the board. */
function coordinatorTurn(body: any, startThread: string): FakeTurn | undefined {
  if (lastMessageRole(body) !== 'user') return { content: 'NO_REPLY' }
  const text = lastUserText(body)
  const at = text.lastIndexOf('<event source="person"')
  if (at >= 0 && text.slice(at).includes('Audit, migrate and document')) {
    return {
      toolCalls: [
        { name: startThread, arguments: { title: 'Dependency audit', task: 'AUDIT_TASK: audit the dependencies and report.' } },
        { name: startThread, arguments: { title: 'Database migration', task: 'MIGRATION_TASK: migrate the database and report.' } },
        { name: startThread, arguments: { title: 'Write the docs', task: 'DOCS_TASK: write the docs and report.' } },
      ],
    }
  }
  const board = /Status board: "[^"]*" \(artifact id ([^)]+)\)/.exec(text)?.[1]
  const writeRows = offeredToolName(body, /write_rows$/)
  const ops = [...text.matchAll(/<event source="thread" kind="thread_report" thread="([^"]+)"[^>]*>\nThread "([^"]+)"[^\n]* reported (\w+)\./g)]
    // The docs thread's stop gets no row write: the app shows it stopped by itself
    .filter(m => m[3] !== 'stopped')
    .map(m => ({ update: { collection: 'threads', id: m[1], data: { summary: `${m[2]}: ${m[3] === 'finished' ? 'ready to review' : 'waits on your answer'}.` } } }))
  if (board && writeRows && ops.length > 0) return { toolCalls: [{ name: writeRows, arguments: { id: board, ops } }] }
  return { content: 'NO_REPLY' }
}

const boardFrame = (window: Page) => window.frameLocator('[data-testid="artifact-side-panel"] [data-artifact-html] iframe')
const row = (window: Page, title: string) => boardFrame(window).locator('tr[data-thread]').filter({ hasText: title })

test.afterEach(async () => {
  await llm?.close()
  llm = null
})

/**
 * A workstream on a git folder whose coordinator starts the three threads, with these thread
 * settings, up to the audit's and the migration's reports.
 */
async function startShopWorkstream(launch: (options?: LaunchOptions) => Promise<RunningApp>, profile: AppProfile, settings: Record<string, unknown>) {
  llm = await startFakeLlmServer({
    reply: 'ok',
    respond: (body) => {
      const startThread = offeredToolName(body, /start_thread$/)
      if (startThread) return coordinatorTurn(body, startThread)
      const report = offeredToolName(body, /report_to_project$/)
      if (report) return threadTurn(body, report)
      return undefined
    },
  })
  const { app, window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  await window.evaluate(async () => {
    const api = (window as unknown as { electronAPI: any }).electronAPI
    await api.threads.setSettings({ enabled: true, exploreOnFirstOpen: false, maxAtOnce: 3 })
    const [workspace] = await api.getWorkspaces()
    await api.updateWorkspaceSetting(workspace.id, 'permissionMode', 'allow-all')
  })
  const folder = join(profile.home, 'code', 'shop')
  mkdirSync(folder, { recursive: true })
  git(folder, ['init', '-q', '-b', 'main'])
  git(folder, ['config', 'user.email', 'dev@example.com'])
  git(folder, ['config', 'user.name', 'Dev'])
  writeFileSync(join(folder, 'README.md'), '# Shop\n')
  git(folder, ['add', '.'])
  git(folder, ['commit', '-qm', 'init'])

  await window.getByRole('button', { name: 'Workstreams', exact: true }).first().click()
  await window.getByRole('button', { name: 'New workstream' }).first().click()
  const dialog = window.getByRole('dialog')
  await app.evaluate(({ dialog }, filePaths) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths })) as typeof dialog.showOpenDialog
  }, [folder])
  await dialog.getByRole('button', { name: /^Use an existing folder/ }).click()
  await dialog.getByRole('button', { name: 'Choose folder…' }).click()
  await dialog.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(window.getByTestId('project-chat')).toBeVisible()
  await window.getByTestId('threads-untrusted-folder').getByRole('button', { name: 'Trust folder' }).click()
  await startThreadsWithoutAsking(window)

  // A finished thread stays Finished (not resolved by itself), so its row can be read as such
  const ws = await currentWorkspace(window)
  const projectsDir = join(ws.rootPath, 'projects')
  const slug = readdirSync(projectsDir)[0]!
  await window.evaluate(async ({ ws, slug, settings }) => {
    await (window as unknown as { electronAPI: any }).electronAPI.threads.updateProjectSettings(ws, slug, settings)
  }, { ws: ws.id, slug, settings })

  const input = window.getByTestId('project-chat-input')
  await input.fill('Audit, migrate and document the shop, please.')
  await input.press('Enter')
  const reportOf = (text: string) => window.locator('[data-chat-kind="thread-report"]').filter({ hasText: text })
  await expect(reportOf('Two packages are out of date.')).toHaveAttribute('data-outcome', 'finished', { timeout: 90_000 })
  await expect(reportOf('The migration needs a target database.')).toBeVisible({ timeout: 60_000 })
  return { app, window, pageErrors, ws, slug, projectsDir, reportOf }
}

const projectArtifactNames = (window: Page, ws: string, slug: string) => window.evaluate(async ({ ws, slug }) => {
  const list = await (window as unknown as { electronAPI: any }).electronAPI.listProjectArtifacts(ws, slug)
  return (list as Array<{ artifact: { name: string } }>).map(entry => entry.artifact.name)
}, { ws, slug })

test('ART-47: a workstream gets no status board unless the person turns it on', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  // Only autoResolve is set: the Status board setting is never touched
  const { window, pageErrors, ws, slug, projectsDir } = await startShopWorkstream(launch, profile, { autoResolve: false })

  // Its threads ran and reported, yet nothing made a board: none in threads.json, none listed for
  // the workstream or anywhere in the workspace, no Creation card in the coordinator's chat
  const index = JSON.parse(readFileSync(join(projectsDir, slug, 'threads', 'threads.json'), 'utf-8')) as { statusBoardId?: string; threads: unknown[] }
  expect(index.threads.length).toBe(3)
  expect(index.statusBoardId).toBeUndefined()
  // Give the keeper the moment it takes after a thread changes (debounced 300 ms)
  await window.waitForTimeout(1_500)
  expect(await projectArtifactNames(window, ws.id, slug)).not.toContain('Workstream status')
  const artifactsDir = join(ws.rootPath, 'artifacts')
  const made = existsSync(artifactsDir) ? readdirSync(artifactsDir, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name) : []
  expect(made.filter(name => name.startsWith('workstream-status'))).toEqual([])
  await expect(window.getByTestId('project-chat')).not.toContainText('Workstream status')
  // The coordinator's wake never names one
  expect(llm!.requests.map(r => lastUserText(r.body)).some(text => text.includes('Status board:'))).toBe(false)
  // Project settings show the switch off
  await openProjectSettings(window, 'general')
  await expect(window.getByTestId('project-settings-status-board').getByRole('switch')).not.toBeChecked()
  await closeProjectSettings(window)
  expect(pageErrors).toEqual([])
})

test('ART-47: the status board keeps a live row per thread, and turns off per project', async ({ launch, profile }) => {
  test.setTimeout(360_000)
  // The person turned the Status board on (it is off unless they do)
  const { app, window, pageErrors, ws, slug, projectsDir, reportOf } = await startShopWorkstream(launch, profile, { autoResolve: false, statusBoard: true })

  // 1. The board is on the project's Artifacts tab, pinned first; it opens beside the chat
  await openProjectPanel(window, 'artifacts')
  const first = window.getByTestId('artifacts-panel').getByTestId('artifact-gallery-card').first()
  await expect(first.getByTestId('artifact-gallery-name')).toHaveText('Workstream status', { timeout: 30_000 })
  await expect(first.getByTestId('artifact-gallery-label')).toContainText('Favorite')
  await first.click()
  await expect(window.getByTestId('artifact-side-panel')).toBeVisible()

  // 2. The finished thread, the one waiting on the person, and the working one, each as it is
  await expect(row(window, 'Dependency audit')).toHaveAttribute('data-state', 'finished', { timeout: 30_000 })
  await expect(row(window, 'Dependency audit').locator('.pill')).toHaveText('Finished')
  await expect(row(window, 'Database migration')).toHaveAttribute('data-state', 'needs_you')
  await expect(row(window, 'Database migration').locator('td.needs')).toHaveText(`Answer its question: ${QUESTION}`)
  await expect(row(window, 'Write the docs')).toHaveAttribute('data-state', 'working')
  // The coordinator wrote what the reports say
  await expect(row(window, 'Dependency audit').locator('td.report')).toContainText('Dependency audit: ready to review.', { timeout: 60_000 })
  await expect(row(window, 'Database migration').locator('td.report')).toContainText('Database migration: waits on your answer.', { timeout: 60_000 })
  await expect(boardFrame(window).locator('[data-tile="needs"] dd')).toHaveText('1')
  await expect(boardFrame(window).locator('[data-tile="total"] dd')).toHaveText('3')
  if (shotDir) await window.screenshot({ path: join(shotDir, 'art47-board-light.png') })

  // 3. Stopped before it reports: the row says so, and the coordinator wrote nothing for it
  const threadsFile = join(projectsDir, slug, 'threads', 'threads.json')
  const index = JSON.parse(readFileSync(threadsFile, 'utf-8')) as { statusBoardId?: string; threads: Array<{ id: string; title: string }> }
  const docs = index.threads.find(th => th.title === 'Write the docs')!
  // The wake names the board once, on its own line, and leaves it out of <project_artifacts>
  const boardWake = llm!.requests.map(r => lastUserText(r.body)).filter(text => text.includes(`(artifact id ${index.statusBoardId})`)).at(-1)!
  expect(boardWake).toBeTruthy()
  expect(boardWake).not.toContain(`id ${index.statusBoardId}, version`)
  // The board's row writes the coordinator made for a thread (its tool calls, as later requests carry them)
  const rowWritesFor = (id: string) => llm!.requests
    .flatMap(r => ((r.body as any).messages ?? []) as any[])
    .filter(m => m.role === 'assistant')
    .flatMap(m => (m.tool_calls ?? []) as any[])
    .filter(call => /write_rows$/.test(call.function?.name ?? '') && String(call.function?.arguments ?? '').includes(id))
    // Each later request carries the call again: one per call id
    .filter((call, at, all) => all.findIndex(other => other.id === call.id) === at)
  await window.locator(`[data-chat-kind="thread-card"][data-thread-id="${docs.id}"]`).getByTestId('thread-stop').click()
  await expect(row(window, 'Write the docs')).toHaveAttribute('data-state', 'stopped', { timeout: 30_000 })
  await expect(row(window, 'Write the docs').locator('.pill')).toHaveText('Stopped')
  // The coordinator heard the stop and wrote nothing for it
  await expect.poll(() => llm!.requests.filter(r => offeredToolName(r.body, /start_thread$/) && lastUserText(r.body).includes(`thread="${docs.id}"`)).length, { timeout: 30_000 }).toBeGreaterThan(0)
  expect(rowWritesFor(docs.id)).toEqual([])
  expect(rowWritesFor(index.threads.find(th => th.title === 'Dependency audit')!.id)).toHaveLength(1)
  await expect(row(window, 'Write the docs').locator('td.report')).not.toContainText('Write the docs:')

  // 4. A thread gone from the project loses its row
  const now = JSON.parse(readFileSync(threadsFile, 'utf-8')) as { threads: Array<{ id: string }> }
  writeFileSync(threadsFile, JSON.stringify({ ...now, threads: now.threads.filter(th => th.id !== docs.id) }, null, 2))
  const audit = index.threads.find(th => th.title === 'Dependency audit')!
  await window.evaluate(async ({ ws, slug, id }) => {
    await (window as unknown as { electronAPI: any }).electronAPI.threads.markRead(ws, slug, [id])
  }, { ws: ws.id, slug, id: audit.id })
  await expect(row(window, 'Write the docs')).toHaveCount(0, { timeout: 30_000 })
  await expect(boardFrame(window).locator('tr[data-thread]')).toHaveCount(2)

  // 5. The page passes the render check in light and dark, drawn with rows
  const boardId = index.statusBoardId!
  expect(boardId).toBeTruthy()
  const html = await window.evaluate(async ({ ws, id }) => {
    const version = await (window as unknown as { electronAPI: any }).electronAPI.getArtifactVersion(ws, id)
    return version.content as string
  }, { ws: ws.id, id: boardId })
  const sample = [
    { id: 't1', data: { title: 'Dependency audit', state: 'Finished', stateKey: 'finished', tone: 'good', pr: '#12 open', prUrl: 'https://github.com/o/r/pull/12', needs: '', summary: 'Ready to review.', reportedAt: '2026-11-19T10:30:00.000Z', done: false, order: '1' } },
    { id: 't2', data: { title: 'Database migration', state: 'Needs you', stateKey: 'needs_you', tone: 'warn', pr: '', prUrl: '', needs: `Answer its question: ${QUESTION}`, summary: '', reportedAt: '', done: false, order: '2' } },
    { id: 't3', data: { title: 'Write the docs', state: 'Resolved', stateKey: 'resolved', tone: 'good', pr: '', prUrl: '', needs: '', summary: '', reportedAt: '', done: true, order: '0' } },
  ]
  const withRows = html.replace('<head>', `<head><script>window.nexgile={db:{watch:function(c,f){f(${JSON.stringify(sample)});return Promise.resolve(function(){})}}};</script>`)
  for (const theme of ['light', 'dark'] as const) {
    const drawn = await renderArtifactPage(app, withRows, { width: 1100, theme })
    try {
      expect(await drawn.page.locator('tr[data-thread]').count()).toBe(3)
      // The resolved row is drawn last
      expect(await drawn.page.locator('tr[data-thread]').last().getAttribute('data-thread')).toBe('t3')
      expect({ theme, findings: drawn.findings, kitMisses: drawn.kitMisses }).toEqual({ theme, findings: [], kitMisses: [] })
      if (shotDir) writeFileSync(join(shotDir, `art47-page-${theme}.png`), await drawn.screenshot())
    } finally {
      await drawn.close()
    }
  }
  const phone = await renderArtifactPage(app, withRows, { width: 390, theme: 'light' })
  try {
    expect(phone.findings).toEqual([])
  } finally {
    await phone.close()
  }

  // 6. Off in Project settings: the project no longer lists it, and its rows are no longer kept
  await window.keyboard.press('Escape')
  await openProjectSettings(window, 'general')
  const toggle = window.getByTestId('project-settings-status-board').getByRole('switch')
  await expect(toggle).toBeChecked()
  await toggle.click()
  await expect(toggle).not.toBeChecked()
  await closeProjectSettings(window)
  await window.evaluate(async ({ ws, slug, id }) => {
    await (window as unknown as { electronAPI: any }).electronAPI.threads.resolveThread(ws, slug, id)
  }, { ws: ws.id, slug, id: audit.id })
  await expect.poll(async () => window.evaluate(async ({ ws, slug }) => {
    const list = await (window as unknown as { electronAPI: any }).electronAPI.listProjectArtifacts(ws, slug)
    return (list as Array<{ artifact: { name: string } }>).map(entry => entry.artifact.name)
  }, { ws: ws.id, slug }), { timeout: 15_000 }).not.toContain('Workstream status')
  // Give the keeper its moment: the resolved thread's row still says Finished
  await window.waitForTimeout(1_500)
  const rows = await window.evaluate(async ({ ws, id }) => {
    const api = (window as unknown as { electronAPI: any }).electronAPI
    const config = await api.getArtifact(ws, id)
    return config ? 'present' : 'gone'
  }, { ws: ws.id, id: boardId })
  expect(rows).toBe('present')
  const stored = JSON.parse(readFileSync(join(ws.rootPath, 'artifacts', boardId, 'db.json'), 'utf-8')) as Record<string, unknown>
  expect(JSON.stringify(stored)).toContain('"state":"Finished"')
  expect(JSON.stringify(stored)).not.toContain('"state":"Resolved"')
  expect(pageErrors).toEqual([])
})
