/**
 * THR-07 (issue #148): the thread pane and "What went wrong?".
 *
 * - Clicking a card opens the pane with its steps (a long step cut, with Show more / Show less).
 * - After a failed thread, What went wrong? proposes an instruction the person can add, and
 *   Use this change saves it to the project's instructions.
 * - The pane's message box: the thread carries on with the person's words.
 *
 * The fake model plays the coordinator (start_thread), the thread (report_to_project) and What
 * went wrong?, which it recognizes by its system prompt.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import type { ElectronAPI } from '@nexgile/app-ui/shared/types'
import { expect, test } from './support/fixtures'
import { lastMessageRole, lastUserText, offeredToolName, startFakeLlmServer, systemPromptText, type FakeLlmServer, type FakeTurn } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm } from './support/setup'
import { closeProjectPanel, closeProjectSettings, openProjectSettings } from './support/project-page'

const LOG = `The build log, in full: ${'npm ERR! missing script: test. '.repeat(160)}The end of the log.`
const RULE = 'Run the tests with pnpm test, never npm test.'
let llm: FakeLlmServer

function coordinator(body: any, startThread: string): FakeTurn | undefined {
  if (lastMessageRole(body) !== 'user') return { content: 'NO_REPLY' }
  const text = lastUserText(body)
  const at = text.lastIndexOf('<event source="person"')
  if (at < 0) return { content: 'NO_REPLY' }
  // The person's own words (Remember this's message names the thread "Fix the build" too)
  if (text.slice(at).includes('Fix the build, please')) {
    return { toolCalls: [{ name: startThread, arguments: { title: 'Fix the build', task: 'Make the build pass.' } }] }
  }
  return { content: 'NO_REPLY' }
}

function thread(body: any, report: string): FakeTurn {
  const again = lastUserText(body).includes('Try with pnpm')
  if (lastMessageRole(body) === 'tool') return { content: again ? 'Done with pnpm.' : LOG }
  return again
    ? { toolCalls: [{ name: report, arguments: { outcome: 'finished', summary: 'The build passes with pnpm.', did: 'Ran pnpm test.' } }], delayMs: 3_000 }
    : { toolCalls: [{ name: report, arguments: { outcome: 'failed', summary: 'npm test has no test script.', did: 'Ran npm test.' } }] }
}

test.beforeEach(async () => {
  llm = await startFakeLlmServer({
    reply: 'ok',
    respond: (body) => {
      if (systemPromptText(body).includes('You look back over one thread')) {
        return {
          content: JSON.stringify({
            points: [{ text: 'It ran npm test, but the project runs its tests with pnpm.', evidence: 'Its report: npm test has no test script.' }],
            instructions: { find: '', replace: RULE, why: 'npm has no test script here' },
            memory: 'The tests run with pnpm, not npm.',
          }),
        }
      }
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

/** New project from a git folder, the first look off, the folder trusted, Offer insights on. */
async function readyProject(app: ElectronApplication, window: Page, profile: { home: string; configDir: string }): Promise<string> {
  await window.evaluate(() => (window as unknown as { electronAPI: { threads: { setSettings(patch: object): Promise<unknown> } } })
    .electronAPI.threads.setSettings({ exploreOnFirstOpen: false }))
  const folder = join(profile.home, 'code', 'shop')
  mkdirSync(folder, { recursive: true })
  execFileSync('git', ['init', '-q', '-b', 'main', folder])
  writeFileSync(join(folder, 'README.md'), '# shop\n')
  execFileSync('git', ['-C', folder, 'add', 'README.md'])
  execFileSync('git', ['-C', folder, '-c', 'user.name=E2E Test', '-c', 'user.email=e2e@example.test', 'commit', '-qm', 'Initialize test project'])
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
  // Run the thread locally and retain it after completion so the pane's follow-up is observable.
  await window.evaluate(async () => {
    const api = (window as unknown as { electronAPI: ElectronAPI }).electronAPI
    const [workspace] = await api.getWorkspaces()
    await api.threads.updateProjectSettings(workspace!.id, 'shop', {
      startPolicy: 'start', landing: 'pr_when_asked', autoResolve: false, baseBranch: 'main',
    })
  })

  // Offer insights when a thread had trouble, in Project settings > General (THR-21).
  await openProjectSettings(window, 'general')
  const offer = window.getByTestId('project-thread-settings').getByRole('switch', { name: 'Offer insights when a thread had trouble' })
  await offer.click()
  await expect(offer).toBeChecked()
  const configPath = join(workspaceRoot(profile.configDir, profile.home), 'projects', 'shop', 'config.json')
  await expect.poll(() => JSON.parse(readFileSync(configPath, 'utf-8')).threadSettings?.offerInsights).toBe(true)
  await closeProjectSettings(window)
  return configPath
}

async function send(window: Page, text: string): Promise<void> {
  const input = window.getByTestId('project-chat-input')
  await input.fill(text)
  await input.press('Enter')
  await expect(input).toHaveValue('')
}

const card = (window: Page, title: string) => window.locator('[data-chat-kind="thread-card"]').filter({ hasText: title })

test('clicking a card opens the pane with its steps; after a failed thread What went wrong? proposes an instruction to add (THR-07)', async ({ launch, profile }) => {
  test.setTimeout(180_000)
  const { app, window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  const configPath = await readyProject(app, window, profile)

  await send(window, 'Fix the build, please.')
  await expect(card(window, 'Fix the build').locator('[data-thread-state]')).toHaveText('Failed', { timeout: 60_000 })
  // Offer insights: one line under its report; nothing has run yet.
  const offer = window.locator('[data-chat-kind="insights-offer"]')
  await expect(offer).toHaveText(/"Fix the build" reported Failed\./)
  expect(llm.requests.some(r => systemPromptText(r.body).includes('You look back over one thread'))).toBe(false)

  // Clicking the card (not one of its buttons) opens the pane beside the project chat; More actions > Steps lists its steps.
  await card(window, 'Fix the build').locator('[data-thread-state]').click()
  const pane = window.getByTestId('thread-pane')
  await expect(pane.getByRole('heading', { name: 'Fix the build' })).toBeVisible()
  await pane.getByTestId('thread-pane-more').click()
  await window.getByTestId('thread-pane-steps').click()
  const steps = pane.getByTestId('thread-steps').locator('li[data-step-kind]')
  await expect(steps.first()).toHaveAttribute('data-step-kind', 'task')
  await expect(steps.first().getByTestId('thread-step-text')).toHaveText('Make the build pass.…')
  await expect(pane.locator('li[data-step-kind="tool"]').first()).toBeVisible()
  // A step over 4,000 characters is cut, with Show more / Show less.
  const long = pane.locator('li[data-step-kind="assistant"]').filter({ hasText: 'The build log, in full' })
  await expect(long.getByTestId('thread-step-text')).not.toContainText('The end of the log.')
  await long.getByRole('button', { name: 'Show more' }).click()
  await expect(long.getByTestId('thread-step-text')).toContainText('The end of the log.')
  await screenshot(window, 'thr07-1-pane-steps')
  await long.getByRole('button', { name: 'Show less' }).click()
  await expect(long.getByTestId('thread-step-text')).not.toContainText('The end of the log.')

  // Back to the chat, then What went wrong? from the offer: the pane opens and looks back.
  await closeProjectPanel(window)
  await offer.getByRole('button', { name: 'What went wrong?' }).click()
  const insights = window.getByTestId('thread-insights')
  await expect(insights.getByTestId('thread-insights-points')).toContainText('It ran npm test, but the project runs its tests with pnpm.')
  await expect(insights.getByTestId('thread-insights-points')).toContainText('Evidence: Its report: npm test has no test script.')
  await expect(insights.getByTestId('thread-insights-new-text')).toHaveText(RULE)
  const asked = llm.requests.find(r => systemPromptText(r.body).includes('You look back over one thread'))!
  expect(lastUserText(asked.body)).toContain('## Its report: failed')
  // Nothing is saved until the person uses the change.
  expect(JSON.parse(readFileSync(configPath, 'utf-8')).details ?? '').not.toContain(RULE)
  await insights.scrollIntoViewIfNeeded()
  await screenshot(window, 'thr07-2-what-went-wrong')
  await insights.getByRole('button', { name: 'Use this change' }).click()
  await expect(insights.getByTestId('thread-insights-used')).toHaveText("Saved to the workstream's instructions.")
  await expect.poll(() => JSON.parse(readFileSync(configPath, 'utf-8')).details).toContain(RULE)

  // Remember this: the fact goes to the project chat as the person's message, once. The thread
  // keeps that, so neither button comes back when the pane is opened again.
  await insights.getByTestId('thread-insights-remember').click()
  await expect(insights.getByTestId('thread-insights-remembered')).toBeVisible()
  const memoryRequest = window.locator('[data-chat-kind="user"]').filter({ hasText: "Please save this to the workstream's memory" })
  await expect(memoryRequest).toHaveCount(1)
  await expect(memoryRequest).toContainText('The tests run with pnpm, not npm.')
  await closeProjectPanel(window)
  await card(window, 'Fix the build').locator('[data-thread-state]').click()
  await pane.getByTestId('thread-pane-more').click()
  await window.getByTestId('thread-pane-insights').click()
  await expect(insights.getByTestId('thread-insights-remembered')).toBeVisible()
  await expect(insights.getByTestId('thread-insights-remember')).toHaveCount(0)
  await expect(insights.getByTestId('thread-insights-used')).toBeVisible()
  await expect(insights.getByTestId('thread-insights-use')).toHaveCount(0)
  await screenshot(window, 'thr07-2b-remembered-stays')

  // The pane's chat and its message box: the failed thread carries on with the person's words.
  await pane.getByTestId('thread-pane-back-to-chat').click()
  await pane.locator('[contenteditable="true"]').first().click()
  await window.keyboard.type('Try with pnpm.')
  await pane.getByRole('button', { name: 'Send message' }).click()
  await expect(pane.locator('[data-thread-state]').first()).toHaveText('Working')
  await expect(pane.locator('[data-thread-state]').first()).toHaveText('Finished', { timeout: 30_000 })
  await expect(pane.getByText('Try with pnpm.').first()).toBeVisible()
  await screenshot(window, 'thr07-3-carried-on')

  // The offer's Dismiss runs nothing and the offer goes from the chat.
  const looks = llm.requests.filter(r => systemPromptText(r.body).includes('You look back over one thread')).length
  await closeProjectPanel(window)
  await offer.getByRole('button', { name: 'Dismiss' }).click()
  await expect(offer).toHaveCount(0)
  expect(llm.requests.filter(r => systemPromptText(r.body).includes('You look back over one thread'))).toHaveLength(looks)
  expect(pageErrors).toEqual([])
})
