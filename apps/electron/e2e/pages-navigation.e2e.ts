import { expect, test } from './support/fixtures'
import { enterWithoutConnection } from './support/setup'
import { navigateTo, openPageByName } from './support/artifacts'
import type { ElectronAPI } from '@nexgile/app-ui/shared/types'

test('Page header controls remain clickable and Back returns to the Artifacts gallery (ART-27 #260)', async ({ launch }) => {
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
  // The Pages home is the Artifacts gallery: the sidebar has no Pages row, and the old route lands there
  await expect(window.getByRole('button', { name: 'Pages', exact: true })).toHaveCount(0)
  await navigateTo(window, 'pages')
  const gallery = window.getByTestId('artifacts-gallery')
  await expect(gallery).toBeVisible()
  await expect(gallery.getByTestId('artifact-gallery-name').getByText('Navigation test page', { exact: true })).toBeVisible()

  await openPageByName(window, 'Navigation test page')
  const back = window.getByRole('button', { name: 'Back to creations', exact: true })
  await expect(back).toBeVisible()
  // Playwright clicks bypass native window hit-testing. Check the Electron
  // no-drag region too: a DOM click alone misses this Windows title-bar bug.
  await expect(back).toHaveCSS('-webkit-app-region', 'no-drag')
  await back.click()
  await expect(gallery).toBeVisible()
  await expect(back).toBeHidden()

  await openPageByName(window, 'Navigation test page')
  // Rename in the ⋯ menu: what is typed next goes into the name
  await window.getByRole('button', { name: 'More', exact: true }).last().click()
  await window.getByRole('menuitem', { name: 'Rename', exact: true }).click()
  await expect(window.locator('input:focus')).toHaveValue('Navigation test page')
  await window.keyboard.press('ControlOrMeta+a')
  await window.keyboard.type('Renamed test page')
  await window.keyboard.press('Enter')
  await expect(window.getByText('Renamed test page', { exact: true }).first()).toBeVisible()
  await back.focus()
  await window.keyboard.press('Enter')
  await expect(gallery).toBeVisible()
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
  await window.getByRole('button', { name: 'Creations', exact: true }).first().click()
  const row = window.getByTestId('artifacts-gallery').getByRole('button', { name: /^Navigation test page, / })
  await row.click()

  const view = window.getByTestId('artifact-view')
  await expect(view).toHaveAttribute('data-artifact-id', slug)
  // Drawn by the html renderer in the page frame (static page: no scripts at all)
  const frame = view.locator('[data-artifact-html] iframe')
  await expect(frame).toHaveAttribute('sandbox', '')
  await expect(window.frameLocator('[data-artifact-html] iframe').getByRole('heading', { name: 'Page content' })).toBeVisible()

  const back = window.getByRole('button', { name: 'Back to creations', exact: true })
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
