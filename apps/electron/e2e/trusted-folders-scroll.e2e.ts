import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronAPI } from '@nexgile/app-ui/shared/types'
import { expect, test } from './support/fixtures'
import { enterWithoutConnection } from './support/setup'
import { openSettingsPage } from './support/settings-dialog'

test('Trusted Folders shows at most six rows and scrolls to the remaining folders', async ({ launch, profile }) => {
  const { window, pageErrors } = await launch()
  await enterWithoutConnection(window)
  const paths = Array.from({ length: 9 }, (_, index) => join(profile.home, index === 8 ? `folder-9-${'long-name-'.repeat(9)}` : `folder-${index + 1}`))
  for (const path of paths) mkdirSync(path, { recursive: true })
  const folders = await window.evaluate(async pathsToTrust => {
    const api = (globalThis as unknown as { electronAPI: ElectronAPI }).electronAPI
    for (const path of pathsToTrust) await api.addTrustedFolder(path)
    return api.listTrustedFolders()
  }, paths)
  await openSettingsPage(window, 'Permissions')
  await window.getByRole('tab', { name: 'Global permissions', exact: true }).click()
  const list = window.getByTestId('trusted-folders').getByRole('list', { name: 'Trusted Folders', exact: true })
  const rows = list.getByRole('listitem')
  await expect(rows).toHaveCount(9)
  await list.scrollIntoViewIfNeeded()
  const geometry = () => list.evaluate(element => {
    const viewport = element.getBoundingClientRect()
    const items = Array.from(element.children).map(item => item.getBoundingClientRect())
    return {
      visibleRows: items.filter(item => item.top >= viewport.top - 1 && item.bottom <= viewport.bottom + 1).length,
      scrollable: element.scrollHeight > element.clientHeight,
      rowHeights: items.map(item => item.height),
    }
  })
  expect((await geometry()).visibleRows).toBe(6)
  expect((await geometry()).scrollable).toBe(true)
  expect(new Set((await geometry()).rowHeights).size).toBe(1)
  const section = window.locator('section').filter({ has: window.getByRole('heading', { name: 'Trusted Folders', exact: true }) })
  if (process.env.E2E_SCREENSHOT_DIR) await section.screenshot({ path: join(process.env.E2E_SCREENSHOT_DIR, 'trusted-folders-six-rows.png') })

  await list.focus()
  await window.keyboard.press('End')
  // End scrolls the list smoothly: the rows are counted once it has reached the bottom
  await expect.poll(() => list.evaluate(element => element.scrollHeight - element.clientHeight - element.scrollTop)).toBeLessThanOrEqual(1)
  expect(await list.evaluate(element => element.scrollTop)).toBeGreaterThan(0)
  await expect(rows.last().getByTitle(folders[8]!.path, { exact: true })).toBeVisible()
  expect((await geometry()).visibleRows).toBe(6)
  // Every row, including the last long path, remains reachable and removable.
  for (const remaining of [8, 7, 6, 5]) {
    await rows.last().getByRole('button').click()
    await expect(rows).toHaveCount(remaining)
  }
  expect((await geometry()).scrollable).toBe(false)
  expect((await geometry()).visibleRows).toBe(5)
  if (process.env.E2E_SCREENSHOT_DIR) {
    await window.setViewportSize({ width: 1080, height: 800 })
    await section.screenshot({ path: join(process.env.E2E_SCREENSHOT_DIR, 'trusted-folders-narrow.png') })
  }
  expect(pageErrors).toEqual([])
})
