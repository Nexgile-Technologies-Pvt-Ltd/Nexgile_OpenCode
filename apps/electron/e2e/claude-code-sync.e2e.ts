/**
 * Two-way sync with Claude Code (#65, CW-32): with "Sync with Claude Code" on,
 * skills and plugins from ~/.claude appear in the workspace, an edit in the
 * workspace is written back to Claude Code, and a Claude Code skill added
 * while the app runs appears without a restart.
 *
 * HOME is the test profile's home folder, so ~/.claude here is a fake one.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'

const API_KEY = 'sk-e2e-test-key'
const MODEL = 'fake-model'

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: 'ok', model: MODEL })
})

test.afterEach(async () => {
  await llm.close()
})

function write(path: string, content: string): void {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, content)
}

/** A fake ~/.claude with one user skill and one plugin installed from a marketplace */
function seedClaudeCode(home: string): { claudeDir: string; pluginPath: string } {
  const claudeDir = join(home, '.claude')
  write(join(claudeDir, 'skills', 'commit-helper', 'SKILL.md'),
    '---\nname: Commit Helper\ndescription: Write commit messages\n---\nSummarize the staged diff.\n')
  const pluginPath = join(claudeDir, 'plugins', 'cache', 'team-market', 'release-helper', '1.0.0')
  write(join(pluginPath, '.claude-plugin', 'plugin.json'), JSON.stringify({
    name: 'release-helper', displayName: 'Release Helper', version: '1.0.0', description: 'Drafts release notes',
  }))
  write(join(pluginPath, 'skills', 'draft-notes', 'SKILL.md'), '---\ndescription: Draft release notes\n---\nGroup merged changes.\n')
  write(join(pluginPath, 'commands', 'notes.md'), '---\ndescription: Draft notes\n---\nDraft notes for $1.\n')
  write(join(claudeDir, 'plugins', 'installed_plugins.json'), JSON.stringify({
    version: 2,
    plugins: { 'release-helper@team-market': [{ scope: 'user', installPath: pluginPath, version: '1.0.0' }] },
  }))
  return { claudeDir, pluginPath }
}

/** Finds a file under the app's config folder (the workspace folder name is generated) */
function findUnder(dir: string, relative: string): string | null {
  if (!existsSync(dir)) return null
  const direct = join(dir, relative)
  if (existsSync(direct)) return direct
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name === 'node_modules' || entry.name === '.claude-code-sync') continue
    const found = findUnder(join(dir, entry.name), relative)
    if (found) return found
  }
  return null
}

async function onboard(window: Page): Promise<void> {
  await window.getByText('I use other provider').click()
  await expect(window.getByText('API Configuration')).toBeVisible()
  await window.getByRole('button', { name: 'Anthropic' }).click()
  await window.getByRole('menuitem', { name: 'Custom', exact: true }).click()
  await window.locator('#api-key').fill(API_KEY)
  await window.locator('#base-url').fill(llm.baseUrl)
  await window.getByRole('button', { name: 'OpenAI Compatible' }).click()
  await window.locator('#connection-default-model').fill(MODEL)
  await window.getByRole('button', { name: 'Continue' }).click()
  await expect(window.getByText("You're all set!")).toBeVisible()
  await window.getByRole('button', { name: 'Get Started' }).click()
}

async function openPluginsSettings(window: Page): Promise<void> {
  const settingsNav = window.getByRole('navigation', { name: 'Settings' })
  if (!(await settingsNav.isVisible())) await window.getByRole('button', { name: 'Settings', exact: true }).click()
  await settingsNav.getByRole('button', { name: 'Plugins' }).click()
  await expect(window.getByRole('heading', { name: 'Plugins' }).first()).toBeVisible()
}

test('syncs skills and plugins with Claude Code both ways while running (CW-32)', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const { claudeDir, pluginPath } = seedClaudeCode(profile.home)
  // The fake ~/.claude must be the one the app reads
  const running = await launch({ env: { CLAUDE_CONFIG_DIR: '', CLAUDE_CODE_PLUGIN_CACHE_DIR: '' } })
  const { window, pageErrors } = running
  await onboard(window)
  await openPluginsSettings(window)
  await expect(window.getByText('No plugins installed')).toBeVisible()

  // Turn sync on: the Claude Code skill and plugin come into the workspace.
  const syncSwitch = window.getByRole('switch', { name: 'Sync with Claude Code' })
  await expect(syncSwitch).not.toBeChecked()
  await syncSwitch.click()
  await expect(syncSwitch).toBeChecked()

  const status = window.getByRole('status', { name: 'Claude Code sync status' })
  await expect(status).toContainText('In sync: skills 1 · plugins 1', { timeout: 30_000 })
  await expect(status).toContainText('watching for changes')
  await expect(window.getByRole('switch', { name: 'Release Helper' })).toBeChecked()
  await expect(window.getByText('From Claude Code (release-helper@team-market)')).toBeVisible()
  await window.getByRole('button', { name: 'Details of release-helper' }).click()
  await expect(window.getByRole('switch', { name: '/draft-notes' })).toBeChecked()
  await expect(window.getByRole('switch', { name: '/release-helper:notes' })).toBeChecked()

  const workspaceSkill = findUnder(profile.configDir, join('skills', 'commit-helper', 'SKILL.md'))
  expect(workspaceSkill).not.toBeNull()
  expect(readFileSync(workspaceSkill!, 'utf-8')).toContain('Write commit messages')

  // Edit the skill in the workspace: the change is written back to Claude Code.
  writeFileSync(workspaceSkill!, '---\nname: Commit Helper\ndescription: Write conventional commit messages\n---\nUse feat/fix prefixes.\n')
  const claudeSkill = join(claudeDir, 'skills', 'commit-helper', 'SKILL.md')
  await expect.poll(() => readFileSync(claudeSkill, 'utf-8'), { timeout: 30_000 }).toContain('conventional commit messages')

  // Edit a plugin command in the workspace: written back where Claude Code loads the plugin.
  const workspaceCommand = findUnder(profile.configDir, join('plugins', 'release-helper', 'commands', 'notes.md'))
  expect(workspaceCommand).not.toBeNull()
  writeFileSync(workspaceCommand!, '---\ndescription: Draft notes\n---\nDraft short notes for $1.\n')
  await expect.poll(() => readFileSync(join(pluginPath, 'commands', 'notes.md'), 'utf-8'), { timeout: 30_000 }).toContain('short notes')

  // A skill added to Claude Code while the app runs shows up without a restart.
  write(join(claudeDir, 'skills', 'review-pr', 'SKILL.md'), '---\nname: Review PR\ndescription: Review a pull request\n---\nCheck the diff.\n')
  await expect(status).toContainText('In sync: skills 2 · plugins 1', { timeout: 30_000 })
  await expect.poll(() => findUnder(profile.configDir, join('skills', 'review-pr', 'SKILL.md')), { timeout: 30_000 }).not.toBeNull()

  // "Sync now" runs a pass on demand and nothing is left to copy.
  await window.getByRole('button', { name: 'Sync now' }).click()
  await expect(status).toContainText('Last run: 0 imported, 0 exported, 0 removed', { timeout: 30_000 })

  expect(pageErrors).toEqual([])
})
