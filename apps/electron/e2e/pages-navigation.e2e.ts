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

// ART-18 (#251): a page is an html artifact (ART-10), so the same walk through the artifacts list
test('A page opens from Artifacts in the artifact viewer, and Back returns to the list', async ({ launch }) => {
  const { window, pageErrors } = await launch()
  await enterWithoutConnection(window)

  const slug = await window.evaluate(async () => {
    const api = (globalThis as unknown as { electronAPI: ElectronAPI }).electronAPI
    const [workspace] = await api.getWorkspaces()
    const page = await api.createPage(workspace.id, {
      name: 'Navigation test page',
      kind: 'static',
      content: '<h1>Page content</h1>',
    })
    return page.slug
  })
  await window.evaluate(() => {
    globalThis.dispatchEvent(new CustomEvent('craft-agent-navigate', { detail: { route: 'artifacts' }, bubbles: true }))
  })
  const row = window.getByTestId('artifacts-home').getByRole('button', { name: /Navigation test page/ })
  await row.click()

  const view = window.getByTestId('artifact-view')
  await expect(view).toHaveAttribute('data-artifact-id', slug)
  // Drawn by the html renderer in the page frame (static page: no scripts at all)
  const frame = view.locator('[data-artifact-html] iframe')
  await expect(frame).toHaveAttribute('sandbox', '')
  await expect(window.frameLocator('[data-artifact-html] iframe').getByRole('heading', { name: 'Page content' })).toBeVisible()

  const back = window.getByRole('button', { name: 'Back to artifacts', exact: true })
  await expect(back).toBeVisible()
  await expect(back).toHaveCSS('-webkit-app-region', 'no-drag')
  await back.click()
  await expect(row).toBeVisible()
  await expect(back).toBeHidden()

  await row.click()
  await expect(back).toBeVisible()
  await back.focus()
  await window.keyboard.press('Enter')
  await expect(row).toBeVisible()
  expect(pageErrors).toEqual([])
})
