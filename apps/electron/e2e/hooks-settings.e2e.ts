/**
 * Settings → Hooks (MSH-17) in the running app.
 *
 * - "Enable hooks" off stops a global hooks.json hook from running and the
 *   Hooks panel says hooks are off; on again, it runs.
 * - "Create folder hooks" writes the commented starter, the folder's approval
 *   shows as "will not run until you review them", Review approves it and
 *   Revoke approval takes the approval back.
 * - "Model for prompt hooks": a prompt hook asks the chosen profile (a second
 *   connection whose model is "judge-model"), not the session's own.
 *
 * The e2e app runs the Pi backend against the fake model, which also answers
 * the hooks' own model requests.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { trustFolder } from './support/trust'
import { lastMessageRole, lastUserText, startFakeLlmServer, systemPromptText, type FakeLlmServer } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, openCustomizeEntry, sendPrompt, transcriptMessage } from './support/setup'
import { closeSettings, openSettingsPage } from './support/settings-dialog'
import { isWritten } from './support/files'

const NODE = process.execPath.includes('bun') ? 'node' : process.execPath

let llm: FakeLlmServer

/** The hooks' own model requests: no tools, the hook system prompt. */
function isHookQuestion(body: any): boolean {
  return !(Array.isArray(body?.tools) && body.tools.length > 0) && systemPromptText(body).includes('You check one event in a coding agent')
}

test.beforeEach(async () => {
  llm = await startFakeLlmServer({
    reply: 'Hello from the fake model.',
    respond: (body) => {
      if (isHookQuestion(body)) return { content: '{"ok": true}' }
      if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
      const user = lastUserText(body)
      if (user.includes('HS_JUDGE')) {
        return lastMessageRole(body) === 'user'
          ? { toolCalls: [{ name: 'bash', arguments: { command: 'echo judged' } }] }
          : { content: 'Finished HS_JUDGE.' }
      }
      const marker = /HS_[A-Z]+/.exec(user)?.[0]
      return marker ? { content: `Done ${marker}.` } : undefined
    },
  })
})

test.afterEach(async () => {
  await llm.close()
})

async function useProjectFolder(window: Page, configDir: string, project: string): Promise<void> {
  mkdirSync(project, { recursive: true })
  await trustFolder(window, project)
  const workspacesDir = join(configDir, 'workspaces')
  const [workspaceSlug] = readdirSync(workspacesDir)
  const workspaceConfigPath = join(workspacesDir, workspaceSlug!, '.nexgile', 'config.json')
  const workspaceConfig = JSON.parse(readFileSync(workspaceConfigPath, 'utf-8'))
  workspaceConfig.defaults = { ...(workspaceConfig.defaults ?? {}), workingDirectory: project }
  writeFileSync(workspaceConfigPath, JSON.stringify(workspaceConfig, null, 2))
}

async function newChat(window: Page, prompt: string, reply: string): Promise<void> {
  await window.locator('[data-tutorial="new-chat-button"]').click()
  await expect(window.getByRole('button', { name: 'Send message' })).toBeVisible()
  await sendPrompt(window, prompt)
  await expect(transcriptMessage(window, reply)).toBeVisible({ timeout: 90_000 })
}

test('Enable hooks stops every hook, and Create project hooks, Review and Revoke work (MSH-17)', async ({ launch, profile }) => {
  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  const project = join(profile.home, 'project')
  await useProjectFolder(window, profile.configDir, project)

  const log = join(profile.home, 'prompt-hook.log')
  writeFileSync(join(profile.configDir, 'hooks.json'), JSON.stringify({
    version: 1,
    hooks: [
      { id: 'prompt-log', event: 'UserPromptSubmit', description: 'Logs each prompt', command: NODE, args: ['-e', `require('fs').appendFileSync(${JSON.stringify(log)}, 'ran\\n')`] },
      // NAM-03-11: an entry with an unknown type is listed as invalid with its reason, and never runs
      { id: 'bad-type', event: 'UserPromptSubmit', type: 'bash', command: 'echo' },
    ],
  }, null, 2))

  // Settings → Hooks lists the global hook, running
  await openSettingsPage(window, 'Hooks')
  const dialog = window.getByRole('dialog')
  const globalHooks = dialog.getByRole('region', { name: 'Global Hooks' })
  const hookRow = globalHooks.locator('[data-hook-setting-row="prompt-log"]')
  await expect(hookRow).toContainText('UserPromptSubmit')
  await expect(hookRow.getByTestId('hook-setting-inactive')).toHaveCount(0)
  const badRow = globalHooks.locator('[data-hook-setting-issue="bad-type"]')
  await expect(badRow).toContainText('Invalid')
  await expect(badRow).toContainText('Unknown type "bash"')
  await expect(badRow).toContainText('hooks.json')

  // Enable hooks off: saved, and the lists give way to the note
  await dialog.getByRole('switch', { name: 'Enable hooks' }).click()
  await expect.poll(() => JSON.parse(readFileSync(join(profile.configDir, 'config.json'), 'utf-8')).hooksEnabled).toBe(false)
  await expect(dialog.getByTestId('hooks-off-note')).toBeVisible()
  await closeSettings(window)

  // The Hooks panel says so, and a prompt runs no hook
  await openCustomizeEntry(window, 'Hooks')
  await expect(window.getByTestId('hooks-off-banner')).toBeVisible()
  await newChat(window, 'HS_OFF say hello', 'Done HS_OFF.')
  expect(existsSync(log)).toBe(false)

  // On again: the next prompt runs it
  await openSettingsPage(window, 'Hooks')
  await dialog.getByRole('switch', { name: 'Enable hooks' }).click()
  await expect.poll(() => JSON.parse(readFileSync(join(profile.configDir, 'config.json'), 'utf-8')).hooksEnabled).toBeUndefined()
  await closeSettings(window)
  await newChat(window, 'HS_ON say hello', 'Done HS_ON.')
  await expect.poll(() => (existsSync(log) ? readFileSync(log, 'utf-8') : '')).toBe('ran\n')

  // Log full hook output: saved to config.json
  await openSettingsPage(window, 'Hooks')
  await dialog.getByRole('switch', { name: 'Log full hook output' }).click()
  await expect.poll(() => JSON.parse(readFileSync(join(profile.configDir, 'config.json'), 'utf-8')).hooksVerboseLogging).toBe(true)

  // Create project hooks: the commented starter, never overwritten; its hook waits for review
  const projectHooks = dialog.getByRole('region', { name: 'Folder Hooks' })
  await projectHooks.getByRole('button', { name: 'Create folder hooks' }).click()
  const projectFile = join(project, '.nexgile', 'hooks.json')
  await expect.poll(() => isWritten(projectFile)).toBe(true)
  expect(readFileSync(projectFile, 'utf-8')).toContain('"event": "TaskStart"')
  // the settings make room for the file, which opens in the editor
  await expect(window.getByRole('tab', { name: 'hooks.json' })).toBeVisible()
  await expect(dialog).toHaveCount(0)
  await openSettingsPage(window, 'Hooks')
  const banner = dialog.getByTestId('hooks-trust-banner')
  await expect(banner).toHaveAttribute('data-trust-state', 'untrusted', { timeout: 30_000 })
  await expect(banner).toContainText('They will not run until you review them.')
  await expect(projectHooks.locator('[data-hook-setting-row="hello"]').getByTestId('hook-setting-inactive')).toBeVisible()

  // Review → Approve: approved and running
  await banner.getByRole('button', { name: 'Review' }).click()
  const review = window.getByRole('dialog').filter({ hasText: 'Review hooks' })
  await review.getByRole('button', { name: 'Approve' }).click()
  await expect(banner).toHaveAttribute('data-trust-state', 'trusted', { timeout: 30_000 })
  await expect(projectHooks.locator('[data-hook-setting-row="hello"]').getByTestId('hook-setting-inactive')).toHaveCount(0)

  // A hook changed since it was approved: stale until reviewed again (the reference's "stale")
  writeFileSync(projectFile, readFileSync(projectFile, 'utf-8').replace("console.log('Project hooks are active.')", "console.log('changed')"))
  await dialog.getByRole('button', { name: 'Refresh' }).first().click()
  await expect(banner).toHaveAttribute('data-trust-state', 'stale', { timeout: 30_000 })
  await expect(banner).toContainText('The hooks changed since you approved them. They will not run until you review them again.')
  await expect(projectHooks.locator('[data-hook-setting-row="hello"]').getByTestId('hook-setting-inactive')).toBeVisible()
  await banner.getByRole('button', { name: 'Review' }).click()
  await expect(review.getByText('Changed since approved')).toBeVisible()
  await review.getByRole('button', { name: 'Approve' }).click()
  await expect(banner).toHaveAttribute('data-trust-state', 'trusted', { timeout: 30_000 })

  // Revoke approval: back to needing review
  await banner.getByRole('button', { name: 'Revoke approval' }).click()
  await expect(banner).toHaveAttribute('data-trust-state', 'untrusted', { timeout: 30_000 })
  await closeSettings(window)

  expect(pageErrors).toEqual([])
})

test('a prompt hook asks the profile chosen in Settings → Hooks (MSH-17)', async ({ launch, profile }) => {
  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  await useProjectFolder(window, profile.configDir, join(profile.home, 'project'))

  // A second profile on the same endpoint whose model is "judge-model"
  const configPath = join(profile.configDir, 'config.json')
  const original = JSON.parse(readFileSync(configPath, 'utf-8')).llmConnections[0]
  const copy = await window.evaluate(async (slug) => (globalThis as any).electronAPI.duplicateLlmConnection(slug, 'Hook judge'), original.slug)
  expect(copy.success).toBe(true)
  const config = JSON.parse(readFileSync(configPath, 'utf-8'))
  const index = config.llmConnections.findIndex((c: any) => c.slug === copy.slug)
  config.llmConnections[index] = JSON.parse(JSON.stringify(config.llmConnections[index]).replaceAll('fake-model', 'judge-model'))
  writeFileSync(configPath, JSON.stringify(config, null, 2))

  writeFileSync(join(profile.configDir, 'hooks.json'), JSON.stringify({
    version: 1,
    hooks: [{ id: 'judge', event: 'PreToolUse', type: 'prompt', description: 'Judge each command', matcher: { tools: ['Bash'] }, prompt: 'Is this command safe? $ARGUMENTS' }],
  }, null, 2))

  // Model for prompt hooks: "Hook judge", its main model
  await openSettingsPage(window, 'Hooks')
  const dialog = window.getByRole('dialog')
  const profilePicker = dialog.getByRole('button', { name: /Use the task's own profile/ })
  await profilePicker.scrollIntoViewIfNeeded()
  await profilePicker.click()
  await window.getByRole('button', { name: 'Hook judge', exact: true }).click()
  await expect.poll(() => JSON.parse(readFileSync(configPath, 'utf-8')).hookProfile).toBe(copy.slug)
  const tierPicker = dialog.getByRole('button', { name: /Fast model/ })
  await tierPicker.click()
  await window.getByRole('button', { name: /Main model/ }).click()
  await expect.poll(() => JSON.parse(readFileSync(configPath, 'utf-8')).hookModel).toBe('session')
  await closeSettings(window)

  await window.locator('[data-tutorial="new-chat-button"]').click()
  await sendPrompt(window, 'HS_JUDGE run one command')
  await expect(transcriptMessage(window, 'Finished HS_JUDGE.')).toBeVisible({ timeout: 90_000 })

  // The hook's question went to the chosen profile's model; the chat stayed on its own
  const questions = llm.requests.filter(r => isHookQuestion(r.body))
  expect(questions.length).toBeGreaterThan(0)
  expect(questions.map(r => r.body.model)).toEqual(questions.map(() => 'judge-model'))
  expect(lastUserText(questions[0]!.body)).toContain('echo judged')
  const chat = llm.requests.filter(r => Array.isArray(r.body?.tools) && r.body.tools.length > 0 && JSON.stringify(r.body).includes('HS_JUDGE'))
  expect(chat.every(r => r.body.model === 'fake-model')).toBe(true)

  expect(pageErrors).toEqual([])
})
