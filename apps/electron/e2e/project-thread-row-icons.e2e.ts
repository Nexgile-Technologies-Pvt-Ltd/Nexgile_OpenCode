/**
 * A thread row's state mark lines up with its title: the twinkling star of a working thread sits
 * where a finished thread's check does. The star was an inline-block svg in a plain wrapper, so it
 * sat on the text baseline of its line and hung a few pixels below the title.
 *
 * The fake model plays the coordinator (it starts two threads) and the threads: one reports
 * finished, the other keeps working until the test ends.
 */
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Locator, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { allMessagesText, lastMessageRole, lastUserText, offeredToolName, startFakeLlmServer, type FakeLlmServer, type FakeTurn } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm } from './support/setup'
import { openProjectPanel, startThreadsWithoutAsking } from './support/project-page'

let llm: FakeLlmServer
const never = new Promise<never>(() => {})

function coordinator(body: any, startThread: string): FakeTurn | undefined {
  if (lastMessageRole(body) !== 'user') return { content: 'NO_REPLY' }
  const text = lastUserText(body)
  const at = text.lastIndexOf('<event source="person"')
  if (at >= 0 && text.slice(at).includes('Build the calculator')) {
    return {
      toolCalls: [
        { name: startThread, arguments: { title: 'Scientific calculator React UI', task: 'UI_TASK: build the frontend and report.' } },
        { name: startThread, arguments: { title: 'Scientific calculator Python API', task: 'API_TASK: build the backend and report.' } },
      ],
    }
  }
  return { content: 'NO_REPLY' }
}

function thread(body: any, report: string): FakeTurn | undefined {
  const text = allMessagesText(body)
  if (lastMessageRole(body) !== 'user') return { content: 'Reported.' }
  if (text.includes('UI_TASK')) {
    return { toolCalls: [{ name: report, arguments: { outcome: 'finished', summary: 'The frontend is ready.', did: 'Built it.' } }] }
  }
  // The backend keeps working while the rows are measured
  if (text.includes('API_TASK')) return { content: 'Building the API…', holdUntil: never }
  return undefined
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

/** The state mark's box and its title's first line, in a row of the Threads panel. */
async function markAndTitle(row: Locator, title: string) {
  const mark = (await row.locator('[role="img"] > svg').first().boundingBox())!
  const titleLine = await row.getByText(title, { exact: true }).first().evaluate((el) => {
    // The first line of the title: its text's first client rect
    const range = document.createRange()
    range.selectNodeContents(el)
    const first = range.getClientRects()[0] ?? el.getBoundingClientRect()
    return { x: first.x, y: first.y, height: first.height }
  })
  return { mark, titleLine }
}

test('a working thread\'s star lines up with its title, as a finished thread\'s check does', async ({ launch, profile }) => {
  test.setTimeout(180_000)
  const { app, window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  await window.evaluate(async () => {
    const api = (window as unknown as { electronAPI: any }).electronAPI
    await api.threads.setSettings({ enabled: true, exploreOnFirstOpen: false, maxAtOnce: 3 })
    const [workspace] = await api.getWorkspaces()
    await api.updateWorkspaceSetting(workspace.id, 'permissionMode', 'allow-all')
  })

  const folder = join(profile.home, 'code', 'calculator')
  mkdirSync(folder, { recursive: true })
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
  await input.fill('Build the calculator, please.')
  await input.press('Enter')

  await openProjectPanel(window, 'threads')
  const panel = window.getByTestId('project-panel')
  const working = panel.locator('li[data-thread-state="working"]').filter({ hasText: 'Scientific calculator Python API' }).first()
  const finished = panel.locator('li[data-thread-state="finished"]').filter({ hasText: 'Scientific calculator React UI' }).first()
  await expect(working).toBeVisible({ timeout: 90_000 })
  await expect(finished).toBeVisible({ timeout: 90_000 })
  await expect(working.getByTestId('star-spinner')).toBeVisible()

  const star = await markAndTitle(working, 'Scientific calculator Python API')
  const check = await markAndTitle(finished, 'Scientific calculator React UI')
  // Centres only: the star twinkles by scaling and turning about its centre, so its box changes
  // size from frame to frame while its centre stays put
  const middleY = (box: { y: number; height: number }) => box.y + box.height / 2
  const middleX = (box: { x: number; width: number }) => box.x + box.width / 2
  // Each mark is centred on its title's first line, within a pixel
  expect(Math.abs(middleY(star.mark) - middleY(star.titleLine)), 'the star against its title').toBeLessThanOrEqual(1)
  expect(Math.abs(middleY(check.mark) - middleY(check.titleLine)), 'the check against its title').toBeLessThanOrEqual(1)
  // The star sits in the check's column, as far from its title
  expect(Math.abs(middleX(star.mark) - middleX(check.mark))).toBeLessThanOrEqual(0.5)
  expect(Math.abs((star.titleLine.x - middleX(star.mark)) - (check.titleLine.x - middleX(check.mark)))).toBeLessThanOrEqual(0.5)
  await screenshot(window, 'thread-row-icons')

  expect(pageErrors).toEqual([])
})
