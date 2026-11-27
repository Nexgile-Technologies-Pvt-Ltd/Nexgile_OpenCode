/**
 * Reply to a message in a thread's pane: Reply under the thread's answer puts "Replying to …" above
 * the pane's box, and the thread's next turn gets the person's words with the quoted answer as
 * data. The fake model plays the coordinator (start_thread) and the thread (report_to_project).
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { lastMessageRole, lastUserText, offeredToolName, startFakeLlmServer, type FakeLlmServer, type FakeTurn } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm } from './support/setup'

const ANSWER = 'npm test has no test script in this project.'
let llm: FakeLlmServer

function coordinator(body: any, startThread: string): FakeTurn {
  if (lastMessageRole(body) !== 'user') return { content: 'NO_REPLY' }
  const text = lastUserText(body)
  const at = text.lastIndexOf('<event source="person"')
  if (at >= 0 && text.slice(at).includes('Fix the build, please')) {
    return { toolCalls: [{ name: startThread, arguments: { title: 'Fix the build', task: 'Make the build pass.' } }] }
  }
  return { content: 'NO_REPLY' }
}

function thread(body: any, report: string): FakeTurn {
  const again = lastUserText(body).includes('Use pnpm for that')
  if (lastMessageRole(body) === 'tool') return { content: again ? 'Done with pnpm.' : ANSWER }
  return again
    ? { toolCalls: [{ name: report, arguments: { outcome: 'finished', summary: 'The build passes with pnpm.', did: 'Ran pnpm test.' } }] }
    : { toolCalls: [{ name: report, arguments: { outcome: 'failed', summary: 'npm test has no test script.', did: 'Ran npm test.' } }] }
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

/** With E2E_SCREENSHOT_DIR set: the window in the light theme and in the dark one, back to light after. */
async function screenshot(app: ElectronApplication, window: Page, name: string): Promise<void> {
  const dir = process.env.E2E_SCREENSHOT_DIR
  if (!dir) return
  for (const theme of ['light', 'dark'] as const) {
    await app.evaluate(({ nativeTheme }, theme) => { nativeTheme.themeSource = theme }, theme)
    await window.waitForTimeout(300)
    await window.screenshot({ path: join(dir, `${name}-${theme}.png`) })
  }
  await app.evaluate(({ nativeTheme }) => { nativeTheme.themeSource = 'light' })
}

test("a reply in a thread's pane reaches the thread with the answer it quotes", async ({ launch, profile }) => {
  test.setTimeout(180_000)
  const { app, window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  await window.evaluate(() => (window as unknown as { electronAPI: { threads: { setSettings(patch: object): Promise<unknown> } } })
    .electronAPI.threads.setSettings({ exploreOnFirstOpen: false }))
  const folder = join(profile.home, 'code', 'shop')
  mkdirSync(folder, { recursive: true })
  execFileSync('git', ['init', '-q', folder])
  writeFileSync(join(folder, 'README.md'), '# shop\n')
  await window.getByRole('button', { name: 'Workstreams', exact: true }).first().click()
  await window.getByRole('button', { name: 'New workstream' }).first().click()
  await answerOpenDialog(app, [folder])
  await window.getByRole('dialog').getByRole('button', { name: /^Use an existing folder/ }).click()
  await window.getByRole('dialog').getByRole('button', { name: 'Choose folder…' }).click()
  await window.getByRole('dialog').getByRole('button', { name: 'Create', exact: true }).click()
  await expect(window.getByTestId('project-chat')).toBeVisible()
  await window.getByTestId('threads-untrusted-folder').getByRole('button', { name: 'Trust folder' }).click()
  await expect(window.getByTestId('threads-untrusted-folder')).toHaveCount(0)
  // The coordinator starts threads itself (the default proposes them first)
  await window.evaluate(async () => {
    const api = (window as any).electronAPI
    const workspaces = await api.getWorkspaces()
    await api.threads.updateProjectSettings(workspaces[0].id, 'shop', { startPolicy: 'start' })
  })

  const input = window.getByTestId('project-chat-input')
  await input.fill('Fix the build, please.')
  await input.press('Enter')
  const card = window.locator('[data-chat-kind="thread-card"]').filter({ hasText: 'Fix the build' })
  await expect(card.locator('[data-thread-state]')).toHaveText('Failed', { timeout: 60_000 })
  await card.locator('[data-thread-state]').click()
  const pane = window.getByTestId('thread-pane')
  await expect(pane).toBeVisible()

  // Reply under the thread's answer, in its pane
  const answer = pane.locator('[data-message-id]').filter({ hasText: ANSWER }).last()
  await expect(answer).toBeVisible({ timeout: 30_000 })
  await answer.hover()
  await answer.getByTestId('message-reply').click()
  await expect(pane.getByTestId('reply-composer-bar')).toContainText('Replying to')
  await expect(pane.getByTestId('reply-composer-preview')).toHaveText(ANSWER)
  await screenshot(app, window, 'thread-reply-1-bar')
  await pane.locator('[contenteditable="true"]').first().click()
  await window.keyboard.type('Use pnpm for that')
  await pane.getByRole('button', { name: 'Send message' }).click()
  await expect(pane.getByTestId('reply-composer-bar')).toHaveCount(0)
  await expect(pane.locator('[data-thread-state]').first()).toHaveText('Finished', { timeout: 30_000 })
  await expect(pane.getByTestId('reply-quote').first()).toContainText(ANSWER)

  const sent = [...llm.requests].reverse().find(r => offeredToolName(r.body, /report_to_project$/) && lastUserText(r.body).includes('Use pnpm for that'))
  expect(lastUserText(sent!.body)).toContain(`<quoted_message from="assistant">\n${ANSWER}\n</quoted_message>`)
  await screenshot(app, window, 'thread-reply-2-sent')
  expect(pageErrors).toEqual([])
})
