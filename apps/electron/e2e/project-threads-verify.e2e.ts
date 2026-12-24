/**
 * THR-06 (issue #147): Done when, Verify threads.
 *
 * - A thread whose "npm test passes" line is not met is sent back.
 * - Its card shows "Verified: its changes meet every line." when verification passes.
 * - The person edits a thread's "Done when" lines on its card (at most 10).
 *
 * The fake model plays the coordinator (start_thread with done_when), the thread
 * (report_to_project) and the check, which it recognizes by its system prompt.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { lastMessageRole, lastUserText, offeredToolName, startFakeLlmServer, systemPromptText, type FakeLlmServer, type FakeTurn } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm } from './support/setup'
import { closeProjectSettings, openProjectSettings, startThreadsWithoutAsking } from './support/project-page'

const NOT_MET = 'npm test passes: sum.test.js still expects sum(1, 2) to be 4.'
let llm: FakeLlmServer
let checks = 0
let reports = 0
/** The second report waits until the test has seen the round it was sent back for. */
let releaseSecondReport: () => void = () => {}
let secondReport: Promise<void> = Promise.resolve()

function coordinator(body: any, startThread: string): FakeTurn | undefined {
  if (lastMessageRole(body) !== 'user') return { content: 'NO_REPLY' }
  const text = lastUserText(body)
  const at = text.lastIndexOf('<event source="person"')
  if (at < 0) return { content: 'NO_REPLY' }
  if (text.slice(at).includes('Fix the sum test')) {
    return { toolCalls: [{ name: startThread, arguments: { title: 'Fix the sum test', task: 'Make sum.test.js pass.', done_when: ['npm test passes'] } }] }
  }
  return undefined
}

function thread(body: any, report: string): FakeTurn {
  if (lastMessageRole(body) === 'tool') return { content: 'Reported.' }
  reports++
  const first = reports === 1
  return {
    toolCalls: [{
      name: report,
      arguments: {
        outcome: 'finished',
        summary: first ? 'Fixed sum.js.' : 'Fixed sum.test.js too.',
        did: first ? 'Changed sum.js.' : 'Changed sum.test.js.',
        done_when: [{ line: 'npm test passes', met: true, how: 'ran npm test' }],
      },
    }],
    // The second report waits until the test saw the round it was sent back for (a fixed delay
    // raced the card on a slow machine).
    ...(first ? {} : { holdUntil: secondReport }),
  }
}

/** The check: it looks once, then says no the first time and yes the second. */
function check(body: any): FakeTurn {
  const prompt = lastUserText(body)
  if (!prompt.includes('What you looked at so far')) return { content: '{"tool": "glob", "pattern": "*.js"}' }
  checks++
  return { content: checks === 1 ? JSON.stringify({ tool: 'verdict', ok: false, reason: NOT_MET }) : '{"tool": "verdict", "ok": true}' }
}

test.beforeEach(async () => {
  checks = 0
  reports = 0
  secondReport = new Promise<void>(resolve => { releaseSecondReport = resolve })
  llm = await startFakeLlmServer({
    reply: 'ok',
    respond: (body) => {
      if (systemPromptText(body).includes("You check a coding thread's work")) return check(body)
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

function workspaceRoot(configDir: string, home: string): string {
  const config = JSON.parse(readFileSync(join(configDir, 'config.json'), 'utf-8'))
  const workspace = config.workspaces.find((w: any) => w.id === config.activeWorkspaceId) ?? config.workspaces[0]
  return String(workspace.rootPath).replace(/^~(?=$|[\\/])/, home)
}

/** New project from a git folder, the first look off, the folder trusted, Verify threads on. */
async function readyProject(app: ElectronApplication, window: Page, profile: { home: string; configDir: string }): Promise<void> {
  await window.evaluate(() => (window as unknown as { electronAPI: { threads: { setSettings(patch: object): Promise<unknown> } } })
    .electronAPI.threads.setSettings({ exploreOnFirstOpen: false }))
  const folder = join(profile.home, 'code', 'shop')
  mkdirSync(folder, { recursive: true })
  execFileSync('git', ['init', '-q', folder])
  writeFileSync(join(folder, 'sum.js'), 'module.exports = (a, b) => a + b\n')
  writeFileSync(join(folder, 'sum.test.js'), "expect(require('./sum')(1, 2)).toBe(4)\n")
  await window.getByRole('button', { name: 'Workstreams', exact: true }).first().click()
  await window.getByRole('button', { name: 'New workstream' }).first().click()
  const dialog = window.getByRole('dialog')
  await answerOpenDialog(app, [folder])
  await dialog.getByRole('button', { name: /^Use an existing folder/ }).click()
  await dialog.getByRole('button', { name: 'Choose folder…' }).click()
  await dialog.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(window.getByTestId('project-chat')).toBeVisible()
  await window.getByTestId('threads-untrusted-folder').getByRole('button', { name: 'Trust folder' }).click()
  await expect(window.getByTestId('threads-untrusted-folder')).toHaveCount(0)
  await startThreadsWithoutAsking(window)

  // Verify threads before review, in Project settings > General (THR-21).
  await openProjectSettings(window, 'general')
  const verify = window.getByTestId('project-thread-settings').getByRole('switch', { name: 'Verify threads before review' })
  await verify.click()
  await expect(verify).toBeChecked()
  const configPath = join(workspaceRoot(profile.configDir, profile.home), 'projects', 'shop', 'config.json')
  await expect.poll(() => JSON.parse(readFileSync(configPath, 'utf-8')).threadSettings?.verify).toBe(true)
  await closeProjectSettings(window)
}

async function send(window: Page, text: string): Promise<void> {
  const input = window.getByTestId('project-chat-input')
  await input.fill(text)
  await input.press('Enter')
  await expect(input).toHaveValue('')
}

const card = (window: Page, title: string) => window.locator('[data-chat-kind="thread-card"]').filter({ hasText: title })
const reportUnder = (window: Page, title: string) => card(window, title).locator('xpath=following-sibling::li[1]')

test('a thread whose "npm test passes" line is not met is sent back; its card shows Verified once the check passes (THR-06)', async ({ launch, profile }) => {
  test.setTimeout(180_000)
  const { app, window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  await readyProject(app, window, profile)

  await send(window, 'Fix the sum test, please.')
  const thr = card(window, 'Fix the sum test')
  // A card's Done when starts folded: unfold it
  await thr.getByTestId('done-when-toggle').click()
  await expect(thr.getByTestId('done-when-lines')).toHaveText('npm test passes')

  // The check said no: the thread is sent back with what is missing, and stays Working.
  await expect(thr.getByTestId('thread-verification')).toHaveText(`The check sent it back (1 of 2): ${NOT_MET}`, { timeout: 60_000 })
  await expect(thr.locator('[data-thread-state]')).toHaveText('Working')
  // The card shows the verdict as soon as it is recorded; the send-back reaches the model a moment later.
  const sentBack = () => llm.requests.filter(r => offeredToolName(r.body, /report_to_project$/) && lastUserText(r.body).includes('sent it back (1 of 2)'))
  await expect.poll(() => sentBack().length).toBeGreaterThan(0)
  expect(lastUserText(sentBack()[0]!.body)).toContain(NOT_MET)
  await screenshot(window, 'thr06-1-sent-back')
  releaseSecondReport()

  // It fixed it and reported again; the check said yes.
  await expect(thr.getByTestId('thread-verification')).toHaveText('Verified: its changes meet every line.', { timeout: 60_000 })
  await expect(thr.locator('[data-thread-state]')).toHaveText('Finished')
  await expect(reportUnder(window, 'Fix the sum test')).toContainText('Fixed sum.test.js too.')
  // The report starts folded to how many lines were met; Show more lists them with how.
  await expect(reportUnder(window, 'Fix the sum test').getByTestId('thread-report-done-when-count')).toHaveText('Done when1/1')
  await reportUnder(window, 'Fix the sum test').getByTestId('thread-report-toggle').click()
  await expect(reportUnder(window, 'Fix the sum test').getByTestId('report-done-when')).toContainText('npm test passes · met: ran npm test')
  expect(checks).toBe(2)
  // The check looked with its read-only tools: what it found came back to it as data.
  const lookedAt = llm.requests.filter(r => systemPromptText(r.body).includes("You check a coding thread's work") && lastUserText(r.body).includes('What you looked at so far'))
  expect(lastUserText(lookedAt[0]!.body)).toContain('sum.test.js')
  await screenshot(window, 'thr06-2-verified')

  // The person edits the lines on the card: at most 10, then saved.
  await thr.getByRole('button', { name: 'Edit the "Done when" lines' }).click()
  const box = thr.getByRole('textbox', { name: '"Done when" lines of Fix the sum test, one per line' })
  // A pasted log scrolls in the box: the buttons under it stay in view.
  await box.fill('x'.repeat(6000))
  await expect(thr.getByRole('alert')).toBeInViewport()
  await expect(thr.getByRole('button', { name: 'Cancel', exact: true })).toBeInViewport()
  await box.fill(Array.from({ length: 11 }, (_, i) => `check ${i + 1}`).join('\n'))
  await expect(thr.getByRole('alert')).toHaveText('A thread takes at most 10 "Done when" lines.')
  await expect(thr.getByTestId('done-when-save')).toBeDisabled()
  await box.fill('npm test passes\nnpm run lint exits with 0')
  await thr.getByTestId('done-when-save').click()
  await expect(thr.getByTestId('done-when-lines').getByRole('listitem')).toHaveText(['npm test passes', 'npm run lint exits with 0'])
  // New lines: the earlier verdict no longer holds.
  await expect(thr.getByTestId('thread-verification')).toHaveCount(0)
  await screenshot(window, 'thr06-3-edited')
  expect(pageErrors).toEqual([])
})
