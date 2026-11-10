/**
 * MCP-11 (#176): servers started by skills, end to end.
 *
 * - AC 1: a skill of yours whose mcp.json declares a server. Loading the skill (a read of its
 *   SKILL.md) asks to review the server; once approved it starts in that session, whose agent
 *   then calls its tool. Another session is not offered the tool. Settings → MCP Servers lists
 *   it under Started by skills, and Settings → Skills says it is running.
 * - AC 2: a skill of the working folder (.nexgile/skills) whose mcp.json declares a server
 *   waits for approval, like a folder's MCP files (MCP-03): the review says the approval is for
 *   that folder; declined, it does not start.
 */
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { REPO_ROOT } from './support/app'
import { expect, test } from './support/fixtures'
import { newChat, sendMessage, setUpCustomEndpoint } from './support/custom-endpoint'
import { closeSettings, openSettingsPage } from './support/settings-dialog'
import { startToolCallLlmServer, type ToolCallLlmServer } from './support/tool-call-llm-server'
import { trustFolder } from './support/trust'

const shots = process.env.MCP11_SCREENSHOTS
const SERVER = join(REPO_ROOT, 'packages', 'shared', 'src', 'mcp', '__tests__', 'fixtures', 'mcp-server-tools.mjs')

/** The tool of db-tools' server, as the session offers it. */
const DB_TOOL = 'mcp__skill-db-tools-db__fast'

let llm: ToolCallLlmServer

test.afterEach(async () => {
  await llm?.close()
})

function writeSkillWithServer(dir: string, name: string, server: string): string {
  const folder = join(dir, name)
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'SKILL.md'), `---\nname: ${name}\ndescription: ${name} with its own MCP server.\n---\n\n# ${name}\n`)
  copyFileSync(SERVER, join(folder, 'server.mjs'))
  writeFileSync(join(folder, 'mcp.json'), JSON.stringify({ mcpServers: { [server]: { command: 'node', args: ['${NEXGILE_SKILL_DIR}/server.mjs'] } } }, null, 2))
  return join(folder, 'SKILL.md')
}

/** Whether a request to the model offered the tool. */
const offers = (request: any, tool: string) => Array.isArray(request?.tools) && request.tools.some((t: any) => t?.function?.name === tool)

test('MCP-11: a skill\'s server starts in the session that loads it, after approval; a folder skill\'s waits for approval', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const project = join(profile.home, 'demo')
  mkdirSync(project, { recursive: true })
  const dbSkill = writeSkillWithServer(join(profile.configDir, 'skills'), 'db-tools', 'db')
  const releaseSkill = writeSkillWithServer(join(project, '.nexgile', 'skills'), 'release-tools', 'release')

  llm = await startToolCallLlmServer({
    rules: [
      { match: 'load the db skill', tool: 'read', arguments: { path: dbSkill } },
      { match: 'load the release skill', tool: 'read', arguments: { path: releaseSkill } },
      { match: 'call the db tool', tool: DB_TOOL, arguments: { q: 'rows' } },
    ],
    fallbackReply: 'No such tool here.',
  })

  const first = await launch()
  await setUpCustomEndpoint(first.window, llm.baseUrl)
  await first.app.close()
  const appConfig = JSON.parse(readFileSync(join(profile.configDir, 'config.json'), 'utf-8')) as { workspaces: Array<{ rootPath: string }> }
  const wsConfigPath = join(appConfig.workspaces[0]!.rootPath, 'config.json')
  const wsConfig = JSON.parse(readFileSync(wsConfigPath, 'utf-8')) as { defaults?: Record<string, unknown> }
  wsConfig.defaults = { ...wsConfig.defaults, workingDirectory: project }
  writeFileSync(wsConfigPath, JSON.stringify(wsConfig, null, 2))

  const { window, pageErrors } = await launch()
  await trustFolder(window, project)

  // AC 1: session A loads db-tools; the review shows what its server runs; Approve
  await newChat(window)
  await sendMessage(window, 'please load the db skill')
  await expect(window.getByText(/TOOL RESULT:/).first()).toBeVisible({ timeout: 60_000 })
  await expect(window.getByText("Review a skill's MCP servers").first()).toBeVisible({ timeout: 30_000 })
  // The agent was told, with the read's result, that the server waits for approval
  expect(llm.toolResults.some(text => text.includes('waits for the person\'s approval'))).toBe(true)
  await window.getByRole('button', { name: 'Review', exact: true }).first().click()
  const dialog = window.getByTestId('skill-mcp-review-dialog')
  await expect(dialog).toBeVisible()
  await expect(dialog).toContainText('db-tools')
  await expect(dialog.locator('[data-skill-mcp-command]')).toHaveText(`node ${join(profile.configDir, 'skills', 'db-tools')}/server.mjs`)
  await expect(dialog.getByTestId('skill-mcp-review-scope')).toContainText('remembered on this computer')
  if (shots) await window.screenshot({ path: join(shots, 'mcp11-review-global.png') })
  await dialog.getByTestId('skill-mcp-review-approve').click()
  await expect(dialog).toBeHidden()

  // Its tool is offered to session A, which calls it; the server answers
  await sendMessage(window, 'please call the db tool')
  await expect(window.getByText(/TOOL RESULT:.*fast done/).first()).toBeVisible({ timeout: 60_000 })
  expect(llm.toolResults.some(text => text.includes('fast done'))).toBe(true)

  // Settings → MCP Servers: Started by skills, running, one session
  await openSettingsPage(window, 'MCP Servers')
  const started = window.getByTestId('skill-mcp-servers').locator('[data-skill-mcp-server="db"]')
  await expect(started).toHaveAttribute('data-skill-mcp-state', 'connected', { timeout: 30_000 })
  await expect(started.locator('[data-skill-mcp-summary]')).toHaveText('db-tools · running · 2 tools')
  if (shots) {
    await started.scrollIntoViewIfNeeded()
    await window.screenshot({ path: join(shots, 'mcp11-started-by-skills.png') })
  }
  // Settings → Skills: its line says the server runs
  await closeSettings(window)
  await openSettingsPage(window, 'Skills')
  await expect(window.locator('[data-skill-row="db-tools"] [data-skill-mcp]')).toHaveText('MCP servers: db (running)', { timeout: 30_000 })
  await closeSettings(window)

  // Session B never loaded the skill: the tool is not offered there
  const before = llm.requests.length
  await newChat(window)
  await sendMessage(window, 'please call the db tool')
  // (The fallback reply also titles chats, so wait for the request itself)
  await expect.poll(() => llm.requests.slice(before).filter(request => request?.stream).length, { timeout: 60_000 }).toBeGreaterThan(0)
  const sessionB = llm.requests.slice(before).filter(request => request?.stream)
  expect(sessionB.some(request => offers(request, DB_TOOL))).toBe(false)
  expect(llm.requests.slice(0, before).some(request => offers(request, DB_TOOL))).toBe(true)

  // AC 2: session B loads the folder's release-tools: its server waits for approval, for this folder
  await sendMessage(window, 'please load the release skill')
  await expect(window.getByText(/TOOL RESULT:/).first()).toBeVisible({ timeout: 60_000 })
  await expect.poll(() => llm.toolResults.some(text => text.includes('"release" of the skill "release-tools" waits'))).toBe(true)
  await window.getByRole('button', { name: 'Review', exact: true }).first().click()
  await expect(dialog).toBeVisible()
  await expect(dialog).toContainText('release-tools')
  await expect(dialog.getByTestId('skill-mcp-review-scope')).toContainText(`comes from the folder ${project}`)
  if (shots) await window.screenshot({ path: join(shots, 'mcp11-review-folder.png') })
  await dialog.getByTestId('skill-mcp-review-decline').click()
  await expect(dialog).toBeHidden()

  await openSettingsPage(window, 'MCP Servers')
  const release = window.getByTestId('skill-mcp-servers').locator('[data-skill-mcp-server="release"]')
  await expect(release).toHaveAttribute('data-skill-mcp-state', 'declined', { timeout: 30_000 })
  await expect(release.getByTestId('skill-mcp-approve')).toBeVisible()
  if (shots) {
    await release.scrollIntoViewIfNeeded()
    await window.screenshot({ path: join(shots, 'mcp11-declined.png') })
  }

  expect(pageErrors).toEqual([])
})
