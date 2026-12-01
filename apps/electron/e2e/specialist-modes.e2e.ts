/**
 * The Coding Agent's 21 specialist modes (MSH-03), end to end:
 *
 * - The `/` menu's Modes list them after the core modes, with the Coding Agent's names.
 * - UI Designer makes its design as an html artifact (ART-26, #259): it is offered no file-writing
 *   tool, `git status` in the project stays empty, and the turn shows the artifact's card, not a
 *   Preview button (the whole flow: artifacts-ui-designer.e2e.ts).
 * - UI Designer's instructions (ART-06, #239) carry the looks to avoid and the project-tokens-first
 *   rule, and no longer the fixed slate + indigo/violet palette; the folder has a Tailwind config with
 *   `primary: '#0f766e'`, the scenario the rule is for.
 * - Translate's instructions reach the model.
 *
 * The app runs the Pi backend against the fake model; what the agent was offered and told is read
 * from the requests the fake model recorded.
 */
import { execFileSync } from 'node:child_process'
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
  type FakeResponder,
  type RecordedRequest,
} from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, composer, sendPrompt } from './support/setup'
import { openSlashMenu, pickMode, slashMenu, slashModeRow } from './support/modes'
import { AI_LOOKS_TO_AVOID } from '@nexgile/shared/artifacts/design-guide'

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

const PREVIEW_HTML = '<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>Login</title>\n<style>:root{--bg:#fff;--ink:#111}@media (prefers-color-scheme: dark){:root:not([data-theme="light"]){--bg:#111;--ink:#eee}}:root[data-theme="dark"]{--bg:#111;--ink:#eee}body{background:var(--bg);color:var(--ink)}</style>\n</head>\n<body><h1 id="title">Welcome back</h1><button>Sign in</button></body>\n</html>\n'

async function setPermission(window: Page, name: 'Manual' | 'Bypass permissions'): Promise<void> {
  await window.getByRole('button', { name: /^Permissions:/ }).click()
  await window.getByRole('option', { name: new RegExp(`^${name}`) }).click()
  await expect(window.getByRole('button', { name: new RegExp(`^Permissions: ${name}`) })).toBeVisible()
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

/** UI Designer's turn: the design as an html artifact (ART-26). */
const designLogin: FakeResponder = (body) => {
  if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
  const messages: any[] = Array.isArray(body?.messages) ? body.messages : []
  if (messages[messages.length - 1]?.role === 'tool') return toolCallsOnPrompt({})(body)
  const text = lastUserText(body)
  if (!text.includes('DESIGN_LOGIN')) return undefined
  return {
    toolCalls: [
      { name: 'mcp__session__create_artifact', arguments: { type: 'html', name: 'Login Screen', description: 'The sign-in screen for returning customers.', icon: 'layout', content: PREVIEW_HTML } },
    ],
  }
}

function offeredTools(request: RecordedRequest): string[] {
  return (request.body.tools as any[]).map(t => t?.function?.name ?? t?.name)
}

test('specialist modes: listed after the core modes, UI Designer artifacts, Translate instructions', async ({ launch, profile }) => {
  test.setTimeout(300_000)
  const project = join(profile.home, 'project')
  mkdirSync(join(project, 'src'), { recursive: true })
  // The project's own tokens: what UI Designer is told to use first
  writeFileSync(join(project, 'tailwind.config.js'), "module.exports = { theme: { extend: { colors: { primary: '#0f766e' } } } }\n")
  // A git project with everything committed, so `git status` shows anything the turn leaves
  writeFileSync(join(project, 'src', 'main.ts'), 'export {}\n')
  const git = (...args: string[]) => execFileSync('git', args, { cwd: project, encoding: 'utf8' })
  git('init', '-q')
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'add', '-A')
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-q', '-m', 'start')
  expect(git('status', '--porcelain')).toBe('')

  llm = await startFakeLlmServer({ reply: 'Design ready.', respond: designLogin })

  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)

  // A trusted project folder in Bypass permissions, so only the mode decides what runs
  const workspacesDir = join(profile.configDir, 'workspaces')
  const [workspaceSlug] = readdirSync(workspacesDir)
  const workspaceConfigPath = join(workspacesDir, workspaceSlug!, '.nexgile', 'config.json')
  const workspaceConfig = JSON.parse(readFileSync(workspaceConfigPath, 'utf-8'))
  workspaceConfig.defaults = { ...(workspaceConfig.defaults ?? {}), workingDirectory: project }
  writeFileSync(workspaceConfigPath, JSON.stringify(workspaceConfig, null, 2))

  await window.locator('[data-tutorial="new-chat-button"]').click()
  await window.getByRole('button', { name: 'Trust folder' }).click()
  await expect(window.getByRole('button', { name: 'Trust folder' })).toHaveCount(0)
  await setPermission(window, 'Bypass permissions')

  // The `/` menu's Modes: the 21 specialist modes, by name (`/slug Name`), right after the eleven core modes
  await openSlashMenu(window)
  const rows = slashMenu(window).locator('[data-slash-command^="mode:"]')
  await expect(rows).toHaveCount(34)
  const names = await rows.evaluateAll(nodes => nodes.map(node => node.getAttribute('aria-label') ?? ''))
  for (const [index, name] of SPECIALIST_NAMES.entries()) expect(names[11 + index]).toContain(name)
  await expect(slashModeRow(window, 'ui-designer')).toContainText('makes HTML page creations of screens and components')
  await window.keyboard.press('Escape')
  await window.keyboard.press('ControlOrMeta+A')
  await window.keyboard.press('Backspace')
  await expect(composer(window)).toHaveText('')

  // UI Designer: the design is an html artifact; no file tool is offered, and the project's
  // `git status` stays empty (ART-26)
  await pickMode(window, 'ui-designer')
  let from = llm.requests.length
  await sendPrompt(window, 'design the login screen DESIGN_LOGIN')
  const designTurn = await agentRequest('DESIGN_LOGIN', from)
  expect(systemPromptText(designTurn.body)).toContain('<mode slug="ui-designer" name="UI Designer">')
  expect(systemPromptText(designTurn.body)).toContain('In Nexgile\n  Code the app puts a card under your message')
  expect(systemPromptText(designTurn.body)).not.toContain("File edits are limited to this session's own folder")
  expect(lastUserText(designTurn.body)).not.toContain('<session_folder>')
  // ART-06: the avoid list, the treatment, project tokens first; no fixed indigo/violet default
  const designPrompt = systemPromptText(designTurn.body)
  expect(designPrompt).toContain('AVOID THE AI LOOK')
  for (const look of AI_LOOKS_TO_AVOID) expect(designPrompt).toContain(`- [ ] Not ${look}`)
  expect(designPrompt).toContain("the person's own words first, then the project's own tokens, then your own choices for this subject")
  expect(designPrompt).toContain('Project tokens first: a Tailwind config')
  expect(designPrompt).toContain('use their names and values exactly')
  expect(designPrompt).toContain('Utilitarian, for tools, settings, forms')
  expect(designPrompt).not.toContain('indigo/violet accent')
  expect(offeredTools(designTurn)).toContain('mcp__session__create_artifact')
  expect(offeredTools(designTurn)).not.toContain('write')
  expect(offeredTools(designTurn)).not.toContain('bash')
  const [created] = await toolResults(from, 1)
  expect(created).toContain('Page contract check of version 1')
  expect(existsSync(join(project, 'agent_generated'))).toBe(false)
  expect(existsSync(join(project, 'src', 'App.tsx'))).toBe(false)
  expect(git('status', '--porcelain')).toBe('')

  // The turn shows the artifact's card, which opens the page rendered; no Preview button
  const card = window.getByTestId('artifact-card')
  await expect(card).toHaveCount(1, { timeout: 60_000 })
  await expect(card.getByTestId('artifact-card-name')).toHaveText('Login Screen')
  await expect(window.locator('[data-ui-preview]')).toHaveCount(0)
  await window.screenshot({ path: test.info().outputPath('ui-designer-turn.png') })
  // Session details, drawn on top of the transcript beside the artifact's panel, covers the card's
  // right side: close it as a person would (as browser-sessions.e2e.ts does)
  const details = window.locator('[data-session-details="overlay"]')
  if (await details.isVisible()) await details.getByRole('button', { name: 'Close session details', exact: true }).click()
  await card.getByRole('button', { name: 'Open Login Screen' }).click()
  const frame = window.getByTestId('artifact-view').frameLocator('[data-artifact-html] iframe')
  await expect(frame.locator('#title')).toHaveText('Welcome back', { timeout: 30_000 })
  await window.screenshot({ path: test.info().outputPath('ui-designer-artifact.png') })

  // Translate (a new session): its instructions reach the model
  await window.locator('[data-tutorial="new-chat-button"]').click()
  await setPermission(window, 'Bypass permissions')
  await pickMode(window, 'translate')
  from = llm.requests.length
  await sendPrompt(window, 'port it TRANSLATE_TURN')
  const translateTurn = await agentRequest('TRANSLATE_TURN', from)
  const prompt = systemPromptText(translateTurn.body)
  expect(prompt).toContain('<mode slug="translate" name="Translate">')
  expect(prompt).toContain('You are Nexgile Translate. You translate code from one programming language to another')
  expect(prompt).toContain('1. Write one target file per source file, at the same relative path inside the output folder')
  expect(pageErrors).toEqual([])
})
