/**
 * NAM-04 (#200): Browser and MCP surface names, as in the Coding Agent.
 *
 * - The browser surface is the Browser panel; its pop-out button is Open window.
 * - Record test (journeys) and Record workflow (the skill recorder) are separate entries.
 * - The MCP kind of source is listed as MCP Servers; all sources together stay Sources.
 * - MCP entries are found in the MCP Marketplace, which the Directory points to.
 * - The user mcp.json is Global (install link dialog, command palette).
 */
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { setUpFakeModel, startNewSession } from './support/chat'
import { closeWithEscape } from './support/setup'

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
const SCREENSHOTS = process.env.NAM04_SCREENSHOTS

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: 'ok' })
})

test.afterEach(async () => {
  await llm.close()
})

/** Hands `url` to the running app as the OS would. */
async function openLink(app: ElectronApplication, url: string): Promise<void> {
  await app.evaluate(({ app: electronApp }, link) => {
    if (process.platform === 'darwin') {
      electronApp.emit('open-url', { preventDefault: () => {} }, link)
    } else {
      electronApp.emit('second-instance', { preventDefault: () => {} }, [process.execPath, link], process.cwd(), {})
    }
  }, url)
}

async function screenshot(window: Page, name: string): Promise<void> {
  if (SCREENSHOTS) await window.screenshot({ path: `${SCREENSHOTS}/nam04-${name}.png` })
}

async function commandOptions(window: Page, text: string): Promise<string[]> {
  await window.keyboard.press(`${MOD}+Shift+P`)
  const palette = window.getByTestId('command-palette')
  await expect(palette.getByRole('combobox')).toBeFocused()
  await window.keyboard.type(text)
  await expect(palette.getByRole('option').first()).toBeVisible()
  const options = await palette.getByRole('option').allInnerTexts()
  await closeWithEscape(window, palette)
  return options
}

test('Browser and MCP surfaces carry the Coding Agent names', async ({ launch }) => {
  test.setTimeout(180_000)
  const { app, window, pageErrors } = await launch()
  await setUpFakeModel(window, llm)
  await startNewSession(window)

  // The Browser panel: the title bar button's tooltip, the panel's tabs, Open window, Close Browser panel
  const browserButton = window.getByRole('button', { name: 'Browser', exact: true })
  await browserButton.hover()
  await expect(window.getByRole('tooltip').filter({ hasText: 'Browser panel' }).first()).toBeVisible()
  await browserButton.click()
  await expect(window.getByRole('tablist', { name: 'Browser panel' })).toBeVisible()
  const openWindow = window.getByRole('button', { name: 'Open window', exact: true })
  await expect(openWindow).toBeVisible()
  await expect(window.getByRole('button', { name: 'Open in separate window' })).toHaveCount(0)
  await expect(window.getByRole('button', { name: 'Record test', exact: true })).toBeVisible()
  await expect(window.getByRole('button', { name: 'Record workflow', exact: true })).toBeVisible()
  await expect(window.getByRole('button', { name: 'Close Browser panel', exact: true })).toBeVisible()
  // The tooltip is the short tip (browser.popOutTip); the button's description says what moves with it
  await expect(openWindow).toHaveAccessibleDescription(/with its cookies and sign-ins/)
  await openWindow.hover()
  await expect(window.getByRole('tooltip').filter({ hasText: 'Touching the window takes it over' }).first()).toBeVisible()
  await screenshot(window, 'browser-panel')
  await window.getByRole('button', { name: 'Close Browser panel', exact: true }).click()
  await expect(window.getByRole('tablist', { name: 'Browser panel' })).toBeHidden()

  // Sources: all of them are Sources, the MCP kind is MCP Servers
  await openLink(app, 'nexgilecode://sources')
  await expect(window.getByRole('heading', { name: 'Sources', exact: true }).first()).toBeVisible()
  await openLink(app, 'nexgilecode://sources/mcp')
  await expect(window.getByRole('heading', { name: 'MCP Servers', exact: true }).first()).toBeVisible()
  await expect(window.getByText('No MCP servers configured.')).toBeVisible()
  await expect(window.getByRole('button', { name: 'MCP Marketplace' }).first()).toBeVisible()
  await screenshot(window, 'mcp-servers-list')
  await openLink(app, 'nexgilecode://sources/api')
  await expect(window.getByRole('heading', { name: 'Sources', exact: true }).first()).toBeVisible()

  // The Directory is for plugins and points MCP servers to the MCP Marketplace
  await openLink(app, 'nexgilecode://settings/directory')
  await expect(window.getByText('Discover plugins and connectors. MCP servers are in the MCP Marketplace.').first()).toBeVisible()
  await screenshot(window, 'directory')
  await window.getByRole('button', { name: 'MCP Marketplace', exact: true }).first().click()
  await expect(window.getByRole('heading', { name: 'Add MCP Servers' })).toBeVisible()
  await window.keyboard.press('Escape')

  // Command palette: Open MCP Marketplace and Edit Global MCP, no "User MCP Config"
  expect(await commandOptions(window, 'MCP Marketplace')).toEqual(expect.arrayContaining([expect.stringContaining('Open MCP Marketplace')]))
  const globalOptions = await commandOptions(window, 'Global MCP')
  expect(globalOptions).toEqual(expect.arrayContaining([expect.stringContaining('Edit Global MCP')]))
  expect((await commandOptions(window, 'MCP Config')).join('\n')).not.toContain('User MCP Config')

  expect(pageErrors).toEqual([])
})
