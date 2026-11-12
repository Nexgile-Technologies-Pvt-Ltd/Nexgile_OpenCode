/**
 * Skill locations (NAM-06): skills are read from both `.nexgile/skills` and the older
 * `.agents/skills` folders (in the session's folder and globally), a `.nexgile` skill wins a name,
 * and the skill page labels the location as the reference does ("Folder (this folder only)",
 * "Global (available in all workspaces)").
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

async function runCommand(window: Page, label: string): Promise<void> {
  await window.keyboard.press(`${MOD}+Shift+P`)
  await expect(window.getByTestId('command-palette').getByRole('combobox')).toBeFocused()
  await window.keyboard.type(label)
  await expect(window.getByTestId('command-palette').getByRole('option').first()).toContainText(label)
  await window.keyboard.press('Enter')
}

test('Skill locations: .nexgile/skills and .agents/skills both load, .nexgile wins, reference labels', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const project = join(profile.home, 'shop')
  writeSkill(join(project, '.nexgile', 'skills'), 'release-notes', 'Folder skill in .nexgile')
  writeSkill(join(project, '.agents', 'skills'), 'old-helper', 'Folder skill in .agents')
  writeSkill(join(project, '.agents', 'skills'), 'shared-name', 'Older .agents copy')
  writeSkill(join(project, '.nexgile', 'skills'), 'shared-name', 'Newer .nexgile copy')
  writeSkill(join(profile.configDir, 'skills'), 'global-new', 'Global skill in the config folder')
  writeSkill(join(profile.home, '.agents', 'skills'), 'global-old', 'Global skill in .agents')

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
  await sendPrompt(window, 'hello skills')

  // The agent is offered every skill from both folders, with the .nexgile copy of a shared name
  let request = ''
  await expect.poll(() => {
    request = llm.requests.map(r => JSON.stringify(r.body)).find(text => text.includes('ello skills') && text.includes('<available_skills>')) ?? ''
    return request.length > 0
  }, { timeout: 90_000 }).toBe(true)
  for (const text of ['release-notes', 'old-helper', 'global-new', 'global-old', 'Newer .nexgile copy']) expect(request).toContain(text)
  expect(request).not.toContain('Older .agents copy')

  // The Skills list has them; the skill page names the location with the reference labels
  await runCommand(window, 'Browse Skills Marketplace')
  await window.getByRole('button', { name: 'Back to Skills' }).click()
  for (const name of ['release-notes', 'old-helper', 'shared-name', 'global-new', 'global-old']) {
    await expect(window.getByText(name, { exact: true }).first()).toBeVisible()
  }
  await window.getByText('release-notes', { exact: true }).first().click()
  await expect(window.getByText('Folder (this folder only)', { exact: true })).toBeVisible()
  await expect(window.getByRole('button', { name: /skills[\\/]release-notes$/ })).toBeVisible()
  await window.screenshot({ path: test.info().outputPath('nam06-folder-skill.png') })
  await window.getByText('global-new', { exact: true }).first().click()
  await expect(window.getByText('Global (available in all workspaces)', { exact: true })).toBeVisible()
  await window.screenshot({ path: test.info().outputPath('nam06-global-skill.png') })

  expect(pageErrors).toEqual([])
})
