import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { enterWithoutConnection } from './support/setup'

/** Record URLs the app hands to the OS browser instead of opening them. */
async function recordExternalOpens(app: ElectronApplication): Promise<() => Promise<string[]>> {
  await app.evaluate(({ shell }) => {
    const opened: string[] = []
    ;(globalThis as { __externalOpens?: string[] }).__externalOpens = opened
    shell.openExternal = async (url: string) => { opened.push(url) }
  })
  return () => app.evaluate(() => [...((globalThis as { __externalOpens?: string[] }).__externalOpens ?? [])])
}

// Issue #3 (E0-3): docs come from Nexgile, ship with the app and open in-app (offline).
test.describe('Nexgile docs', () => {
  test('Help menus and doc links open the bundled Nexgile docs in-app, not the upstream site', async ({ launch, profile }) => {
    const { app, window, pageErrors } = await launch()
    const externalOpens = await recordExternalOpens(app)
    await enterWithoutConnection(window)
    await expect(window.getByText('No sessions yet')).toBeVisible()

    // The docs the agent is told to read are synced into the config folder on launch.
    const docsDir = join(profile.configDir, 'docs')
    for (const page of ['index.md', 'source-guides.md', 'workspaces.md', 'app-settings.md', 'sharing.md', 'sources.md']) {
      expect(existsSync(join(docsDir, page))).toBe(true)
    }
    expect(readFileSync(join(docsDir, 'sources.md'), 'utf-8')).not.toContain('thecraftagents.com/docs')

    // Native Help > Help & Documentation (the native menu bar exists on macOS only)
    const clickedNativeHelp = await app.evaluate(({ Menu }) => {
      const help = Menu.getApplicationMenu()?.items.find(item => item.label === 'Help')
      const docs = help?.submenu?.items[0]
      docs?.click()
      return !!docs
    })
    if (clickedNativeHelp) {
      await expect(window.getByRole('heading', { name: 'Nexgile Code Documentation' })).toBeVisible()
      await window.keyboard.press('Escape')
      await expect(window.getByRole('heading', { name: 'Nexgile Code Documentation' })).toBeHidden()
    }

    // In-app menu (Windows/Linux title bar): Help > Help & Documentation
    await window.getByRole('button', { name: 'Nexgile Code menu' }).click()
    await window.getByRole('menuitem', { name: 'Help', exact: true }).click()
    await window.getByRole('menuitem', { name: 'Help & Documentation' }).click()
    await expect(window.getByRole('heading', { name: 'Nexgile Code Documentation' })).toBeVisible()
    await window.keyboard.press('Escape')

    // A "Learn more" doc link (as built by getDocUrl) opens the page at its section.
    await window.evaluate(() =>
      (globalThis as unknown as { electronAPI: { openUrl(url: string): Promise<void> } })
        .electronAPI.openUrl('https://code.nexgile.com/docs/sources#mcp-sources'))
    const mcpHeading = window.getByRole('heading', { name: 'MCP Sources' })
    await expect(mcpHeading).toBeVisible()
    await expect(mcpHeading).toBeInViewport()
    await window.keyboard.press('Escape')

    expect(await externalOpens()).toEqual([])
    expect(pageErrors).toEqual([])
  })
})
