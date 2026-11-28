import { join } from 'node:path'
import type { ElectronAPI } from '@nexgile/app-ui/shared/types'
import { expect, test } from './support/fixtures'
import { enterWithoutConnection } from './support/setup'
import { closeSettings, openSettingsPage } from './support/settings-dialog'

test('approved variables can be searched, edited and saved without exposing values or growing the editor', async ({ launch }) => {
  const { window, pageErrors } = await launch()
  await enterWithoutConnection(window)
  await openSettingsPage(window, 'Permissions')
  await window.getByRole('tab', { name: 'Global permissions', exact: true }).click()
  const section = window.locator('section').filter({ has: window.getByRole('heading', { name: 'MCP config variables', exact: true }) })
  const list = section.getByRole('list', { name: 'Approved variables', exact: true })
  const search = section.getByRole('searchbox', { name: 'Search variables' })
  const name = section.getByRole('textbox', { name: 'Variable name' })
  const save = section.getByRole('button', { name: 'Save approved variables' })
  const state = () => window.evaluate(() => (globalThis as unknown as { electronAPI: ElectronAPI }).electronAPI.getMcpApprovedEnvVars())
  const initial = await state()
  await expect(list.getByRole('listitem')).toHaveCount(initial.variables.length)
  await expect(save).toBeDisabled()
  await expect(section.getByRole('textbox', { name: 'Approved variables', exact: true })).toHaveCount(0)

  await search.fill('xdg')
  await expect(list.getByRole('listitem')).toHaveCount(5)
  await search.fill('no_such_variable')
  await expect(list).toContainText('No variables match your search.')
  await search.fill('')

  await name.fill('home')
  await name.press('Enter')
  await expect(section.getByRole('alert')).toContainText('already in the list')
  await name.fill('*')
  await name.press('Enter')
  await expect(section.getByRole('alert')).toContainText('would approve every variable')
  expect(await state()).toEqual(initial)

  await name.fill('MY_SERVER_*')
  await name.press('Enter')
  await expect(list.getByRole('button', { name: 'Remove MY_SERVER_*', exact: true })).toBeVisible()
  await expect(section).toContainText('Unsaved changes')
  expect(await state()).toEqual(initial)
  await save.click()
  await expect.poll(async () => (await state()).variables).toContain('MY_SERVER_*')

  await list.getByRole('button', { name: 'Remove HOME', exact: true }).click()
  expect((await state()).variables).toContain('HOME')
  await section.getByRole('button', { name: 'Reset', exact: true }).click()
  await expect(list.getByRole('button', { name: 'Remove HOME', exact: true })).toBeVisible()
  await expect(save).toBeDisabled()
  await list.getByRole('button', { name: 'Remove HOME', exact: true }).click()
  await save.click()
  await expect.poll(async () => (await state()).variables.includes('HOME')).toBe(false)

  await section.getByRole('button', { name: 'Edit as text', exact: true }).click()
  const editor = section.getByRole('textbox', { name: 'Approved variables', exact: true })
  // The long list scrolls inside the editor instead of expanding to its full height.
  expect(await editor.evaluate(element => element.scrollHeight > element.clientHeight)).toBe(true)
  await editor.fill('HOME\nhome\nMY_SERVER_*\n1BAD\n*')
  await expect(section.getByRole('alert')).toContainText('"1BAD"')
  await expect(save).toBeDisabled()
  await editor.fill('HOME\nhome\nMY_SERVER_*')
  await save.click()
  await expect.poll(async () => (await state()).variables).toEqual(['HOME', 'MY_SERVER_*'])

  await editor.fill('')
  await save.click()
  await expect.poll(async () => (await state()).variables).toEqual([])
  await section.getByRole('button', { name: 'Show variable tags', exact: true }).click()
  await expect(list).toContainText('This list is empty.')
  await section.getByRole('button', { name: 'Use default list', exact: true }).click()
  await expect.poll(async () => (await state()).isDefault).toBe(true)
  await expect(list.getByRole('listitem')).toHaveCount(initial.variables.length)
  await closeSettings(window)
  await openSettingsPage(window, 'Permissions')
  await window.getByRole('tab', { name: 'Global permissions', exact: true }).click()
  await expect(list.getByRole('listitem')).toHaveCount(initial.variables.length)
  if (process.env.E2E_SCREENSHOT_DIR) {
    await section.screenshot({ path: join(process.env.E2E_SCREENSHOT_DIR, 'approved-variables.png') })
    await window.setViewportSize({ width: 1080, height: 800 })
    await section.screenshot({ path: join(process.env.E2E_SCREENSHOT_DIR, 'approved-variables-narrow.png') })
  }
  expect(pageErrors).toEqual([])
})
