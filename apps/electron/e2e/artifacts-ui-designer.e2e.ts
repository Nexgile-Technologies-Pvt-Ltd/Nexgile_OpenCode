/**
 * ART-26 (#259): UI Designer's designs are html artifacts, end to end, with a scripted model on the
 * Pi backend.
 *
 * - UI Designer is told to make a page artifact: no edit tools are offered, no `<session_folder>` is
 *   given, and the instructions name `create_artifact`, the RENDER CHECK and the Export menu.
 * - A design turn makes an html artifact (v1). The tool result holds the page contract check's
 *   finding, and the scripted agent's one fix pass, folded into v1, leaves no findings.
 * - A card under the reply opens the page in the viewer, drawn with its kit font.
 * - Nothing is written in the person's folder (`git status` stays clean) or in the session's folder.
 * - A follow-up updates the same artifact (v2), never a second one.
 * - **Save to folder…** → **HTML page** writes the page in the folder only after the click.
 *
 * Old chats whose previews were files keep their Preview button: ui-preview-session-folder.e2e.ts.
 * Set ART26_SHOTS to a folder to keep screenshots.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import {
  lastUserText,
  startFakeLlmServer,
  systemPromptText,
  type FakeLlmServer,
  type FakeTurn,
  type RecordedRequest,
} from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, sendPrompt } from './support/setup'
import { pickMode } from './support/modes'
import { transcriptMessage, closeSessionDetails } from './support/chat'

const T = (name: string) => `mcp__session__${name}`

/** The project's own tokens (a Tailwind config), which UI Designer is told to use first. */
const TOKENS = ':root{--primary:#0f766e;--bg:#f7faf9;--ink:#10201d;--muted:#4b5f5a;--font-text:"Public Sans","Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif}'
  + '@media (prefers-color-scheme: dark){:root:not([data-theme="light"]){color-scheme:dark;--bg:#0c1715;--ink:#e6f2ef;--muted:#9fb6b0}}'
  + ':root[data-theme="dark"]{color-scheme:dark;--bg:#0c1715;--ink:#e6f2ef;--muted:#9fb6b0}'
  + 'body{margin:0;background:var(--bg);color:var(--ink);font-family:var(--font-text);padding-block:24px;padding-left:max(16px,env(safe-area-inset-left,0px));padding-right:max(16px,env(safe-area-inset-right,0px))}'
  + 'button{background:var(--primary);color:var(--bg);border:0;padding:8px 16px}'
/** v1's slip: the card's surface is a token with a dark value only. The check finds it. */
const DARK_ONLY = '@media (prefers-color-scheme: dark){:root:not([data-theme="light"]){--card:#132623}}.card{background:var(--card);padding:16px}'

const loginPage = (extraStyle: string, extraBody = '') => [
  '<!doctype html>',
  '<html lang="en">',
  '<head>',
  '<meta charset="utf-8">',
  '<meta name="viewport" content="width=device-width, initial-scale=1">',
  '<title>Login Screen</title>',
  '<link rel="stylesheet" href="kit:fonts/public-sans.css">',
  `<style>${TOKENS}${extraStyle}</style>`,
  '</head>',
  '<body>',
  '<main class="card"><h1 id="title">Welcome back</h1><form id="login"><label>Email <input type="email" value="ana@example.com"></label>',
  extraBody,
  '<button type="submit">Sign in</button></form></main>',
  '<script>document.getElementById("login").addEventListener("submit", e => e.preventDefault())</script>',
  '</body>',
  '</html>',
  '',
].join('\n')

const V1 = loginPage(DARK_ONLY)

let llm: FakeLlmServer | undefined
let pageId = ''
/** What the model was told after each tool call, in order. */
const toolResults: string[] = []

function toolText(message: any): string {
  if (typeof message?.content === 'string') return message.content
  if (Array.isArray(message?.content)) return message.content.map((p: any) => p?.text ?? '').join('')
  return ''
}

/** UI Designer as scripted: make the page, read the check, one fix pass; a follow-up is an update. */
function responder(body: any): FakeTurn | undefined {
  if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
  const messages: any[] = Array.isArray(body?.messages) ? body.messages : []
  const last = messages[messages.length - 1]
  if (last?.role === 'tool') {
    const text = toolText(last)
    toolResults.push(text)
    const id = /"id":\s*"([^"]+)"/.exec(text)?.[1]
    if (id) pageId = id
    // RENDER CHECK: the finding comes back, and the one fix pass gives the card a light value
    if (text.includes('Page contract check of version 1: 1 finding')) {
      return { toolCalls: [{ name: T('update_artifact'), arguments: { id: pageId, base: 1, edits: [{ old: '.card{', new: ':root{--card:#ffffff}.card{' }], changeNote: 'Light value for the card' } }] }
    }
    if (text.includes('Page contract check of version 2')) return { content: 'Login Screen now has Remember me.' }
    return { content: 'Login Screen: the sign-in page for returning customers. Palette: the project\'s teal tokens.' }
  }
  if (last?.role !== 'user') return undefined
  const prompt = lastUserText(body)
  if (prompt.includes('DESIGN_LOGIN')) {
    return { toolCalls: [{ name: T('create_artifact'), arguments: { type: 'html', name: 'Login Screen', description: 'The sign-in screen for returning customers.', icon: 'layout', content: V1 } }] }
  }
  if (prompt.includes('ADD_REMEMBER')) {
    return { toolCalls: [{ name: T('update_artifact'), arguments: { id: pageId, base: 1, edits: [{ old: '<button type="submit">', new: '<label><input type="checkbox" id="remember" checked> Remember me</label>\n<button type="submit">' }], changeNote: 'Remember me' } }] }
  }
  return undefined
}

test.beforeEach(async () => {
  pageId = ''
  toolResults.length = 0
  llm = await startFakeLlmServer({ reply: 'Design ready.', respond: responder })
})

test.afterEach(async () => {
  await llm?.close()
  llm = undefined
})

type Api = Record<string, (...args: unknown[]) => Promise<unknown>>
const call = <R,>(window: Page, fn: string, ...args: unknown[]): Promise<R> =>
  window.evaluate(({ fn, args }) => (globalThis as unknown as { electronAPI: Api }).electronAPI[fn]!(...args), { fn, args }) as Promise<R>

async function shot(window: Page, name: string): Promise<void> {
  const dir = process.env.ART26_SHOTS
  if (dir) await window.screenshot({ path: join(dir, `${name}.png`) })
}

async function setPermission(window: Page, name: 'Manual' | 'Bypass permissions'): Promise<void> {
  await window.getByRole('button', { name: /^Permissions:/ }).click()
  await window.getByRole('option', { name: new RegExp(`^${name}(?![a-z])`) }).click()
  await expect(window.getByRole('button', { name: new RegExp(`^Permissions: ${name}`) })).toBeVisible()
}

const answerOpenDialog = (app: ElectronApplication, folder: string) =>
  app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [folder] })) as typeof dialog.showOpenDialog
  }, folder)

/** The first agent request whose last user message contains `text`. */
async function agentRequest(text: string): Promise<RecordedRequest> {
  let found: RecordedRequest | undefined
  await expect.poll(() => {
    found = llm!.requests.find(r => r.body?.stream === true && Array.isArray(r.body?.tools) && r.body.tools.length > 0 && lastUserText(r.body).includes(text))
    return !!found
  }, { timeout: 90_000 }).toBe(true)
  return found!
}

const offeredTools = (request: RecordedRequest): string[] => (request.body.tools as any[]).map(t => t?.function?.name ?? t?.name)

/** Every file under `dir`, relative, skipping nothing. */
function filesUnder(dir: string, prefix = ''): string[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry =>
    entry.isDirectory() ? filesUnder(join(dir, entry.name), `${prefix}${entry.name}/`) : [`${prefix}${entry.name}`])
}

interface Listed { id: string; type: string; name: string; currentVersion: number }

test('ART-26: UI Designer makes an html artifact, fixes the check once, updates it, and nothing reaches the folder until Save to folder', async ({ launch, profile }) => {
  test.setTimeout(360_000)
  const project = join(profile.home, 'project')
  mkdirSync(join(project, 'src'), { recursive: true })
  writeFileSync(join(project, 'tailwind.config.js'), "module.exports = { theme: { extend: { colors: { primary: '#0f766e' } } } }\n")
  writeFileSync(join(project, 'src', 'main.ts'), 'export {}\n')
  const git = (...args: string[]) => execFileSync('git', args, { cwd: project, encoding: 'utf8' })
  git('init', '-q')
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'add', '-A')
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-q', '-m', 'start')

  const { app, window, pageErrors } = await launch()
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.setSize(1440, 900) })
  await completeOnboardingWithFakeLlm(window, llm!)

  const workspacesDir = join(profile.configDir, 'workspaces')
  const [workspaceSlug] = readdirSync(workspacesDir)
  const workspaceConfigPath = join(workspacesDir, workspaceSlug!, '.nexgile', 'config.json')
  const workspaceConfig = JSON.parse(readFileSync(workspaceConfigPath, 'utf-8'))
  workspaceConfig.defaults = { ...(workspaceConfig.defaults ?? {}), workingDirectory: project }
  writeFileSync(workspaceConfigPath, JSON.stringify(workspaceConfig, null, 2))

  await window.locator('[data-tutorial="new-chat-button"]').click()
  await window.getByRole('button', { name: 'Trust folder' }).click()
  await expect(window.getByRole('button', { name: 'Trust folder' })).toHaveCount(0)
  // Ask: making and updating an artifact asks nothing, since it writes no file
  await setPermission(window, 'Manual')
  await pickMode(window, 'ui-designer')

  // 1. The design turn: v1 with the check's finding, then the one fix pass (folded into v1, no findings)
  await sendPrompt(window, 'design the login screen DESIGN_LOGIN')
  const designTurn = await agentRequest('DESIGN_LOGIN')
  const prompt = systemPromptText(designTurn.body)
  expect(prompt).toContain('<mode slug="ui-designer" name="UI Designer">')
  expect(prompt).toContain('Make the design as ONE self-contained HTML page artifact with `create_artifact` (PAGE ARTIFACT)')
  expect(prompt).toContain('RENDER CHECK:')
  expect(prompt).toContain('**Save to folder…**, then **HTML page, works offline**')
  expect(prompt).toContain('Tools in this mode: read files, no file edits, no commands')
  expect(prompt).not.toContain('ui-preview/')
  expect(prompt).not.toContain('Preview button')
  expect(lastUserText(designTurn.body)).not.toContain('<session_folder>')
  const offered = offeredTools(designTurn)
  for (const tool of ['create_artifact', 'update_artifact', 'read_artifact']) expect(offered).toContain(T(tool))
  for (const tool of ['write', 'edit', 'bash']) expect(offered).not.toContain(tool)

  await expect(transcriptMessage(window, 'Login Screen: the sign-in page for returning customers.')).toBeVisible({ timeout: 90_000 })
  // No permission was asked for
  await expect(window.getByRole('button', { name: 'Yes', exact: true })).toHaveCount(0)
  expect(toolResults[0]).toContain('Page contract check of version 1: 1 finding. Version 1 is saved as it is.')
  expect(toolResults[0]).toContain('--card')
  expect(toolResults[1]).toContain('Page contract check of version 1: no findings.')
  expect(toolResults[1]).toContain('the person gets version 1 for this message')

  const [workspace] = await call<Array<{ id: string }>>(window, 'getWorkspaces')
  const ws = workspace!.id
  let list = await call<Listed[]>(window, 'listArtifacts', ws)
  expect(list).toHaveLength(1)
  expect(list[0]).toMatchObject({ id: pageId, type: 'html', name: 'Login Screen', currentVersion: 1 })

  // Nothing in the person's folder, and no preview file in the session's folder
  expect(git('status', '--porcelain', '-uall')).toBe('')
  expect(existsSync(join(project, 'agent_generated'))).toBe(false)
  const sessions = await call<Array<{ id: string; hidden?: boolean }>>(window, 'getSessions')
  const sessionId = sessions.find(s => !s.hidden)!.id
  const sessionFolder = join(workspacesDir, workspaceSlug!, 'sessions', sessionId)
  expect(filesUnder(sessionFolder).filter(f => f.endsWith('.html'))).toEqual([])
  await expect(window.locator('[data-ui-preview]')).toHaveCount(0)

  // 2. The card opens the page in the viewer beside the chat, drawn with its kit font
  const card = window.locator(`[data-testid="artifact-card"][data-artifact-id="${pageId}"][data-artifact-version="1"]`)
  await expect(card).toBeVisible({ timeout: 30_000 })
  await expect(card.getByTestId('artifact-card-name')).toHaveText('Login Screen')
  await shot(window, 'art26-design-turn')
  // Session details is drawn over the transcript's right side while a pane is beside the chat: closed, it stays closed
  await closeSessionDetails(window)
  await card.getByRole('button', { name: 'Open Login Screen' }).click()
  const view = window.getByTestId('artifact-view')
  await expect(view).toHaveAttribute('data-artifact-id', pageId)
  await expect(window.getByTestId('artifact-version-label')).toHaveText('v1 of 1')
  const frame = view.frameLocator('[data-artifact-html] iframe')
  await expect(frame.locator('#title')).toHaveText('Welcome back', { timeout: 30_000 })
  await expect.poll(() => frame.locator('body').evaluate(() => document.fonts.check('16px "Public Sans"')), { timeout: 15_000 }).toBe(true)
  await window.waitForTimeout(400) // for the screenshot only
  await shot(window, 'art26-viewer')

  // 3. A follow-up updates the same artifact: v2, still one artifact
  await sendPrompt(window, 'add a remember me checkbox ADD_REMEMBER')
  await expect(transcriptMessage(window, 'Login Screen now has Remember me.')).toBeVisible({ timeout: 90_000 })
  expect(toolResults.at(-1)).toContain('Page contract check of version 2: no findings.')
  list = await call<Listed[]>(window, 'listArtifacts', ws)
  expect(list).toHaveLength(1)
  expect(list[0]).toMatchObject({ id: pageId, currentVersion: 2 })
  const v2 = await call<{ content: string }>(window, 'getArtifactVersion', ws, pageId, 2)
  expect(v2.content).toContain('id="remember"')
  await expect(window.locator(`[data-testid="artifact-card"][data-artifact-id="${pageId}"][data-artifact-version="2"]`)).toBeVisible({ timeout: 30_000 })
  expect(git('status', '--porcelain', '-uall')).toBe('')

  // 4. Save to folder… → HTML page: written in the folder only now, the page as v2
  await window.locator(`[data-testid="artifact-card"][data-artifact-version="2"]`).getByRole('button', { name: 'Open Login Screen' }).click()
  await expect(window.getByTestId('artifact-version-label')).toHaveText('v2 of 2')
  await expect(view.frameLocator('[data-artifact-html] iframe').locator('#remember')).toBeChecked({ timeout: 30_000 })
  const target = join(project, 'agent_generated', 'ui-preview')
  mkdirSync(target, { recursive: true })
  expect(readdirSync(target)).toEqual([])
  await answerOpenDialog(app, target)
  // The panel beside the chat opens the full viewer, whose header has the Export menu
  await view.getByRole('button', { name: 'Open full page' }).click()
  const full = window.locator('[data-testid="artifact-view"][data-surface="viewer"]')
  await expect(full).toHaveAttribute('data-artifact-id', pageId)
  await full.getByTestId('artifact-export-menu').click()
  await window.getByTestId('artifact-export-to-folder').click()
  await shot(window, 'art26-save-to-folder')
  await window.locator('[data-export-folder-id="html-html"]').click()
  await expect.poll(() => readdirSync(target), { timeout: 60_000 }).toEqual(['Login Screen.html'])
  const saved = readFileSync(join(target, 'Login Screen.html'), 'utf8')
  expect(saved).toContain('id="remember"')
  expect(saved).toContain('Welcome back')
  // Offline: the kit font is inlined, nothing is named by kit: any more
  expect(saved).not.toMatch(/(?:href|src)="kit:/)
  expect(git('status', '--porcelain', '-uall')).toBe('?? "agent_generated/ui-preview/Login Screen.html"\n')

  expect(pageErrors).toEqual([])
})
