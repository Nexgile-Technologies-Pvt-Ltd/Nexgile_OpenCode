/**
 * Export a chat to Markdown (issue #86, KR-30): the session menu saves the
 * conversation, tool calls included, as a .md file where the user picks.
 *
 * The native save dialog can't be driven by Playwright, so the test answers it
 * from the main process with a path in the test profile.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { breakKnownFolders } from './support/app'
import { lastMessageRole, lastUserText, startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, sendPrompt, transcriptMessage } from './support/setup'
import { isWritten } from './support/files'

const REPLY = 'Here is the summary you asked for.'

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({
    reply: REPLY,
    respond: (body) => {
      if (lastMessageRole(body) === 'tool') return { content: 'The folder has one file.' }
      if (lastUserText(body).toLowerCase().includes('list the folder')) {
        return { toolCalls: [{ name: 'bash', arguments: { command: 'echo exported-tool-output' } }] }
      }
      return undefined
    },
  })
})

test.afterEach(async () => {
  await llm.close()
})

/** Answer the next save dialog with `filePath` (or cancel it when null). Returns the options the app passed. */
async function answerSaveDialog(app: ElectronApplication, filePath: string | null): Promise<void> {
  await app.evaluate(({ dialog }, target) => {
    const g = globalThis as { __e2eSaveDialogOptions?: unknown[] }
    g.__e2eSaveDialogOptions = []
    dialog.showSaveDialog = (async (...args: unknown[]) => {
      g.__e2eSaveDialogOptions!.push(args[args.length - 1])
      return target ? { canceled: false, filePath: target } : { canceled: true, filePath: '' }
    }) as typeof dialog.showSaveDialog
  }, filePath)
}

async function saveDialogOptions(app: ElectronApplication): Promise<Array<{ defaultPath?: string }>> {
  return app.evaluate(() => (globalThis as { __e2eSaveDialogOptions?: Array<{ defaultPath?: string }> }).__e2eSaveDialogOptions ?? [])
}

test('exports a chat, with its tool calls, to a Markdown file from the session menu (KR-30)', async ({ launch, profile }) => {
  const { app, window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)

  await sendPrompt(window, 'summarize the project')
  await expect(transcriptMessage(window, REPLY)).toBeVisible({ timeout: 90_000 })
  await sendPrompt(window, 'please list the folder')
  await expect(transcriptMessage(window, 'The folder has one file.')).toBeVisible({ timeout: 90_000 })

  // Windows can fail to resolve Documents (Electron's getPath throws): exporting still works.
  await breakKnownFolders(app)

  // Session menu (right-click the chat in the sidebar) → Export as Markdown…
  const target = join(profile.home, 'exported-chat.md')
  await answerSaveDialog(app, target)
  await window.locator('[data-session-id]').first().click({ button: 'right' })
  await window.getByRole('menuitem', { name: 'Export as Markdown…' }).click()
  await expect(window.getByText('Chat exported')).toBeVisible()

  await expect.poll(() => isWritten(target)).toBe(true)
  const markdown = readFileSync(target, 'utf-8')
  // Title, then each speaker with what they said
  expect(markdown).toMatch(/^# .+\n/)
  // Messages are exported as typed (auto-capitalisation is off by default)
  expect(markdown).toContain('## You\n\nsummarize the project')
  expect(markdown).toContain(`## Nexgile Code\n\n${REPLY}`)
  expect(markdown).toContain('please list the folder')
  // The tool call, with its input and output
  expect(markdown).toContain('<details>')
  expect(markdown).toContain('echo exported-tool-output')
  expect(markdown).toContain('exported-tool-output\n')
  expect(markdown).toContain('The folder has one file.')
  // The dialog suggested a .md file named after the chat
  const [options] = await saveDialogOptions(app)
  expect(options?.defaultPath).toMatch(/\.md$/)

  // Cancelling the dialog writes nothing and shows no error
  await answerSaveDialog(app, null)
  await window.locator('[data-session-id]').first().click({ button: 'right' })
  await window.getByRole('menuitem', { name: 'Export as Markdown…' }).click()
  await expect.poll(async () => (await saveDialogOptions(app)).length).toBe(1)
  await expect(window.getByText('Export failed')).toBeHidden()

  expect(pageErrors).toEqual([])
})
