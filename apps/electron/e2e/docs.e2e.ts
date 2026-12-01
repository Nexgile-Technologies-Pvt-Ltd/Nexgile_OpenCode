import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { enterWithoutConnection } from './support/setup'
import { openSettingsPage } from './support/settings-dialog'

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
    for (const page of ['index.md', 'source-guides.md', 'workspaces.md', 'app-settings.md', 'sharing.md', 'sources.md', 'installing.md', 'get-help.md']) {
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

    // DSK-09: Help > Get Help opens the bundled Get help page (native menu on macOS, in-app menu elsewhere)
    const clickedNativeGetHelp = await app.evaluate(({ Menu }) => {
      const help = Menu.getApplicationMenu()?.items.find(item => item.label === 'Help')
      const getHelp = help?.submenu?.items.find(item => item.label === 'Get Help')
      getHelp?.click()
      return !!getHelp
    })
    if (clickedNativeGetHelp) {
      await expect(window.getByRole('heading', { name: 'Get help', level: 1 })).toBeVisible()
      await window.keyboard.press('Escape')
    }
    await window.getByRole('button', { name: 'Nexgile Code menu' }).click()
    await window.getByRole('menuitem', { name: 'Help', exact: true }).click()
    await window.getByRole('menuitem', { name: 'Get Help' }).click()
    await expect(window.getByRole('heading', { name: 'Get help', level: 1 })).toBeVisible()
    await expect(window.getByRole('heading', { name: 'Report a problem' })).toBeVisible()
    await window.keyboard.press('Escape')
    await expect(window.getByRole('heading', { name: 'Get help', level: 1 })).toBeHidden()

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

  // DSK-09: Settings > App > About links the install guide (bundled, in-app) and the download page (the browser)
  test('About: Install guide opens the bundled page; Download page opens code.nexgile.com/download/ in the browser', async ({ launch }) => {
    const { app, window, pageErrors } = await launch()
    const externalOpens = await recordExternalOpens(app)
    await enterWithoutConnection(window)
    await openSettingsPage(window, 'App')
    const installGuide = window.getByRole('button', { name: 'Install guide' })
    await installGuide.scrollIntoViewIfNeeded()
    await expect(window.getByText('Install and download', { exact: true })).toBeVisible()
    await expect(window.getByText('Supported systems, installing, updates and removing the app, and the download page', { exact: true })).toBeVisible()
    await window.getByRole('button', { name: 'Download page' }).click()
    await expect.poll(externalOpens).toEqual(['https://code.nexgile.com/download/'])
    // Settings closes, so the guide is not hidden behind it
    await installGuide.click()
    await expect(window.getByRole('dialog', { name: 'Settings' })).toBeHidden()
    await expect(window.getByRole('heading', { name: 'Installing Nexgile Code', level: 1 })).toBeVisible()
    await expect(window.getByRole('heading', { name: 'Supported systems' })).toBeVisible()
    expect(await externalOpens()).toEqual(['https://code.nexgile.com/download/'])
    expect(pageErrors).toEqual([])
  })
})
