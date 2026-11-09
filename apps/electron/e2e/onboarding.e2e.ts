import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from './support/fixtures'

test.describe('first launch', () => {
  test('shows the welcome screen and keeps all app state in the configured folder', async ({ launch, profile }) => {
    const { window, pageErrors } = await launch()

    await expect(window).toHaveTitle('Nexgile Code')
    await expect(window.getByText('Welcome to Nexgile Code')).toBeVisible()
    for (const choice of ['Claude Pro / Max', 'Codex · ChatGPT Plus', 'GitHub Copilot', 'I use other provider', 'Local model']) {
      await expect(window.getByText(choice, { exact: true })).toBeVisible()
    }
    await expect(window.getByText('Setup later')).toBeVisible()

    // State goes to NEXGILE_CONFIG_DIR, never to a default or upstream folder in the home directory.
    await expect.poll(() => existsSync(join(profile.configDir, 'config.json'))).toBe(true)
    expect(existsSync(join(profile.home, '.nexgile'))).toBe(false)
    expect(existsSync(join(profile.home, '.craft-agent'))).toBe(false)

    expect(pageErrors).toEqual([])
  })

  test('"Setup later" opens the default workspace, and it stays open after a restart', async ({ launch }) => {
    const first = await launch()
    await first.window.getByText('Setup later').click()

    await expect(first.window.getByRole('button', { name: 'Select Workspace' })).toContainText('My Workspace')
    await expect(first.window.getByText('No sessions yet')).toBeVisible()
    await expect(first.window.getByRole('button', { name: /New Session/ }).first()).toBeVisible()
    expect(first.pageErrors).toEqual([])
    await first.app.close()

    const second = await launch()
    await expect(second.window.getByRole('button', { name: 'Select Workspace' })).toContainText('My Workspace')
    await expect(second.window.getByText('Welcome to Nexgile Code')).toBeHidden()
    expect(second.pageErrors).toEqual([])
  })
})
