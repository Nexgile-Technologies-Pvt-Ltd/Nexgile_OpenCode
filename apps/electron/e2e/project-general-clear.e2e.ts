/**
 * Project settings → General: a Description, Goal or Folder emptied and saved is gone, not kept.
 * (An emptied field used to go out as undefined, which the JSON of an update drops, so Save said
 * "Workstream saved" and kept the old value.)
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from './support/fixtures'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm } from './support/setup'
import { openProjectSettings } from './support/project-page'
import { useExistingFolder } from './support/new-project'

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: 'Done.' })
})

test.afterEach(async () => {
  await llm.close()
})

function projectConfig(configDir: string): Record<string, unknown> {
  const config = JSON.parse(readFileSync(join(configDir, 'config.json'), 'utf-8')) as { workspaces: Array<{ rootPath: string }> }
  const projectsDir = join(config.workspaces[0]!.rootPath, 'projects')
  const [slug] = readdirSync(projectsDir)
  return JSON.parse(readFileSync(join(projectsDir, slug!, 'config.json'), 'utf-8'))
}

test('an emptied Description, Goal and Folder are cleared on Save', async ({ launch, profile }) => {
  test.setTimeout(180_000)
  const { app, window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  await window.getByRole('button', { name: 'Workstreams', exact: true }).first().click()
  await window.getByRole('button', { name: 'New workstream' }).first().click()
  await useExistingFolder(app, window, join(profile.home, 'Shop'))
  await window.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(window.getByRole('heading', { name: 'Shop' })).toBeVisible()

  await openProjectSettings(window, 'general')
  const general = window.getByTestId('project-settings-page-general')
  const description = general.getByPlaceholder('What is this workstream about?')
  const goal = general.getByPlaceholder('e.g. Launch the new pricing page by June')
  const folder = general.getByPlaceholder('/absolute/path/to/folder')
  await description.fill('Store front')
  await goal.fill('Ship by June')
  await general.getByRole('button', { name: 'Save', exact: true }).first().click()
  await expect.poll(() => projectConfig(profile.configDir)).toMatchObject({ description: 'Store front', goal: 'Ship by June', workingDirectory: '~/Shop' })

  await description.fill('')
  await goal.fill('')
  await folder.fill('')
  await general.getByRole('button', { name: 'Save', exact: true }).first().click()
  await expect.poll(() => 'workingDirectory' in projectConfig(profile.configDir)).toBe(false)
  const saved = projectConfig(profile.configDir)
  expect('description' in saved).toBe(false)
  expect('goal' in saved).toBe(false)
  // The page shows the project without them
  await expect(description).toHaveValue('')
  await expect(goal).toHaveValue('')
  await expect(folder).toHaveValue('')

  expect(pageErrors).toEqual([])
})
