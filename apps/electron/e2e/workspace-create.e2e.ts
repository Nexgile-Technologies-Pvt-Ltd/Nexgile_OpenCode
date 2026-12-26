/**
 * Add Workspace > Create new: the default location is the app's own workspaces folder,
 * which follows NEXGILE_CONFIG_DIR (the e2e profile sets it), not ~/.nexgile-opencode/workspaces.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from './support/fixtures'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { setUpCustomEndpoint } from './support/custom-endpoint'

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: 'unused', model: 'fake-model' })
})

test.afterEach(async () => {
  await llm.close()
})

test('Create new puts the workspace in the configured workspaces folder', async ({ launch, profile }) => {
  const { window, pageErrors } = await launch()
  await setUpCustomEndpoint(window, llm.baseUrl)

  await window.getByRole('button', { name: 'Select Workspace' }).first().click()
  await window.getByRole('menuitem', { name: 'Add Workspace…' }).click()
  await window.getByRole('button', { name: /^Create new/ }).click()
  await window.getByPlaceholder(/.+/).first().fill('Second WS')

  const expected = join(profile.configDir, 'workspaces', 'second-ws')
  // The default location shows where the workspace goes
  await expect(window.getByText(expected, { exact: true })).toBeVisible()
  await window.getByRole('button', { name: 'Create', exact: true }).click()

  await expect.poll(() => {
    const config = JSON.parse(readFileSync(join(profile.configDir, 'config.json'), 'utf-8'))
    const root = (config.workspaces as Array<{ name: string; rootPath: string }>).find(w => w.name === 'Second WS')?.rootPath
    // The data root is the folder itself or its .nexgile folder
    return root === expected || root === join(expected, '.nexgile')
  }).toBe(true)
  expect(pageErrors).toEqual([])
})

test('a workspace can have a name in any script', async ({ launch, profile }) => {
  const { window, pageErrors } = await launch()
  await setUpCustomEndpoint(window, llm.baseUrl)
  const create = async (name: string, folder: string) => {
    await window.getByRole('button', { name: 'Select Workspace' }).first().click()
    await window.getByRole('menuitem', { name: 'Add Workspace…' }).click()
    await window.getByRole('button', { name: /^Create new/ }).click()
    await window.getByPlaceholder(/.+/).first().fill(name)
    await expect(window.getByText(join(profile.configDir, 'workspaces', folder), { exact: true })).toBeVisible()
    await window.getByRole('button', { name: 'Create', exact: true }).click()
    await expect(window.getByRole('button', { name: 'Select Workspace' }).first()).toContainText(name)
  }
  await create('望店 🎁', 'workspace')
  await create('Магазин', 'workspace-2')
  await create('Prüfung Öl', 'prufung-ol')
  expect(pageErrors).toEqual([])
})

test('each workspace opens on the page it was left on, and a new one on its chats', async ({ launch }) => {
  const { window, pageErrors } = await launch()
  await setUpCustomEndpoint(window, llm.baseUrl)
  const page = (name: string) => window.getByRole('button', { name, exact: true }).first()
  const route = () => new URL(window.url()).searchParams.get('route')
  const switchTo = async (name: string) => {
    await window.getByRole('button', { name: 'Select Workspace' }).first().click()
    await window.getByRole('menuitem', { name }).click()
  }
  await page('Workstreams').click()
  await expect.poll(route).toBe('projects')

  await window.getByRole('button', { name: 'Select Workspace' }).first().click()
  await window.getByRole('menuitem', { name: 'Add Workspace…' }).click()
  await window.getByRole('button', { name: /^Create new/ }).click()
  await window.getByPlaceholder(/.+/).first().fill('Second WS')
  await window.getByRole('button', { name: 'Create', exact: true }).click()
  await expect.poll(route).toMatch(/^allSessions/)

  await page('Creations').click()
  await expect.poll(route).toBe('artifacts')
  await switchTo('My Workspace')
  await expect.poll(route).toBe('projects')
  await switchTo('Second WS')
  await expect.poll(route).toBe('artifacts')
  expect(pageErrors).toEqual([])
})
