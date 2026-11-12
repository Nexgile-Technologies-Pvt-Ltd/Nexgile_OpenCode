/**
 * Custom slash commands (MSH-10): command files, MCP prompts and `run_slash_command`.
 *
 * - `.nexgile/commands/deploy-notes.md` with `argument-hint: <version>` shows as
 *   `/deploy-notes <version>`; `$ARGUMENTS` and `$1` are filled in; its `mode` is switched to.
 * - A file in `.claude/commands/` is listed and runs, and is never modified.
 * - A file named like a built-in command is listed as not used, with the reason.
 * - An MCP server's prompt appears under the server's name and runs with arguments.
 * - The model can run a command with `run_slash_command`, and is refused for one with
 *   `disable-model-invocation: true`.
 */
import { chmodSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { lastMessageRole, lastUserText, startFakeLlmServer, toolResultTexts, type FakeLlmServer, type FakeTurn } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, composer, transcriptMessage } from './support/setup'

let llm: FakeLlmServer
let respond: ((body: any) => FakeTurn | undefined) | undefined

test.beforeEach(async () => {
  respond = undefined
  llm = await startFakeLlmServer({ reply: 'Sure, on it.', respond: body => respond?.(body) })
})

test.afterEach(async () => {
  await llm.close()
})

function write(path: string, content: string): void {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, content)
}

/** A stdio MCP server with one prompt, `summarize(pr, tone?)` */
function writePromptServer(dir: string): string {
  const script = join(dir, 'prompt-mcp.mjs')
  write(script, `
import { createInterface } from 'node:readline'
const prompts = [{ name: 'summarize', description: 'Summarize a pull request', arguments: [{ name: 'pr', description: 'PR number', required: true }, { name: 'tone' }] }]
const send = msg => process.stdout.write(JSON.stringify(msg) + '\\n')
createInterface({ input: process.stdin }).on('line', line => {
  let msg
  try { msg = JSON.parse(line) } catch { return }
  if (msg.id === undefined) return
  if (msg.method === 'initialize') send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: msg.params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {}, prompts: {} }, serverInfo: { name: 'prompt-server', version: '1.0.0' } } })
  else if (msg.method === 'tools/list') send({ jsonrpc: '2.0', id: msg.id, result: { tools: [] } })
  else if (msg.method === 'prompts/list') send({ jsonrpc: '2.0', id: msg.id, result: { prompts } })
  else if (msg.method === 'prompts/get') {
    const args = msg.params?.arguments ?? {}
    send({ jsonrpc: '2.0', id: msg.id, result: { messages: [{ role: 'user', content: { type: 'text', text: 'PROMPT-BODY-3e1 pr=' + args.pr + ' tone=' + (args.tone ?? 'none') } }] } })
  }
  else send({ jsonrpc: '2.0', id: msg.id, result: {} })
})
`)
  chmodSync(script, 0o755)
  return script
}

async function clearComposer(window: Page): Promise<void> {
  await composer(window).click()
  await window.keyboard.press('ControlOrMeta+A')
  await window.keyboard.press('Backspace')
  await expect(composer(window)).toHaveText('')
}

async function send(window: Page, text: string): Promise<void> {
  await clearComposer(window)
  await window.keyboard.type(text)
  await window.keyboard.press('Escape')
  await window.getByRole('button', { name: 'Send message' }).click()
  await expect(composer(window)).toHaveText('')
}

const agentTurns = () => llm.requests.filter(r => r.body?.stream === true && Array.isArray(r.body?.tools) && r.body.tools.length > 0)
const turnWith = (marker: string) => agentTurns().filter(r => lastUserText(r.body).includes(marker)).pop()
const allToolResults = () => agentTurns().flatMap(r => toolResultTexts(r.body)).join('\n')
const modeChip = (window: Page) => window.getByRole('button', { name: /^Mode: / })
const idle = (window: Page) => expect(window.getByRole('button', { name: 'Send message' })).toBeVisible({ timeout: 60_000 })

test('custom commands: command files, other tools\' folders, MCP prompts and run_slash_command', async ({ launch, profile }) => {
  test.setTimeout(300_000)
  const project = join(profile.home, 'shop')
  write(join(project, '.nexgile', 'commands', 'deploy-notes.md'), '---\ndescription: Write release notes\nargument-hint: <version>\nmode: debug\n---\nWrite DEPLOY-NOTES-77 for version $1. Everything typed: $ARGUMENTS\n')
  write(join(project, '.nexgile', 'commands', 'lint-all.md'), '---\ndescription: Lint everything\ndisable-model-invocation: true\n---\nLINT-ALL-BODY\n')
  write(join(project, '.nexgile', 'commands', 'btw.md'), '---\ndescription: Not the btw command\n---\nFAKE-BTW\n')
  const claudeFile = join(project, '.claude', 'commands', 'explain.md')
  write(claudeFile, '---\ndescription: Explain some code\n---\nEXPLAIN-CLAUDE-5c for $ARGUMENTS\n')
  const claudeBefore = { text: readFileSync(claudeFile, 'utf-8'), mtime: statSync(claudeFile).mtimeMs }

  respond = (body) => {
    if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
    const user = lastUserText(body)
    if (lastMessageRole(body) === 'tool') return { content: 'TOOL-TURN-DONE' }
    if (user.includes('RUN_DEPLOY_TOOL')) return { toolCalls: [{ name: 'mcp__session__run_slash_command', arguments: { name: 'deploy-notes', arguments: '3.0' } }] }
    if (user.includes('RUN_LINT_TOOL')) return { toolCalls: [{ name: 'mcp__session__run_slash_command', arguments: { name: 'lint-all' } }] }
    if (user.includes('DEPLOY-NOTES-77')) return { content: 'DEPLOY-DONE' }
    if (user.includes('EXPLAIN-CLAUDE-5c')) return { content: 'EXPLAIN-DONE' }
    if (user.includes('PROMPT-BODY-3e1')) return { content: 'PROMPT-DONE' }
    return undefined
  }

  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  const workspacesDir = join(profile.configDir, 'workspaces')
  const [workspaceSlug] = readdirSync(workspacesDir)
  const workspaceRoot = join(workspacesDir, workspaceSlug!, '.nexgile')
  const workspaceConfigPath = join(workspaceRoot, 'config.json')
  const workspaceConfig = JSON.parse(readFileSync(workspaceConfigPath, 'utf-8'))
  workspaceConfig.defaults = { ...(workspaceConfig.defaults ?? {}), workingDirectory: project }
  writeFileSync(workspaceConfigPath, JSON.stringify(workspaceConfig, null, 2))
  // An MCP source with a prompt
  write(join(workspaceRoot, 'sources', 'promptsrv', 'config.json'), JSON.stringify({
    id: 'promptsrv_1', slug: 'promptsrv', name: 'Prompt server', type: 'mcp', provider: 'fake', enabled: true,
    mcp: { transport: 'stdio', command: 'node', args: [writePromptServer(profile.home)], authType: 'none' },
    connectionStatus: 'connected',
  }, null, 2))

  await window.locator('[data-tutorial="new-chat-button"]').click()
  await window.getByRole('button', { name: 'Trust folder' }).click()
  await expect(window.getByRole('button', { name: 'Trust folder' })).toHaveCount(0)

  // The menu: /deploy-notes <version>, the Claude Code command, and btw.md listed as not used
  await clearComposer(window)
  await window.keyboard.type('/')
  const menu = window.getByRole('listbox', { name: 'Slash commands' })
  const deploy = menu.locator('[data-slash-command="file:deploy-notes"]')
  await expect(deploy).toHaveAttribute('aria-label', '/deploy-notes <version>')
  await expect(deploy).toContainText('Write release notes · Folder · .nexgile/commands/deploy-notes.md')
  await expect(menu.locator('[data-slash-command="file:explain"]')).toContainText('Claude Code · .claude/commands/explain.md')
  const unused = menu.locator('[data-slash-command^="file:btw@"]')
  await expect(unused).toContainText('Not used: /btw is a built-in command')
  await expect(unused).toHaveAttribute('aria-disabled', 'true')
  await window.keyboard.type('deploy')
  await window.screenshot({ path: test.info().outputPath('custom-commands-menu.png') })
  await window.keyboard.press('Escape')

  // /deploy-notes 2.1 final: $1 and $ARGUMENTS filled in, and the session switched to its mode
  await send(window, '/deploy-notes 2.1 final')
  await expect(transcriptMessage(window, 'DEPLOY-DONE')).toBeVisible({ timeout: 90_000 })
  const deployText = lastUserText(turnWith('DEPLOY-NOTES-77')!.body)
  expect(deployText).toContain('Write DEPLOY-NOTES-77 for version 2.1. Everything typed: 2.1 final')
  expect(deployText).toContain('The user ran the /deploy-notes command (command file .nexgile/commands/deploy-notes.md)')
  await expect(modeChip(window)).toHaveAttribute('data-mode', 'debug')
  await expect(transcriptMessage(window, '/deploy-notes 2.1 final')).toBeVisible()
  await idle(window)

  // A Claude Code command runs from its folder and is not modified
  await send(window, '/explain auth.ts')
  await expect(transcriptMessage(window, 'EXPLAIN-DONE')).toBeVisible({ timeout: 60_000 })
  expect(lastUserText(turnWith('EXPLAIN-CLAUDE-5c')!.body)).toContain('EXPLAIN-CLAUDE-5c for auth.ts')
  expect(readFileSync(claudeFile, 'utf-8')).toBe(claudeBefore.text)
  expect(statSync(claudeFile).mtimeMs).toBe(claudeBefore.mtime)
  await idle(window)

  // run_slash_command: allowed for deploy-notes, refused for lint-all (disable-model-invocation)
  await send(window, 'please RUN_DEPLOY_TOOL')
  await expect.poll(allToolResults, { timeout: 60_000 }).toContain('/deploy-notes expanded')
  expect(allToolResults()).toContain('Write DEPLOY-NOTES-77 for version 3.0.')
  await idle(window)
  await send(window, 'please RUN_LINT_TOOL')
  await expect.poll(allToolResults, { timeout: 60_000 }).toContain('/lint-all has disable-model-invocation: true, so only the user can run it.')
  expect(allToolResults()).not.toContain('LINT-ALL-BODY')
  await idle(window)

  // MCP prompt: with the source on (connected by a turn), its prompt is listed under the server's name
  await window.getByRole('button', { name: 'Choose Sources' }).click()
  await window.getByText('Prompt server', { exact: true }).click()
  await window.getByRole('textbox', { name: 'Search sources...' }).press('Escape')
  await send(window, 'hello with the source')
  await idle(window)
  await clearComposer(window)
  await window.keyboard.type('/mcp')
  const prompt = menu.locator('[data-slash-command="mcp:promptsrv:summarize"]')
  await expect(prompt).toBeVisible({ timeout: 30_000 })
  await expect(prompt).toHaveAttribute('aria-label', '/mcp__promptsrv__summarize <pr> [tone]')
  await expect(menu.getByText('MCP · Prompt server', { exact: true })).toBeVisible()
  await window.screenshot({ path: test.info().outputPath('custom-commands-mcp.png') })
  await window.keyboard.press('Escape')
  await send(window, '/mcp__promptsrv__summarize 42 tone=short')
  await expect(transcriptMessage(window, 'PROMPT-DONE')).toBeVisible({ timeout: 60_000 })
  expect(lastUserText(turnWith('PROMPT-BODY-3e1')!.body)).toContain('PROMPT-BODY-3e1 pr=42 tone=short')

  // A new command file shows up without a reload (the folder is watched)
  write(join(project, '.nexgile', 'commands', 'fresh-one.md'), '---\ndescription: Just added\n---\nFRESH\n')
  await expect.poll(async () => {
    await clearComposer(window)
    await window.keyboard.type('/fresh')
    const visible = await menu.locator('[data-slash-command="file:fresh-one"]').isVisible().catch(() => false)
    await window.keyboard.press('Escape')
    return visible
  }, { timeout: 20_000 }).toBe(true)

  expect(pageErrors).toEqual([])
})
