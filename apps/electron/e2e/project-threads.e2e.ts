/**
 * THR-01 (issue #142): the Threads foundation.
 *
 * - With `threads.enabled` on (the default) a project's page has Chat, Threads and Overview, and
 *   the command palette has the Threads commands; turned off in Settings → Workstreams, they are gone
 *   and the rest of the project works as before.
 * - Thread records live under the project folder (`projects/{slug}/threads/`) and go with it.
 * - App start-up does not change with 10 projects that have thread records (measured).
 */
import { mkdirSync, mkdtempSync, readFileSync, existsSync, readdirSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm } from './support/setup'
import { closeSettings, openSettingsPage } from './support/settings-dialog'
import { openProjectPanel } from './support/project-page'
import { useExistingFolder } from './support/new-project'

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: 'ok' })
})

test.afterEach(async () => {
  await llm.close()
})

async function screenshot(window: Page, name: string): Promise<void> {
  const dir = process.env.E2E_SCREENSHOT_DIR
  if (dir) await window.screenshot({ path: join(dir, `${name}.png`) })
}

function workspaceRoot(configDir: string, home: string): string {
  const config = JSON.parse(readFileSync(join(configDir, 'config.json'), 'utf-8')) as { workspaces: Array<{ rootPath: string }> }
  return config.workspaces[0]!.rootPath.replace(/^~(?=$|[\\/])/, home)
}

/** Create a project working in `home`/name from the Projects page. */
async function createProject(app: ElectronApplication, window: Page, home: string, name: string): Promise<void> {
  await window.getByRole('button', { name: 'Workstreams', exact: true }).first().click()
  await window.getByRole('button', { name: 'New workstream' }).first().click()
  await useExistingFolder(app, window, join(home, name))
  await window.getByPlaceholder('Workstream name').fill(name)
  await window.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(window.getByRole('heading', { name })).toBeVisible()
}

/** A tab of the project page while Threads is off (with it on, the project opens as its chat, with no tabs). */
const tab = (window: Page, name: string) => window.getByTestId('project-tabs').getByRole('button', { name, exact: true })

/** A thread record and its chat lines, as the threads service writes them. */
function seedThreads(projectDir: string, title: string): void {
  const dir = join(projectDir, 'threads')
  mkdirSync(dir, { recursive: true })
  const at = new Date().toISOString()
  writeFileSync(join(dir, 'threads.json'), JSON.stringify({
    version: 1,
    threads: [{
      id: 'thr_e2e1', title, task: 'Add GET /health', fromEntryId: 'msg_e2e1', createdAt: at, sessionId: 's1',
      folder: '', isolation: 'worktree', waitsFor: [], doneWhen: [], labels: [],
      lastReport: { at, report: { outcome: 'finished', summary: 'Added /health.', asked: '', did: '', assumed: [], couldNotReach: [], doneWhen: [] } },
    }],
  }))
  writeFileSync(join(dir, 'chat.jsonl'), [
    { id: 'msg_e2e1', at, kind: 'user_message', text: 'Add a health endpoint', files: [] },
    { id: 'msg_e2e2', at, kind: 'thread_card', threadId: 'thr_e2e1', replyTo: 'msg_e2e1', title },
  ].map(e => JSON.stringify(e)).join('\n') + '\n')
}

test('Chat, Threads and Overview show with Threads on, and hide with their commands when it is off (THR-01)', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const first = await launch()
  let window = first.window
  await completeOnboardingWithFakeLlm(window, llm)
  await createProject(first.app, window, profile.home, 'Shop')

  // On by default: the project opens as its chat, with Threads, Library and ··· in its header (no tabs).
  await expect(window.getByTestId('project-workspace')).toBeVisible()
  await expect(window.getByTestId('project-tabs')).toHaveCount(0)
  for (const id of ['project-threads-button', 'project-library-button', 'project-more-menu']) await expect(window.getByTestId(id)).toBeVisible()
  await expect(window.getByTestId('project-chat')).toContainText('Write to the coordinator here.')
  // It starts in its folder, which threads may work in once it is trusted
  await expect(window.getByTestId('threads-untrusted-folder')).toContainText('threads run only in a trusted folder')
  await expect(window.getByTestId('threads-no-folder')).toHaveCount(0)
  await screenshot(window, 'thr01-1-chat-tab')

  // Its records, written in the project's folder, show in the tabs.
  const root = workspaceRoot(profile.configDir, profile.home)
  const projectDir = join(root, 'projects', readdirSync(join(root, 'projects'))[0]!)
  await first.app.close()
  seedThreads(projectDir, 'Health endpoint')

  const second = await launch()
  window = second.window
  await window.getByRole('button', { name: 'Workstreams', exact: true }).first().click()
  await window.getByTestId('project-card').filter({ hasText: 'Shop' }).click()
  await expect(window.getByRole('heading', { name: 'Shop' })).toBeVisible()
  await expect(window.locator('[data-chat-kind="thread-card"]')).toContainText('Health endpoint')
  await expect(window.locator('[data-chat-kind="thread-card"] [data-thread-state]')).toHaveText('Finished')
  await openProjectPanel(window, 'threads')
  await expect(window.getByTestId('threads-panel')).toContainText('Health endpoint')
  await screenshot(window, 'thr01-2-threads-tab')
  // A finished thread waits on no one: it is under Idle.
  await expect(window.locator('[data-overview-group="idle"]')).toContainText('Health endpoint')

  // The command palette has the Threads commands, and one opens the project's tab.
  await window.keyboard.press(`${MOD}+Shift+P`)
  const commands = window.getByTestId('command-palette').getByRole('listbox', { name: 'Commands' })
  await window.keyboard.type('open workstream chat')
  await expect(commands.locator('[data-action-id="threads.openChat"]')).toBeVisible()
  await window.keyboard.press('Enter')
  await expect(window.getByTestId('project-chat')).toBeVisible()
  await screenshot(window, 'thr01-3-command')

  // Settings → Workstreams: the reference's settings and defaults; turn Threads off.
  await openSettingsPage(window, 'Workstreams')
  const dialog = window.getByRole('dialog')
  await expect(dialog.getByText('Threads at once')).toBeVisible()
  await expect(dialog.getByText('Daily cap')).toBeVisible()
  await screenshot(window, 'thr01-4-settings')
  await dialog.getByRole('switch', { name: /^Threads in workstreams/ }).click()
  await expect.poll(() => JSON.parse(readFileSync(join(profile.configDir, 'config.json'), 'utf-8')).threads?.enabled).toBe(false)
  await closeSettings(window)

  // The project chat, its panels and their commands are gone; the project's page with its tabs works as before.
  await expect(window.getByTestId('project-workspace')).toHaveCount(0)
  for (const name of ['Chat', 'Threads', 'Overview']) await expect(tab(window, name)).toHaveCount(0)
  await expect(window.getByTestId('project-chat')).toHaveCount(0)
  await expect(tab(window, 'Sessions')).toBeVisible()
  await tab(window, 'Instructions').click()
  await tab(window, 'Sessions').click()
  await expect(window.getByRole('button', { name: 'New session in Shop' }).first()).toBeVisible()
  await window.keyboard.press(`${MOD}+Shift+P`)
  await window.keyboard.type('open project')
  await expect(commands.locator('[data-action-id^="threads."]')).toHaveCount(0)
  await window.keyboard.press('Escape')
  await screenshot(window, 'thr01-5-off')

  // Records stay while off (nothing is deleted), and go with the project.
  expect(existsSync(join(projectDir, 'threads', 'threads.json'))).toBe(true)
  expect(second.pageErrors).toEqual([])
})

test('App start-up does not change with 10 projects that have thread records (THR-01)', async ({ launch, profile }, testInfo) => {
  test.setTimeout(420_000)
  const first = await launch()
  await completeOnboardingWithFakeLlm(first.window, llm)
  await first.app.close()

  /** From launch to the Workstreams button in the side menu. */
  const startOnce = async (): Promise<number> => {
    const started = performance.now()
    const running = await launch()
    await expect(running.window.getByRole('button', { name: 'Workstreams', exact: true }).first()).toBeVisible()
    const took = performance.now() - started
    expect(running.pageErrors).toEqual([])
    await running.app.close()
    return took
  }

  // 10 projects, each with 200 threads and a 2,000-line chat, written aside and moved into the workspace for each
  // start with them.
  const root = workspaceRoot(profile.configDir, profile.home)
  const projectsDir = join(root, 'projects')
  const aside = join(profile.home, '.thr01-projects-aside')
  const folder = mkdtempSync(join(tmpdir(), 'thr01-folder-'))
  const slugs = Array.from({ length: 10 }, (_, p) => `threads-${p}`)
  slugs.forEach((slug, p) => {
    const dir = join(aside, slug)
    mkdirSync(join(dir, 'threads'), { recursive: true })
    const now = Date.now()
    writeFileSync(join(dir, 'config.json'), JSON.stringify({ id: `proj_thr${p}`, slug, name: `Threads ${p}`, workingDirectory: folder, createdAt: now, updatedAt: now }))
    const at = new Date().toISOString()
    writeFileSync(join(dir, 'threads', 'threads.json'), JSON.stringify({
      version: 1,
      threads: Array.from({ length: 200 }, (_, i) => ({ id: `thr_${p}_${i}`, title: `Thread ${i}`, task: 'x'.repeat(500), createdAt: at, folder, isolation: 'worktree', waitsFor: [], doneWhen: [], labels: [] })),
    }))
    writeFileSync(join(dir, 'threads', 'chat.jsonl'), Array.from({ length: 2000 }, (_, i) => JSON.stringify({ id: `msg_${i}`, at, kind: 'user_message', text: 'y'.repeat(300), files: [] })).join('\n') + '\n')
  })
  mkdirSync(projectsDir, { recursive: true })
  const moveProjects = async (from: string, to: string) => {
    for (const slug of slugs) {
      // Windows may refuse for a moment a folder the closed app's processes still held
      await expect(async () => renameSync(join(from, slug), join(to, slug))).toPass({ intervals: [100], timeout: 10_000 })
    }
  }

  // Starts without and with the projects take turns, so a runner that slows down meanwhile slows both alike
  // (macOS run 48927842701: each start of the second three took ~0.8 s longer, with no read of the projects).
  const withoutTimes: number[] = []
  const withTimes: number[] = []
  for (let i = 0; i < 3; i++) {
    withoutTimes.push(await startOnce())
    await moveProjects(aside, projectsDir)
    withTimes.push(await startOnce())
    await moveProjects(projectsDir, aside)
  }
  const median = (times: number[]) => [...times].sort((a, b) => a - b)[1]!
  const withoutProjects = median(withoutTimes)
  const withProjects = median(withTimes)
  const measured = { withoutProjectsMs: Math.round(withoutProjects), withProjectsMs: Math.round(withProjects), differenceMs: Math.round(withProjects - withoutProjects) }
  console.log('[THR-01 start-up]', JSON.stringify(measured))
  await testInfo.attach('startup.json', { body: JSON.stringify(measured, null, 2), contentType: 'application/json' })
  // Nothing of Threads is read at start-up, so the difference is noise: within 15% or 750 ms.
  expect(withProjects - withoutProjects).toBeLessThan(Math.max(750, withoutProjects * 0.15))
})
