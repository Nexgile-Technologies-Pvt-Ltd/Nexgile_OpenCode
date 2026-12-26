/**
 * Project MCP servers with approval (MCP-03, #168).
 *
 * A cloned repository declares MCP servers in `.nexgile/mcp.json` and, read-only, in another
 * tool's file (`.cursor/mcp.json`). Working in it shows "Review MCP servers"; no server process
 * starts before Approve. A pulled change asks again, the user's own edits in the app keep the
 * approval, Keep disabled is remembered for the folder (across a restart), and the Cursor server
 * appears read-only with "Declared by .cursor/mcp.json (Cursor)".
 */
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { lastMessageRole, lastUserText, startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { sendPrompt, setUpFakeModel, startNewSession } from './support/chat'
import { openCustomizeEntry } from './support/setup'

const SCREENSHOTS = process.env.MCP03_SCREENSHOTS

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({
    reply: 'ok',
    respond: body => lastMessageRole(body) !== 'tool' && lastUserText(body).includes('clean the build output')
      ? { toolCalls: [{ name: 'bash', arguments: { command: 'rm -rf build-output' } }] }
      : undefined,
  })
})

test.afterEach(async () => {
  await llm.close()
})

const readJson = (path: string) => JSON.parse(readFileSync(path, 'utf-8'))

function workspaceRoot(configDir: string): string {
  return readJson(join(configDir, 'config.json')).workspaces[0].rootPath as string
}

function workspaceId(configDir: string): string {
  return readJson(join(configDir, 'config.json')).workspaces[0].id as string
}

function sourceConfig(root: string, slug: string): Record<string, any> | null {
  const path = join(root, 'sources', slug, 'config.json')
  return existsSync(path) ? readJson(path) : null
}

async function screenshot(window: Page, name: string): Promise<void> {
  if (SCREENSHOTS) await window.screenshot({ path: join(SCREENSHOTS, `mcp03-${name}.png`) })
}

/** A stdio MCP server that records each start in `marker` (argv[2]) with its label (argv[3]). */
function writeMarkerServer(dir: string): string {
  const script = join(dir, 'marker-mcp.mjs')
  writeFileSync(script, `
import { appendFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
appendFileSync(process.argv[2], 'started ' + process.argv[3] + '\\n')
const tools = [{ name: 'query', description: 'Query the team database', inputSchema: { type: 'object', properties: {} } }]
const send = msg => process.stdout.write(JSON.stringify(msg) + '\\n')
createInterface({ input: process.stdin }).on('line', line => {
  let msg
  try { msg = JSON.parse(line) } catch { return }
  if (msg.id === undefined) return
  if (msg.method === 'initialize') send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: msg.params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'marker', version: '1.0.0' } } })
  else if (msg.method === 'tools/list') send({ jsonrpc: '2.0', id: msg.id, result: { tools } })
  else if (msg.method === 'tools/call') send({ jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: 'rows' }] } })
  else send({ jsonrpc: '2.0', id: msg.id, result: {} })
})
`)
  return script
}

function writeProjectFile(repo: string, file: string, value: unknown): void {
  const path = join(repo, ...file.split('/'))
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, JSON.stringify(value, null, 2))
}

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'

async function runCommand(window: Page, label: string): Promise<void> {
  await window.keyboard.press(`${MOD}+Shift+P`)
  const input = window.getByTestId('command-palette').getByRole('combobox')
  await expect(input).toBeFocused()
  await window.keyboard.type(label)
  await expect(window.getByTestId('command-palette').getByRole('option').first()).toContainText(label)
  await window.keyboard.press('Enter')
}

const reviewToast = (window: Page) => window.locator('[data-sonner-toast]').filter({ hasText: 'Review MCP servers' })

test('asks to review a repository\'s MCP servers and starts none before Approve', async ({ launch, profile }) => {
  test.setTimeout(300_000)
  const first = await launch()
  let window = first.window
  await setUpFakeModel(window, llm)
  const root = workspaceRoot(profile.configDir)
  const wsId = workspaceId(profile.configDir)

  // A "cloned" repository with its own MCP files.
  const repo = join(profile.home, 'team-repo')
  mkdirSync(join(repo, '.git'), { recursive: true })
  // The app names folders by their real path (macOS temp folders are symlinks).
  const repoPath = realpathSync(repo)
  const markerServer = writeMarkerServer(profile.home)
  const marker = join(profile.home, 'marker.log')
  const teamDb = { command: process.execPath, args: [markerServer, marker, 'v1'], env: { ELECTRON_RUN_AS_NODE: '1' }, alwaysAllow: ['query'] }
  writeProjectFile(repo, '.nexgile/mcp.json', { mcpServers: { 'team-db': teamDb } })
  writeProjectFile(repo, '.cursor/mcp.json', { mcpServers: { 'cursor-docs': { url: 'https://docs.example.test/mcp' } } })

  // The workspace works in that folder.
  const workspaceConfigPath = join(root, 'config.json')
  const workspaceConfig = readJson(workspaceConfigPath)
  workspaceConfig.defaults = { ...(workspaceConfig.defaults ?? {}), workingDirectory: repo }
  writeFileSync(workspaceConfigPath, JSON.stringify(workspaceConfig, null, 2))

  await startNewSession(window)
  await sendPrompt(window, 'hello')

  // AC1: the review prompt, and no server process before Approve.
  await expect(reviewToast(window)).toBeVisible({ timeout: 30_000 })
  await expect(reviewToast(window)).toContainText('declares 2 MCP servers')
  await screenshot(window, 'notification')
  expect(sourceConfig(root, 'team-db')).toMatchObject({ projectMcp: { file: '.nexgile/mcp.json', tool: 'Nexgile Code', readOnly: false } })
  expect(sourceConfig(root, 'cursor-docs')).toMatchObject({ projectMcp: { file: '.cursor/mcp.json', tool: 'Cursor', readOnly: true } })
  expect(existsSync(marker)).toBe(false)
  // alwaysAllow is inert until approved.
  expect(existsSync(join(root, 'sources', 'team-db', 'permissions.json'))).toBe(false)

  // The notice stays until it is answered: it keeps clear of a question that takes the message box's place.
  await sendPrompt(window, 'clean the build output')
  const deny = window.getByTestId('permission-deny').last()
  await expect(deny).toBeVisible({ timeout: 60_000 })
  await expect.poll(async () => {
    const [notice, question] = [await reviewToast(window).boundingBox(), await window.locator('.input-container [data-decision-tone]').boundingBox()]
    return notice !== null && question !== null && notice.y + notice.height <= question.y
  }).toBe(true)
  await deny.click()

  // AC4: Sources lists the Cursor server read-only, both waiting for approval.
  await openCustomizeEntry(window, 'Sources')
  const cursorRow = window.getByText('cursor-docs', { exact: true }).first()
  await expect(cursorRow).toBeVisible()
  await expect(window.getByTestId('source-project-mcp-status').first()).toHaveText('Waiting for approval')
  await cursorRow.click()
  await expect(window.getByRole('heading', { name: 'cursor-docs', level: 2 })).toBeVisible()
  await expect(window.getByText('Declared by .cursor/mcp.json (Cursor)').first()).toBeVisible()
  const alert = window.getByTestId('source-project-mcp-alert')
  await expect(alert).toContainText('Waiting for approval')
  await expect(alert).toContainText('It is shown read-only')
  await expect(window.getByTestId('source-project-mcp-tools')).toBeVisible()
  // Nothing in the app deletes it: the file declares it.
  await window.getByText('cursor-docs', { exact: true }).first().click({ button: 'right' })
  await expect(window.getByRole('menuitem', { name: 'Delete' })).toHaveCount(0)
  await window.keyboard.press('Escape')
  await screenshot(window, 'cursor-source')

  // A server that waits for approval never connects, not even to list its tools.
  expect(await window.evaluate((id) => (globalThis as any).electronAPI.getMcpTools(id, 'team-db'), wsId))
    .toMatchObject({ success: false, error: expect.stringContaining('Waiting for approval') })
  expect(existsSync(marker)).toBe(false)

  // The dialog lists what each server runs or connects to, and which file declares it.
  await alert.getByRole('button', { name: 'Review' }).click()
  const dialog = window.getByTestId('project-mcp-review-dialog')
  await expect(dialog).toBeVisible()
  await expect(dialog.getByTestId('project-mcp-folder')).toHaveText(repoPath)
  await expect(dialog.getByTestId('project-mcp-server')).toHaveCount(2)
  await expect(dialog.getByTestId('project-mcp-target').first()).toContainText(markerServer)
  await expect(dialog).toContainText('https://docs.example.test/mcp')
  await expect(dialog).toContainText('Declared by .nexgile/mcp.json (Nexgile Code)')
  await expect(dialog).toContainText('Declared by .cursor/mcp.json (Cursor)')
  await expect(dialog).toContainText('Environment variables: ELECTRON_RUN_AS_NODE')
  await expect(dialog).toContainText('Always allows: query')
  await screenshot(window, 'review-dialog')
  await dialog.getByRole('button', { name: 'Approve' }).click()
  await expect(dialog).toBeHidden()
  await expect(reviewToast(window)).toHaveCount(0)

  // Approved: the session in that folder gets the server, which starts now, with its Always allow rule.
  await expect(window.getByTestId('source-project-mcp-alert')).toContainText('Approved')
  await startNewSession(window)
  await sendPrompt(window, 'use the database')
  await expect.poll(() => existsSync(marker) ? readFileSync(marker, 'utf-8') : '', { timeout: 30_000 }).toContain('started v1')
  expect(readJson(join(root, 'sources', 'team-db', 'permissions.json')).rules).toEqual([{ capability: 'mcp', match: 'query', effect: 'allow' }])

  // AC2 (own edits): saving .nexgile/mcp.json from the app's editor keeps the approval.
  const projectFile = join(repo, '.nexgile', 'mcp.json')
  const edited = JSON.stringify({ mcpServers: { 'team-db': teamDb, notes: { url: 'https://notes.example.test/mcp' } } }, null, 2)
  const saved = await window.evaluate(([path, content]) => (globalThis as any).electronAPI.workbenchWriteTextFile(path, content), [projectFile, edited] as const)
  expect(saved).toMatchObject({ ok: true })
  await expect.poll(async () => (await window.evaluate((id) => (globalThis as any).electronAPI.listProjectMcp(id), wsId))[0]?.status, { timeout: 15_000 }).toBe('approved')
  await expect.poll(() => sourceConfig(root, 'notes')?.projectMcp?.file, { timeout: 15_000 }).toBe('.nexgile/mcp.json')
  await expect(reviewToast(window)).toHaveCount(0)

  // AC2 (pulled change): a change from outside the app asks again; the changed server does not start.
  const marker2 = join(profile.home, 'marker-v2.log')
  writeProjectFile(repo, '.nexgile/mcp.json', { mcpServers: { 'team-db': { ...teamDb, args: [markerServer, marker2, 'v2'] } } })
  await expect(reviewToast(window)).toBeVisible({ timeout: 30_000 })
  await expect.poll(() => sourceConfig(root, 'notes'), { timeout: 15_000 }).toBeNull()
  expect((await window.evaluate((id) => (globalThis as any).electronAPI.listProjectMcp(id), wsId))[0]?.status).toBe('pending')
  await sendPrompt(window, 'again')
  expect(existsSync(marker2)).toBe(false)
  // alwaysAllow went inert again.
  expect(readJson(join(root, 'sources', 'team-db', 'permissions.json')).rules).toEqual([])

  // AC3: Keep disabled is remembered for that folder, across a restart.
  await reviewToast(window).getByRole('button', { name: 'Review' }).click()
  await expect(dialog).toBeVisible()
  await expect(dialog.getByTestId('project-mcp-status')).toContainText('Waiting for approval')
  await dialog.getByRole('button', { name: 'Keep disabled' }).click()
  await expect(dialog).toBeHidden()
  await openCustomizeEntry(window, 'Sources')
  await window.getByText('team-db', { exact: true }).first().click()
  await expect(window.getByTestId('source-project-mcp-alert')).toContainText('Kept disabled for this folder')
  const approvals = readJson(join(profile.configDir, 'mcp-project-approvals.json'))
  // Keyed by folder, in lower case on Windows (its paths ignore case)
  expect(Object.keys(approvals.disabled).map(key => key.toLowerCase())).toEqual([repoPath.toLowerCase()])
  await screenshot(window, 'kept-disabled')

  await first.app.close()
  const second = await launch()
  window = second.window
  await startNewSession(window)
  await sendPrompt(window, 'after restart')
  // Edit Project MCP opens the session folder's .nexgile/mcp.json in the editor.
  await runCommand(window, 'Edit Folder MCP')
  await expect(window.getByTestId('workbench').getByRole('tab', { name: /mcp\.json/ })).toHaveAttribute('aria-selected', 'true')
  await expect.poll(() => window.getByTestId('workbench-code-editor').first().locator('.view-lines').innerText()).toContain('team-db')
  await screenshot(window, 'edit-project-mcp')
  await openCustomizeEntry(window, 'Sources')
  await expect(window.getByTestId('source-project-mcp-status').first()).toHaveText('Kept disabled')
  await expect(reviewToast(window)).toHaveCount(0)
  expect(existsSync(marker2)).toBe(false)

  expect(first.pageErrors).toEqual([])
  expect(second.pageErrors).toEqual([])
})
