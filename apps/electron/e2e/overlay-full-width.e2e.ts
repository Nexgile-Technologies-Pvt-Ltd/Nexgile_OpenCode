/**
 * The preview overlays take the window's whole width, less their 24px gutters, not a fixed cap:
 * a command's overlay (opened from its row in the chat) has its Input and Output cards fill it
 * (850px before). The other preview overlays share this frame.
 */
import type { Locator } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { startFakeLlmServer, toolCallsOnPrompt, type FakeLlmServer } from './support/fake-llm-server'
import { sendMessage, setUpCustomEndpoint, visible } from './support/custom-endpoint'
import { transcriptMessage } from './support/setup'

let llm: FakeLlmServer

test.afterEach(async () => {
  await llm?.close()
})

/** The width of each card in `overlay` whose title bar reads one of `titles`, and the row it sits in. */
const cardWidths = (overlay: Locator, titles: string[]) => overlay.evaluate((dialog, names) =>
  Array.from(dialog.querySelectorAll('div'))
    .filter(el => el.children.length === 0 && names.includes(el.textContent ?? ''))
    .map((title) => {
      const card = title.parentElement!.parentElement!
      return { card: Math.round(card.getBoundingClientRect().width), row: card.parentElement!.parentElement!.clientWidth }
    }), titles)

test("a command's cards take the overlay's whole width", async ({ launch }) => {
  test.setTimeout(180_000)
  llm = await startFakeLlmServer({ reply: 'Done.', respond: toolCallsOnPrompt({ RUN_IT: [{ name: 'bash', arguments: { command: 'echo overlay-wide' } }] }) })
  const { app, window, pageErrors } = await launch()
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.setSize(1560, 900) })
  await setUpCustomEndpoint(window, llm.baseUrl)
  await sendMessage(window, 'RUN_IT please')
  await expect(transcriptMessage(window, 'Tool result: overlay-wide')).toBeVisible({ timeout: 60_000 })
  const windowWidth = await window.evaluate(() => document.documentElement.clientWidth)

  // The command's row: its overlay's Input and Output cards fill the row (24px gutters each side)
  await window.getByRole('button', { name: 'Ran a command' }).click()
  await visible(window.getByText('echo overlay-wide')).first().click()
  const overlay = window.getByRole('dialog')
  await expect(overlay.getByText('Output', { exact: true }).first()).toBeVisible()
  const cards = await cardWidths(overlay, ['Input', 'Output'])
  expect(cards).toHaveLength(2)
  for (const { card, row } of cards) {
    expect(card).toBe(row - 48)
    expect(card).toBeGreaterThan(windowWidth - 80)
  }
  await window.screenshot({ path: test.info().outputPath('command-overlay.png') })
  expect(pageErrors).toEqual([])
})
