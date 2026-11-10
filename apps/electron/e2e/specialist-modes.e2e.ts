/**
 * The Coding Agent's 21 specialist modes (MSH-03), end to end:
 *
 * - The picker lists them after the core modes, with the Coding Agent's names.
 * - UI Designer writes agent_generated/ui-preview/login-screen.html and is refused src/App.tsx;
 *   the turn then shows a Preview button that opens the preview rendered.
 * - Translate's instructions reach the model.
 *
 * The app runs the Pi backend against the fake model; what the agent was offered and told is read
 * from the requests the fake model recorded.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import {
  lastUserText,
  startFakeLlmServer,
  systemPromptText,
  toolCallsOnPrompt,
  toolResultTexts,
  type FakeLlmServer,
  type RecordedRequest,
} from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, sendPrompt } from './support/setup'

let llm: FakeLlmServer | undefined

test.afterEach(async () => {
  await llm?.close()
  llm = undefined
})

const SPECIALIST_NAMES = [
  'Refactor', 'Test Gen', 'Doc Gen', 'Security', 'API Mod', 'Dep Upgrade', 'Issue Fixer', 'PR Fixer',
  'Merge Resolver', 'Docs Extractor', 'Issue Investigator', 'Issue Writer', 'DB Migrator', 'DB Architect',
  'Code Architect', 'DevOps', 'API Tester', 'Code Reviewer', 'Translate', 'UI Designer', 'Dev',
]

const PREVIEW_HTML = '<!doctype html><html><head><meta charset="utf-8"><title>Login</title></head><body><h1 id="title">Welcome back</h1><button>Sign in</button></body></html>\n'

async function setPermission(window: Page, name: 'Ask' | 'Execute'): Promise<void> {
  await window.getByRole('button', { name: /^Permission Mode:/ }).click()
  await window.getByRole('option', { name: new RegExp(`^${name}`) }).click()
  await expect(window.getByRole('button', { name: new RegExp(`^Permission Mode: ${name}`) })).toBeVisible()
}

const modeChip = (window: Page) => window.getByRole('button', { name: 'Mode', exact: true })

async function pickMode(window: Page, name: string): Promise<void> {
  await modeChip(window).click()
  await window.getByRole('listbox', { name: 'Mode' }).getByRole('option', { name: new RegExp(`^${name}\\b`) }).click()
}

/** The first agent request whose last user message contains `text`, after `from`. */
async function agentRequest(text: string, from = 0): Promise<RecordedRequest> {
  let found: RecordedRequest | undefined
  await expect.poll(() => {
    found = llm!.requests.slice(from).find(r => r.body?.stream === true && Array.isArray(r.body?.tools) && r.body.tools.length > 0 && lastUserText(r.body).includes(text))
    return !!found
  }, { timeout: 90_000 }).toBe(true)
  return found!
}

/** The results of the tool calls answered in the first agent request after `from` that ends with them. */
async function toolResults(from: number, count = 1): Promise<string[]> {
  const trailing = (r: RecordedRequest): string[] => {
    const messages: any[] = Array.isArray(r.body?.messages) ? r.body.messages : []
    const results: any[] = []
    for (let i = messages.length - 1; i >= 0 && messages[i]?.role === 'tool'; i--) results.unshift(messages[i])
    return toolResultTexts({ messages: results })
  }
  let found: string[] = []
  await expect.poll(() => {
    const request = llm!.requests.slice(from).find(r => r.body?.stream === true && trailing(r).length >= count)
    found = request ? trailing(request) : []
    return found.length >= count
  }, { timeout: 90_000 }).toBe(true)
  return found
}

function offeredTools(request: RecordedRequest): string[] {
  return (request.body.tools as any[]).map(t => t?.function?.name ?? t?.name)
}

test('specialist modes: listed after the core modes, UI Designer previews, Translate instructions', async ({ launch, profile }) => {
  test.setTimeout(300_000)
  const project = join(profile.home, 'project')
  mkdirSync(join(project, 'src'), { recursive: true })

  llm = await startFakeLlmServer({
    reply: 'Design ready.',
    respond: toolCallsOnPrompt({
      DESIGN_LOGIN: [
        { name: 'write', arguments: { path: 'agent_generated/ui-preview/login-screen.html', content: PREVIEW_HTML } },
        { name: 'write', arguments: { path: 'src/App.tsx', content: 'export const App = () => null\n' } },
      ],
    }),
  })

  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)

  // A trusted project folder in Execute, so only the mode decides what runs
  const workspacesDir = join(profile.configDir, 'workspaces')
  const [workspaceSlug] = readdirSync(workspacesDir)
  const workspaceConfigPath = join(workspacesDir, workspaceSlug!, 'config.json')
  const workspaceConfig = JSON.parse(readFileSync(workspaceConfigPath, 'utf-8'))
  workspaceConfig.defaults = { ...(workspaceConfig.defaults ?? {}), workingDirectory: project }
  writeFileSync(workspaceConfigPath, JSON.stringify(workspaceConfig, null, 2))

  await window.locator('[data-tutorial="new-chat-button"]').click()
  await window.getByRole('button', { name: 'Trust folder' }).click()
  await expect(window.getByRole('button', { name: 'Trust folder' })).toHaveCount(0)
  await setPermission(window, 'Execute')

  // The picker: the 21 specialist modes, by name, right after the eleven core modes
  await modeChip(window).click()
  const options = window.getByRole('listbox', { name: 'Mode' }).locator('[data-mode-option]')
  await expect(options).toHaveCount(34)
  const names = await options.evaluateAll(nodes => nodes.map(node => node.querySelector('[data-mode-option-name]')?.textContent ?? node.textContent ?? ''))
  for (const [index, name] of SPECIALIST_NAMES.entries()) expect(names[11 + index]).toContain(name)
  await expect(options.filter({ hasText: 'UI Designer' })).toContainText('writes HTML previews of screens and components')
  await window.keyboard.press('Escape')

  // UI Designer: the preview is written, src/App.tsx is refused
  await pickMode(window, 'UI Designer')
  await expect(modeChip(window)).toHaveAttribute('data-mode', 'ui-designer')
  let from = llm.requests.length
  await sendPrompt(window, 'design the login screen DESIGN_LOGIN')
  const designTurn = await agentRequest('DESIGN_LOGIN', from)
  expect(systemPromptText(designTurn.body)).toContain('<mode slug="ui-designer" name="UI Designer">')
  expect(systemPromptText(designTurn.body)).toContain('In Nexgile\n  Code the app puts a Preview button')
  expect(offeredTools(designTurn)).toContain('write')
  expect(offeredTools(designTurn)).not.toContain('bash')
  const [preview, source] = await toolResults(from, 2)
  expect(preview).not.toContain('can only edit files')
  expect(source).toContain('UI preview HTML files under agent_generated/ui-preview/')
  await expect.poll(() => existsSync(join(project, 'agent_generated', 'ui-preview', 'login-screen.html'))).toBe(true)
  expect(existsSync(join(project, 'src', 'App.tsx'))).toBe(false)

  // The turn shows a Preview button for the file, which opens it rendered
  const previewButton = window.locator('[data-ui-preview]')
  await expect(previewButton).toHaveCount(1, { timeout: 60_000 })
  await expect(previewButton).toHaveText('Preview login-screen.html')
  await window.screenshot({ path: test.info().outputPath('ui-designer-turn.png') })
  await previewButton.click()
  const frame = window.frameLocator('iframe').last()
  await expect(frame.locator('#title')).toHaveText('Welcome back', { timeout: 30_000 })
  await window.waitForTimeout(600) // the overlay fades in; for the screenshot only
  await window.screenshot({ path: test.info().outputPath('ui-designer-preview.png') })
  await window.keyboard.press('Escape')

  // Translate (a new session): its instructions reach the model
  await window.locator('[data-tutorial="new-chat-button"]').click()
  await setPermission(window, 'Execute')
  await pickMode(window, 'Translate')
  from = llm.requests.length
  await sendPrompt(window, 'port it TRANSLATE_TURN')
  const translateTurn = await agentRequest('TRANSLATE_TURN', from)
  const prompt = systemPromptText(translateTurn.body)
  expect(prompt).toContain('<mode slug="translate" name="Translate">')
  expect(prompt).toContain('You are Nexgile Translate. You translate code from one programming language to another')
  expect(prompt).toContain('1. Write one target file per source file, at the same relative path inside the output folder')
  expect(pageErrors).toEqual([])
})
