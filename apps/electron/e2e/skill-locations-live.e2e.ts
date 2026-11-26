/**
 * SKL-10 (#187): skill locations, live.
 *
 * - A skill in a repo's `.nexgile/skills` is listed as a folder ("project") skill, and an existing
 *   `.agents/skills` skill still loads.
 * - Skills added to the folder's `.nexgile/skills` or to the global `~/.nexgile-opencode/skills` while the
 *   app runs show up without a restart (the Coding Agent watches its skill folders too).
 */
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm } from './support/setup'
import { sendPrompt, startNewSession } from './support/chat'
import { trustFolder } from './support/trust'

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: 'Done.' })
})

test.afterEach(async () => {
  await llm.close()
})

function writeSkill(skillsDir: string, slug: string, description: string): void {
  mkdirSync(join(skillsDir, slug), { recursive: true })
  writeFileSync(join(skillsDir, slug, 'SKILL.md'), `---\nname: ${slug}\ndescription: ${JSON.stringify(description)}\n---\nSteps for ${slug}.\n`)
}

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'

async function openSkillsList(window: Page): Promise<void> {
  await window.keyboard.press(`${MOD}+Shift+P`)
  await expect(window.getByTestId('command-palette').getByRole('combobox')).toBeFocused()
  await window.keyboard.type('Browse Skills Marketplace')
  await expect(window.getByTestId('command-palette').getByRole('option').first()).toContainText('Browse Skills Marketplace')
  await window.keyboard.press('Enter')
  await window.getByRole('button', { name: 'Back to Skills' }).click()
}

test('SKL-10: .nexgile/skills is a folder skill, .agents/skills still loads, new skills show up live', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const project = join(profile.home, 'repo')
  writeSkill(join(project, '.agents', 'skills'), 'legacy-helper', 'Folder skill in .agents')
  mkdirSync(join(project, '.nexgile'), { recursive: true })

  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  await trustFolder(window, project)
  const workspacesDir = join(profile.configDir, 'workspaces')
  const [workspaceSlug] = readdirSync(workspacesDir)
  const workspaceConfigPath = join(workspacesDir, workspaceSlug!, '.nexgile', 'config.json')
  const workspaceConfig = JSON.parse(readFileSync(workspaceConfigPath, 'utf-8'))
  workspaceConfig.defaults = { ...(workspaceConfig.defaults ?? {}), workingDirectory: project }
  writeFileSync(workspaceConfigPath, JSON.stringify(workspaceConfig, null, 2))
  await startNewSession(window)
  await sendPrompt(window, 'hello')
  await expect(window.getByText('Done.').first()).toBeVisible({ timeout: 60_000 })

  await openSkillsList(window)
  await expect(window.getByText('legacy-helper', { exact: true }).first()).toBeVisible()

  // Written while the app runs: the folder's .nexgile/skills (created now) and the global one
  writeSkill(join(project, '.nexgile', 'skills'), 'release-notes', 'Folder skill in .nexgile')
  await expect(window.getByText('release-notes', { exact: true }).first()).toBeVisible({ timeout: 15_000 })
  writeSkill(join(profile.configDir, 'skills'), 'global-live', 'Global skill added live')
  await expect(window.getByText('global-live', { exact: true }).first()).toBeVisible({ timeout: 15_000 })

  await window.getByText('release-notes', { exact: true }).first().click()
  await expect(window.getByText('Folder (this folder only)', { exact: true })).toBeVisible()
  await window.screenshot({ path: test.info().outputPath('skl10-folder-skill-live.png') })
  await window.getByText('legacy-helper', { exact: true }).first().click()
  await expect(window.getByText('Folder (this folder only)', { exact: true })).toBeVisible()
  await window.getByText('global-live', { exact: true }).first().click()
  await expect(window.getByText('Global (available in all workspaces)', { exact: true })).toBeVisible()

  expect(pageErrors).toEqual([])
})
