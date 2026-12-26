import type { Locator } from '@playwright/test'
import type { ElectronAPI } from '@nexgile/app-ui/shared/types'
import { expect, test } from './support/fixtures'
import { enterWithoutConnection } from './support/setup'

async function expectUncovered(item: Locator): Promise<void> {
  await expect(item).toBeVisible()
  await expect.poll(() => item.evaluate(element => {
    const box = element.getBoundingClientRect()
    return element.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))
  })).toBe(true)
}

test('Search actions and submenus appear above the dialog and retain their behavior', async ({ launch }, testInfo) => {
  const { window, pageErrors } = await launch()
  await enterWithoutConnection(window)
  const sessionId = await window.evaluate(async () => {
    const api = (globalThis as unknown as { electronAPI: ElectronAPI }).electronAPI
    const [workspace] = await api.getWorkspaces()
    return (await api.createSession(workspace.id, { name: 'Menu layering check' })).id
  })
  await window.reload()
  await expect(window.getByRole('button', { name: 'Select Workspace', includeHidden: true })).toBeVisible()

  await window.keyboard.press(process.platform === 'darwin' ? 'Meta+k' : 'Control+k')
  const search = window.getByRole('textbox', { name: 'Search', exact: true })
  await search.fill('Menu layering check')
  const row = window.locator('[data-palette-index]').filter({ hasText: 'Menu layering check' }).first()
  await row.hover()
  await row.locator('button[aria-label="Actions for Menu layering check"]').click()

  const openIn = window.getByRole('menuitem', { name: 'Open in', exact: true })
  await expectUncovered(openIn)
  await openIn.hover()
  const newPanel = window.getByRole('menuitem', { name: 'New panel', exact: true })
  await expectUncovered(newPanel)
  await testInfo.attach('search-menu-and-submenu.png', { body: await window.screenshot(), contentType: 'image/png' })

  await window.keyboard.press('Escape')
  await expect(newPanel).toBeHidden()
  await expect(openIn).toBeHidden()
  await expect(search).toBeVisible()

  await search.focus()
  await window.keyboard.press('Alt+Enter')
  const pin = window.getByRole('menuitem', { name: /^Add to Favorites/ })
  await expectUncovered(pin)
  await pin.click()
  await expect.poll(() => window.evaluate(async id => {
    const api = (globalThis as unknown as { electronAPI: ElectronAPI }).electronAPI
    return (await api.getSessions()).find(session => session.id === id)?.isFlagged
  }, sessionId)).toBe(true)
  expect(pageErrors).toEqual([])
})

test('Search keeps the keyboard when it is opened right after Escape closed a menu', async ({ launch }) => {
  const { window, pageErrors } = await launch()
  await enterWithoutConnection(window)
  await window.getByRole('button', { name: /^Toolkit/ }).click()
  await expect(window.getByRole('menuitem', { name: 'Hooks', exact: true })).toBeVisible()
  await window.keyboard.press('Escape')
  await window.keyboard.press(process.platform === 'darwin' ? 'Meta+k' : 'Control+k')
  const search = window.getByRole('textbox', { name: 'Search', exact: true })
  await expect(search).toBeVisible()
  // The menu gives the focus back when its exit animation ends
  await expect(window.locator('[role="menu"]')).toHaveCount(0)
  await window.evaluate(() => new Promise(resolve => setTimeout(resolve, 0)))
  await window.keyboard.type('hooks')
  await expect(search).toHaveValue('hooks')
  await window.keyboard.press('Escape')
  await expect(search).toBeHidden()
  expect(pageErrors).toEqual([])
})
