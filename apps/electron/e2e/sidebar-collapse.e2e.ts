import { expect, test } from './support/fixtures'
import { startFakeLlmServer } from './support/fake-llm-server'
import { setUpCustomEndpoint } from './support/custom-endpoint'
import { closeSettings } from './support/settings-dialog'

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'

test('collapsed sidebar keeps icon navigation, menus and settings, and survives a restart', async ({ launch }) => {
  const llm = await startFakeLlmServer({ reply: 'Done.' })
  try {
    const first = await launch()
    const { window } = first
    await setUpCustomEndpoint(window, llm.baseUrl)
    const rail = window.locator('[data-panel-role="sidebar"]')
    const pane = rail.locator('[data-sidebar-collapsed]')
    const expandedWidth = await rail.evaluate(el => el.getBoundingClientRect().width)
    await rail.getByRole('button', { name: 'Toggle Sidebar', exact: true }).click()
    await expect(pane).toHaveAttribute('data-sidebar-collapsed', 'true')
    await expect.poll(() => rail.evaluate(el => el.getBoundingClientRect().width)).toBeLessThan(100)
    for (const name of ['New', 'Search', 'Workstreams', 'Creations', 'Toolkit', 'More', 'Settings']) {
      const button = rail.getByRole('button', { name, exact: true })
      await expect(button).toBeVisible()
      // Icons are inside the rail and remain large enough to click.
      const b = (await button.boundingBox())!
      const r = (await rail.boundingBox())!
      expect(b.width).toBeGreaterThanOrEqual(28)
      expect(b.x).toBeGreaterThanOrEqual(r.x)
      expect(b.x + b.width).toBeLessThanOrEqual(r.x + r.width + 1)
    }
    await rail.getByRole('button', { name: 'Toolkit', exact: true }).click()
    await expect(window.getByRole('menu')).toBeVisible()
    await window.keyboard.press('Escape')
    await rail.getByRole('button', { name: 'Select Workspace', exact: true }).click()
    await expect(window.getByRole('menu')).toBeVisible()
    await window.keyboard.press('Escape')
    await rail.getByRole('button', { name: 'Settings', exact: true }).click()
    await expect(window.getByRole('dialog')).toBeVisible()
    await closeSettings(window)
    // Keyboard and pointer use the same collapsed state; expanded width is retained.
    await window.keyboard.press(`${MOD}+b`)
    await expect(pane).toHaveAttribute('data-sidebar-collapsed', 'false')
    await expect.poll(() => rail.evaluate(el => el.getBoundingClientRect().width)).toBe(expandedWidth)
    await window.keyboard.press(`${MOD}+b`)
    await expect(pane).toHaveAttribute('data-sidebar-collapsed', 'true')
    await expect.poll(() => window.evaluate(() => localStorage.getItem('craft-sidebar-visible'))).toBe('false')
    expect(first.pageErrors).toEqual([])
    await first.app.close()
    const second = await launch()
    await expect(second.window.locator('[data-sidebar-collapsed]')).toHaveAttribute('data-sidebar-collapsed', 'true')
    await expect(second.window.locator('[data-panel-role="sidebar"]').getByRole('button', { name: 'New', exact: true })).toBeVisible()
    expect(second.pageErrors).toEqual([])
    await second.window.screenshot({ path: test.info().outputPath('sidebar-collapsed.png') })
  } finally {
    await llm.close()
  }
})
