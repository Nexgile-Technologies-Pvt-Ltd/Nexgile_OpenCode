/**
 * THR-19 (issue #160): the Library tab.
 *
 * - A file a thread delivers in its report is copied into the project's Library, and its row on
 *   the Overview's Library tab names the thread and opens it.
 * - Add files… and Add folder… keep the Coding Agent's limits, in its words: a pick of more than
 *   100 files is refused, and a folder gives its first 100 files without hidden files or
 *   node_modules, saying how many were left out.
 *
 * The fake model plays the coordinator (it starts one thread) and the thread: it writes a report
 * file with one shell command, then reports it as delivered.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { allMessagesText, lastMessageRole, lastUserText, offeredToolName, startFakeLlmServer, type FakeLlmServer, type FakeTurn } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm } from './support/setup'
import { openProjectPanel } from './support/project-page'

let llm: FakeLlmServer

function coordinator(body: any, startThread: string): FakeTurn | undefined {
  if (lastMessageRole(body) !== 'user') return { content: 'NO_REPLY' }
  const text = lastUserText(body)
  const at = text.lastIndexOf('<event source="person"')
  const event = at < 0 ? '' : text.slice(at)
  if (event.includes('Write the quarterly report')) {
    return { toolCalls: [{ name: startThread, arguments: { title: 'Quarterly report', task: 'Write the quarterly report into out/report.md.' } }] }
  }
  return { content: 'NO_REPLY' }
}

function thread(body: any, report: string, bash: string | undefined): FakeTurn | undefined {
  if (!allMessagesText(body).includes('"Quarterly report"')) return undefined
  const tools = ((body.messages ?? []) as any[]).filter(m => m.role === 'tool').length
  if (lastMessageRole(body) === 'user' && bash) return { toolCalls: [{ name: bash, arguments: { command: "mkdir -p out && printf '# Q3\\n' > out/report.md" } }] }
  if (lastMessageRole(body) === 'tool' && tools === 1) {
    return { toolCalls: [{ name: report, arguments: { outcome: 'finished', summary: 'Wrote the report.', did: 'Wrote out/report.md.', delivered: ['out/report.md'] } }] }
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
      if (report) return thread(body, report, offeredToolName(body, /^bash$/i))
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
const reportUnder = (window: Page, title: string) => card(window, title).locator('xpath=following-sibling::li[1]')

test('a file a thread delivers appears in the Library with its thread, and the limits speak the reference\'s words (THR-19)', async ({ launch, profile }) => {
  test.setTimeout(240_000)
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
  await window.getByRole('button', { name: 'Projects', exact: true }).first().click()
  await window.getByRole('button', { name: 'New project' }).first().click()
  const dialog = window.getByRole('dialog')
  await answerOpenDialog(app, [folder])
  await dialog.getByRole('button', { name: /^Use an existing folder/ }).click()
  await dialog.getByRole('button', { name: 'Choose folder…' }).click()
  await dialog.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(window.getByTestId('project-chat')).toBeVisible()
  await window.getByTestId('threads-untrusted-folder').getByRole('button', { name: 'Trust folder' }).click()

  // ── A thread delivers a file ──
  const input = window.getByTestId('project-chat-input')
  await input.fill('Write the quarterly report, please.')
  await input.press('Enter')
  await expect(reportUnder(window, 'Quarterly report')).toHaveAttribute('data-outcome', 'finished', { timeout: 60_000 })
  // ART-01: a Delivered row for it, which opens the Library copy.
  await expect(reportUnder(window, 'Quarterly report').getByTestId('thread-report-delivered').getByRole('button', { name: 'Open report.md', exact: true })).toBeVisible()

  // The Library panel lists what threads delivered
  await openProjectPanel(window, 'library')
  const library = window.getByTestId('project-library')
  const row = library.locator('[data-library-name="report.md"]')
  await expect(row).toHaveAttribute('data-library-origin', 'produced')
  await expect(row.getByTestId('library-from-thread')).toHaveText('From thread Quarterly report')
  await screenshot(window, 'thr19-1-library-tab')

  // ── The limits, in the Coding Agent's words ──
  const many = join(profile.home, 'many')
  mkdirSync(many, { recursive: true })
  const files = Array.from({ length: 101 }, (_, i) => {
    const file = join(many, `f${i}.txt`)
    writeFileSync(file, 'x')
    return file
  })
  await answerOpenDialog(app, files)
  await window.getByTestId('library-panel').getByRole('button', { name: 'Add files...' }).click()
  await expect(window.getByText('Pick at most 100 files at a time.', { exact: false })).toBeVisible()
  await expect(library.locator('[data-library-name="f0.txt"]')).toHaveCount(0)

  const pics = join(profile.home, 'pics')
  mkdirSync(pics, { recursive: true })
  for (let i = 0; i < 103; i++) writeFileSync(join(pics, `p${String(i).padStart(3, '0')}.txt`), 'p')
  writeFileSync(join(pics, '.hidden'), 'h')
  mkdirSync(join(pics, 'node_modules'), { recursive: true })
  writeFileSync(join(pics, 'node_modules', 'dep.js'), 'd')
  await answerOpenDialog(app, [pics])
  await window.getByTestId('library-panel').getByRole('button', { name: 'Add folder...' }).click()
  await expect(window.getByText('Copied 100 files of pics; the folder limits left 3 out.', { exact: false })).toBeVisible()
  await expect(library.locator('[data-library-name="pics"]').getByTestId('library-left-out')).toHaveText('3 files were left out by the folder limits.')
  await screenshot(window, 'thr19-2-limits')

  // ── The thread's row opens the thread ──
  await row.getByTestId('library-from-thread').click()
  await expect(window.getByTestId('thread-pane')).toContainText('Quarterly report')
  expect(pageErrors).toEqual([])
})
