import { expect, test } from './support/fixtures'
import { enterWithoutConnection } from './support/setup'
import type { ElectronAPI } from '../src/shared/types'

test('Page header controls remain clickable and Back returns to the library', async ({ launch }) => {
  const { window, pageErrors } = await launch()
  await enterWithoutConnection(window)

  await window.evaluate(async () => {
    const api = (globalThis as unknown as { electronAPI: ElectronAPI }).electronAPI
    const [workspace] = await api.getWorkspaces()
    await api.createPage(workspace.id, {
      name: 'Navigation test page',
      kind: 'static',
      content: '<h1>Page content</h1>',
    })
  })
  await window.getByRole('button', { name: 'Pages', exact: true }).click()
  const tile = window.getByRole('button', { name: 'Navigation test page', exact: true })
  await tile.click()

  const back = window.getByRole('button', { name: 'Back to Pages', exact: true })
  await expect(back).toBeVisible()
  // Playwright clicks bypass native window hit-testing. Check the Electron
  // no-drag region too: a DOM click alone misses this Windows title-bar bug.
  await expect(back).toHaveCSS('-webkit-app-region', 'no-drag')
  await back.click()
  await expect(tile).toBeVisible()
  await expect(back).toBeHidden()

  await tile.click()
  await expect(back).toBeVisible()
  await back.focus()
  await window.keyboard.press('Enter')
  await expect(tile).toBeVisible()
  expect(pageErrors).toEqual([])
})
