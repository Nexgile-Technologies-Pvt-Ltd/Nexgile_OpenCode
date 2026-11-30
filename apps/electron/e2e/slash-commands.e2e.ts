/**
 * The `/` command menu (E8-6).
 *
 * CW-31  Typing `/` lists skills, agents, steering and built-in commands; plugin commands run as
 *        `/plugin:command`.
 * KR-47  The sub-agents run as commands typed in full (`/context-gatherer`,
 *        `/general-task-execution`); the menu does not list them.
 * KR-48  Skills run as `/skill-name`.
 *        Custom agents appear as `/agent-name`, and `/compact` keeps working. Permission levels
 *        are not menu entries: the permission chip chooses them.
 */
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { lastUserText, startFakeLlmServer, type FakeLlmServer, type RecordedRequest } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, composer, transcriptMessage } from './support/setup'
import { composerForm } from './support/modes'

const REPLY = 'Sure, on it.'

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: REPLY })
})

test.afterEach(async () => {
  await llm.close()
})

function write(path: string, content: string): void {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, content)
}

/** A plugin with a skill and a command. */
function writePluginFolder(root: string): string {
  const dir = join(root, 'release-helper-src')
  write(join(dir, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'release-helper', displayName: 'Release Helper', version: '1.0.0', description: 'Drafts release notes' }))
  write(join(dir, 'skills', 'draft-notes', 'SKILL.md'), '---\nname: Draft Notes\ndescription: Draft release notes from merged changes\n---\nCollect merged changes and group them.\n')
  write(join(dir, 'commands', 'notes.md'), '---\ndescription: Draft notes for a version\nargument-hint: "[version]"\n---\nDraft release notes for version $1 in a friendly tone.\n')
  return dir
}

/** The first agent turn (it offers tools) whose last user message contains `text`, after `from`. */
async function agentRequest(text: string, from = 0): Promise<RecordedRequest> {
  let found: RecordedRequest | undefined
  await expect.poll(() => {
    found = llm.requests.slice(from).find(r => r.body?.stream === true && Array.isArray(r.body?.tools) && r.body.tools.length > 0 && lastUserText(r.body).includes(text))
    return !!found
  }, { timeout: 90_000 }).toBe(true)
  return found!
}

async function newChat(window: Page): Promise<void> {
  await window.locator('[data-tutorial="new-chat-button"]').click()
  await expect(window.getByRole('button', { name: 'Send message' })).toBeVisible()
}

const slashMenu = (window: Page) => window.getByRole('listbox', { name: 'Slash commands' })

/** Focus the composer and clear it (an unsent new chat keeps its draft). */
async function clearComposer(window: Page): Promise<void> {
  await composer(window).click()
  await window.keyboard.press('ControlOrMeta+A')
  await window.keyboard.press('Backspace')
  await expect(composer(window)).toHaveText('')
}

/** Type `/filter`, pick `option` from the menu, check what it typed, then add `rest` and send. */
async function runFromMenu(window: Page, filter: string, option: string | RegExp, typed: string, rest: string): Promise<number> {
  await newChat(window)
  await clearComposer(window)
  await window.keyboard.type(`/${filter}`)
  await expect(composer(window)).toContainText(`/${filter}`)
  await slashMenu(window).getByRole('option', { name: option }).click()
  await expect(composer(window)).toContainText(typed)
  const before = llm.requests.length
  await window.keyboard.type(rest)
  // The arguments follow the command
  await expect(composer(window)).toHaveText(`${typed} ${rest}`)
  await window.getByRole('button', { name: 'Send message' }).click()
  return before
}

test('the / menu lists and runs skills, plugin commands, steering and agents; sub-agent commands run typed in full', async ({ launch, profile }) => {
  test.setTimeout(300_000)
  const pluginSrc = writePluginFolder(profile.home)
  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)

  // The project: a manual steering file, and a user agent
  const project = join(profile.home, 'project')
  write(join(project, '.nexgile', 'steering', 'api-style.md'), '---\ninclusion: manual\ndescription: REST API conventions\n---\nAPI-STYLE-RULES-81c: plural resource names.\n')
  write(join(profile.configDir, 'agents', 'writer.md'), '---\nname: Writer\ndescription: Drafts release notes\n---\nWRITER-INSTRUCTIONS-9e0\n')
  const workspacesDir = join(profile.configDir, 'workspaces')
  const [workspaceSlug] = readdirSync(workspacesDir)
  const workspaceConfigPath = join(workspacesDir, workspaceSlug!, '.nexgile', 'config.json')
  const workspaceConfig = JSON.parse(readFileSync(workspaceConfigPath, 'utf-8'))
  workspaceConfig.defaults = { ...(workspaceConfig.defaults ?? {}), workingDirectory: project }
  writeFileSync(workspaceConfigPath, JSON.stringify(workspaceConfig, null, 2))

  // Install the plugin (Settings → Plugins)
  await window.getByRole('button', { name: 'Settings', exact: true }).click()
  await window.getByRole('navigation', { name: 'Settings' }).getByRole('button', { name: 'Plugins' }).click()
  await window.getByLabel('Plugin folder').fill(pluginSrc)
  await window.getByRole('button', { name: 'Install', exact: true }).click()
  await expect(window.getByRole('switch', { name: 'Release Helper' })).toBeChecked()
  await window.keyboard.press('Escape')
  await expect(window.getByRole('navigation', { name: 'Settings' })).toBeHidden()

  // CW-31 / MSH-18: `/` lists the commands (skills and plugin commands among them), then modes,
  // agents and steering
  await newChat(window)
  // Project steering and agent settings load once the folder is trusted
  await window.getByRole('button', { name: 'Trust folder' }).click()
  await expect(window.getByRole('button', { name: 'Trust folder' })).toHaveCount(0)
  await composer(window).click()
  await window.keyboard.type('/')
  const menu = slashMenu(window)
  await expect(menu).toBeVisible()
  for (const section of ['Commands', 'Modes', 'Agents', 'Steering']) {
    await expect(menu.getByText(section, { exact: true })).toBeVisible()
  }
  for (const name of ['Writer /writer', 'api-style /api-style', 'Compact Context']) {
    await expect(menu.getByRole('option', { name, exact: true })).toBeVisible()
  }
  // No sub-agent commands or permission levels (Permissions and Sub-agents sections are gone)
  await expect(menu.locator('[data-slash-command^="subagent:"]')).toHaveCount(0)
  for (const level of ['safe', 'ask', 'guarded', 'allow-all']) await expect(menu.locator(`[data-slash-command="${level}"]`)).toHaveCount(0)
  // Skills and plugin commands are `/name` rows under Commands, with their description and argument hint
  await expect(menu.locator('[data-slash-command="skill:draft-notes"]')).toContainText('/draft-notes')
  await expect(menu.locator('[data-slash-command="skill:draft-notes"]')).toContainText('Draft release notes from merged changes')
  await expect(menu.locator('[data-slash-command="command:release-helper:notes"]')).toHaveAttribute('aria-label', '/release-helper:notes [version]')
  await expect(menu.locator('[data-slash-command="command:release-helper:notes"]')).toContainText('Draft notes for a version')
  // Typing narrows the list, `plugin:` included
  await window.keyboard.type('release-helper:')
  await expect(menu.getByRole('option')).toHaveCount(1)
  await window.keyboard.press('Escape')
  await clearComposer(window)

  // CW-31: a plugin command picked from the menu runs as /plugin:command with its arguments
  let before = await runFromMenu(window, 'notes', /release-helper:notes/, '/release-helper:notes', 'v3.1')
  const command = await agentRequest('Draft release notes for version v3.1', before)
  expect(lastUserText(command.body)).toContain('The user ran the /release-helper:notes command')
  await expect(transcriptMessage(window, '/release-helper:notes v3.1')).toBeVisible()

  // KR-48: a skill runs as /skill-name
  before = await runFromMenu(window, 'draft', /\/draft-notes/, '/draft-notes', 'for 2.0 SKILL_TURN')
  const skill = await agentRequest('SKILL_TURN', before)
  expect(lastUserText(skill.body)).toContain('Mentioned skill: Draft Notes (slug: draft-notes)')
  expect(lastUserText(skill.body)).not.toContain('/draft-notes for 2.0')

  // A steering file runs as /steering-name: its rules join the turn
  before = await runFromMenu(window, 'api', /api-style/, '/api-style', 'design the orders endpoint STEERING_TURN')
  const steering = await agentRequest('STEERING_TURN', before)
  expect(JSON.stringify(steering.body)).toContain('API-STYLE-RULES-81c')
  expect(lastUserText(steering.body)).not.toContain('/api-style design')

  // KR-47: the sub-agent commands hand the request to a sub-agent (typed in full: the menu does not
  // offer them)
  await newChat(window)
  before = llm.requests.length
  await clearComposer(window)
  await window.keyboard.type('/context-gatherer how are orders saved? GATHER_TURN')
  await window.getByRole('button', { name: 'Send message' }).click()
  const gather = await agentRequest('GATHER_TURN', before)
  expect(lastUserText(gather.body)).toContain('<subagent_command name="context-gatherer" subagent_type="Explore">')
  expect(lastUserText(gather.body)).toContain('Request: how are orders saved? GATHER_TURN')
  await expect(transcriptMessage(window, '/context-gatherer how are orders saved?')).toBeVisible()
  await newChat(window)
  before = llm.requests.length
  await clearComposer(window)
  await window.keyboard.type('/general-task-execution rename Foo to Bar TASK_TURN')
  await window.getByRole('button', { name: 'Send message' }).click()
  const task = await agentRequest('TASK_TURN', before)
  expect(lastUserText(task.body)).toContain('subagent_type="general-purpose"')
  expect(lastUserText(task.body)).toContain('Task: rename Foo to Bar TASK_TURN')

  // Custom agents appear as /agent-name: picking one switches the chat to it
  await newChat(window)
  await clearComposer(window)
  await window.keyboard.type('/writ')
  await slashMenu(window).getByRole('option', { name: 'Writer /writer' }).click()
  await expect(composerForm(window)).toHaveAttribute('data-composer-agent', 'writer')

  // Permission levels are not `/` entries: `/explo` offers no Explore, the permission chip sets it
  await clearComposer(window)
  await window.keyboard.type('/explo')
  await expect(slashMenu(window).getByRole('option', { name: 'Explore', exact: true })).toHaveCount(0)
  await clearComposer(window)
  await window.getByRole('button', { name: /^Permissions:/ }).click()
  await window.getByRole('option', { name: /^Plan(?![a-z])/ }).click()
  await expect(window.getByRole('button', { name: 'Permissions: Plan' })).toBeVisible()
  // …and /compact is still offered
  await clearComposer(window)
  await window.keyboard.type('/compa')
  await expect(slashMenu(window).getByRole('option', { name: 'Compact Context' })).toBeVisible()
  await window.keyboard.press('Escape')

  expect(pageErrors).toEqual([])
})
