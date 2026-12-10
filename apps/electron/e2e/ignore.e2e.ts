/**
 * Agent ignore files (E6-4): `.nexgileignore`, the global ignore file and the
 * `agentIgnoreFiles` setting keep files away from the agent.
 *
 * KR-103  A `.nexgileignore` file (gitignore syntax) in the project root keeps
 *         matching files away from the agent: its read tool is blocked and the
 *         composer's @ file search does not offer them.
 * KR-103  The global ignore file (`<config dir>/nexgileignore`, edited in
 *         Settings → Permissions) applies to every workspace.
 * KR-103  The setting (Kiro's `agentIgnoreFiles`) controls which ignore files
 *         the agent honours: dropping `.nexgileignore` makes the same read
 *         succeed, adding `.gitignore` makes its patterns apply.
 *
 * The e2e app runs the Pi backend against the fake model, which is scripted to
 * call Pi's `read` tool ({ path }) on ignored and allowed files; the test checks
 * the tool results the agent sends back to the model.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { lastMessageRole, lastUserText, startFakeLlmServer, type FakeLlmServer, type RecordedRequest } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, composer, sendPrompt, transcriptMessage } from './support/setup'

const SECRET = 'TOP-SECRET-123'
const ALLOWED = 'ALLOWED-CONTENT-456'
const PEM = 'PEM-CONTENT-789'
const LOG = 'LOG-CONTENT-000'

let llm: FakeLlmServer
/** Files the fake model reads, per prompt marker. */
let readsByMarker: Record<string, string[]> = {}

/** Texts of the tool results in a chat request, in order. */
function toolResults(body: any): string[] {
  const messages: any[] = Array.isArray(body?.messages) ? body.messages : []
  return messages
    .filter(m => m?.role === 'tool')
    .map(m => typeof m.content === 'string' ? m.content : Array.isArray(m.content) ? m.content.map((p: any) => p?.text ?? '').join('\n') : '')
}

/** The request that carried the tool results of the turn started with `marker`. */
async function toolResultRequest(marker: string): Promise<RecordedRequest> {
  let found: RecordedRequest | undefined
  await expect.poll(() => {
    found = llm.requests.find(r => r.body?.stream === true && lastMessageRole(r.body) === 'tool' && lastUserText(r.body).includes(marker))
    return !!found
  }, { timeout: 90_000 }).toBe(true)
  return found!
}

async function openPermissionsSettings(window: Page): Promise<void> {
  await window.getByRole('button', { name: 'Settings', exact: true }).click()
  await window.getByRole('button', { name: /^Permissions/ }).first().click()
  // Agent ignore files apply to every workspace: they are on the page's Global tab
  await window.getByRole('tab', { name: 'Global permissions', exact: true }).click()
  await expect(window.getByRole('heading', { name: 'Agent ignore files' })).toBeVisible()
}

/** Close the Settings dialog (if open) and start a new chat. */
async function newChat(window: Page): Promise<void> {
  const dialog = window.getByRole('dialog')
  if (await dialog.count()) {
    await window.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
  }
  await window.locator('[data-tutorial="new-chat-button"]').click()
  await expect(window.getByRole('button', { name: 'Send message' })).toBeVisible()
}

test.beforeEach(async () => {
  readsByMarker = {}
  llm = await startFakeLlmServer({
    reply: 'Hello from the fake model.',
    respond: (body) => {
      const hasTools = Array.isArray(body?.tools) && body.tools.length > 0
      const user = lastUserText(body)
      const marker = Object.keys(readsByMarker).find(m => user.includes(m))
      if (!hasTools || !marker) return undefined
      if (lastMessageRole(body) === 'user') {
        return { toolCalls: readsByMarker[marker]!.map(path => ({ name: 'read', arguments: { path } })) }
      }
      return { content: `Finished ${marker}.` }
    },
  })
})

test.afterEach(async () => {
  await llm.close()
})

test('keeps files matched by .nexgileignore, the global ignore file and the agentIgnoreFiles setting away from the agent', async ({ launch, profile }) => {
  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)

  // A project folder used as the workspace's default working directory (the project root).
  const project = join(profile.home, 'project')
  mkdirSync(join(project, 'secrets'), { recursive: true })
  writeFileSync(join(project, 'secrets', 'token.txt'), SECRET)
  writeFileSync(join(project, 'notes.txt'), ALLOWED)
  writeFileSync(join(project, 'apple-notes.txt'), ALLOWED)
  writeFileSync(join(project, 'apple.key'), SECRET)
  writeFileSync(join(project, 'deploy.pem'), PEM)
  writeFileSync(join(project, 'debug.log'), LOG)
  writeFileSync(join(project, '.nexgileignore'), '# KR-103\nsecrets/\n*.key\n')
  writeFileSync(join(project, '.gitignore'), '*.log\n')

  const workspacesDir = join(profile.configDir, 'workspaces')
  const [workspaceSlug] = readdirSync(workspacesDir)
  const workspaceConfigPath = join(workspacesDir, workspaceSlug!, '.nexgile', 'config.json')
  const workspaceConfig = JSON.parse(readFileSync(workspaceConfigPath, 'utf-8'))
  workspaceConfig.defaults = { ...(workspaceConfig.defaults ?? {}), workingDirectory: project }
  writeFileSync(workspaceConfigPath, JSON.stringify(workspaceConfig, null, 2))

  // Settings → Permissions: the agent honours .nexgileignore by default; add a global pattern.
  await openPermissionsSettings(window)
  const filesList = window.getByRole('list', { name: 'Ignore files the agent honours' })
  await expect(filesList).toContainText('.nexgileignore')
  await expect(window.getByRole('switch', { name: /Use global ignore file/ })).toBeChecked()
  await window.getByRole('textbox', { name: 'Global ignore patterns' }).fill('*.pem\n')
  await window.getByRole('button', { name: 'Save global patterns' }).click()
  const globalFile = join(profile.configDir, 'nexgileignore')
  await expect.poll(() => existsSync(globalFile) && readFileSync(globalFile, 'utf-8')).toBe('*.pem\n')

  // A new chat in the project: the @ file search does not offer ignored files.
  await newChat(window)
  await composer(window).click()
  await window.keyboard.type('@apple')
  const mentionMenu = window.locator('[data-inline-menu]')
  await expect(mentionMenu).toContainText('apple-notes.txt', { timeout: 15_000 })
  await expect(mentionMenu).not.toContainText('apple.key')
  await window.keyboard.press('Escape')
  await window.keyboard.press('ControlOrMeta+a')
  await window.keyboard.press('Backspace')

  // Turn 1: the agent reads an ignored file, an allowed one and a globally ignored one.
  readsByMarker.READ_ONE = [join(project, 'secrets', 'token.txt'), join(project, 'notes.txt'), join(project, 'deploy.pem')]
  await sendPrompt(window, 'READ_ONE please read the files')
  const first = await toolResultRequest('READ_ONE')
  const [secretResult, allowedResult, pemResult] = toolResults(first.body)
  expect(secretResult).toContain('excluded by .nexgileignore')
  expect(secretResult).not.toContain(SECRET)
  expect(allowedResult).toContain(ALLOWED)
  expect(pemResult).toContain('nexgileignore (pattern `*.pem`)')
  expect(pemResult).not.toContain(PEM)
  // The model is told which patterns to avoid.
  expect(lastUserText(first.body)).toContain('.nexgileignore: `secrets/`, `*.key`')
  await expect(transcriptMessage(window, 'Finished READ_ONE.')).toBeVisible({ timeout: 90_000 })

  // The setting: stop honouring .nexgileignore, honour .gitignore instead.
  await openPermissionsSettings(window)
  await window.getByRole('button', { name: 'Remove ignore file .nexgileignore' }).click()
  await expect(filesList).not.toContainText('.nexgileignore')
  await window.getByRole('textbox', { name: 'Ignore file name' }).fill('.gitignore')
  await window.getByRole('button', { name: 'Add ignore file' }).click()
  await expect(filesList).toContainText('.gitignore')
  const appConfig = JSON.parse(readFileSync(join(profile.configDir, 'config.json'), 'utf-8'))
  expect(appConfig.agentIgnoreFiles).toEqual(['.gitignore'])

  // Turn 2: the same read now succeeds; .gitignore and the global file still apply.
  await newChat(window)
  readsByMarker.READ_TWO = [join(project, 'secrets', 'token.txt'), join(project, 'debug.log'), join(project, 'deploy.pem')]
  await sendPrompt(window, 'READ_TWO please read the files again')
  const second = await toolResultRequest('READ_TWO')
  const [secretAgain, logResult, pemAgain] = toolResults(second.body)
  expect(secretAgain).toContain(SECRET)
  expect(logResult).toContain('excluded by .gitignore')
  expect(logResult).not.toContain(LOG)
  expect(pemAgain).toContain('pattern `*.pem`')
  await expect(transcriptMessage(window, 'Finished READ_TWO.')).toBeVisible({ timeout: 90_000 })

  // Turning the global ignore file off lets the agent read the .pem file.
  await openPermissionsSettings(window)
  await window.getByRole('switch', { name: /Use global ignore file/ }).click()
  await expect(window.getByRole('switch', { name: /Use global ignore file/ })).not.toBeChecked()
  await newChat(window)
  readsByMarker.READ_THREE = [join(project, 'deploy.pem')]
  await sendPrompt(window, 'READ_THREE please read the key file')
  const third = await toolResultRequest('READ_THREE')
  expect(toolResults(third.body)[0]).toContain(PEM)
  await expect(transcriptMessage(window, 'Finished READ_THREE.')).toBeVisible({ timeout: 90_000 })

  expect(pageErrors).toEqual([])
})
