/**
 * The Threads panel's Files row shows what each file is, as the Creations gallery does: a picture a
 * thread delivered is shown, a Markdown report shows its title and first lines, and the thread's
 * creation shows its paper preview. Before, every file showed its extension alone ("JPG").
 *
 * The fake model plays the coordinator (it starts one thread) and the thread: it makes a doc
 * creation, then reports it with two files the run left in its folder, a JPEG and a Markdown file.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { allMessagesText, lastMessageRole, lastUserText, offeredToolName, startFakeLlmServer, type FakeLlmServer, type FakeTurn } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm } from './support/setup'
import { openProjectPanel, startThreadsWithoutAsking } from './support/project-page'

let llm: FakeLlmServer

const REPORT_MD = '# Calculator test report\n\nAll 33 buttons work with the mouse and the keyboard.\n\n- sqrt(16)+5! gives 124\n- 1/0 says division by zero\n'
const CREATION = '# Calculator release notes\n\nThe scientific calculator is ready: a FastAPI backend and a React frontend.\n'

function coordinator(body: any, startThread: string): FakeTurn | undefined {
  if (lastMessageRole(body) !== 'user') return { content: 'NO_REPLY' }
  const text = lastUserText(body)
  const at = text.lastIndexOf('<event source="person"')
  if (at >= 0 && text.slice(at).includes('Test the calculator')) {
    return { toolCalls: [{ name: startThread, arguments: { title: 'Calculator check', task: 'Test the calculator, keep a screenshot and a report, and write release notes.' } }] }
  }
  return { content: 'NO_REPLY' }
}

/** The id the latest create_artifact result named. */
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

/** The name of the tool the model called last. */
function lastToolCalled(body: any): string | undefined {
  const calls = ((body.messages ?? []) as any[]).filter(m => m.role === 'assistant' && m.tool_calls?.length)
  return calls.at(-1)?.tool_calls.at(-1)?.function?.name
}

function thread(body: any, report: string): FakeTurn | undefined {
  if (!allMessagesText(body).includes('"Calculator check"')) return undefined
  const create = offeredToolName(body, /create_artifact$/)
  if (!create) return undefined
  if (lastMessageRole(body) === 'user') {
    return { toolCalls: [{ name: create, arguments: { type: 'doc', name: 'Calculator release notes', description: 'What is ready.', icon: 'doc', content: CREATION } }] }
  }
  // Reports once, right after the creation: the report's own result ends its turn
  if (lastMessageRole(body) === 'tool' && lastToolCalled(body) === create) {
    return {
      toolCalls: [{
        name: report,
        arguments: {
          outcome: 'finished',
          summary: 'The calculator passes every check.',
          did: 'Tested it and wrote the notes.',
          delivered: ['out/calculator-desktop.jpg', 'out/report.md'],
          artifacts: [artifactIdIn(body)],
        },
      }],
    }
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

/** A real JPEG: 320 × 240, four coloured bands, as a screenshot a thread keeps. */
async function jpegBytes(app: ElectronApplication): Promise<Buffer> {
  const base64 = await app.evaluate(({ nativeImage }) => {
    const width = 320
    const height = 240
    const pixels = Buffer.alloc(width * height * 4)
    const bands = [[0x2f, 0x6f, 0xeb], [0x2e, 0xa0, 0x43], [0xe5, 0x8e, 0x1a], [0xd1, 0x24, 0x2f]]
    for (let y = 0; y < height; y++) {
      const [r, g, b] = bands[Math.min(3, Math.floor(y / (height / 4)))]!
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4
        pixels[i] = b; pixels[i + 1] = g; pixels[i + 2] = r; pixels[i + 3] = 255 // BGRA
      }
    }
    return nativeImage.createFromBitmap(pixels, { width, height }).toJPEG(85).toString('base64')
  })
  return Buffer.from(base64, 'base64')
}

test('the Files row previews a delivered picture, a Markdown report and the thread\'s creation', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const { app, window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  await window.evaluate(async () => {
    const api = (window as unknown as { electronAPI: any }).electronAPI
    await api.threads.setSettings({ enabled: true, exploreOnFirstOpen: false, maxAtOnce: 3 })
    const [workspace] = await api.getWorkspaces()
    await api.updateWorkspaceSetting(workspace.id, 'permissionMode', 'allow-all')
  })

  // The run's output in the workstream's folder (not a git folder: the thread works in it)
  const folder = join(profile.home, 'code', 'calculator')
  mkdirSync(join(folder, 'out'), { recursive: true })
  writeFileSync(join(folder, 'out', 'calculator-desktop.jpg'), await jpegBytes(app))
  writeFileSync(join(folder, 'out', 'report.md'), REPORT_MD)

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
  await input.fill('Test the calculator, please.')
  await input.press('Enter')
  const report = window.locator('[data-chat-kind="thread-report"]').filter({ hasText: 'The calculator passes every check.' })
  await expect(report).toHaveAttribute('data-outcome', 'finished', { timeout: 90_000 })

  await openProjectPanel(window, 'threads')
  const files = window.getByTestId('threads-panel-files')
  await expect(files).toBeVisible()

  // The picture: drawn, from a preview made for the card, not the word "JPG"
  const picture = files.locator('[data-library-file="calculator-desktop.jpg"]').getByTestId('file-gallery-card')
  await expect(picture).toHaveAttribute('data-preview-kind', 'image', { timeout: 15_000 })
  const img = picture.locator('img[data-preview="image"]')
  await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBe(true)
  expect(await img.getAttribute('src')).toMatch(/^data:image\/png;base64,/)
  // Made to fit the card: its longest side is at most 256 pixels, the picture's 320 × 240 kept in shape
  expect(await img.evaluate((el: HTMLImageElement) => [el.naturalWidth, el.naturalHeight])).toEqual([256, 192])
  await expect(picture.getByTestId('file-gallery-name')).toHaveText('calculator-desktop.jpg')

  // The Markdown report: its title and first lines on a paper sheet
  const markdown = files.locator('[data-library-file="report.md"]').getByTestId('file-gallery-card')
  await expect(markdown).toHaveAttribute('data-preview-kind', 'text', { timeout: 15_000 })
  await expect(markdown.getByTestId('file-card-title')).toHaveText('Calculator test report')
  await expect(markdown).toContainText('All 33 buttons work with the mouse and the keyboard.')
  await expect(markdown).toContainText('sqrt(16)+5! gives 124')

  // The thread's creation: the gallery's card, with its paper preview
  const creation = files.locator('[data-overview-artifact]').getByTestId('artifact-gallery-card')
  await expect(creation).toHaveCount(1)
  await expect(creation.getByTestId('artifact-gallery-name')).toHaveText('Calculator release notes')
  await expect(creation.getByTestId('gallery-doc-title')).toHaveText('Calculator release notes')
  await expect(creation).toContainText('The scientific calculator is ready')
  await screenshot(window, 'files-row-previews')

  // Each still opens what it shows: the creation beside the chat, a file in the app
  await creation.click()
  await expect(window.getByTestId('artifact-side-panel')).toBeVisible()

  expect(pageErrors).toEqual([])
})
