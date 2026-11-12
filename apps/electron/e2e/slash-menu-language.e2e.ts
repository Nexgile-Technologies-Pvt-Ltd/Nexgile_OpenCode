/**
 * Slash menu headers follow the app language (BUG-02): after switching to Deutsch in Settings →
 * Appearance, every section header of the `/` menu is German, including Commands and Recent
 * folders, which used to stay English.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, composer } from './support/setup'
import { openSettingsPage } from './support/settings-dialog'

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: 'Done.' })
})

test.afterEach(async () => {
  await llm.close()
})

function write(path: string, content: string): void {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, content)
}

async function openSlashMenu(window: Page, label: string) {
  await composer(window).click()
  await window.keyboard.press('ControlOrMeta+A')
  await window.keyboard.press('Backspace')
  await window.keyboard.type('/')
  const menu = window.getByRole('listbox', { name: label })
  await expect(menu).toBeVisible()
  return menu
}

// Section headers are the list's direct children that are neither options nor folder rows
// (a folder row shows its home-relative path: ~/shop, or ~\shop on Windows)
const headersOf = async (menu: ReturnType<Page['getByRole']>) =>
  (await menu.locator(':scope > div:not([role="option"])').allTextContents()).filter(text => !/~[\\/]/.test(text))

test('Slash menu headers change with the app language', async ({ launch, profile }) => {
  // A command file and one that is not used, so those sections show too
  const globalCommands = join(profile.configDir, 'commands')
  write(join(globalCommands, 'standup.md'), '---\ndescription: Daily standup notes\n---\nStandup\n')
  write(join(globalCommands, 'btw.md'), 'x\n')

  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  // A recent folder, as choosing one from the menu records it
  const recent = join(profile.home, 'shop')
  mkdirSync(recent, { recursive: true })
  await window.evaluate(async (folder) => {
    const api = (globalThis as unknown as { electronAPI: { getWorkspaces(): Promise<Array<{ id: string }>> } }).electronAPI
    const [workspace] = await api.getWorkspaces()
    localStorage.setItem(`craft-recent-working-dirs:${workspace!.id}`, JSON.stringify([folder]))
  }, recent)
  await window.reload()
  await window.locator('[data-tutorial="new-chat-button"]').first().click()

  const english = await headersOf(await openSlashMenu(window, 'Slash commands'))
  expect(english).toEqual(['Commands', 'Modes', 'More commands', 'Permissions', 'Sub-agents', 'Commands not used', 'Recent folders'])
  await window.keyboard.press('Escape')

  // Settings → Appearance → Language: Deutsch
  await openSettingsPage(window, 'Appearance')
  const dialog = window.getByRole('dialog')
  await dialog.getByRole('button', { name: 'English' }).click()
  await window.getByRole('button', { name: 'Deutsch', exact: true }).last().click()
  await expect(dialog.getByRole('button', { name: 'Deutsch', exact: true }).first()).toHaveAttribute('aria-haspopup', 'dialog')
  await expect.poll(async () => {
    await window.keyboard.press('Escape')
    return window.getByRole('dialog').count()
  }).toBe(0)

  const menu = await openSlashMenu(window, 'Slash-Befehle')
  const german = await headersOf(menu)
  expect(german).toEqual(['Befehle', 'Modi', 'Weitere Befehle', 'Berechtigungen', 'Sub-Agenten', 'Nicht verwendete Befehle', 'Zuletzt verwendete Ordner'])
  await expect(menu.getByRole('option', { name: 'Kontext komprimieren' })).toBeAttached()
  await expect(window.getByText('Mit @ Skills und Dateien einfügen', { exact: true })).toBeVisible()
  await window.screenshot({ path: test.info().outputPath('bug02-slash-menu-de.png') })

  expect(pageErrors).toEqual([])
})
