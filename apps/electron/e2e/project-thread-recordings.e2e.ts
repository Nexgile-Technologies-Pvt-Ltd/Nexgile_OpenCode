/**
 * THR-14 (issue #155): a thread's recordings, in the project's chat.
 *
 * A thread runs the project's two journeys itself with `run_journeys`: one passes, one fails. Its
 * report card shows the recording of the one that passed, playing as a small picture that moves,
 * with **Watch** and **Open trace**, and says nothing of the one that failed. The recording is the
 * Library's copy, so it stays when the run's own files are gone. A click opens it on the computer.
 *
 * The fake model plays the coordinator (it starts the thread) and the thread.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { lastMessageRole, lastUserText, offeredToolName, startFakeLlmServer, type FakeLlmServer, type FakeTurn } from './support/fake-llm-server'
import { linkPlaywrightTest, playwrightBrowsers } from './support/playwright-project'
import { startThreadsWithoutAsking } from './support/project-page'
import { completeOnboardingWithFakeLlm } from './support/setup'

let llm: FakeLlmServer
let shop: Server
let shopUrl: string

function coordinator(body: any, startThread: string): FakeTurn {
  const asked = lastMessageRole(body) === 'user' && lastUserText(body).includes('Check the shop')
  if (!asked) return { content: 'NO_REPLY' }
  return { toolCalls: [{ name: startThread, arguments: { title: 'Check the shop', task: 'Run the journeys of the shop.' } }] }
}

function thread(body: any, tools: { report: string; runJourneys: string }): FakeTurn {
  const done = ((body.messages ?? []) as any[]).filter(m => m.role === 'tool').length
  if (done === 0) return { toolCalls: [{ name: tools.runJourneys, arguments: { files: ['e2e/shop.spec.ts'], base_url: shopUrl } }] }
  if (done === 1) return { toolCalls: [{ name: tools.report, arguments: { outcome: 'finished', summary: 'One journey passes, one does not.', did: 'Ran the journeys.' } }] }
  return { content: 'Reported.' }
}

test.beforeEach(async () => {
  shop = createServer((_req, res) => res.setHeader('Content-Type', 'text/html').end('<h1 style="background:teal;color:white">Shop</h1>'))
  await new Promise<void>(resolve => shop.listen(0, '127.0.0.1', resolve))
  shopUrl = `http://127.0.0.1:${(shop.address() as AddressInfo).port}`
  llm = await startFakeLlmServer({
    reply: 'ok',
    autoModeReview: 'allow',
    respond: (body) => {
      const startThread = offeredToolName(body, /start_thread$/)
      if (startThread) return coordinator(body, startThread)
      const report = offeredToolName(body, /report_to_project$/)
      const runJourneys = offeredToolName(body, /run_journeys$/)
      return report && runJourneys ? thread(body, { report, runJourneys }) : undefined
    },
  })
})

test.afterEach(async () => {
  await llm.close()
  await new Promise(resolve => shop.close(resolve))
})

const answerOpenDialog = (app: ElectronApplication, paths: string[]) =>
  app.evaluate(({ dialog }, filePaths) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths })) as typeof dialog.showOpenDialog
  }, paths)

const card = (window: Page, title: string) => window.locator('[data-chat-kind="thread-card"]').filter({ hasText: title })

test('the journey that a thread ran and that passed plays on its report card (THR-14)', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const { app, window, pageErrors } = await launch({ env: { PLAYWRIGHT_BROWSERS_PATH: playwrightBrowsers() } })
  await completeOnboardingWithFakeLlm(window, llm)
  await window.evaluate(async () => {
    const api = (window as unknown as { electronAPI: any }).electronAPI
    await api.threads.setSettings({ enabled: true, exploreOnFirstOpen: false })
    const [workspace] = await api.getWorkspaces()
    await api.updateWorkspaceSetting(workspace.id, 'permissionMode', 'allow-all')
  })

  const folder = join(profile.home, 'code', 'shop')
  mkdirSync(join(folder, 'e2e'), { recursive: true })
  linkPlaywrightTest(folder)
  writeFileSync(join(folder, 'e2e', 'shop.spec.ts'), `import { test, expect } from '@playwright/test'
test('the shop opens', async ({ page }) => {
  await page.goto('/')
  await page.waitForTimeout(500)
  await expect(page.getByRole('heading', { name: 'Shop' })).toBeVisible()
})
test('the cart opens', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Cart' })).toBeVisible({ timeout: 500 })
})
`)
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd: folder })
  git('init', '-q', '-b', 'main')
  git('add', '-f', '.')
  git('commit', '-q', '-m', 'Shop')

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

  const input = window.getByTestId('project-chat-input')
  await input.fill('Check the shop, please.')
  await input.press('Enter')
  const report = card(window, 'Check the shop').locator('xpath=following-sibling::li[1]')
  await expect(report).toHaveAttribute('data-outcome', 'finished', { timeout: 120_000 })

  // One recording: the journey that failed has none
  const recording = report.getByTestId('thread-report-recording')
  await expect(recording).toHaveCount(1)
  await expect(recording).toContainText('the shop opens')
  await expect(report).not.toContainText('the cart opens')
  await expect(recording.getByTestId('thread-recording-watch')).toBeVisible()
  await expect(recording.getByTestId('thread-recording-trace')).toBeVisible()

  // It plays: the video has a size and its time goes on
  const video = recording.getByTestId('thread-recording-preview').locator('video')
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.videoWidth > 0 && v.currentTime > 0 && !v.paused), { timeout: 15_000 }).toBe(true)

  // What plays is the Library's copy, which stays when the run's own files are gone
  const saved = await window.evaluate(async () => {
    const api = (window as unknown as { electronAPI: any }).electronAPI
    const [workspace] = await api.getWorkspaces()
    const view = await api.threads.getProject(workspace.id, 'shop')
    return view.threads[0].lastReport.report.recordings[0] as { video: string; copy?: string }
  })
  expect(saved.copy).toContain(join('projects', 'shop', 'assets'))
  rmSync(saved.video, { force: true })
  expect(existsSync(saved.copy!)).toBe(true)

  // A click opens it in the computer's own program, as Watch does
  await app.evaluate(({ shell }) => {
    const opened: string[] = []
    ;(globalThis as any).openedByTest = opened
    shell.openPath = (async (path: string) => (opened.push(path), '')) as typeof shell.openPath
  })
  const opened = () => app.evaluate(() => (globalThis as any).openedByTest as string[])
  await recording.getByTestId('thread-recording-preview').click()
  await expect.poll(opened).toEqual([saved.copy])
  await recording.getByTestId('thread-recording-watch').click()
  await expect.poll(opened).toEqual([saved.copy, saved.copy])
  expect(pageErrors).toEqual([])
})
